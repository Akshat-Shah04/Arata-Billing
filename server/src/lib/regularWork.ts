import type { Db, Queryable } from "../db/index.js";
import { logActivity } from "./activity.js";
import { isSkipped, madeOn, movedDates, periodName, usualDate, type Rule } from "./deadlines.js";
import { fyStartOf, todayISO } from "./fy.js";
import { addMonths } from "./repeats.js";
import { logTask, setDocs } from "./workData.js";

export { periodName } from "./deadlines.js";

export interface Regular extends Rule { id: number; title: string; next_period: string; docs: number[]; no_bill: boolean; is_active: boolean; created_by: number; deadline_id: number | null }
/** With a legal deadline, the rule is read from there, so a changed law is changed in one place. */
const REGULAR = `SELECT r.id, r.title, r.next_period::text AS next_period, r.docs, r.no_bill, r.is_active, r.created_by, r.deadline_id, d.name AS deadline_name, r.every_months, COALESCE(d.due_day, r.due_day) AS due_day,
    COALESCE(d.due_after, r.due_after) AS due_after, d.start_month, d.special, d.skip FROM regular_work r LEFT JOIN deadlines d ON d.id = r.deadline_id`;
export const dueFor = usualDate;

/** Makes the work of every period that has ended, once for each client. Safe to run at any time and as often as wanted. */
export async function runRegularWork(db: Db, today = todayISO()): Promise<number> {
  let made = 0;
  const moved = await movedDates(db);
  const active = (await db.query<{ id: number }>("SELECT id FROM regular_work WHERE is_active ORDER BY id")).rows;
  for (const { id } of active) {
    for (let n = 0; n < 24; n++) {
      const more = await db.tx(async (q) => {
        // Locked and read again, so two runs at the same moment never make the same work twice.
        const r = (await q.query<Regular>(`${REGULAR} WHERE r.id = $1 FOR UPDATE OF r`, [id])).rows[0];
        if (!r?.is_active || madeOn(r, r.next_period) > today) return false;
        const due = moved.find((m) => m.deadline_id === r.deadline_id && m.period === r.next_period)?.due_on ?? usualDate(r, r.next_period);
        const label = periodName(r.next_period, r.every_months);
        const title = `${r.title}${label ? `, ${label}` : ""}`.slice(0, 200);
        const clients = isSkipped(r, r.next_period) ? [] : (await q.query<{ id: number }>("SELECT c.id FROM regular_work_clients w JOIN clients c ON c.id = w.client_id WHERE w.regular_id = $1 AND NOT c.is_deleted ORDER BY lower(c.name)", [id])).rows;
        for (const c of clients) {
          const t = (await q.query<{ id: number }>("INSERT INTO tasks (client_id, title, fy_start, due_on, no_bill, created_by, touched_on, regular_id, period) VALUES ($1, $2, $3, $4::date, $5, $6, $7::date, $8, $9::date) ON CONFLICT (regular_id, client_id, period) DO NOTHING RETURNING id",
            [c.id, title, fyStartOf(r.next_period), due, r.no_bill, r.created_by, today, id, r.next_period])).rows[0];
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
  const [rows, clients, moved] = [(await q.query<any>(`${REGULAR} ORDER BY r.is_active DESC, lower(r.title), r.id`)).rows,
    (await q.query<any>("SELECT w.regular_id, c.id, c.name FROM regular_work_clients w JOIN clients c ON c.id = w.client_id WHERE NOT c.is_deleted ORDER BY lower(c.name)")).rows, await movedDates(q)];
  return rows.map(({ special, skip, start_month, created_by, ...r }) => {
    // The next period that has a date at all.
    let p: string = r.next_period;
    while (isSkipped({ ...r, skip }, p)) p = addMonths(p, r.every_months, 1);
    return { ...r, clients: clients.filter((c) => c.regular_id === r.id).map((c) => ({ id: c.id, name: c.name })), period: periodName(p, r.every_months) || "the financial year", made_on: madeOn(r, p),
      due_on: moved.find((m) => m.deadline_id === r.deadline_id && m.period === p)?.due_on ?? usualDate({ ...r, special }, p) };
  });
}
/** At the start and every hour after it. */
export function startRegularWork(db: Db): void {
  const go = () => runRegularWork(db).then((n) => n && console.log(`regular work: ${n} added`)).catch((e) => console.error("regular work failed:", (e as Error).message));
  void go();
  setInterval(go, 60 * 60_000).unref();
}
