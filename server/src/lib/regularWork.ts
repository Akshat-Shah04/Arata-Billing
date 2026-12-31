import type { Db, Queryable } from "../db/index.js";
import { logActivity } from "./activity.js";
import { fyStartOf, todayISO } from "./fy.js";
import { addMonths } from "./repeats.js";
import { logTask, setDocs } from "./workData.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export interface Regular { id: number; title: string; every_months: number; next_period: string; due_day: number; due_after: number; docs: number[]; no_bill: boolean; is_active: boolean; created_by: number }

/** "December 2026", "October to December 2026", or nothing for a whole financial year, which is written as its own column. */
export function periodName(from: string, months: number): string {
  const name = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
  if (months === 1) return name(from);
  if (months === 12 && from.slice(5, 7) === "04") return "";
  const last = addMonths(from, months - 1, 1);
  return `${from.slice(0, 4) === last.slice(0, 4) ? MONTHS[Number(from.slice(5, 7)) - 1] : name(from)} to ${name(last)}`;
}
export const dueFor = (r: Pick<Regular, "every_months" | "due_day" | "due_after">, period: string) => addMonths(period, r.every_months - 1 + r.due_after, r.due_day);

/** Makes the work of every period that has ended, once for each client. Safe to run at any time and as often as wanted. */
export async function runRegularWork(db: Db, today = todayISO()): Promise<number> {
  let made = 0;
  const due = (await db.query<{ id: number }>("SELECT id FROM regular_work WHERE is_active AND (next_period + make_interval(months => every_months))::date <= $1::date ORDER BY id", [today])).rows;
  for (const { id } of due) {
    for (let n = 0; n < 24; n++) {
      const more = await db.tx(async (q) => {
        // Locked and read again, so two runs at the same moment never make the same work twice.
        const r = (await q.query<Regular>("SELECT id, title, every_months, next_period::text AS next_period, due_day, due_after, docs, no_bill, is_active, created_by FROM regular_work WHERE id = $1 FOR UPDATE", [id])).rows[0];
        if (!r?.is_active || addMonths(r.next_period, r.every_months, 1) > today) return false;
        const label = periodName(r.next_period, r.every_months);
        const title = `${r.title}${label ? `, ${label}` : ""}`.slice(0, 200);
        const clients = (await q.query<{ id: number }>("SELECT c.id FROM regular_work_clients w JOIN clients c ON c.id = w.client_id WHERE w.regular_id = $1 AND NOT c.is_deleted ORDER BY lower(c.name)", [id])).rows;
        for (const c of clients) {
          const t = (await q.query<{ id: number }>("INSERT INTO tasks (client_id, title, fy_start, due_on, no_bill, created_by, touched_on, regular_id, period) VALUES ($1, $2, $3, $4::date, $5, $6, $7::date, $8, $9::date) ON CONFLICT (regular_id, client_id, period) DO NOTHING RETURNING id",
            [c.id, title, fyStartOf(r.next_period), dueFor(r, r.next_period), r.no_bill, r.created_by, today, id, r.next_period])).rows[0];
          if (!t) continue;
          await setDocs(q, t.id, r.docs);
          await logTask(q, t.id, "The software", "Added by itself, regular work");
          made++;
        }
        await q.query("UPDATE regular_work SET next_period = $2::date WHERE id = $1", [id, addMonths(r.next_period, r.every_months, 1)]);
        if (clients.length) await logActivity(q, null, "Regular work added by itself", `${title}, ${clients.length} ${clients.length === 1 ? "client" : "clients"}`);
        return true;
      });
      if (!more) break;
    }
  }
  return made;
}
export async function regularList(q: Queryable) {
  const { rows } = await q.query<any>(`SELECT r.id, r.title, r.every_months, r.next_period::text AS next_period, r.due_day, r.due_after, r.docs, r.no_bill, r.is_active,
      (SELECT COALESCE(json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY lower(c.name)), '[]'::json) FROM regular_work_clients w JOIN clients c ON c.id = w.client_id WHERE w.regular_id = r.id AND NOT c.is_deleted) AS clients
    FROM regular_work r ORDER BY r.is_active DESC, lower(r.title), r.id`);
  return rows.map((r) => ({ ...r, period: periodName(r.next_period, r.every_months) || "the financial year", made_on: addMonths(r.next_period, r.every_months, 1), due_on: dueFor(r, r.next_period) }));
}
/** At the start and every hour after it. */
export function startRegularWork(db: Db): void {
  const go = () => runRegularWork(db).then((n) => n && console.log(`regular work: ${n} added`)).catch((e) => console.error("regular work failed:", (e as Error).message));
  void go();
  setInterval(go, 60 * 60_000).unref();
}
