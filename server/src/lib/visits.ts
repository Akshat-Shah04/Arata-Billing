import { z } from "zod";
import type { Queryable } from "../db/index.js";
import { assertClientUsable } from "./billInput.js";
import { FORMAL_SQL } from "./clientName.js";
import { HttpError } from "./errors.js";
import { addDays, prettyDateOf, todayISO } from "./fy.js";
import { mainContacts, greet } from "./greet.js";
import { optionalText } from "./paging.js";

/**
 * Clients who come in without an appointment. What is short is done at once; longer work is kept for the same hours every day,
 * so the work already promised to others is not pushed aside, and nobody is sent away.
 */
export const WANTS = { give: "Gave papers", ask: "Asked how the work stands", pay: "Came to pay", sign: "Came to sign", talk: "Wants to talk", new: "Brought new work" } as const;
export type Want = keyof typeof WANTS;
export const newVisit = z.object({
  client_id: z.number().int().positive(), want: z.enum(Object.keys(WANTS) as [Want, ...Want[]]), task_id: z.number().int().positive().nullish(),
  plan: z.enum(["now", "later"]), for_on: z.iso.date().nullish(), kept: optionalText(300).default(null), note: optionalText(500).default(null),
});
export const changeVisit = newVisit.pick({ plan: true, for_on: true, kept: true, note: true });
export interface VisitHours { from: number; till: number; check_days: number }

export async function visitHours(q: Queryable): Promise<VisitHours> {
  const m = Object.fromEntries((await q.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('visit_from', 'visit_till', 'check_days')")).rows.map((r) => [r.key, Number(r.value)]));
  return { from: m.visit_from ?? 16, till: m.visit_till ?? 18, check_days: m.check_days ?? 15 };
}
const clock = (h: number) => `${h % 12 || 12}${h < 12 ? " am" : " pm"}`;
export const hoursText = (h: VisitHours) => ((h.from < 12) === (h.till < 12) ? `${h.from % 12 || 12} to ${clock(h.till)}` : `${clock(h.from)} to ${clock(h.till)}`);

export const VISITS = `SELECT v.id, v.client_id, c.name AS client_name, (${FORMAL_SQL}) AS client_title, c.phone AS client_phone, v.came_at, v.came_on::text AS came_on, v.want, v.task_id, t.title AS task_title, v.plan,
    v.for_on::text AS for_on, v.kept, v.note, v.made_by, v.done_at, v.done_by
  FROM visits v JOIN clients c ON c.id = v.client_id LEFT JOIN tasks t ON t.id = v.task_id AND t.deleted_at IS NULL`;
const words = (v: any) => ({ ...v, want_text: WANTS[v.want as Want] });

/** Who is waiting, who is expected, and who has been served today. */
export async function visitsOn(q: Queryable, today = todayISO()) {
  const open = (await q.query<any>(`${VISITS} WHERE v.done_at IS NULL ORDER BY v.plan = 'later', v.for_on, v.came_at, v.id LIMIT 300`)).rows.map(words);
  const done = (await q.query<any>(`${VISITS} WHERE v.done_at IS NOT NULL AND v.came_on <= $1::date AND (v.done_at AT TIME ZONE current_setting('TIMEZONE'))::date >= $1::date ORDER BY v.done_at DESC LIMIT 100`, [today])).rows.map(words);
  const hours = await visitHours(q);
  return {
    today, hours, hours_text: hoursText(hours),
    waiting: open.filter((v) => v.plan === "now"), today_later: open.filter((v) => v.plan === "later" && v.for_on <= today), coming: open.filter((v) => v.plan === "later" && v.for_on > today), done,
  };
}
export async function oneVisit(q: Queryable, id: number) {
  const v = (await q.query<any>(`${VISITS} WHERE v.id = $1`, [id])).rows[0];
  if (!v) throw new HttpError(404, "That visit was not found");
  return words(v);
}

function dayFor(plan: "now" | "later", on: string | null | undefined, today: string): string {
  if (plan === "now") return today;
  const d = on ?? today;
  if (d < today) throw new HttpError(400, "Choose today or a later day");
  if (d > addDays(today, 90)) throw new HttpError(400, "Choose a day within three months");
  return d;
}
export async function addVisit(q: Queryable, i: z.infer<typeof newVisit>, by: string, today = todayISO()) {
  await assertClientUsable(q, i.client_id);
  if (i.task_id && !(await q.query("SELECT 1 FROM tasks WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL", [i.task_id, i.client_id])).rowCount) throw new HttpError(400, "That work belongs to another client");
  const r = await q.query<{ id: number }>("INSERT INTO visits (client_id, came_on, want, task_id, plan, for_on, kept, note, made_by) VALUES ($1, $2::date, $3, $4, $5, $6::date, $7, $8, $9) RETURNING id",
    [i.client_id, today, i.want, i.task_id ?? null, i.plan, dayFor(i.plan, i.for_on, today), i.kept, i.note, by]);
  return oneVisit(q, r.rows[0].id);
}
export async function replan(q: Queryable, id: number, i: z.infer<typeof changeVisit>, today = todayISO()) {
  const r = await q.query("UPDATE visits SET plan = $2, for_on = $3::date, kept = $4, note = $5 WHERE id = $1 AND done_at IS NULL", [id, i.plan, dayFor(i.plan, i.for_on, today), i.kept, i.note]);
  if (!r.rowCount) throw new HttpError(404, "That visit was not found, or it is already done");
  return oneVisit(q, id);
}
export async function closeVisit(q: Queryable, id: number, done: boolean, by: string) {
  const r = done ? await q.query("UPDATE visits SET done_at = now(), done_by = $2 WHERE id = $1 AND done_at IS NULL", [id, by]) : await q.query("UPDATE visits SET done_at = NULL, done_by = NULL WHERE id = $1 AND done_at IS NOT NULL", [id]);
  if (!r.rowCount) throw new HttpError(409, done ? "This visit is already done" : "This visit is still open");
  return oneVisit(q, id);
}

/** What the client is told when the work is kept for later: when, and which papers are with us. */
export async function visitMessage(q: Queryable, id: number, firm: string) {
  const v = await oneVisit(q, id);
  const to = greet((await mainContacts(q, [v.client_id])).get(v.client_id)!);
  const h = hoursText(await visitHours(q));
  const when = v.for_on <= todayISO() ? `today, ${h}` : `${prettyDateOf(v.for_on)}, ${h}`;
  const lines = [`Namaste ${to.name}.`, `${v.task_title ? `Your work, ${v.task_title}, is` : "Your work is"} with us. We have kept ${when} for it, so you need not wait in the office.`];
  if (v.kept) lines.push(`Papers with us: ${v.kept}.`);
  return { message: [...lines, "We will tell you when it is done.", firm].filter(Boolean).join("\n"), phone: to.phone };
}
