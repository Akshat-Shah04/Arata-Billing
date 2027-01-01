import type { Queryable } from "../db/index.js";
import { monthIndexOf } from "./payroll.js";

/**
 * Paid leave in a financial year: days brought in + days allowed - paid leave marked in attendance.
 * Someone who joins during the year gets the year's days for the months left, to the nearest half day.
 * What is unused goes forward up to the most allowed; leave taken beyond the allowance is not carried as a debt.
 */
export interface LeaveBalance { fy: number; quota_days: number; carry_days: number; brought_days: number; brought_typed: boolean; allowed_days: number; used_days: number; left_days: number }
const half = (n: number) => Math.round(n * 2) / 2;

export async function leaveBalance(q: Queryable, e: { id: number; joined_on: string; left_on: string | null }, fy: number): Promise<LeaveBalance | null> {
  const rows = (await q.query<{ fy_start: number; quota_days: number; carry_days: number; brought_days: number | null }>(
    "SELECT fy_start, quota_days::float8 AS quota_days, carry_days::float8 AS carry_days, brought_days::float8 AS brought_days FROM leave_years WHERE employee_id = $1 AND fy_start <= $2 ORDER BY fy_start", [e.id, fy])).rows;
  if (!rows.length) return null;
  const used = new Map((await q.query<{ fy: number; n: number }>(
    "SELECT (EXTRACT(YEAR FROM day)::int - CASE WHEN EXTRACT(MONTH FROM day) < 4 THEN 1 ELSE 0 END) AS fy, COUNT(*)::int AS n FROM attendance WHERE employee_id = $1 AND status = 'L' GROUP BY 1", [e.id])).rows.map((r) => [Number(r.fy), r.n]));
  let last: LeaveBalance | null = null;
  for (let y = rows[0].fy_start; y <= fy; y++) {
    const own = rows.find((r) => r.fy_start === y);
    const quota: number = own?.quota_days ?? last!.quota_days;
    const [start, end] = [`${y}-04-01`, `${y + 1}-03-31`];
    const months = e.joined_on <= start ? 12 : e.joined_on > end ? 0 : monthIndexOf(end) - monthIndexOf(e.joined_on) + 1;
    const allowed = half((quota * months) / 12);
    const typed = own?.brought_days ?? null;
    const brought: number = typed ?? (last ? Math.max(0, Math.min(last.left_days, last.carry_days)) : 0);
    const usedDays = used.get(y) ?? 0;
    last = { fy: y, quota_days: quota, carry_days: own?.carry_days ?? last!.carry_days, brought_days: brought, brought_typed: typed !== null, allowed_days: allowed, used_days: usedDays, left_days: brought + allowed - usedDays };
  }
  return last;
}
