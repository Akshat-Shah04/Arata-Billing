import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { logActivity } from "../lib/activity.js";
import { TITLES, readTitle } from "../lib/clientName.js";
import { HttpError } from "../lib/errors.js";
import { greet, mainContacts } from "../lib/greet.js";
import { visitHours } from "../lib/visits.js";
import { addDays, prettyDateOf, todayISO } from "../lib/fy.js";
import { optionalMobile } from "../lib/mobile.js";
import { allDeadlines, calendarFile, datesBetween, deadlineCalendar, movedDates, startsRight, usualDate } from "../lib/deadlines.js";
import { NOTES, clientMessage, dataChecks, officeCounts, quickStatus } from "../lib/office.js";
import { optionalText } from "../lib/paging.js";
import { regularList, runRegularWork } from "../lib/regularWork.js";
import { TASKS, logTask, moveTask, oneTask, withDocs } from "../lib/workData.js";
import { loadSettings } from "./settings.js";

const id = z.number().int().positive();
export const noteSchema = z.object({ text: z.string().trim().min(1, "Write the note").max(1000), client_id: id.nullish(), due_on: z.iso.date().nullish() });
const clientSchema = z.object({
  service_ids: z.array(id).max(200).default([]),
  contacts: z.array(z.object({ name: z.string().trim().min(1, "Write the name of each contact").max(150), title: z.enum(TITLES).nullish(), is_main: z.boolean().default(false), relation: optionalText(100), phone: optionalMobile(), may_be_told: z.boolean().default(false) })).max(30).default([]),
});
const regularSchema = z.object({
  title: z.string().trim().min(1, "Write what the work is").max(150), every_months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]), next_period: z.iso.date(), due_day: z.number().int().min(1).max(31),
  due_after: z.number().int().min(0).max(12), docs: z.array(id).max(60).default([]), no_bill: z.boolean().default(false), is_active: z.boolean().default(true), deadline_id: id.nullish(), client_ids: z.array(id).max(2000).default([]),
});

const deadlineFields = { area: z.string().trim().min(1, "is required").max(40), name: z.string().trim().min(1, "is required").max(120), who: optionalText(200).default(null), due_day: z.number().int().min(1).max(31), due_after: z.number().int().min(0).max(12), is_active: z.boolean().default(true) };
const newDeadline = z.object({ ...deadlineFields, every_months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]), start_month: z.number().int().min(1).max(12).default(4) });

/** A note for the whole office: whoever takes it up marks it done, under their own name. */
export async function addNote(db: Db, i: z.infer<typeof noteSchema>, madeBy: string) {
  if (i.client_id && !(await db.query("SELECT 1 FROM clients WHERE id = $1 AND NOT is_deleted", [i.client_id])).rowCount) throw new HttpError(400, "That client does not exist");
  const n = (await db.query<{ id: number }>("INSERT INTO office_notes (text, client_id, due_on, made_by) VALUES ($1, $2, $3::date, $4) RETURNING id", [i.text, i.client_id ?? null, i.due_on ?? null, madeBy])).rows[0];
  return (await db.query<any>(`${NOTES} WHERE n.id = $1`, [n.id])).rows[0];
}
export async function closeNote(db: Db, noteId: number, answer: string | null, by: string) {
  const r = await db.query("UPDATE office_notes SET done_at = now(), done_by = $2, answer = $3 WHERE id = $1 AND done_at IS NULL", [noteId, by, answer]);
  if (!r.rowCount) throw new HttpError(404, "That note was not found, or it is already done");
  return (await db.query<any>(`${NOTES} WHERE n.id = $1`, [noteId])).rows[0];
}

/** Mounted at /api: the quick status check, a client's page, and the running of the office. */
export function officeRoutes(db: Db, files: ClientFiles): Router {
  const router = Router();

  // ---- Status
  router.get("/status", async (req, res) => { res.json(await quickStatus(db, { text: typeof req.query.q === "string" ? req.query.q.slice(0, 150) : "" })); });
  /** Everything about one client on one page. */
  router.get("/status/:id", async (req, res) => {
    const c = Number(req.params.id);
    const s = (await quickStatus(db, { clientId: c })).items[0];
    if (!s) throw new HttpError(404, "Client not found");
    const today = todayISO();
    const [client, services, family, docs, dsc, done, log] = [
      (await db.query<any>("SELECT address, city, pan, gstin, referred_by, folder_name FROM clients WHERE id = $1", [c])).rows[0],
      (await db.query<any>("SELECT s.id, s.name FROM client_services x JOIN services s ON s.id = x.service_id WHERE x.client_id = $1 ORDER BY lower(s.name)", [c])).rows,
      s.group_id ? (await db.query<any>("SELECT id, name, phone FROM clients WHERE group_id = $1 AND id <> $2 AND NOT is_deleted ORDER BY lower(name)", [s.group_id, c])).rows : [],
      (await db.query<any>("SELECT d.name, cd.received_on::text AS received_on FROM client_docs cd JOIN doc_types d ON d.id = cd.doc_type_id WHERE cd.client_id = $1 ORDER BY lower(d.name)", [c])).rows,
      (await db.query<any>("SELECT id, holder, expires_on::text AS expires_on, held_by, expires_on < $2::date AS expired FROM dsc WHERE client_id = $1 AND is_active ORDER BY expires_on", [c, today])).rows,
      await withDocs(db, (await db.query(`${TASKS} AND t.client_id = $1 AND t.status = 'done' ORDER BY t.done_on DESC, t.id DESC LIMIT 100`, [c])).rows),
      (await db.query<any>(`SELECT l.at, l.who, l.what, t.title FROM task_log l JOIN tasks t ON t.id = l.task_id WHERE t.client_id = $1 AND t.deleted_at IS NULL
        UNION ALL SELECT n.created_at, n.made_by, 'Note: ' || n.text, NULL FROM office_notes n WHERE n.client_id = $1
        UNION ALL SELECT n.done_at, n.done_by, 'Note done: ' || COALESCE(n.answer, n.text), NULL FROM office_notes n WHERE n.client_id = $1 AND n.done_at IS NOT NULL ORDER BY 1 DESC LIMIT 60`, [c])).rows,
    ];
    res.json({ ...s, ...client, services, family, docs, dsc, done, log });
  });
  /** The message that tells a client how their work stands. */
  router.get("/status/:id/message", async (req, res) => {
    const s = (await quickStatus(db, { clientId: Number(req.params.id) })).items[0];
    if (!s) throw new HttpError(404, "Client not found");
    // Work finished in the last two weeks is news to the client; older work is not.
    const work = [...s.work, ...s.done.filter((t: any) => t.done_on >= addDays(todayISO(), -14))];
    if (!work.length) throw new HttpError(409, "There is no work in hand for this client, and nothing finished in the last two weeks");
    const to = greet((await mainContacts(db, [s.id])).get(s.id)!);
    res.json({ message: clientMessage(to.name, work, (await loadSettings(db)).org_name), phone: to.phone });
  });
  /** What a client comes for, and who may call for them. */
  router.put("/status/:id/client", async (req, res) => {
    const i = clientSchema.parse(req.body);
    const c = Number(req.params.id);
    const name = await db.tx(async (q) => {
      const r = await q.query<{ name: string }>("UPDATE clients SET updated_at = now() WHERE id = $1 RETURNING name", [c]);
      if (!r.rowCount) throw new HttpError(404, "Client not found");
      const ids = [...new Set(i.service_ids)];
      if ((await q.query("SELECT id FROM services WHERE id = ANY($1::int[])", [ids])).rows.length !== ids.length) throw new HttpError(400, "One of the services does not exist");
      await q.query("DELETE FROM client_services WHERE client_id = $1", [c]);
      if (ids.length) await q.query("INSERT INTO client_services (client_id, service_id) SELECT $1, x FROM unnest($2::int[]) x", [c, ids]);
      await q.query("DELETE FROM client_contacts WHERE client_id = $1", [c]);
      const main = i.contacts.findIndex((k) => k.is_main);
      for (const [n, k] of i.contacts.entries()) {
        const said = readTitle(k.name);
        await q.query("INSERT INTO client_contacts (client_id, name, title, relation, phone, may_be_told, is_main) VALUES ($1, $2, $3, $4, $5, $6, $7)", [c, said.name, k.title ?? said.title, k.relation, k.phone, k.may_be_told, n === main]);
      }
      return r.rows[0].name;
    });
    await files.syncClient(c);
    res.json({ ok: true, name });
  });

  /** Open work whose last date is near or gone, for the Check list on Status. */
  router.get("/office/check", async (_req, res) => {
    const today = todayISO();
    const { check_days } = await visitHours(db);
    const rows = (await db.query(`${TASKS} AND t.status <> 'done' AND t.due_on <= $1::date ORDER BY t.due_on, lower(c.name), t.id LIMIT 200`, [addDays(today, check_days)])).rows;
    res.json({ today, days: check_days, items: await withDocs(db, rows) });
  });

  // ---- Today
  router.get("/office/today", async (_req, res) => {
    const today = todayISO();
    const items = await withDocs(db, (await db.query(`${TASKS} AND t.status <> 'done' ORDER BY lower(c.name), t.due_on NULLS LAST, t.id`)).rows);
    const notes = (await db.query<any>(`${NOTES} WHERE n.done_at IS NULL ORDER BY n.due_on NULLS LAST, n.id`)).rows;
    res.json({ today, items, notes, ...(await officeCounts(db, today)) });
  });

  /** Every client by name, for choosing several at once. */
  router.get("/office/clients", async (_req, res) => { res.json({ items: (await db.query("SELECT c.id, c.name, g.name AS group_name FROM clients c LEFT JOIN client_groups g ON g.id = c.group_id WHERE NOT c.is_deleted ORDER BY lower(c.name)")).rows }); });

  // ---- Notes to staff
  router.get("/office/notes", async (req, res) => {
    const done = req.query.show === "done";
    res.json({ today: todayISO(), items: (await db.query(`${NOTES} WHERE (n.done_at IS NOT NULL) = $1 ORDER BY ${done ? "n.done_at DESC" : "n.due_on NULLS LAST, n.id"} LIMIT 300`, [done])).rows });
  });
  router.post("/office/notes", async (req, res) => { res.status(201).json(await addNote(db, noteSchema.parse(req.body), req.user!.full_name)); });
  router.put("/office/notes/:id", async (req, res) => {
    const i = noteSchema.parse(req.body);
    if (i.client_id && !(await db.query("SELECT 1 FROM clients WHERE id = $1", [i.client_id])).rowCount) throw new HttpError(400, "That client does not exist");
    const r = await db.query("UPDATE office_notes SET text = $2, client_id = $3, due_on = $4::date WHERE id = $1 AND done_at IS NULL", [Number(req.params.id), i.text, i.client_id ?? null, i.due_on ?? null]);
    if (!r.rowCount) throw new HttpError(404, "That note was not found, or it is already done");
    res.json((await db.query(`${NOTES} WHERE n.id = $1`, [Number(req.params.id)])).rows[0]);
  });
  router.post("/office/notes/:id/done", async (req, res) => {
    const { answer } = z.object({ answer: optionalText(500).default(null) }).parse(req.body ?? {});
    res.json(await closeNote(db, Number(req.params.id), answer, req.user!.full_name));
  });

  // ---- Checks
  router.get("/office/checks", async (_req, res) => { res.json({ items: await dataChecks(db) }); });
  /** This finding was looked at and is right. It comes back when a further client joins them. */
  router.post("/office/checks/ok", async (req, res) => {
    const { key } = z.object({ key: z.string().regex(/^(gstin|pan|name|phone):\d+(,\d+)+$/, "is not valid").max(500) }).parse(req.body);
    await db.query("INSERT INTO checks_ok (key, who) VALUES ($1, $2) ON CONFLICT DO NOTHING", [key, req.user!.full_name]);
    const names = (await db.query<{ name: string }>("SELECT name FROM clients WHERE id = ANY($1::int[]) ORDER BY id", [key.split(":")[1].split(",").map(Number)])).rows.map((r) => r.name).join(" and ");
    res.json({ ok: true, log_detail: names });
  });

  // ---- Regular work
  const readRegular = async (rid: number) => { const r = (await regularList(db)).find((x) => x.id === rid); if (!r) throw new HttpError(404, "That regular work was not found"); return r; };
  const save = async (i: z.infer<typeof regularSchema>, rid: number | null, userId: number) => {
    if (i.is_active && !i.client_ids.length) throw new HttpError(400, "Choose at least one client");
    const first = `${i.next_period.slice(0, 7)}-01`;
    if (i.deadline_id) {
      const d = (await allDeadlines(db)).find((x) => x.id === i.deadline_id);
      if (!d) throw new HttpError(400, "That deadline does not exist");
      if (!startsRight(d, first)) throw new HttpError(400, `${d.name}: the first period can't start in that month`);
      Object.assign(i, { every_months: d.every_months, due_day: d.due_day, due_after: d.due_after });
    }
    const saved = await db.tx(async (q) => {
      const ids = [...new Set(i.client_ids)], docs = [...new Set(i.docs)];
      if ((await q.query("SELECT id FROM clients WHERE id = ANY($1::int[]) AND NOT is_deleted", [ids])).rows.length !== ids.length) throw new HttpError(400, "One of the clients does not exist");
      if ((await q.query("SELECT id FROM doc_types WHERE id = ANY($1::int[])", [docs])).rows.length !== docs.length) throw new HttpError(400, "One of the documents does not exist");
      const v = [i.title, i.every_months, first, i.due_day, i.due_after, docs, i.no_bill, i.is_active, i.deadline_id ?? null];
      const r = rid === null ? await q.query<{ id: number }>("INSERT INTO regular_work (title, every_months, next_period, due_day, due_after, docs, no_bill, is_active, deadline_id, created_by) VALUES ($1, $2, $3::date, $4, $5, $6::int[], $7, $8, $9, $10) RETURNING id", [...v, userId])
        : await q.query<{ id: number }>("UPDATE regular_work SET title = $1, every_months = $2, next_period = $3::date, due_day = $4, due_after = $5, docs = $6::int[], no_bill = $7, is_active = $8, deadline_id = $9 WHERE id = $10 RETURNING id", [...v, rid]);
      if (!r.rows[0]) throw new HttpError(404, "That regular work was not found");
      await q.query("DELETE FROM regular_work_clients WHERE regular_id = $1", [r.rows[0].id]);
      if (ids.length) await q.query("INSERT INTO regular_work_clients (regular_id, client_id) SELECT $1, x FROM unnest($2::int[]) x", [r.rows[0].id, ids]);
      return r.rows[0].id;
    });
    const added = await runRegularWork(db);
    return { ...(await readRegular(saved)), added };
  };
  router.get("/office/regular", async (_req, res) => { res.json({ items: await regularList(db) }); });
  router.post("/office/regular", async (req, res) => { res.status(201).json(await save(regularSchema.parse(req.body), null, req.user!.id)); });
  router.put("/office/regular/:id", async (req, res) => { res.json(await save(regularSchema.parse(req.body), Number(req.params.id), req.user!.id)); });

  // ---- Deadlines
  // ?days=
  router.get("/office/deadlines", async (req, res) => { res.json(await deadlineCalendar(db, Math.min(Math.max(Number(req.query.days) || 60, 1), 400))); });
  router.post("/office/deadlines", async (req, res) => {
    const i = newDeadline.parse(req.body);
    res.status(201).json((await db.query("INSERT INTO deadlines (area, name, who, every_months, start_month, due_day, due_after, is_active, checked_on) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date) RETURNING id, name",
      [i.area, i.name, i.who, i.every_months, i.start_month, i.due_day, i.due_after, i.is_active, todayISO()])).rows[0]);
  });
  /** For a changed law. Work already made keeps its date; one period is moved with the function below. */
  router.put("/office/deadlines/:id", async (req, res) => {
    const i = z.object(deadlineFields).parse(req.body);
    const r = await db.query("UPDATE deadlines SET area = $2, name = $3, who = $4, due_day = $5, due_after = $6, is_active = $7 WHERE id = $1 RETURNING id, name", [Number(req.params.id), i.area, i.name, i.who, i.due_day, i.due_after, i.is_active]);
    if (!r.rows[0]) throw new HttpError(404, "That deadline was not found");
    res.json(r.rows[0]);
  });
  /** An extension: the date of one period, for the calendar and for every client's open work that hangs on it. Empty: the usual date again. */
  router.put("/office/deadlines/:id/date", async (req, res) => {
    const i = z.object({ period: z.iso.date(), due_on: z.iso.date().nullable(), note: optionalText(200).default(null) }).parse(req.body);
    const d = (await allDeadlines(db)).find((x) => x.id === Number(req.params.id));
    if (!d) throw new HttpError(404, "That deadline was not found");
    if (!i.period.endsWith("-01") || !startsRight(d, i.period)) throw new HttpError(400, `${d.name} has no period that starts on that day`);
    const usual = usualDate(d, i.period);
    const due = i.due_on ?? usual;
    if (due < i.period) throw new HttpError(400, "The date can't be before the period starts");
    const who = req.user!.full_name;
    const changed = await db.tx(async (q) => {
      if (due === usual) await q.query("DELETE FROM deadline_dates WHERE deadline_id = $1 AND period = $2::date", [d.id, i.period]);
      else await q.query("INSERT INTO deadline_dates (deadline_id, period, due_on, note, who) VALUES ($1, $2::date, $3::date, $4, $5) ON CONFLICT (deadline_id, period) DO UPDATE SET due_on = $3::date, note = $4, who = $5, at = now()", [d.id, i.period, due, i.note, who]);
      const { rows } = await q.query<{ id: number }>("UPDATE tasks t SET due_on = $3::date FROM regular_work r WHERE r.id = t.regular_id AND r.deadline_id = $1 AND t.period = $2::date AND t.status <> 'done' AND t.deleted_at IS NULL AND t.due_on IS DISTINCT FROM $3::date RETURNING t.id", [d.id, i.period, due]);
      for (const t of rows) await logTask(q, t.id, who, `Due date is now ${prettyDateOf(due)}${i.note ? `. ${i.note}` : ""}`);
      return rows.length;
    });
    res.json({ due_on: due, changed, log_detail: `${d.name}: ${prettyDateOf(due)}, ${changed} ${changed === 1 ? "piece" : "pieces"} of work` });
  });
  router.post("/office/deadlines/checked", async (_req, res) => { await db.query("UPDATE deadlines SET checked_on = $1::date", [todayISO()]); res.json({ checked_on: todayISO() }); });
  /** The next twelve months as a file for the phone's calendar. */
  router.get("/office/deadlines.ics", async (_req, res) => {
    const today = todayISO();
    const file = calendarFile(datesBetween(await allDeadlines(db), await movedDates(db), today, addDays(today, 365)), (await loadSettings(db)).org_name);
    res.type("text/calendar; charset=utf-8").set("Content-Disposition", 'attachment; filename="due-dates.ics"').send(file);
  });
  return router;
}
/** For the staff desk, which has no user account behind it. */
export const logDesk = (db: Db, name: string, what: string, detail: string) => logActivity(db, { id: null, full_name: `${name} (staff desk)` }, what, detail);
