import crypto from "node:crypto";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "../config.js";
import type { Db } from "../db/index.js";
import { attendanceRules, hashKey } from "../lib/attendance.js";
import { HttpError } from "../lib/errors.js";
import { todayISO } from "../lib/fy.js";
import { NOTES, officePeople } from "../lib/office.js";
import { likePattern, optionalText } from "../lib/paging.js";
import type { PinCheck } from "../lib/pin.js";
import { STATUS_WORDS, TASKS, createTasks, moveTask, newTask, oneTask, progress, tickDoc, withDocs, workName, type Status } from "../lib/workData.js";
import { addNote, closeNote, logDesk, noteSchema } from "./office.js";

declare module "express-serve-static-core" {
  interface Request { desk?: { person_id: number; name: string } }
}
// Its own secret: a pass for the staff desk is worth nothing anywhere else, and an administrator's login is worth nothing here.
const SECRET = crypto.createHash("sha256").update(`staff-desk:${config.jwtSecret}`).digest("hex");
const short = (s: string) => hashKey(s).slice(0, 16);

/**
 * Mounted at /api/desk, without an account: the staff desk. On a computer the administrator has approved (X-Device), a member of
 * staff opens it with their PIN and keeps work and notes up to date under their own name. The pass (X-Desk) lasts two hours, and
 * ends at once when the PIN changes, the person leaves, the computer is removed or the desk is switched off.
 *
 * It shows clients' names and mobile numbers and their work. Never bills, fees, PAN, salaries or settings.
 */
export function deskRoutes(db: Db, checkPin: PinCheck): Router {
  const router = Router();
  const device = async (key: string) => { if (!key || !(await db.query("SELECT 1 FROM attendance_devices WHERE key_hash = $1", [hashKey(key)])).rowCount) throw new HttpError(401, "This computer is not approved. The administrator can approve it under Payroll, Attendance, Holidays and staff page."); };
  const staff = async () => (await officePeople(db)).filter((p) => p.active && p.employee_id !== null);
  router.use(async (req, _res, next) => {
    await device(req.get("x-device") ?? "");
    if (!(await attendanceRules(db)).desk_on) throw new HttpError(403, "The staff desk is switched off");
    next();
  });
  router.get("/", async (_req, res) => { res.json({ today: todayISO(), people: (await staff()).map((p) => ({ id: p.employee_id, name: p.name, has_pin: p.has_pin })) }); });
  router.post("/open", async (req, res) => {
    const i = z.object({ employee_id: z.number().int().positive().max(2_000_000_000), pin: z.string().max(10) }).parse(req.body);
    const p = (await staff()).find((x) => x.employee_id === i.employee_id);
    if (!p) throw new HttpError(404, "That name is not on the list");
    const hash = await checkPin(i.employee_id, i.pin);
    res.json({ pass: jwt.sign({ sub: String(i.employee_id), pin: short(hash), pc: short(req.get("x-device")!) }, SECRET, { expiresIn: "2h" }), name: p.name });
  });

  // From here on a pass is needed.
  router.use(async (req, _res, next) => {
    let c: jwt.JwtPayload;
    try { c = jwt.verify(req.get("x-desk") ?? "", SECRET) as jwt.JwtPayload; } catch { throw new HttpError(401, "Type your PIN again"); }
    const p = (await staff()).find((x) => x.employee_id === Number(c.sub));
    const hash = p && (await db.query<{ pin_hash: string | null }>("SELECT pin_hash FROM employees WHERE id = $1", [p.employee_id])).rows[0]?.pin_hash;
    if (!p || !hash || c.pin !== short(hash) || c.pc !== short(req.get("x-device") ?? "")) throw new HttpError(401, "Type your PIN again");
    req.desk = { person_id: p.id, name: p.name };
    next();
  });
  /** Only what staff need. Named one by one, so that a new column can never slip through. */
  const show = (t: any) => ({ id: t.id, client_id: t.client_id, client_name: t.client_name, client_phone: t.client_phone, group_name: t.group_name, title: t.title, fy_start: t.fy_start, due_on: t.due_on, status: t.status, done_on: t.done_on, notes: t.notes, person_id: t.person_id,
    doer_id: t.doer_id, doer_name: t.doer_name, next_step: t.next_step, next_on: t.next_on, ack_no: t.ack_no, docs: t.docs, docs_pending: t.docs_pending, late: t.late, stale: t.stale, days_quiet: t.days_quiet, line: t.line });

  // ?mine=true &q=
  router.get("/work", async (req, res) => {
    const text = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const rows = (await db.query(`${TASKS} AND (t.status <> 'done' OR ($1::text IS NOT NULL AND t.done_on >= $2::date - 120)) AND ($1::text IS NULL OR c.name ILIKE $1 OR g.name ILIKE $1 OR c.phone ILIKE $1 OR t.title ILIKE $1)
        AND ($3::int IS NULL OR COALESCE(t.person_id, c.person_id) = $3) ORDER BY t.status = 'done', LEAST(t.next_on, t.due_on) NULLS LAST, lower(c.name), t.id LIMIT 500`,
      [text ? likePattern(text) : null, todayISO(), req.query.mine === "true" && !text ? req.desk!.person_id : null])).rows;
    const notes = (await db.query(`${NOTES} WHERE n.done_at IS NULL ORDER BY n.due_on NULLS LAST, n.id`)).rows;
    res.json({ today: todayISO(), me: req.desk, items: (await withDocs(db, rows)).map(show), notes });
  });
  router.get("/lists", async (_req, res) => {
    res.json({ people: (await officePeople(db)).filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })), docs: (await db.query("SELECT id, name, shared FROM doc_types WHERE is_active ORDER BY shared DESC, lower(name)")).rows,
      clients: (await db.query("SELECT c.id, c.name, g.name AS group_name FROM clients c LEFT JOIN client_groups g ON g.id = c.group_id WHERE NOT c.is_deleted ORDER BY lower(c.name)")).rows });
  });
  const log = (req: any, what: string, t: any) => logDesk(db, req.desk.name, what, `${t.client_name}, ${workName(t)}${what === "Work updated" ? `, ${STATUS_WORDS[t.status as Status]}` : ""}`);
  router.post("/work", async (req, res) => {
    const i = newTask.parse(req.body);
    const user = (await db.query<{ id: number }>("SELECT MIN(id) AS id FROM users WHERE role = 'admin' AND is_active")).rows[0].id;
    const ids = await db.tx((q) => createTasks(q, i, user, req.desk!.name));
    const made = await withDocs(db, (await db.query(`${TASKS} AND t.id = ANY($1::int[]) ORDER BY t.id`, [ids])).rows);
    for (const t of made) await log(req, "Work added", t);
    res.status(201).json({ items: made.map(show) });
  });
  router.put("/work/:id/progress", async (req, res) => {
    const i = progress.parse(req.body);
    await db.tx((q) => moveTask(q, Number(req.params.id), i, req.desk!.name));
    const t = await oneTask(db, Number(req.params.id));
    await log(req, "Work updated", t);
    res.json(show(t));
  });
  router.put("/work/:id/docs/:doc", async (req, res) => {
    const { received } = z.object({ received: z.boolean() }).parse(req.body);
    await db.tx((q) => tickDoc(q, Number(req.params.id), Number(req.params.doc), received, req.desk!.name));
    const t = await oneTask(db, Number(req.params.id));
    await log(req, "Document ticked", t);
    res.json(show(t));
  });
  router.post("/notes", async (req, res) => {
    const n = await addNote(db, noteSchema.parse(req.body), req.desk!.name);
    await logDesk(db, req.desk!.name, "Note written", n.text);
    res.status(201).json(n);
  });
  router.post("/notes/:id/done", async (req, res) => {
    const { answer } = z.object({ answer: optionalText(500).default(null) }).parse(req.body ?? {});
    const n = await closeNote(db, Number(req.params.id), answer, req.desk!.name);
    await logDesk(db, req.desk!.name, "Note done", n.text);
    res.json(n);
  });
  return router;
}
