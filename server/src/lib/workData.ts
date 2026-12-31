import { z } from "zod";
import type { Queryable } from "../db/index.js";
import { assertClientUsable } from "./billInput.js";
import { HttpError } from "./errors.js";
import { fyLabel, prettyDateOf, todayISO } from "./fy.js";
import { optionalText } from "./paging.js";
import { daysBetween } from "./reminders.js";

/** Work in hand: its states, how it is read, and every change to it. Used by the Work page, the status check and the staff desk. */
export const STATUSES = ["todo", "client", "doing", "dept", "done"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_WORDS: Record<Status, string> = { todo: "Not started", client: "Waiting for client", doing: "In progress", dept: "Waiting for department", done: "Done" };
/** Open work that nobody has touched for this many days is shown in red: what it says may no longer be true. */
export const STALE_DAYS = 7;

export const taskFields = {
  title: z.string().trim().min(1, "Write what the work is").max(200), fy_start: z.number().int().min(1990).max(2200).nullish(), due_on: z.iso.date().nullish(),
  notes: optionalText(1000), no_bill: z.boolean().default(false), docs: z.array(z.number().int().positive()).max(60).default([]),
  /** Who does it. Empty: whoever handles the client. Left out: not changed. */
  person_id: z.number().int().positive().nullish(),
};
export const newTask = z.object({ ...taskFields, client_ids: z.array(z.number().int().positive()).min(1, "Choose at least one client").max(500) });
/** Progress on a piece of work. What is left out stays as it is. */
export const progress = z.object({
  status: z.enum(STATUSES).optional(), next_step: optionalText(200).optional(), next_on: z.iso.date().nullable().optional(), ack_no: optionalText(100).optional(),
  person_id: z.number().int().positive().nullable().optional(), note: optionalText(500).optional(),
});
export type Progress = z.infer<typeof progress>;

/** Documents of the tasks, with whether each has come. A shared one counts for every task of the client. */
const DOCS = `SELECT td.task_id, d.id, d.name, d.shared, (CASE WHEN d.shared THEN cd.received_on ELSE td.received_on END)::text AS received_on,
    CASE WHEN d.shared THEN NULL ELSE (SELECT t2.title || COALESCE(' FY ' || t2.fy_start || '-' || lpad(((t2.fy_start + 1) % 100)::text, 2, '0'), '') FROM task_docs x JOIN tasks t2 ON t2.id = x.task_id
      WHERE t2.client_id = t.client_id AND x.doc_type_id = d.id AND x.task_id <> td.task_id AND x.received_on IS NOT NULL AND t2.deleted_at IS NULL ORDER BY x.received_on DESC LIMIT 1) END AS also_on
  FROM task_docs td JOIN tasks t ON t.id = td.task_id JOIN doc_types d ON d.id = td.doc_type_id
  LEFT JOIN client_docs cd ON cd.client_id = t.client_id AND cd.doc_type_id = d.id`;
/** A bill that was cancelled does not count, so the work goes back to waiting for a bill. */
export const TASKS = `SELECT t.id, t.client_id, c.name AS client_name, c.phone AS client_phone, c.email AS client_email, g.name AS group_name, t.title, t.fy_start, t.due_on::text AS due_on, t.status, t.done_on::text AS done_on, t.no_bill, t.notes,
    t.asked_on::text AS asked_on, t.person_id, COALESCE(t.person_id, c.person_id) AS doer_id, COALESCE(pe.name, pp.name) AS doer_name, t.next_step, t.next_on::text AS next_on, t.ack_no, t.touched_on::text AS touched_on, t.checked_on::text AS checked_on, t.regular_id,
    b.id AS bill_id, b.bill_no
  FROM tasks t JOIN clients c ON c.id = t.client_id LEFT JOIN client_groups g ON g.id = c.group_id LEFT JOIN bills b ON b.id = t.bill_id AND b.status = 'active'
  LEFT JOIN office_people pp ON pp.id = COALESCE(t.person_id, c.person_id) LEFT JOIN employees pe ON pe.id = pp.employee_id WHERE t.deleted_at IS NULL`;

export const workName = (t: { title: string; fy_start: number | null }) => `${t.title}${t.fy_start ? ` (FY ${fyLabel(t.fy_start)})` : ""}`;

/** The state of a piece of work as a sentence that can be read out on the phone. */
export function workLine(t: any, today = todayISO()): string {
  if (t.status === "done") return `Done${t.done_on ? ` on ${prettyDateOf(t.done_on)}` : ""}.${t.ack_no ? ` Acknowledgement no. ${t.ack_no}.` : ""}`;
  const pending = t.docs.filter((d: any) => !d.received_on).map((d: any) => d.name);
  const next = t.next_step ? ` Next: ${t.next_step}${t.next_on ? `, ${prettyDateOf(t.next_on)}` : ""}.` : t.next_on ? ` Next on ${prettyDateOf(t.next_on)}.` : "";
  return `${STATUS_WORDS[t.status as Status]}.${pending.length ? ` Still to come: ${pending.join(", ")}.` : ""}${next}${t.due_on ? ` ${t.due_on < today ? "Was due" : "Due"} ${prettyDateOf(t.due_on)}.` : ""}`;
}

export async function withDocs(q: Queryable, tasks: any[]): Promise<any[]> {
  const today = todayISO();
  const docs = tasks.length ? (await q.query<any>(`${DOCS} WHERE td.task_id = ANY($1::int[]) ORDER BY d.shared DESC, lower(d.name)`, [tasks.map((t) => t.id)])).rows : [];
  const by = new Map<number, any[]>();
  for (const { task_id, ...d } of docs) by.set(task_id, [...(by.get(task_id) ?? []), d]);
  return tasks.map((t) => {
    const list = by.get(t.id) ?? [];
    const open = t.status !== "done";
    const full = { ...t, docs: list, docs_pending: list.filter((d) => !d.received_on).length, late: open && t.due_on !== null && t.due_on < today, to_bill: !open && !t.no_bill && t.bill_id === null,
      days_quiet: open ? Math.max(0, daysBetween(t.touched_on, today)) : 0 };
    return { ...full, stale: full.days_quiet >= STALE_DAYS, line: workLine(full, today) };
  });
}
export async function oneTask(q: Queryable, id: number) {
  const t = (await withDocs(q, (await q.query(`${TASKS} AND t.id = $1`, [id])).rows))[0];
  if (!t) throw new HttpError(404, "That work was not found");
  return t;
}

export const logTask = (q: Queryable, id: number, who: string, what: string) => q.query("INSERT INTO task_log (task_id, who, what) VALUES ($1, $2, $3)", [id, who, what.slice(0, 700)]);

export async function assertPerson(q: Queryable, id: number | null | undefined) {
  if (id != null && !(await q.query("SELECT 1 FROM office_people WHERE id = $1", [id])).rowCount) throw new HttpError(400, "That person is not on the office list");
}

export async function setDocs(q: Queryable, taskId: number, docs: number[]) {
  const ids = [...new Set(docs)];
  const known = (await q.query<{ id: number }>("SELECT id FROM doc_types WHERE id = ANY($1::int[])", [ids])).rows.length;
  if (known !== ids.length) throw new HttpError(400, "One of the documents does not exist");
  // Documents that stay on the list keep the day they were received.
  await q.query("DELETE FROM task_docs WHERE task_id = $1 AND NOT (doc_type_id = ANY($2::int[]))", [taskId, ids]);
  if (ids.length) await q.query("INSERT INTO task_docs (task_id, doc_type_id) SELECT $1, x FROM unnest($2::int[]) x ON CONFLICT DO NOTHING", [taskId, ids]);
}

/** The same work for one client or several. */
export async function createTasks(q: Queryable, i: z.infer<typeof newTask>, userId: number, who: string): Promise<number[]> {
  await assertPerson(q, i.person_id);
  const made: number[] = [];
  for (const c of [...new Set(i.client_ids)]) {
    await assertClientUsable(q, c);
    const id = (await q.query<{ id: number }>("INSERT INTO tasks (client_id, title, fy_start, due_on, notes, no_bill, created_by, person_id, touched_on) VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9::date) RETURNING id",
      [c, i.title, i.fy_start ?? null, i.due_on ?? null, i.notes, i.no_bill, userId, i.person_id ?? null, todayISO()])).rows[0].id;
    await setDocs(q, id, i.docs);
    await logTask(q, id, who, "Added");
    made.push(id);
  }
  return made;
}

/** Moves work on. Every change is kept in the work's own history with the name of who made it. */
export async function moveTask(q: Queryable, id: number, i: Progress, who: string): Promise<void> {
  const old = (await q.query<any>("SELECT status, next_step, next_on::text AS next_on, ack_no, person_id, done_on::text AS done_on FROM tasks WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [id])).rows[0];
  if (!old) throw new HttpError(404, "That work was not found");
  await assertPerson(q, i.person_id);
  const status: Status = i.status ?? old.status;
  const done = status === "done";
  // Finished work has no next step; opening it again forgets the day it was finished and the check of its proof.
  const now = { status, next_step: done ? null : i.next_step === undefined ? old.next_step : i.next_step, next_on: done ? null : i.next_on === undefined ? old.next_on : i.next_on,
    ack_no: i.ack_no === undefined ? old.ack_no : i.ack_no, person_id: i.person_id === undefined ? old.person_id : i.person_id, done_on: done ? (old.done_on ?? todayISO()) : null };
  await q.query("UPDATE tasks SET status = $2, next_step = $3, next_on = $4::date, ack_no = $5, person_id = $6, done_on = $7::date, touched_on = $8::date, checked_on = CASE WHEN $2 = 'done' THEN checked_on END WHERE id = $1",
    [id, now.status, now.next_step, now.next_on, now.ack_no, now.person_id, now.done_on, todayISO()]);
  const words: string[] = [];
  if (now.status !== old.status) words.push(`${STATUS_WORDS[old.status as Status]} → ${STATUS_WORDS[now.status]}`);
  if (!done && (now.next_step !== old.next_step || now.next_on !== old.next_on)) words.push(now.next_step || now.next_on ? `Next: ${[now.next_step, now.next_on && prettyDateOf(now.next_on)].filter(Boolean).join(", ")}` : "Next step removed");
  if (now.ack_no !== old.ack_no) words.push(now.ack_no ? `Acknowledgement no. ${now.ack_no}` : "Acknowledgement no. removed");
  if (now.person_id !== old.person_id) {
    const name = now.person_id ? (await q.query<{ name: string }>("SELECT COALESCE(e.name, p.name) AS name FROM office_people p LEFT JOIN employees e ON e.id = p.employee_id WHERE p.id = $1", [now.person_id])).rows[0].name : null;
    words.push(name ? `Given to ${name}` : "Back to whoever handles the client");
  }
  if (i.note) words.push(i.note);
  await logTask(q, id, who, words.join(". ") || "Looked at, nothing has changed");
}

/** Ticks a document. A shared one is ticked for the client, so it shows on all their work. */
export async function tickDoc(q: Queryable, id: number, doc: number, received: boolean, who: string): Promise<void> {
  const t = (await q.query<any>("SELECT t.client_id, d.shared, d.name FROM task_docs td JOIN tasks t ON t.id = td.task_id JOIN doc_types d ON d.id = td.doc_type_id WHERE td.task_id = $1 AND td.doc_type_id = $2 AND t.deleted_at IS NULL", [id, doc])).rows[0];
  if (!t) throw new HttpError(404, "That document is not on this work's list");
  const on = received ? todayISO() : null;
  if (!t.shared) await q.query("UPDATE task_docs SET received_on = $3::date WHERE task_id = $1 AND doc_type_id = $2", [id, doc, on]);
  else if (on) await q.query("INSERT INTO client_docs (client_id, doc_type_id, received_on) VALUES ($1, $2, $3::date) ON CONFLICT DO NOTHING", [t.client_id, doc, on]);
  else await q.query("DELETE FROM client_docs WHERE client_id = $1 AND doc_type_id = $2", [t.client_id, doc]);
  await q.query("UPDATE tasks SET touched_on = $2::date WHERE id = $1", [id, todayISO()]);
  await logTask(q, id, who, `${t.name} ${received ? "received" : "not received after all"}`);
  if (!received) return;
  // Nothing is left to wait for: work that said "Waiting for client" would now be telling the client something untrue.
  const ready = (await q.query<{ id: number }>(
    `SELECT t.id FROM tasks t WHERE t.client_id = $1 AND t.status = 'client' AND t.deleted_at IS NULL AND (t.id = $2 OR $3) AND EXISTS (SELECT 1 FROM task_docs x WHERE x.task_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM task_docs x JOIN doc_types d ON d.id = x.doc_type_id LEFT JOIN client_docs cd ON cd.client_id = t.client_id AND cd.doc_type_id = d.id
                       WHERE x.task_id = t.id AND CASE WHEN d.shared THEN cd.received_on IS NULL ELSE x.received_on IS NULL END)`, [t.client_id, id, t.shared])).rows;
  for (const r of ready) await moveTask(q, r.id, { status: "doing", next_step: null, next_on: null, note: "All documents have come" }, who);
}
