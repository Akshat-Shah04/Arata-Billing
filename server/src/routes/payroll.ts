import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type Response } from "express";
import { z } from "zod";
import type { Db, Queryable } from "../db/index.js";
import { esc } from "../lib/documentHtml.js";
import { renderPayslipPdf } from "../lib/documentPdf.js";
import { HttpError } from "../lib/errors.js";
import { PAYMENT_METHODS, money, prettyDate, safeFileName } from "../lib/format.js";
import { addDays, fyLabel, fyStartOf, todayISO } from "../lib/fy.js";
import type { Mailer } from "../lib/mailer.js";
import { optionalMobile } from "../lib/mobile.js";
import { optionalText } from "../lib/paging.js";
import { LINE_COLUMNS, advancesOf, cutsAbsence, getPayroll, monthEnd, monthLabel, monthStart, profTax, type PayLine } from "../lib/payroll.js";
import { attendanceFor, attendanceRules, hashKey, setWeekOff, weekOffs } from "../lib/attendance.js";
import { attendanceXlsx } from "../lib/attendanceXlsx.js";
import { leaveBalance } from "../lib/leave.js";
import { seal } from "../lib/vault.js";
import { payrollXlsx } from "../lib/payrollXlsx.js";
import { PARTNER_TDS, partnerRemunerationLimit, partnerTds } from "../lib/tax.js";
import { signed } from "../lib/signature.js";
import { loadLogo, loadSettings } from "./settings.js";

const MAX = 100_000_000_00; // ten crore rupees: a typing slip, not a salary
const amount = z.number().int().min(0).max(MAX);
const positive = z.number().int().min(1, "must be more than zero").max(MAX);
const day = z.iso.date();
const monthField = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month");
const pan = optionalText(10)
  .transform((v) => v?.toUpperCase() ?? null)
  .refine((v) => v === null || /^[A-Z]{5}\d{4}[A-Z]$/.test(v), "must be like ABCDE1234F");
const email = optionalText(150).refine((v) => v === null || /^\S+@\S+\.\S+$/.test(v), "is not valid, for example name@example.com");
const paidSchema = z.object({ paid_on: day, method: z.enum(PAYMENT_METHODS), reference: optionalText(100) });

const employeeSchema = z.object({
  name: z.string().trim().min(1).max(150),
  employee_code: optionalText(30),
  designation: optionalText(100),
  /** Father's, mother's or spouse's name, for the wage slip. */
  parent_name: optionalText(150),
  /** The provident fund number, where there is one. */
  uan: optionalText(12).refine((v) => v === null || /^\d{12}$/.test(v), "has 12 digits"),
  mobile: optionalMobile(),
  email,
  pan,
  joined_on: day,
  left_on: day.nullish().transform((v) => v ?? null),
  tax_regime: z.enum(["new", "old"]),
  /** The password of an emailed payslip, as DDMMYYYY. */
  born_on: day.nullish().transform((v) => v || null).refine((v) => v === null || (v >= "1920-01-01" && v < todayISO()), "is not a date of birth"),
  bank_account_number: optionalText(30),
  bank_ifsc: optionalText(15).transform((v) => v?.toUpperCase() ?? null),
  upi_id: optionalText(100),
  /** This person's own weekly off (0 = Sunday), or null for the office's. Left out: as it is. */
  week_off: z.array(z.number().int().min(0).max(6)).max(6, "must leave at least one working day").nullish(),
  /** The day a changed weekly off starts. Left out: today. Earlier days keep what they had. */
  week_off_from: day.nullish(),
});
const salarySchema = z.object({ month: monthField, basic_paise: positive, hra_paise: amount, other_paise: amount });
const advanceSchema = z.object({
  employee_id: z.number().int().positive(), given_on: day, amount_paise: positive, recovery_paise: positive,
  method: z.enum(PAYMENT_METHODS), reference: optionalText(100), notes: optionalText(300),
});
const attendanceSchema = z.object({ employee_id: z.number().int().positive(), day, status: z.enum(["P", "A", "H", "L"]).nullable() });
const inputSchema = z.object({
  bonus_paise: amount, cut_paise: amount.default(0), deduction_paise: amount, tds_paise: amount.nullable(), recovery_paise: amount.nullable(), note: optionalText(200),
});
const partnerSchema = z.object({
  name: z.string().trim().min(1).max(150), pan: pan.refine((v) => v !== null, "is required"), email, is_working: z.boolean(), is_active: z.boolean().default(true),
});
const entrySchema = z.object({
  partner_id: z.number().int().positive(), entry_date: day, kind: z.enum(["remuneration", "bonus", "commission", "interest"]), amount_paise: positive,
  narration: optionalText(200),
  /** The year's total is likely to go over the limit, so tax is deducted from the first entry. */
  expect_over_limit: z.boolean().default(true),
});
const reasonSchema = z.object({ reason: z.string().trim().min(1, "is required").max(200) });

function sendFile(res: Response, data: Buffer, filename: string, type: string, inline = false) {
  res
    .set("Content-Type", type)
    .set("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${filename.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`)
    .set("Content-Length", String(data.length))
    .send(data);
}

const readFy = (v: unknown): number => {
  if (v === undefined || v === "") return fyStartOf(todayISO());
  const n = Number(v);
  if (!Number.isInteger(n) || n < 2000 || n > 2100) throw new HttpError(400, "fy must be a year, for example 2026");
  return n;
};

const isFinal = async (q: Queryable, month: string) => (await q.query("SELECT 1 FROM payroll_runs WHERE month = $1", [monthStart(month)])).rowCount > 0;
async function assertOpen(q: Queryable, month: string) {
  if (await isFinal(q, month)) throw new HttpError(409, `${monthLabel(month)} is finalised. Reopen it to make changes.`);
}
const log = (q: Queryable, userId: number, summary: string) => q.query("INSERT INTO payroll_events (summary, created_by) VALUES ($1, $2)", [summary, userId]);

/** Partners with their entries and totals for a financial year. */
export async function partnersFor(q: Queryable, fy: number) {
  const partners = (await q.query<any>("SELECT id, name, pan, email, is_working, is_active FROM partners ORDER BY id")).rows;
  const entries = (
    await q.query<any>(
      `SELECT e.id, e.partner_id, p.name AS partner_name, p.pan, e.entry_date::text AS entry_date, e.kind, e.amount_paise, e.tds_paise, e.narration, e.paid_on::text AS paid_on,
              e.paid_method, e.paid_reference, e.voided_at, e.void_reason
       FROM partner_entries e JOIN partners p ON p.id = e.partner_id
       WHERE e.entry_date BETWEEN $1::date AND $2::date ORDER BY e.entry_date, e.id`,
      [`${fy}-04-01`, `${fy + 1}-03-31`],
    )
  ).rows;
  const live = entries.filter((e) => !e.voided_at);
  const total = (xs: any[], k: string) => xs.reduce((t, x) => t + x[k], 0);
  return {
    fy, label: fyLabel(fy), entries,
    partners: partners.map((p) => {
      const own = live.filter((e) => e.partner_id === p.id);
      return { ...p, credited_paise: total(own, "amount_paise"), interest_paise: total(own.filter((e) => e.kind === "interest"), "amount_paise"), tds_paise: total(own, "tds_paise") };
    }),
    totals: { credited_paise: total(live, "amount_paise"), interest_paise: total(live.filter((e) => e.kind === "interest"), "amount_paise"), tds_paise: total(live, "tds_paise") },
  };
}

/**
 * Mounted at /api/payroll for administrators, when payroll is switched on for this copy.
 *   employees, employees/:id/salary, advances      who is paid, how much, and advances given
 *   attendance, holidays                           present, absent, half day or paid leave each day; a day with no mark is a normal paid day
 *   leave                                          paid leave allowed, used and left
 *   months/:month                                  a month's payroll: draft, inputs, finalise, reopen, payments
 *   lines/:id/payslip.pdf, lines/:id/email         payslips
 *   partners, partner-entries                      partners' remuneration and interest, with TDS
 *   register.xlsx?fy=                              the year's salary register, partners and tax totals in Excel
 */
export function payrollRoutes(db: Db, mailer: Mailer): Router {
  const router = Router();

  /* ---- Employees ---------------------------------------------------- */
  const EMPLOYEE = `e.id, e.name, e.employee_code, e.designation, e.mobile, e.email, e.pan, e.joined_on::text AS joined_on, e.left_on::text AS left_on, e.tax_regime, e.born_on::text AS born_on,
    e.bank_account_number, e.bank_ifsc, e.upi_id, e.parent_name, e.uan`;

  async function employee(id: number) {
    const e = (await db.query<any>(`SELECT ${EMPLOYEE} FROM employees e WHERE e.id = $1`, [id])).rows[0];
    if (!e) throw new HttpError(404, "Employee not found");
    const salaries = (await db.query("SELECT id, to_char(effective_month, 'YYYY-MM') AS month, basic_paise, hra_paise, other_paise FROM salary_structures WHERE employee_id = $1 ORDER BY effective_month DESC", [id])).rows;
    return { ...e, week_off: (await weekOffs(db)).own(id, todayISO() < e.joined_on ? e.joined_on : todayISO()), salaries, advances: await advancesOf(db, id) };
  }

  router.get("/employees", async (_req, res) => {
    const ids = (await db.query<{ id: number }>("SELECT id FROM employees ORDER BY (left_on IS NOT NULL AND left_on < CURRENT_DATE), lower(name), id")).rows;
    const items = [];
    for (const { id } of ids) items.push(await employee(id));
    res.json({ items });
  });

  // A finalised month must stay inside the employee's dates, or its figures would no longer make sense.
  async function assertDatesFit(id: number, joined: string, left: string | null) {
    if (left && left < joined) throw new HttpError(400, "The leaving date is before the joining date");
    const r = (await db.query<{ a: string | null; b: string | null }>("SELECT to_char(MIN(month), 'YYYY-MM') AS a, to_char(MAX(month), 'YYYY-MM') AS b FROM payroll_lines WHERE employee_id = $1", [id])).rows[0];
    if (r.a && joined > monthEnd(r.a)) throw new HttpError(409, `${monthLabel(r.a)} is already finalised for this employee, so the joining date can't be after it`);
    if (r.b && left && left < monthStart(r.b)) throw new HttpError(409, `${monthLabel(r.b)} is already finalised for this employee, so the leaving date can't be before it`);
  }

  router.post("/employees", async (req, res) => {
    const e = employeeSchema.parse(req.body);
    if (e.left_on && e.left_on < e.joined_on) throw new HttpError(400, "The leaving date is before the joining date");
    const salary = salarySchema.omit({ month: true }).parse(req.body?.salary);
    const id = await db.tx(async (q) => {
      const { rows } = await q.query<{ id: number }>(
        `INSERT INTO employees (name, employee_code, designation, mobile, email, pan, joined_on, left_on, tax_regime, bank_account_number, bank_ifsc, upi_id, born_on, parent_name, uan)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, $15) RETURNING id`,
        [e.name, e.employee_code, e.designation, e.mobile, e.email, seal(e.pan), e.joined_on, e.left_on, e.tax_regime, seal(e.bank_account_number), e.bank_ifsc, e.upi_id, e.born_on, e.parent_name, seal(e.uan)],
      );
      await q.query("INSERT INTO salary_structures (employee_id, effective_month, basic_paise, hra_paise, other_paise) VALUES ($1, $2, $3, $4, $5)",
        [rows[0].id, monthStart(e.joined_on.slice(0, 7)), salary.basic_paise, salary.hra_paise, salary.other_paise]);
      if (e.week_off) await setWeekOff(q, rows[0].id, e.joined_on, e.week_off);
      await log(q, req.user!.id, `${e.name} added`);
      return rows[0].id;
    });
    res.status(201).json(await employee(id));
  });

  router.put("/employees/:id", async (req, res) => {
    const id = Number(req.params.id);
    const e = employeeSchema.parse(req.body);
    const old = await employee(id);
    await assertDatesFit(id, e.joined_on, e.left_on);
    const offs = (x: number[] | null | undefined) => (x ? [...new Set(x)].sort().join() : null);
    const from = [e.week_off_from ?? todayISO(), e.joined_on].sort()[1];
    const newOff = e.week_off !== undefined && offs(e.week_off) !== offs(old.week_off);
    if (newOff) await assertOpen(db, from.slice(0, 7));
    await db.tx(async (q) => {
      await q.query(
        `UPDATE employees SET name = $2, employee_code = $3, designation = $4, mobile = $5, email = $6, pan = $7, joined_on = $8, left_on = $9, tax_regime = $10,
                bank_account_number = $11, bank_ifsc = $12, upi_id = $13, born_on = $14::date, parent_name = $15, uan = $16 WHERE id = $1`,
        [id, e.name, e.employee_code, e.designation, e.mobile, e.email, seal(e.pan), e.joined_on, e.left_on, e.tax_regime, seal(e.bank_account_number), e.bank_ifsc, e.upi_id, e.born_on, e.parent_name, seal(e.uan)],
      );
      if (newOff) await setWeekOff(q, id, from, e.week_off ?? null);
      await log(q, req.user!.id, `${e.name}'s details changed`);
    });
    res.json(await employee(id));
  });

  // A new salary from a month onwards (or a correction, when that month already has one).
  router.post("/employees/:id/salary", async (req, res) => {
    const id = Number(req.params.id);
    const s = salarySchema.parse(req.body);
    const e = await employee(id);
    const last = (await db.query<{ m: string | null }>("SELECT to_char(MAX(month), 'YYYY-MM') AS m FROM payroll_lines WHERE employee_id = $1", [id])).rows[0].m;
    if (last && s.month <= last) throw new HttpError(409, `${monthLabel(last)} is already finalised. Choose a later month, or reopen it first.`);
    await db.tx(async (q) => {
      await q.query(
        `INSERT INTO salary_structures (employee_id, effective_month, basic_paise, hra_paise, other_paise) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (employee_id, effective_month) DO UPDATE SET basic_paise = EXCLUDED.basic_paise, hra_paise = EXCLUDED.hra_paise, other_paise = EXCLUDED.other_paise`,
        [id, monthStart(s.month), s.basic_paise, s.hra_paise, s.other_paise],
      );
      await log(q, req.user!.id, `${e.name}'s salary set to ${money(s.basic_paise + s.hra_paise + s.other_paise)} from ${monthLabel(s.month)}`);
    });
    res.json(await employee(id));
  });

  /* ---- Advances ----------------------------------------------------- */
  router.post("/advances", async (req, res) => {
    const a = advanceSchema.parse(req.body);
    const e = await employee(a.employee_id);
    if (a.recovery_paise > a.amount_paise) throw new HttpError(400, "The monthly recovery is more than the advance");
    await assertOpen(db, a.given_on.slice(0, 7));
    await db.tx(async (q) => {
      await q.query(
        "INSERT INTO salary_advances (employee_id, given_on, amount_paise, recovery_paise, method, reference, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [a.employee_id, a.given_on, a.amount_paise, a.recovery_paise, a.method, a.reference, a.notes, req.user!.id],
      );
      await log(q, req.user!.id, `Advance of ${money(a.amount_paise)} given to ${e.name} on ${prettyDate(a.given_on)}`);
    });
    res.status(201).json(await employee(a.employee_id));
  });

  router.post("/advances/:id/void", async (req, res) => {
    const id = Number(req.params.id);
    const a = (await db.query<{ employee_id: number }>("SELECT employee_id FROM salary_advances WHERE id = $1 AND voided_at IS NULL", [id])).rows[0];
    if (!a) throw new HttpError(404, "Advance not found");
    const found = (await advancesOf(db, a.employee_id)).find((x) => x.id === id)!;
    if (found.due_paise !== found.amount_paise) throw new HttpError(409, "Part of this advance has already been taken back from salary, so it can't be removed");
    await db.tx(async (q) => {
      await q.query("UPDATE salary_advances SET voided_at = now() WHERE id = $1", [id]);
      await log(q, req.user!.id, `Advance of ${money(found.amount_paise)} dated ${prettyDate(found.given_on)} removed`);
    });
    res.json(await employee(a.employee_id));
  });

  /* ---- Attendance ---------------------------------------------------- */
  const monthOf = (month: string) => attendanceFor(db, monthStart(month), monthEnd(month), todayISO());
  router.get("/attendance", async (req, res) => {
    const month = monthField.parse(req.query.month);
    const { off: _off, ...a } = await monthOf(month);
    res.json({ month, label: monthLabel(month), last: monthEnd(month), locked: await isFinal(db, month), ...a });
  });
  router.get("/attendance.xlsx", async (req, res) => {
    const month = monthField.parse(req.query.month);
    const org = await loadSettings(db);
    sendFile(res, await attendanceXlsx(org.org_name, month, await monthOf(month)), `Attendance ${monthLabel(month)}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });
  /** Marks everyone present on the working days of a range that have no mark yet. Offs, holidays and existing marks are left alone. */
  router.post("/attendance/fill", async (req, res) => {
    const i = z.object({ from: day, to: day }).parse(req.body);
    if (i.from > i.to || i.from.slice(0, 7) !== i.to.slice(0, 7)) throw new HttpError(400, "Choose dates in one month");
    if (i.to > todayISO()) throw new HttpError(400, "A day that has not come yet can't be marked as present");
    const marked = await db.tx(async (q) => {
      await assertOpen(q, i.from.slice(0, 7));
      const a = await attendanceFor(q, i.from, i.to, todayISO());
      let n = 0;
      for (const e of a.employees) for (const d of a.days) {
        // A single day chosen by hand is filled even on a holiday: the office was open.
        if (d < e.from || d > e.to || e.marks[d] || (i.from !== i.to && a.off(e.id, d))) continue;
        n += (await q.query("INSERT INTO attendance (employee_id, day, status) VALUES ($1, $2::date, 'P') ON CONFLICT DO NOTHING", [e.id, d])).rowCount;
      }
      return n;
    });
    res.json({ marked, log_detail: `${marked} marks, ${prettyDate(i.from)}${i.to > i.from ? ` to ${prettyDate(i.to)}` : ""}` });
  });

  router.put("/attendance", async (req, res) => {
    const a = attendanceSchema.parse(req.body);
    await assertOpen(db, a.day.slice(0, 7));
    const e = await employee(a.employee_id);
    if (a.day < e.joined_on || (e.left_on && a.day > e.left_on)) throw new HttpError(400, `${e.name} was not employed on ${prettyDate(a.day)}`);
    if (a.status === "P" && a.day > todayISO()) throw new HttpError(400, "A day that has not come yet can't be marked as present");
    if (a.status === null) await db.query("DELETE FROM attendance WHERE employee_id = $1 AND day = $2", [a.employee_id, a.day]);
    else await db.query("INSERT INTO attendance (employee_id, day, status) VALUES ($1, $2, $3) ON CONFLICT (employee_id, day) DO UPDATE SET status = EXCLUDED.status, by_self = FALSE", [a.employee_id, a.day, a.status]);
    res.json({ ok: true, name: e.name, log_detail: `${prettyDate(a.day)}: ${a.status === null ? "mark removed" : { P: "present", A: "absent", H: "half day", L: "paid leave" }[a.status]}` });
  });

  /** One mark for several people and days: a long leave by its first and last day. Weekly offs and holidays inside it are left alone. */
  router.put("/attendance/range", async (req, res) => {
    const i = z.object({ employee_ids: z.array(z.number().int().positive()).min(1, "Choose at least one employee").max(500), from: day, to: day, status: z.enum(["P", "A", "H", "L"]).nullable(), offs_too: z.boolean().default(false) }).parse(req.body);
    if (i.from > i.to) throw new HttpError(400, "The last day is before the first day");
    if (i.to > addDays(i.from, 200)) throw new HttpError(400, "Choose at most 200 days at a time");
    if (i.status === "P" && i.to > todayISO()) throw new HttpError(400, "A day that has not come yet can't be marked as present");
    const marked = await db.tx(async (q) => {
      let n = 0;
      for (let m = i.from.slice(0, 7); m <= i.to.slice(0, 7); m = addDays(monthEnd(m), 1).slice(0, 7)) {
        await assertOpen(q, m);
        const a = await attendanceFor(q, i.from > monthStart(m) ? i.from : monthStart(m), i.to < monthEnd(m) ? i.to : monthEnd(m), todayISO());
        for (const e of a.employees.filter((x) => i.employee_ids.includes(x.id))) for (const d of a.days) {
          if (d < e.from || d > e.to) continue;
          if (i.status === null) n += (await q.query("DELETE FROM attendance WHERE employee_id = $1 AND day = $2::date", [e.id, d])).rowCount;
          else if (i.from === i.to || i.offs_too || !a.off(e.id, d)) n += (await q.query("INSERT INTO attendance (employee_id, day, status) VALUES ($1, $2::date, $3) ON CONFLICT (employee_id, day) DO UPDATE SET status = EXCLUDED.status, by_self = FALSE", [e.id, d, i.status])).rowCount;
        }
      }
      return n;
    });
    const word = i.status === null ? "marks removed" : { P: "present", A: "absent", H: "half day", L: "paid leave" }[i.status];
    res.json({ marked, log_detail: `${i.employee_ids.length} ${i.employee_ids.length === 1 ? "person" : "people"}, ${prettyDate(i.from)}${i.to > i.from ? ` to ${prettyDate(i.to)}` : ""}: ${word}` });
  });

  // Weekly offs, holidays, and the page where staff mark themselves.
  const rules = async () => ({
    ...(await attendanceRules(db)),
    holidays: (await db.query("SELECT day::text AS day, name FROM holidays ORDER BY day DESC LIMIT 200")).rows,
    devices: (await db.query("SELECT id, name, created_at FROM attendance_devices ORDER BY id")).rows,
    people: (await db.query("SELECT id, name, pin_hash IS NOT NULL AS has_pin FROM employees WHERE left_on IS NULL OR left_on >= $1::date ORDER BY lower(name), id", [todayISO()])).rows,
  });
  router.get("/attendance/rules", async (_req, res) => { res.json(await rules()); });
  router.put("/attendance/rules", async (req, res) => {
    const i = z.object({ week_off: z.array(z.number().int().min(0).max(6)).max(6, "At least one day of the week must be a working day"), self_on: z.boolean(), desk_on: z.boolean().optional() }).parse(req.body);
    await db.tx(async (q) => {
      // From today on. The days before keep the weekly off they had.
      if ([...new Set(i.week_off)].sort().join() !== [...(await attendanceRules(q)).week_off].sort().join()) await setWeekOff(q, null, todayISO(), i.week_off);
      for (const [k, v] of [["attendance_week_off", [...new Set(i.week_off)].sort().join(",")], ["attendance_self", String(i.self_on)], ...(i.desk_on === undefined ? [] : [["desk_on", String(i.desk_on)]])]) await q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [k, v]);
    });
    res.json(await rules());
  });
  router.post("/holidays", async (req, res) => {
    const i = z.object({ day, name: z.string().trim().min(1, "is required").max(80) }).parse(req.body);
    await db.query("INSERT INTO holidays (day, name) VALUES ($1::date, $2) ON CONFLICT (day) DO UPDATE SET name = EXCLUDED.name", [i.day, i.name]);
    res.status(201).json({ ...(await rules()), log_detail: `${i.name}, ${prettyDate(i.day)}` });
  });
  router.delete("/holidays/:day", async (req, res) => {
    const d = day.parse(req.params.day);
    const r = await db.query("DELETE FROM holidays WHERE day = $1::date", [d]);
    if (!r.rowCount) throw new HttpError(404, "Holiday not found");
    res.json({ ...(await rules()), log_detail: prettyDate(d) });
  });
  /** { pin: "2580" }, or null to take it away. Only a hash is kept, so a forgotten PIN is replaced, not looked up. */
  router.put("/attendance/pin/:employeeId", async (req, res) => {
    const { pin } = z.object({ pin: z.string().regex(/^\d{4,6}$/, "must be 4 to 6 digits").nullable() }).parse(req.body);
    if (pin && (/^(\d)\1+$/.test(pin) || "0123456789 9876543210".includes(pin))) throw new HttpError(400, "That PIN is too easy to guess");
    const e = await employee(Number(req.params.employeeId));
    await db.query("UPDATE employees SET pin_hash = $2 WHERE id = $1", [e.id, pin ? await bcrypt.hash(pin, 10) : null]);
    res.json({ ...(await rules()), log_detail: e.name });
  });
  /** Approves the computer the administrator is sitting at. Its key is given once and stays in that browser. */
  router.post("/attendance/devices", async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1, "is required").max(80) }).parse(req.body);
    const key = crypto.randomBytes(32).toString("base64url");
    await db.query("INSERT INTO attendance_devices (name, key_hash) VALUES ($1, $2)", [name, hashKey(key)]);
    res.status(201).json({ ...(await rules()), key, log_detail: name });
  });
  router.delete("/attendance/devices/:id", async (req, res) => {
    const r = await db.query<{ name: string }>("DELETE FROM attendance_devices WHERE id = $1 RETURNING name", [Number(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, "Computer not found");
    res.json({ ...(await rules()), log_detail: r.rows[0].name });
  });

  /* ---- Paid leave: what is allowed, used and left ------------------------- */
  const leaveFor = async (fy: number) => {
    const people = (await db.query<any>("SELECT id, name, joined_on::text AS joined_on, left_on::text AS left_on FROM employees WHERE joined_on <= $2::date AND (left_on IS NULL OR left_on >= $1::date) ORDER BY lower(name), id", [`${fy}-04-01`, `${fy + 1}-03-31`])).rows;
    const items = [];
    for (const e of people) items.push({ employee_id: e.id, name: e.name, joined_on: e.joined_on, balance: await leaveBalance(db, e, fy) });
    return { fy, label: fyLabel(fy), items };
  };
  router.get("/leave", async (req, res) => { res.json(await leaveFor(readFy(req.query.fy))); });
  router.put("/leave/:employeeId", async (req, res) => {
    const days = z.number().min(0).max(366).refine((n) => Number.isInteger(n * 2), "must be in whole or half days");
    const i = z.object({ fy: z.number().int().min(2000).max(2100), quota_days: days, carry_days: days.default(0), brought_days: days.nullable().default(null) }).parse(req.body);
    const e = await employee(Number(req.params.employeeId));
    await db.query("INSERT INTO leave_years (employee_id, fy_start, quota_days, carry_days, brought_days) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (employee_id, fy_start) DO UPDATE SET quota_days = EXCLUDED.quota_days, carry_days = EXCLUDED.carry_days, brought_days = EXCLUDED.brought_days", [e.id, i.fy, i.quota_days, i.carry_days, i.brought_days]);
    await log(db, req.user!.id, `${e.name}: ${i.quota_days} days of paid leave a year from FY ${fyLabel(i.fy)}`);
    res.json(await leaveFor(i.fy));
  });

  /* ---- A month's payroll ---------------------------------------------- */
  router.get("/months/:month", async (req, res) => {
    res.json(await getPayroll(db, monthField.parse(req.params.month)));
  });

  router.put("/months/:month/lines/:employeeId", async (req, res) => {
    const month = monthField.parse(req.params.month);
    const i = inputSchema.parse(req.body);
    await assertOpen(db, month);
    await employee(Number(req.params.employeeId));
    await db.query(
      `INSERT INTO payroll_inputs (month, employee_id, bonus_paise, deduction_paise, tds_paise, recovery_paise, note, cut_paise) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (month, employee_id) DO UPDATE SET bonus_paise = EXCLUDED.bonus_paise, deduction_paise = EXCLUDED.deduction_paise, tds_paise = EXCLUDED.tds_paise,
         recovery_paise = EXCLUDED.recovery_paise, note = EXCLUDED.note, cut_paise = EXCLUDED.cut_paise`,
      [monthStart(month), Number(req.params.employeeId), i.bonus_paise, i.deduction_paise, i.tds_paise, i.recovery_paise, i.note, i.cut_paise],
    );
    res.json(await getPayroll(db, month));
  });

  // The same bonus for several people at once. It takes the place of any bonus already typed for that month.
  router.post("/months/:month/bonus", async (req, res) => {
    const month = monthField.parse(req.params.month);
    const i = z.object({
      employee_ids: z.array(z.number().int().positive()).min(1, "Choose at least one employee").max(500),
      how: z.enum(["fixed", "month", "year_basic"]), amount_paise: amount.default(0), percent: z.number().min(0).max(1000).default(0), note: optionalText(200),
    }).parse(req.body);
    await db.tx(async (q) => {
      await assertOpen(q, month);
      const p = await getPayroll(q, month);
      for (const id of new Set(i.employee_ids)) {
        const l = p.lines.find((x) => x.employee_id === id);
        if (!l) throw new HttpError(400, `One of the employees was not employed in ${p.label}`);
        const s = (await q.query<{ basic: number; full: number }>("SELECT basic_paise AS basic, (basic_paise + hra_paise + other_paise)::bigint AS full FROM salary_structures WHERE employee_id = $1 AND effective_month <= $2::date ORDER BY effective_month DESC LIMIT 1", [id, monthStart(month)])).rows[0];
        if (!s && i.how !== "fixed") throw new HttpError(409, `${l.employee_name}: no salary is set for this month`);
        const bonus = i.how === "fixed" ? i.amount_paise : Math.round(((i.how === "month" ? s.full : s.basic * 12) * i.percent) / 100 / 100) * 100;
        if (bonus > MAX) throw new HttpError(400, "The bonus is too large");
        await q.query(`INSERT INTO payroll_inputs (month, employee_id, bonus_paise, deduction_paise, note) VALUES ($1, $2, $3, 0, $4)
          ON CONFLICT (month, employee_id) DO UPDATE SET bonus_paise = EXCLUDED.bonus_paise, note = COALESCE(EXCLUDED.note, payroll_inputs.note)`, [monthStart(month), id, bonus, i.note]);
        await log(q, req.user!.id, `Bonus of ${money(bonus)} for ${l.employee_name} in ${p.label}`);
      }
    });
    res.json(await getPayroll(db, month));
  });

  router.post("/months/:month/finalise", async (req, res) => {
    const month = monthField.parse(req.params.month);
    if (month > todayISO().slice(0, 7)) throw new HttpError(409, `${monthLabel(month)} has not started yet`);
    await db.tx(async (q) => {
      await assertOpen(q, month);
      // Months are finalised in order, because tax and advances carry forward from one to the next.
      const later = (await q.query<{ m: string | null }>("SELECT to_char(MAX(month), 'YYYY-MM') AS m FROM payroll_runs WHERE month > $1", [monthStart(month)])).rows[0].m;
      if (later) throw new HttpError(409, `${monthLabel(later)} is already finalised. Months have to be finalised in order.`);
      const p = await getPayroll(q, month);
      if (!p.lines.length) throw new HttpError(409, `No one was employed in ${p.label}`);
      const bad = p.lines.find((l) => l.problem);
      if (bad) throw new HttpError(409, `${bad.employee_name}: ${bad.problem}`);
      await q.query("INSERT INTO payroll_runs (month, finalised_by) VALUES ($1, $2)", [monthStart(month), req.user!.id]);
      for (const l of p.lines) {
        // What the payslip prints about the person is kept with it, so it reads the same years later.
        const own = (await q.query<any>("SELECT e.employee_code, e.joined_on::text AS joined_on, e.bank_account_number, e.parent_name, e.uan, s.basic_paise, s.hra_paise, s.other_paise FROM employees e LEFT JOIN LATERAL (SELECT * FROM salary_structures x WHERE x.employee_id = e.id AND x.effective_month <= $2::date ORDER BY x.effective_month DESC LIMIT 1) s ON TRUE WHERE e.id = $1", [l.employee_id, monthStart(month)])).rows[0];
        await q.query(
          `INSERT INTO payroll_lines (month, employee_id, employee_name, designation, pan, days_in_month, paid_days, unpaid_days, leave_days, basic_paise, hra_paise, other_paise,
             bonus_paise, gross_paise, pt_paise, tds_paise, recovery_paise, deduction_paise, net_paise, note, cut_paise, employee_code, joined_on, bank_last4, kept, parent_name, uan, rate_basic_paise, rate_hra_paise, rate_other_paise)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::date, $24, TRUE, $25, $26, $27, $28, $29)`,
          [monthStart(month), l.employee_id, l.employee_name, l.designation, seal(l.pan), l.days_in_month, l.paid_days, l.unpaid_days, l.leave_days, l.basic_paise, l.hra_paise, l.other_paise,
            l.bonus_paise, l.gross_paise, l.pt_paise, l.tds_paise, l.recovery_paise, l.deduction_paise, l.net_paise, l.note, l.cut_paise, own.employee_code, own.joined_on, own.bank_account_number?.slice(-4) ?? null, own.parent_name, seal(own.uan), own.basic_paise, own.hra_paise, own.other_paise],
        );
      }
      await log(q, req.user!.id, `${p.label} finalised: ${p.lines.length} ${p.lines.length === 1 ? "employee" : "employees"}, net ${money(p.totals.net_paise)}`);
    });
    res.json(await getPayroll(db, month));
  });

  router.post("/months/:month/reopen", async (req, res) => {
    const month = monthField.parse(req.params.month);
    await db.tx(async (q) => {
      if (!(await isFinal(q, month))) throw new HttpError(409, `${monthLabel(month)} is not finalised`);
      if ((await q.query("SELECT 1 FROM payroll_runs WHERE month > $1", [monthStart(month)])).rowCount) throw new HttpError(409, "A later month is finalised. Reopen that one first.");
      if ((await q.query("SELECT 1 FROM payroll_lines WHERE month = $1 AND paid_on IS NOT NULL", [monthStart(month)])).rowCount)
        throw new HttpError(409, "Some salaries of this month are marked as paid. Undo those first.");
      await q.query("DELETE FROM payroll_lines WHERE month = $1", [monthStart(month)]);
      await q.query("DELETE FROM payroll_runs WHERE month = $1", [monthStart(month)]);
      await log(q, req.user!.id, `${monthLabel(month)} reopened`);
    });
    res.json(await getPayroll(db, month));
  });

  /* ---- Paying and payslips -------------------------------------------- */
  async function line(id: number): Promise<PayLine & { month: string; email: string | null; employee_code: string | null; bank_last4: string | null; joined_on: string; born_on: string | null; parent_name: string | null; uan: string | null; rate_basic_paise: number | null; rate_hra_paise: number | null; rate_other_paise: number | null; issued_on: string | null }> {
    const l = (
      await db.query<any>(
        `SELECT ${LINE_COLUMNS}, to_char(l.month, 'YYYY-MM') AS month, e.email, COALESCE(l.employee_code, CASE WHEN NOT l.kept THEN e.employee_code END) AS employee_code, l.kept, l.bank_last4, e.bank_account_number, COALESCE(l.joined_on, e.joined_on)::text AS joined_on, e.born_on::text AS born_on,
                l.parent_name, l.uan, l.rate_basic_paise, l.rate_hra_paise, l.rate_other_paise, (SELECT (r.finalised_at AT TIME ZONE 'Asia/Kolkata')::date::text FROM payroll_runs r WHERE r.month = l.month) AS issued_on
         FROM payroll_lines l JOIN employees e ON e.id = l.employee_id WHERE l.id = $1`,
        [id],
      )
    ).rows[0];
    if (!l) throw new HttpError(404, "Payslip not found");
    const { kept, bank_account_number, ...rest } = l;
    return { ...rest, bank_last4: kept ? l.bank_last4 : (bank_account_number?.slice(-4) ?? null) };
  }

  router.post("/lines/:id/pay", async (req, res) => {
    const p = paidSchema.parse(req.body);
    const l = await line(Number(req.params.id));
    if (l.paid_on) throw new HttpError(409, "This salary is already marked as paid");
    await db.tx(async (q) => {
      await q.query("UPDATE payroll_lines SET paid_on = $2, paid_method = $3, paid_reference = $4 WHERE id = $1", [l.id, p.paid_on, p.method, p.reference]);
      await log(q, req.user!.id, `${l.employee_name}'s ${monthLabel(l.month)} salary of ${money(l.net_paise)} marked as paid on ${prettyDate(p.paid_on)}`);
    });
    res.json(await getPayroll(db, l.month));
  });

  router.post("/lines/:id/unpay", async (req, res) => {
    const l = await line(Number(req.params.id));
    if (!l.paid_on) throw new HttpError(409, "This salary is not marked as paid");
    await db.tx(async (q) => {
      await q.query("UPDATE payroll_lines SET paid_on = NULL, paid_method = NULL, paid_reference = NULL WHERE id = $1", [l.id]);
      await log(q, req.user!.id, `${l.employee_name}'s ${monthLabel(l.month)} salary: payment entry undone`);
    });
    res.json(await getPayroll(db, l.month));
  });

  async function payslip(id: number, locked = false) {
    const l = await line(id);
    const [org, logo] = await Promise.all([loadSettings(db), loadLogo(db)]);
    return { l, org, pdf: await renderPayslipPdf(l, await signed(db, org, { kind: "payslip", no: l.month, name: l.employee_name, on: monthEnd(l.month), paise: l.net_paise }), logo, locked && l.born_on ? l.born_on.split("-").reverse().join("") : null), name: `Payslip ${safeFileName(monthLabel(l.month))} - ${safeFileName(l.employee_name)}.pdf` };
  }

  router.get("/lines/:id/payslip.pdf", async (req, res) => {
    const { pdf, name } = await payslip(Number(req.params.id));
    sendFile(res, pdf, name, "application/pdf", req.query.inline === "1");
  });

  router.post("/lines/:id/email", async (req, res) => {
    const { l, org, pdf, name } = await payslip(Number(req.params.id), true);
    if (!l.email) throw new HttpError(400, `${l.employee_name} has no email address saved. Add it under Employees.`);
    if (!l.born_on) throw new HttpError(400, `Add ${l.employee_name}'s date of birth under Employees first. It is the password of the payslip, so that no one else can open it.`);
    const text = `Dear ${l.employee_name},\n\nYour payslip for ${monthLabel(l.month)} is attached. It opens with your date of birth as the password, in the form DDMMYYYY (5 August 1990 is 05081990).\n\nRegards,\n${org.org_name}`;
    try {
      await mailer.send({
        to: l.email, subject: `Payslip for ${monthLabel(l.month)}`, text, html: `<div style="font:15px/1.5 Segoe UI,Arial,sans-serif;white-space:pre-line">${esc(text)}</div>`,
        attachments: [{ filename: name, content: pdf, contentType: "application/pdf" }],
      });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `The mail server refused the email: ${(e as Error).message}`);
    }
    await log(db, req.user!.id, `${l.employee_name}'s ${monthLabel(l.month)} payslip emailed to ${l.email}`);
    res.json({ sent_to: l.email });
  });

  /* ---- Profession tax and absence -------------------------------------------------- */
  const payrollSettings = async () => ({ ...(await profTax(db)), cut_absence: await cutsAbsence(db) });
  router.get("/settings", async (_req, res) => {
    res.json(await payrollSettings());
  });
  router.put("/settings", async (req, res) => {
    const s = z.object({ above_paise: amount, amount_paise: amount, cut_absence: z.boolean().optional() }).parse(req.body);
    await db.tx(async (q) => {
      await q.query("UPDATE settings SET value = $1 WHERE key = 'pt_above_paise'", [String(s.above_paise)]);
      await q.query("UPDATE settings SET value = $1 WHERE key = 'pt_amount_paise'", [String(s.amount_paise)]);
      if (s.cut_absence !== undefined) await q.query("UPDATE settings SET value = $1 WHERE key = 'payroll_cut_absence'", [String(s.cut_absence)]);
      await log(q, req.user!.id, `Profession tax set to ${money(s.amount_paise)} a month above ${money(s.above_paise)}${s.cut_absence === undefined ? "" : `; automatic salary cut for absence ${s.cut_absence ? "on" : "off"}`}`);
    });
    res.json(await payrollSettings());
  });

  router.get("/events", async (_req, res) => {
    res.json({ items: (await db.query("SELECT v.id, v.summary, v.created_at, u.full_name AS created_by_name FROM payroll_events v JOIN users u ON u.id = v.created_by ORDER BY v.id DESC LIMIT 100")).rows });
  });

  /* ---- Partners -------------------------------------------------------- */
  router.get("/partners", async (req, res) => {
    res.json(await partnersFor(db, readFy(req.query.fy)));
  });

  router.post("/partners", async (req, res) => {
    const p = partnerSchema.parse(req.body);
    await db.query("INSERT INTO partners (name, pan, email, is_working, is_active) VALUES ($1, $2, $3, $4, $5)", [p.name, seal(p.pan), p.email, p.is_working, p.is_active]);
    await log(db, req.user!.id, `Partner ${p.name} added`);
    res.status(201).json({ ok: true });
  });

  router.put("/partners/:id", async (req, res) => {
    const p = partnerSchema.parse(req.body);
    const { rowCount } = await db.query("UPDATE partners SET name = $2, pan = $3, email = $4, is_working = $5, is_active = $6 WHERE id = $1", [Number(req.params.id), p.name, seal(p.pan), p.email, p.is_working, p.is_active]);
    if (!rowCount) throw new HttpError(404, "Partner not found");
    await log(db, req.user!.id, `Partner ${p.name}'s details changed`);
    res.json({ ok: true });
  });

  // The TDS an entry would carry, before saving it (?save is a separate call).
  async function workOut(q: Queryable, e: z.infer<typeof entrySchema>) {
    const partner = (await q.query<{ name: string; is_active: boolean; is_working: boolean }>("SELECT name, is_active, is_working FROM partners WHERE id = $1", [e.partner_id])).rows[0];
    if (!partner) throw new HttpError(404, "Partner not found");
    if (!partner.is_active) throw new HttpError(409, `${partner.name} is no longer a partner`);
    if (e.entry_date < "2025-04-01") throw new HttpError(400, "TDS on partners started on 1 April 2025, so entries begin from that date");
    const fy = fyStartOf(e.entry_date);
    const before = (
      await q.query<{ credited: number; tds: number; last: string | null }>(
        `SELECT COALESCE(SUM(amount_paise), 0)::bigint AS credited, COALESCE(SUM(tds_paise), 0)::bigint AS tds, MAX(entry_date)::text AS last
         FROM partner_entries WHERE partner_id = $1 AND voided_at IS NULL AND entry_date BETWEEN $2::date AND $3::date`,
        [e.partner_id, `${fy}-04-01`, `${fy + 1}-03-31`],
      )
    ).rows[0];
    // TDS depends on the year's running total, so entries go in date order.
    if (before.last && e.entry_date < before.last) throw new HttpError(409, `${partner.name} already has an entry dated ${prettyDate(before.last)}. Entries go in date order, because TDS depends on the year's running total.`);
    const tds = partnerTds(e.amount_paise, before.credited, before.tds, e.expect_over_limit);
    const total = before.credited + e.amount_paise;
    const dueNow = Math.round((total * PARTNER_TDS.percent) / 100 / 100) * 100;
    return {
      partner, tds_paise: tds, credited_before_paise: before.credited, tds_before_paise: before.tds,
      // The entry was too small to make up all the tax on earlier entries.
      tds_short_paise: e.expect_over_limit || total > PARTNER_TDS.abovePaise ? Math.max(0, dueNow - before.tds - tds) : 0,
      not_working: !partner.is_working && e.kind !== "interest",
    };
  }

  router.post("/partner-entries/preview", async (req, res) => {
    const { partner: _p, ...r } = await workOut(db, entrySchema.parse(req.body));
    res.json(r);
  });

  router.post("/partner-entries", async (req, res) => {
    const e = entrySchema.parse(req.body);
    if (e.entry_date > todayISO()) throw new HttpError(400, "The date can't be in the future");
    await db.tx(async (q) => {
      await q.query("SELECT 1 FROM partners WHERE id = $1 FOR UPDATE", [e.partner_id]); // one entry at a time, so the running total is right
      const w = await workOut(q, e);
      await q.query("INSERT INTO partner_entries (partner_id, entry_date, kind, amount_paise, tds_paise, narration, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [e.partner_id, e.entry_date, e.kind, e.amount_paise, w.tds_paise, e.narration, req.user!.id]);
      await log(q, req.user!.id, `${w.partner.name}: ${e.kind} of ${money(e.amount_paise)} credited on ${prettyDate(e.entry_date)}, TDS ${money(w.tds_paise)}`);
    });
    res.status(201).json(await partnersFor(db, fyStartOf(e.entry_date)));
  });

  async function entry(id: number) {
    const e = (await db.query<any>("SELECT e.*, e.entry_date::text AS entry_date, p.name AS partner_name FROM partner_entries e JOIN partners p ON p.id = e.partner_id WHERE e.id = $1", [id])).rows[0];
    if (!e || e.voided_at) throw new HttpError(404, "Entry not found");
    return e;
  }

  router.post("/partner-entries/:id/pay", async (req, res) => {
    const p = paidSchema.parse(req.body);
    const e = await entry(Number(req.params.id));
    if (e.paid_on) throw new HttpError(409, "This entry is already marked as paid");
    if (p.paid_on < e.entry_date) throw new HttpError(400, "Paid before the credit date. TDS falls on the earlier of credit and payment, so remove the entry and add it with the payment date.");
    await db.tx(async (q) => {
      await q.query("UPDATE partner_entries SET paid_on = $2, paid_method = $3, paid_reference = $4 WHERE id = $1", [e.id, p.paid_on, p.method, p.reference]);
      await log(q, req.user!.id, `${e.partner_name}: ${money(e.amount_paise - e.tds_paise)} paid on ${prettyDate(p.paid_on)}`);
    });
    res.json(await partnersFor(db, fyStartOf(e.entry_date)));
  });

  router.post("/partner-entries/:id/void", async (req, res) => {
    const { reason } = reasonSchema.parse(req.body);
    const e = await entry(Number(req.params.id));
    const fy = fyStartOf(e.entry_date);
    const later = await db.query(
      `SELECT 1 FROM partner_entries WHERE partner_id = $1 AND voided_at IS NULL AND entry_date <= $2::date AND (entry_date, id) > ($3::date, $4::int)`,
      [e.partner_id, `${fy + 1}-03-31`, e.entry_date, e.id],
    );
    if (later.rowCount) throw new HttpError(409, "Remove this partner's later entries first: their TDS was worked out on a running total that includes this one.");
    await db.tx(async (q) => {
      await q.query("UPDATE partner_entries SET voided_at = now(), void_reason = $2 WHERE id = $1", [e.id, reason]);
      await log(q, req.user!.id, `${e.partner_name}: ${e.kind} of ${money(e.amount_paise)} dated ${prettyDate(e.entry_date)} removed (${reason})`);
    });
    res.json(await partnersFor(db, fy));
  });

  // The most that can be deducted as remuneration to working partners, against what has been credited in the year.
  router.get("/partner-limit", async (req, res) => {
    const fy = readFy(req.query.fy);
    const book = z.coerce.number().int().min(-MAX).max(MAX).parse(req.query.book_profit_paise);
    if (fy < 2024) throw new HttpError(400, "The limits were different before FY 2024-25");
    const paid = (
      await db.query<{ n: number }>(
        `SELECT COALESCE(SUM(e.amount_paise), 0)::bigint AS n FROM partner_entries e JOIN partners p ON p.id = e.partner_id
         WHERE e.voided_at IS NULL AND e.kind <> 'interest' AND p.is_working AND e.entry_date BETWEEN $1::date AND $2::date`,
        [`${fy}-04-01`, `${fy + 1}-03-31`],
      )
    ).rows[0].n;
    const limit = partnerRemunerationLimit(book);
    res.json({ limit_paise: limit, credited_paise: paid, over_paise: Math.max(0, paid - limit) });
  });

  /* ---- Excel ------------------------------------------------------------ */
  router.get("/register.xlsx", async (req, res) => {
    const fy = readFy(req.query.fy);
    const { rows } = await db.query<PayLine & { month: string }>(
      `SELECT ${LINE_COLUMNS}, to_char(l.month, 'YYYY-MM') AS month FROM payroll_lines l WHERE l.month BETWEEN $1::date AND $2::date ORDER BY l.month, lower(l.employee_name), l.employee_id`,
      [`${fy}-04-01`, `${fy + 1}-03-31`],
    );
    const data = await payrollXlsx(fy, rows, await partnersFor(db, fy), await loadSettings(db));
    sendFile(res, data, `Payroll register FY ${fyLabel(fy)}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });

  return router;
}
