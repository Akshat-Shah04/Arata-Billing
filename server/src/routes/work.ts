import { FORMAL_SQL } from "../lib/clientName.js";
import { Router } from "express";
import { z } from "zod";
import type { Db, Queryable } from "../db/index.js";
import { assertClientUsable } from "../lib/billInput.js";
import { esc } from "../lib/documentHtml.js";
import { HttpError } from "../lib/errors.js";
import { greet, mainContacts } from "../lib/greet.js";
import { addDays, fyLabel, todayISO } from "../lib/fy.js";
import { loadMailSettings, mailConfigured, type Mailer } from "../lib/mailer.js";
import { likePattern, optionalText } from "../lib/paging.js";
import { officeCounts } from "../lib/office.js";
import { STATUSES, TASKS, assertSame, createTasks, logTask, moveTask, newTask, oneTask, progress, setDocs, taskFields, tickDoc, withDocs } from "../lib/workData.js";
import { loadSettings } from "./settings.js";

const editTask = z.object({ ...taskFields, status: z.enum(STATUSES), rev: progress.shape.rev });
const docSchema = z.object({ name: z.string().trim().min(1, "is required").max(120), shared: z.boolean() });
const dscSchema = z.object({ client_id: z.number().int().positive(), holder: z.string().trim().min(1, "is required").max(150), label: optionalText(100), expires_on: z.iso.date(), kept_at: optionalText(150), notes: optionalText(300) });

/** What needs attention, for the main page: work due within 7 days or late, work done but not billed, and DSCs about to expire. */
export async function workAlerts(q: Queryable, today = todayISO()) {
  const n = (await q.query<{ late: number; soon: number; to_bill: number }>(
    `SELECT count(*) FILTER (WHERE t.status <> 'done' AND t.due_on < $1::date)::int AS late, count(*) FILTER (WHERE t.status <> 'done' AND t.due_on BETWEEN $1::date AND $2::date)::int AS soon,
            count(*) FILTER (WHERE t.status = 'done' AND NOT t.no_bill AND NOT EXISTS (SELECT 1 FROM bills b WHERE b.id = t.bill_id AND b.status = 'active'))::int AS to_bill
     FROM tasks t WHERE t.deleted_at IS NULL`, [today, addDays(today, 7)])).rows[0];
  const dsc = (await q.query<any>("SELECT d.id, d.holder, c.name AS client_name, d.expires_on::text AS expires_on, d.expires_on < $1::date AS expired FROM dsc d JOIN clients c ON c.id = d.client_id WHERE d.is_active AND NOT c.is_deleted AND d.expires_on <= $2::date ORDER BY d.expires_on, d.id", [today, addDays(today, DSC_DAYS)])).rows;
  const visits_waiting = (await q.query<{ n: number }>("SELECT count(*)::int AS n FROM visits WHERE done_at IS NULL AND for_on <= $1::date", [today])).rows[0].n;
  return { ...n, ...(await officeCounts(q, today)), visits_waiting, dsc };
}
const DSC_DAYS = 30;

/**
 * Mounted at /api: work in hand for clients, the documents each needs, and the register of DSC tokens.
 * Only the fact that a document came is stored, never its number, and never the password of a token.
 */
export function workRoutes(db: Db, mailer: Mailer): Router {
  const router = Router();
  router.get("/work/alerts", async (_req, res) => { res.json(await workAlerts(db)); });

  // ?show=open|to_bill|done|all &client_id= &q= &status=
  router.get("/work", async (req, res) => {
    const show = String(req.query.show ?? "open");
    if (!["open", "to_bill", "done", "all"].includes(show)) throw new HttpError(400, "show must be open, to_bill, done or all");
    const client = req.query.client_id ? Number(req.query.client_id) : null;
    if (client !== null && !Number.isInteger(client)) throw new HttpError(400, "client_id must be a number");
    const status = STATUSES.find((x) => x === req.query.status) ?? null;
    const text = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const { rows } = await db.query(
      `${TASKS} AND ($1 = 'all' OR ($1 = 'open' AND t.status <> 'done') OR ($1 = 'done' AND t.status = 'done') OR ($1 = 'to_bill' AND t.status = 'done' AND NOT t.no_bill AND b.id IS NULL))
         AND ($2::int IS NULL OR t.client_id = $2::int) AND ($3::text IS NULL OR c.name ILIKE $3 OR t.title ILIKE $3) AND ($4::text IS NULL OR t.status = $4)
       ORDER BY t.status = 'done', CASE WHEN t.status = 'done' THEN t.done_on END DESC, t.due_on NULLS LAST, lower(c.name), t.id LIMIT 1000`, [show, client, text ? likePattern(text) : null, status]);
    res.json({ items: await withDocs(db, rows) });
  });

  /** Work already used here, with the documents it needed last time, to fill in the form for the next client. */
  router.get("/work/kinds", async (_req, res) => {
    const { rows } = await db.query(
      `SELECT DISTINCT ON (lower(t.title)) t.title, t.no_bill, (SELECT COALESCE(json_agg(td.doc_type_id ORDER BY td.doc_type_id), '[]'::json) FROM task_docs td JOIN doc_types d ON d.id = td.doc_type_id AND d.is_active WHERE td.task_id = t.id) AS docs
       FROM tasks t WHERE t.deleted_at IS NULL ORDER BY lower(t.title), t.id DESC LIMIT 200`);
    // A service with its own list of papers is always used as that list stands now.
    const services = (await db.query<{ title: string; docs: number[] }>(
      `SELECT s.name AS title, (SELECT COALESCE(json_agg(d.doc_type_id ORDER BY d.doc_type_id), '[]'::json) FROM service_docs d JOIN doc_types t ON t.id = d.doc_type_id AND t.is_active WHERE d.service_id = s.id) AS docs FROM services s WHERE s.is_active ORDER BY lower(s.name)`)).rows;
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const used = (rows as any[]).map((r) => { const s = services.find((x) => same(x.title, r.title)); return s?.docs.length ? { ...r, docs: s.docs } : r; });
    res.json({ items: [...used, ...services.filter((s) => !used.some((u) => same(u.title, s.title))).map((s) => ({ ...s, no_bill: false }))] });
  });

  router.post("/work", async (req, res) => {
    const i = newTask.parse(req.body);
    const ids = await db.tx((q) => createTasks(q, i, req.user!.id, req.user!.full_name));
    res.status(201).json({ items: await withDocs(db, (await db.query(`${TASKS} AND t.id = ANY($1::int[]) ORDER BY t.id`, [ids])).rows) });
  });
  router.put("/work/:id", async (req, res) => {
    const id = Number(req.params.id);
    const i = editTask.parse(req.body);
    const who = req.user!.full_name;
    await db.tx(async (q) => {
      const old = (await q.query<{ rev: number }>("SELECT rev FROM tasks WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [id])).rows[0];
      if (old) assertSame(old.rev, i.rev);
      const r = await q.query("UPDATE tasks SET title = $2, fy_start = $3, due_on = $4::date, notes = $5, no_bill = $6 WHERE id = $1 AND deleted_at IS NULL", [id, i.title, i.fy_start ?? null, i.due_on ?? null, i.notes, i.no_bill]);
      if (!r.rowCount) throw new HttpError(404, "That work was not found");
      await setDocs(q, id, i.docs);
      await moveTask(q, id, { status: i.status, note: "Details changed" }, who);
    });
    res.json(await oneTask(db, id));
  });
  router.put("/work/:id/status", async (req, res) => {
    const { status } = z.object({ status: z.enum(STATUSES) }).parse(req.body);
    const id = Number(req.params.id);
    await db.tx((q) => moveTask(q, id, { status }, req.user!.full_name));
    res.json(await oneTask(db, id));
  });
  /** Status, next step and the acknowledgement number. What is left out stays as it is. */
  router.put("/work/:id/progress", async (req, res) => {
    const i = progress.parse(req.body);
    const id = Number(req.params.id);
    await db.tx((q) => moveTask(q, id, i, req.user!.full_name));
    res.json(await oneTask(db, id));
  });
  router.get("/work/:id/log", async (req, res) => { res.json({ items: (await db.query("SELECT at, who, what FROM task_log WHERE task_id = $1 ORDER BY id DESC LIMIT 200", [Number(req.params.id)])).rows }); });
  /** One piece of work with its history, and the service it is, whose list of papers new work starts with. */
  router.get("/work/:id", async (req, res) => {
    const t = await oneTask(db, Number(req.params.id));
    const service = (await db.query<any>("SELECT s.id, s.name, (SELECT COALESCE(json_agg(d.doc_type_id), '[]'::json) FROM service_docs d WHERE d.service_id = s.id) AS docs FROM services s WHERE s.is_active AND lower(s.name) = lower($1)", [t.title])).rows[0] ?? null;
    res.json({ ...t, service, log: (await db.query("SELECT at, who, what FROM task_log WHERE task_id = $1 ORDER BY id DESC LIMIT 100", [t.id])).rows });
  });
  /** A paper more for this work, by its name. One that is not on the list yet is added to it. `always`: every new work of this service asks for it. */
  router.post("/work/:id/docs", async (req, res) => {
    const i = z.object({ name: z.string().trim().min(1, "is required").max(120), always: z.boolean().default(false) }).parse(req.body);
    const t = await oneTask(db, Number(req.params.id));
    await db.tx(async (q) => {
      const known = (await q.query<{ id: number }>("SELECT id FROM doc_types WHERE lower(name) = lower($1)", [i.name])).rows[0];
      const doc = known?.id ?? (await q.query<{ id: number }>("INSERT INTO doc_types (name, shared) VALUES ($1, FALSE) RETURNING id", [i.name])).rows[0].id;
      const r = await q.query("INSERT INTO task_docs (task_id, doc_type_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [t.id, doc]);
      if (i.always) await q.query("INSERT INTO service_docs (service_id, doc_type_id) SELECT id, $2 FROM services WHERE lower(name) = lower($1) ON CONFLICT DO NOTHING", [t.title, doc]);
      if (r.rowCount) await logTask(q, t.id, req.user!.full_name, `${i.name} added to the papers`);
    });
    res.status(201).json(await oneTask(db, t.id));
  });
  router.delete("/work/:id/docs/:doc", async (req, res) => {
    const t = await oneTask(db, Number(req.params.id));
    const d = t.docs.find((x: any) => x.id === Number(req.params.doc));
    if (!d) throw new HttpError(404, "That paper is not on this work's list");
    await db.tx(async (q) => { await q.query("DELETE FROM task_docs WHERE task_id = $1 AND doc_type_id = $2", [t.id, d.id]); await logTask(q, t.id, req.user!.full_name, `${d.name} is not needed`); });
    res.json(await oneTask(db, t.id));
  });
  router.put("/work/:id/docs/:doc", async (req, res) => {
    const { received } = z.object({ received: z.boolean() }).parse(req.body);
    const [id, doc] = [Number(req.params.id), Number(req.params.doc)];
    await db.tx((q) => tickDoc(q, id, doc, received, req.user!.full_name));
    res.json(await oneTask(db, id));
  });
  router.delete("/work/:id", async (req, res) => {
    const r = await db.query<{ title: string; name: string }>("UPDATE tasks t SET deleted_at = now() FROM clients c WHERE c.id = t.client_id AND t.id = $1 AND t.deleted_at IS NULL RETURNING t.title, c.name", [Number(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, "That work was not found");
    req.logDetail = `${r.rows[0].title}, ${r.rows[0].name}`;
    res.status(204).end();
  });

  const askText = async (t: any) => {
    const org = await loadSettings(db);
    const pending = t.docs.filter((d: any) => !d.received_on).map((d: any) => `- ${d.name}`);
    if (!pending.length) throw new HttpError(409, "All documents for this work have been received");
    const work = `${t.title}${t.fy_start ? ` (FY ${fyLabel(t.fy_start)})` : ""}`;
    return { subject: `Documents needed: ${work}`, message: `Namaste ${greet((await mainContacts(db, [t.client_id])).get(t.client_id)!).name}.\n\nWe need the following for ${work}:\n\n${pending.join("\n")}\n\nPlease send them at the earliest so that the work can be completed on time.\n\nRegards,\n${org.org_name}` };
  };
  /** The message that asks for the documents still pending. */
  router.get("/work/:id/ask", async (req, res) => {
    const t = await oneTask(db, Number(req.params.id));
    res.json({ ...(await askText(t)), phone: greet((await mainContacts(db, [t.client_id])).get(t.client_id)!).phone, email: t.client_email, mail_ready: mailConfigured(await loadMailSettings(db)) });
  });
  router.post("/work/:id/ask", async (req, res) => {
    const i = z.object({ channel: z.enum(["email", "whatsapp"]), message: z.string().trim().min(1).max(4000), to: z.email("Enter a valid email address").optional() }).parse(req.body);
    const t = await oneTask(db, Number(req.params.id));
    if (i.channel === "email") {
      if (!i.to) throw new HttpError(400, "Enter the email address");
      if (!mailConfigured(await loadMailSettings(db))) throw new HttpError(409, "Email is not set up. An admin can add the mail server under Settings → Email.");
      try {
        await mailer.send({ to: i.to, subject: (await askText(t)).subject, text: i.message, html: `<div style="font:15px/1.5 Segoe UI,Arial,sans-serif;white-space:pre-line">${esc(i.message)}</div>` });
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, `The mail server refused the email: ${(e as Error).message}`);
      }
    }
    await db.tx(async (q) => {
      await q.query("UPDATE tasks SET asked_on = $2::date, touched_on = $2::date WHERE id = $1", [t.id, todayISO()]);
      const note = `Documents asked for by ${i.channel === "email" ? "email" : "WhatsApp"}`;
      // From here on it is the client who has to act.
      if (t.status === "todo" || t.status === "doing") await moveTask(q, t.id, { status: "client", note }, req.user!.full_name);
      else await logTask(q, t.id, req.user!.full_name, note);
    });
    res.json(await oneTask(db, t.id));
  });

  // ---- The list of documents
  router.get("/doc-types", async (_req, res) => {
    res.json({ items: (await db.query("SELECT d.id, d.name, d.shared, d.is_active, (SELECT count(*) FROM task_docs t WHERE t.doc_type_id = d.id)::int AS used FROM doc_types d ORDER BY d.shared DESC, lower(d.name)")).rows });
  });
  const clash = (e: any) => { if (e?.code === "23505") throw new HttpError(409, "A document with that name is already on the list"); throw e; };
  router.post("/doc-types", async (req, res) => {
    const i = docSchema.parse(req.body);
    res.status(201).json((await db.query("INSERT INTO doc_types (name, shared) VALUES ($1, $2) RETURNING id, name, shared, is_active", [i.name, i.shared]).catch(clash)).rows[0]);
  });
  router.put("/doc-types/:id", async (req, res) => {
    const i = docSchema.extend({ is_active: z.boolean() }).parse(req.body);
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      const old = (await q.query<{ shared: boolean }>("SELECT shared FROM doc_types WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!old) throw new HttpError(404, "Document not found");
      await q.query("UPDATE doc_types SET name = $2, shared = $3, is_active = $4 WHERE id = $1", [id, i.name, i.shared, i.is_active]).catch(clash);
      // What was already received stays received when a document changes from one kind to the other.
      if (i.shared && !old.shared) await q.query("INSERT INTO client_docs (client_id, doc_type_id, received_on) SELECT t.client_id, $1, min(td.received_on) FROM task_docs td JOIN tasks t ON t.id = td.task_id WHERE td.doc_type_id = $1 AND td.received_on IS NOT NULL GROUP BY t.client_id ON CONFLICT DO NOTHING", [id]);
      if (!i.shared && old.shared) await q.query("UPDATE task_docs td SET received_on = cd.received_on FROM tasks t, client_docs cd WHERE t.id = td.task_id AND cd.client_id = t.client_id AND cd.doc_type_id = td.doc_type_id AND td.doc_type_id = $1", [id]);
    });
    res.json({ ok: true });
  });

  // ---- DSC register
  const DSC = `SELECT d.id, d.client_id, c.name AS client_name, (${FORMAL_SQL}) AS client_title, c.phone AS client_phone, d.holder, d.label, d.expires_on::text AS expires_on, d.held_by, d.kept_at, d.notes, d.is_active, (d.expires_on - $1::date) AS days_left,
      (SELECT COALESCE(json_agg(json_build_object('on', m.moved_on, 'held_by', m.held_by, 'note', m.note) ORDER BY m.id DESC), '[]'::json) FROM dsc_moves m WHERE m.dsc_id = d.id) AS moves
    FROM dsc d JOIN clients c ON c.id = d.client_id`;
  const oneDsc = async (id: number) => {
    const d = (await db.query<any>(`${DSC} WHERE d.id = $2`, [todayISO(), id])).rows[0];
    if (!d) throw new HttpError(404, "DSC not found");
    return d;
  };
  router.get("/dsc", async (_req, res) => { res.json({ items: (await db.query(`${DSC} ORDER BY d.is_active DESC, d.expires_on, d.id`, [todayISO()])).rows, warn_days: DSC_DAYS }); });
  router.post("/dsc", async (req, res) => {
    const i = dscSchema.extend({ held_by: optionalText(150) }).parse(req.body);
    await assertClientUsable(db, i.client_id);
    const id = await db.tx(async (q) => {
      const n = (await q.query<{ id: number }>("INSERT INTO dsc (client_id, holder, label, expires_on, kept_at, notes, held_by) VALUES ($1, $2, $3, $4::date, $5, $6, $7) RETURNING id", [i.client_id, i.holder, i.label, i.expires_on, i.kept_at, i.notes, i.held_by])).rows[0].id;
      await q.query("INSERT INTO dsc_moves (dsc_id, moved_on, held_by, note, moved_by) VALUES ($1, $2::date, $3, 'added to the register', $4)", [n, todayISO(), i.held_by, req.user!.id]);
      return n;
    });
    res.status(201).json(await oneDsc(id));
  });
  router.put("/dsc/:id", async (req, res) => {
    const i = dscSchema.extend({ is_active: z.boolean().default(true) }).parse(req.body);
    const id = Number(req.params.id);
    const r = await db.query("UPDATE dsc SET client_id = $2, holder = $3, label = $4, expires_on = $5::date, kept_at = $6, notes = $7, is_active = $8 WHERE id = $1", [id, i.client_id, i.holder, i.label, i.expires_on, i.kept_at, i.notes, i.is_active]);
    if (!r.rowCount) throw new HttpError(404, "DSC not found");
    res.json(await oneDsc(id));
  });
  /** Given to someone (held_by) or back in the office (held_by empty). */
  router.post("/dsc/:id/move", async (req, res) => {
    const i = z.object({ held_by: optionalText(150), note: optionalText(300), on: z.iso.date().nullish() }).parse(req.body);
    const on = i.on ?? todayISO();
    if (on > todayISO()) throw new HttpError(400, "The date can't be in the future");
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      const d = (await q.query<{ held_by: string | null }>("SELECT held_by FROM dsc WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!d) throw new HttpError(404, "DSC not found");
      if (!d.held_by && !i.held_by) throw new HttpError(409, "This token is already in the office");
      await q.query("UPDATE dsc SET held_by = $2 WHERE id = $1", [id, i.held_by]);
      await q.query("INSERT INTO dsc_moves (dsc_id, moved_on, held_by, note, moved_by) VALUES ($1, $2::date, $3, $4, $5)", [id, on, i.held_by, i.note, req.user!.id]);
    });
    res.json(await oneDsc(id));
  });
  return router;
}
