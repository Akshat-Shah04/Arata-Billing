import crypto from "node:crypto";
import type { Queryable } from "../db/index.js";

/**
 * Attendance, one mark a day: P present, A absent, H half day, L paid leave. A working day without a mark is shown as "not
 * marked"; it is never taken as an absence. Marks do not change a salary unless the automatic cut is switched on.
 */
export type Mark = "P" | "A" | "H" | "L";
/** self_on: staff may mark themselves present. desk_on: staff may keep their work up to date. Both with a PIN, on approved computers. */
export interface AttendanceRules { week_off: number[]; self_on: boolean; desk_on: boolean }

export async function attendanceRules(q: Queryable): Promise<AttendanceRules> {
  const m = Object.fromEntries((await q.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('attendance_week_off', 'attendance_self', 'desk_on')")).rows.map((r) => [r.key, r.value]));
  return { week_off: (m.attendance_week_off ?? "0").split(",").filter(Boolean).map(Number), self_on: m.attendance_self === "true", desk_on: m.desk_on === "true" };
}
/** 0 = Sunday. */
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const hashKey = (key: string) => crypto.createHash("sha256").update(key).digest("hex");

export interface PersonMonth { id: number; name: string; from: string; to: string; marks: Record<string, Mark>; by_self: string[]; counts: Record<Mark, number> & { off: number; unmarked: number } }

/** Everyone employed between two dates of one month, with their marks and totals. Days after `today` are not "not marked" yet. */
export async function attendanceFor(q: Queryable, first: string, last: string, today: string) {
  const [rules, people, marks, holidays] = [
    await attendanceRules(q),
    (await q.query<{ id: number; name: string; from: string; to: string }>(
      `SELECT e.id, e.name, GREATEST(e.joined_on, $1::date)::text AS from, LEAST(COALESCE(e.left_on, $2::date), $2::date)::text AS to
       FROM employees e WHERE e.joined_on <= $2::date AND (e.left_on IS NULL OR e.left_on >= $1::date) ORDER BY lower(e.name), e.id`, [first, last])).rows,
    (await q.query<{ employee_id: number; day: string; status: Mark; by_self: boolean }>("SELECT employee_id, day::text AS day, status, by_self FROM attendance WHERE day BETWEEN $1::date AND $2::date ORDER BY day", [first, last])).rows,
    (await q.query<{ day: string; name: string }>("SELECT day::text AS day, name FROM holidays WHERE day BETWEEN $1::date AND $2::date ORDER BY day", [first, last])).rows,
  ];
  const closed = new Set(holidays.map((h) => h.day));
  const days = Array.from({ length: Number(last.slice(8)) - Number(first.slice(8)) + 1 }, (_x, i) => `${first.slice(0, 8)}${String(Number(first.slice(8)) + i).padStart(2, "0")}`);
  const off = (d: string) => closed.has(d) || rules.week_off.includes(weekday(d));
  const employees: PersonMonth[] = people.map((p) => {
    const own = marks.filter((m) => m.employee_id === p.id);
    const by = Object.fromEntries(own.map((m) => [m.day, m.status])) as Record<string, Mark>;
    const counts = { P: 0, A: 0, H: 0, L: 0, off: 0, unmarked: 0 };
    for (const d of days) {
      if (d < p.from || d > p.to) continue;
      if (by[d]) counts[by[d]]++;
      else if (off(d)) counts.off++;
      else if (d <= today) counts.unmarked++;
    }
    return { ...p, marks: by, by_self: own.filter((m) => m.by_self).map((m) => m.day), counts };
  });
  return { days, holidays, week_off: rules.week_off, self_on: rules.self_on, employees, off };
}
