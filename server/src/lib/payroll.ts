import type { Queryable } from "../db/index.js";
import { fyStartOf } from "./fy.js";
import { annualTaxNewRegime } from "./tax.js";

/**
 * Working out a month's salaries. All amounts are whole paise; pay and deductions are rounded to the rupee.
 *
 *   paid days  = days employed in the month; absences are taken off only when that is switched on (it is off at first)
 *   each part  = full-month amount x paid days / days in the month
 *   gross      = basic + HRA + other allowances + bonus or overtime - salary cut typed in
 *   net        = gross - profession tax - TDS - advance taken back - other deductions
 *
 * Until a month is finalised it is worked out afresh each time from the employees, attendance, advances and what was
 * typed in. Finalising stores the result, and it then never changes unless the month is reopened.
 */

const rupee = (paise: number) => Math.round(paise / 100) * 100;
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12" -> "2026-12-01" */
export const monthStart = (month: string) => `${month}-01`;
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
export const monthEnd = (month: string) => `${month}-${pad(daysInMonth(month))}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12" -> "December 2026" */
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const monthIndexOf = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

export interface PayLine {
  id: number | null;
  employee_id: number;
  employee_name: string;
  designation: string | null;
  pan: string | null;
  days_in_month: number;
  paid_days: number;
  /** Days marked absent (a half day counts as half). They reduce paid_days only when that setting is on. */
  unpaid_days: number;
  leave_days: number;
  basic_paise: number;
  hra_paise: number;
  other_paise: number;
  bonus_paise: number;
  /** Salary cut by hand (e.g. for absence). It reduces the gross, so tax is worked out on what was earned. */
  cut_paise: number;
  gross_paise: number;
  pt_paise: number;
  tds_paise: number;
  recovery_paise: number;
  deduction_paise: number;
  net_paise: number;
  note: string | null;
  paid_on: string | null;
  paid_method: string | null;
  paid_reference: string | null;
  // Only while the month is a draft:
  /** True when the TDS or the advance recovery was typed in instead of worked out. */
  tds_typed?: boolean;
  recovery_typed?: boolean;
  advance_due_paise?: number;
  /** What stops this month from being finalised, in words. */
  problem?: string | null;
}

export interface Payroll {
  month: string;
  label: string;
  status: "draft" | "final";
  finalised_at: string | null;
  finalised_by_name: string | null;
  lines: PayLine[];
  totals: Record<"basic_paise" | "hra_paise" | "other_paise" | "bonus_paise" | "cut_paise" | "gross_paise" | "pt_paise" | "tds_paise" | "recovery_paise" | "deduction_paise" | "net_paise" | "paid_paise", number>;
}

export async function profTax(q: Queryable): Promise<{ above_paise: number; amount_paise: number }> {
  const m = Object.fromEntries((await q.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('pt_above_paise', 'pt_amount_paise')")).rows.map((r) => [r.key, Number(r.value)]));
  return { above_paise: m.pt_above_paise ?? 12_000_00, amount_paise: m.pt_amount_paise ?? 200_00 };
}

/** Whether absences marked in attendance reduce the salary by themselves. Off unless switched on. */
export async function cutsAbsence(q: Queryable): Promise<boolean> {
  return (await q.query<{ value: string }>("SELECT value FROM settings WHERE key = 'payroll_cut_absence'")).rows[0]?.value === "true";
}

export interface Advance { id: number; given_on: string; amount_paise: number; recovery_paise: number; method: string; reference: string | null; notes: string | null; due_paise: number }

/**
 * An employee's advances with what is still to be taken back on each. What finalised months have taken back is set
 * against the oldest advance first. `upTo`: only advances given on or before this date.
 */
export async function advancesOf(q: Queryable, employeeId: number, upTo = "9999-12-31"): Promise<Advance[]> {
  const { rows } = await q.query<Omit<Advance, "due_paise">>(
    `SELECT id, given_on::text AS given_on, amount_paise, recovery_paise, method, reference, notes FROM salary_advances
     WHERE employee_id = $1 AND voided_at IS NULL AND given_on <= $2::date ORDER BY given_on, id`,
    [employeeId, upTo],
  );
  let taken = (await q.query<{ n: number }>("SELECT COALESCE(SUM(recovery_paise), 0)::bigint AS n FROM payroll_lines WHERE employee_id = $1", [employeeId])).rows[0].n;
  return rows.map((a) => {
    const back = Math.min(taken, a.amount_paise);
    taken -= back;
    return { ...a, due_paise: a.amount_paise - back };
  });
}

const sum = (lines: PayLine[], k: keyof PayLine) => lines.reduce((t, l) => t + (l[k] as number), 0);

function wrap(month: string, lines: PayLine[], run: { finalised_at: string; finalised_by_name: string } | null): Payroll {
  const keys = ["basic_paise", "hra_paise", "other_paise", "bonus_paise", "cut_paise", "gross_paise", "pt_paise", "tds_paise", "recovery_paise", "deduction_paise", "net_paise"] as const;
  return {
    month, label: monthLabel(month), status: run ? "final" : "draft", finalised_at: run?.finalised_at ?? null, finalised_by_name: run?.finalised_by_name ?? null, lines,
    totals: { ...(Object.fromEntries(keys.map((k) => [k, sum(lines, k)])) as any), paid_paise: lines.filter((l) => l.paid_on).reduce((t, l) => t + l.net_paise, 0) },
  };
}

export const LINE_COLUMNS = `l.id, l.employee_id, l.employee_name, l.designation, l.pan, l.days_in_month, l.paid_days, l.unpaid_days, l.leave_days, l.basic_paise, l.hra_paise,
  l.other_paise, l.bonus_paise, l.cut_paise, l.gross_paise, l.pt_paise, l.tds_paise, l.recovery_paise, l.deduction_paise, l.net_paise, l.note, l.paid_on::text AS paid_on, l.paid_method, l.paid_reference`;

/** A month's payroll: the stored copy when finalised, otherwise worked out now. */
export async function getPayroll(q: Queryable, month: string): Promise<Payroll> {
  const first = monthStart(month);
  const run = (await q.query<any>("SELECT r.finalised_at, u.full_name AS finalised_by_name FROM payroll_runs r JOIN users u ON u.id = r.finalised_by WHERE r.month = $1", [first])).rows[0];
  if (run) {
    const { rows } = await q.query<PayLine>(`SELECT ${LINE_COLUMNS} FROM payroll_lines l WHERE l.month = $1 ORDER BY lower(l.employee_name), l.employee_id`, [first]);
    return wrap(month, rows, run);
  }

  const last = monthEnd(month);
  const fy = fyStartOf(first);
  const pt = await profTax(q);
  const cutAbsence = await cutsAbsence(q);
  const employees = (
    await q.query<any>(
      `SELECT e.id, e.name, e.designation, e.pan, e.joined_on::text AS joined_on, e.left_on::text AS left_on, e.tax_regime,
              s.basic_paise, s.hra_paise, s.other_paise,
              i.bonus_paise AS bonus, i.cut_paise AS cut, i.deduction_paise AS deduction, i.tds_paise AS typed_tds, i.recovery_paise AS typed_recovery, i.note,
              COALESCE((SELECT SUM(l.gross_paise) FROM payroll_lines l WHERE l.employee_id = e.id AND l.month >= $3::date AND l.month < $1::date), 0)::bigint AS fy_gross,
              COALESCE((SELECT SUM(l.tds_paise) FROM payroll_lines l WHERE l.employee_id = e.id AND l.month >= $3::date AND l.month < $1::date), 0)::bigint AS fy_tds
       FROM employees e
       LEFT JOIN LATERAL (SELECT * FROM salary_structures x WHERE x.employee_id = e.id AND x.effective_month <= $1::date ORDER BY x.effective_month DESC LIMIT 1) s ON TRUE
       LEFT JOIN payroll_inputs i ON i.employee_id = e.id AND i.month = $1::date
       WHERE e.joined_on <= $2::date AND (e.left_on IS NULL OR e.left_on >= $1::date)
       ORDER BY lower(e.name), e.id`,
      [first, last, `${fy}-04-01`],
    )
  ).rows;

  const lines: PayLine[] = [];
  for (const e of employees) {
    const from = e.joined_on > first ? e.joined_on : first;
    const to = e.left_on && e.left_on < last ? e.left_on : last;
    const total = daysInMonth(month);
    const employed = Number(to.slice(8, 10)) - Number(from.slice(8, 10)) + 1;
    const marks = (await q.query<{ status: string; n: number }>("SELECT status, COUNT(*)::int AS n FROM attendance WHERE employee_id = $1 AND day BETWEEN $2::date AND $3::date GROUP BY status", [e.id, from, to])).rows;
    const mark = (s: string) => marks.find((m) => m.status === s)?.n ?? 0;
    const absent = mark("A") + mark("H") * 0.5;
    const paidDays = employed - (cutAbsence ? absent : 0);

    const full = (e.basic_paise ?? 0) + (e.hra_paise ?? 0) + (e.other_paise ?? 0);
    const earned = (p: number | null) => rupee(((p ?? 0) * paidDays) / total);
    const basic = earned(e.basic_paise), hra = earned(e.hra_paise), other = earned(e.other_paise);
    const bonus = e.bonus ?? 0;
    const cut = e.cut ?? 0;
    const gross = basic + hra + other + bonus - cut;
    const ptax = gross > pt.above_paise ? pt.amount_paise : 0;
    const deduction = e.deduction ?? 0;

    // TDS: the tax on the whole year's expected salary, less what was deducted so far, spread over the months left.
    const yearEnd = `${fy + 1}-03-31`;
    const lastPaid = e.left_on && e.left_on < yearEnd ? e.left_on : yearEnd;
    const monthsAfter = Math.max(0, monthIndexOf(lastPaid) - monthIndexOf(first));
    const expected = e.fy_gross + gross + full * monthsAfter;
    const yearTax = e.tax_regime === "new" ? annualTaxNewRegime(fy, expected) : null;
    const typedTds = e.typed_tds !== null && e.typed_tds !== undefined;
    let problem: string | null = null;
    let tds = 0;
    if (typedTds) tds = e.typed_tds;
    else if (yearTax !== null) tds = Math.max(0, rupee((yearTax - e.fy_tds) / (monthsAfter + 1)));
    // Below the lowest exemption limit there is no tax under either regime, so nothing needs typing.
    else if (expected > 2_50_000_00) {
      problem = e.tax_regime === "old"
        ? "Type the TDS for this month (old tax regime)"
        : `Type the TDS for this month (tax can't be worked out for FY ${fy}-${String(fy + 1).slice(2)} at this salary)`;
    }

    const advances = await advancesOf(q, e.id, last);
    const advanceDue = advances.reduce((t, a) => t + a.due_paise, 0);
    const typedRecovery = e.typed_recovery !== null && e.typed_recovery !== undefined;
    const room = gross - ptax - tds - deduction;
    const recovery = typedRecovery
      ? e.typed_recovery
      : Math.max(0, Math.min(room, advances.reduce((t, a) => t + Math.min(a.due_paise, a.recovery_paise), 0)));
    const net = gross - ptax - tds - recovery - deduction;

    if (e.basic_paise === null || e.basic_paise === undefined) problem = "No salary is set for this month";
    else if (gross < 0) problem = "The salary cut is more than the salary";
    else if (recovery > advanceDue) problem = "The advance taken back is more than what is due";
    else if (net < 0) problem = "The deductions are more than the salary";

    lines.push({
      id: null, employee_id: e.id, employee_name: e.name, designation: e.designation, pan: e.pan, days_in_month: total, paid_days: paidDays, unpaid_days: absent, leave_days: mark("L"),
      basic_paise: basic, hra_paise: hra, other_paise: other, bonus_paise: bonus, cut_paise: cut, gross_paise: gross, pt_paise: ptax, tds_paise: tds, recovery_paise: recovery, deduction_paise: deduction, net_paise: net,
      note: e.note ?? null, paid_on: null, paid_method: null, paid_reference: null, tds_typed: typedTds, recovery_typed: typedRecovery, advance_due_paise: advanceDue, problem,
    });
  }
  return wrap(month, lines, null);
}
