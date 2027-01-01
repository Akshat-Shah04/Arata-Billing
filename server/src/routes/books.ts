import ExcelJS from "exceljs";
import express, { Router } from "express";
import { z } from "zod";
import type { Db, Queryable } from "../db/index.js";
import { BALANCE_SQL, CREDITED_JOIN, DISCOUNT_JOIN, PAID_JOIN } from "../lib/billData.js";
import { assertClientUsable } from "../lib/billInput.js";
import { readStatement } from "../lib/bankStatement.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { HttpError } from "../lib/errors.js";
import { PAYMENT_METHODS, type PaymentMethod } from "../lib/format.js";
import { addDays, fyLabel, fyStartOf, todayISO } from "../lib/fy.js";
import { rupeesText } from "../lib/history.js";
import { nextDocumentNumber } from "../lib/numbering.js";
import { optionalText } from "../lib/paging.js";
import { recordPayment } from "../lib/recordPayment.js";
import { loadSettings } from "./settings.js";

export const CATEGORIES = ["Rent", "Electricity", "Internet and phone", "Stationery and printing", "Software", "Travel", "Repairs", "Staff welfare", "Professional fees paid", "Bank charges", "Government fees", "Other"];
const RUPEES = "#,##,##0.00;[Red]-#,##,##0.00";
const amount = z.number().int().min(1, "must be more than zero").max(1_000_000_000_000);
const expenseSchema = z.object({ spent_on: z.iso.date(), category: z.string().trim().min(1, "is required").max(80), paid_to: optionalText(150), amount_paise: amount, method: z.enum(PAYMENT_METHODS), reference: optionalText(100), notes: optionalText(300) });
const reasonSchema = z.object({ reason: z.string().trim().min(3, "Please give a reason (at least 3 characters)").max(300) });
const settleSchema = z.object({
  bills: z.array(z.object({ bill_id: z.number().int().positive(), amount_paise: amount, tds_paise: z.number().int().min(0).max(1_000_000_000_000).default(0) })).max(50).default([]),
  /** What is left of the money after the bills, kept as an advance of this client. */
  advance_client_id: z.number().int().positive().nullish(),
});
const LINK = z.enum(["payment", "advance", "expense", "salary", "salary_advance", "partner"]);
type Kind = z.infer<typeof LINK>;

function readFy(v: unknown): number {
  if (v === undefined || v === "") return fyStartOf(todayISO());
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1990 || n > 2200) throw new HttpError(400, "fy must be a year like 2026");
  return n;
}

/** Records that count, by kind: id, date, paise and a description. Voided ones are left out. */
const LIVE: Record<Kind, { side: "credit" | "debit"; sql: string }> = {
  payment: { side: "credit", sql: "SELECT p.id, p.paid_on AS d, p.amount_paise AS paise, 'Receipt ' || p.receipt_no || ', ' || c.name AS label FROM payments p JOIN bills b ON b.id = p.bill_id JOIN clients c ON c.id = b.client_id WHERE p.voided_at IS NULL AND p.method NOT IN ('tds', 'advance', 'cash')" },
  advance: { side: "credit", sql: "SELECT a.id, a.received_on AS d, a.amount_paise AS paise, 'Advance ' || a.adv_no || ', ' || c.name AS label FROM advances a JOIN clients c ON c.id = a.client_id WHERE a.voided_at IS NULL AND a.method <> 'cash'" },
  expense: { side: "debit", sql: "SELECT e.id, e.spent_on AS d, e.amount_paise AS paise, e.category || COALESCE(', ' || e.paid_to, '') AS label FROM expenses e WHERE e.voided_at IS NULL AND e.method <> 'cash'" },
  salary: { side: "debit", sql: "SELECT l.id, l.paid_on AS d, l.net_paise AS paise, 'Salary, ' || l.employee_name AS label FROM payroll_lines l WHERE l.paid_on IS NOT NULL AND l.paid_method <> 'cash'" },
  salary_advance: { side: "debit", sql: "SELECT s.id, s.given_on AS d, s.amount_paise AS paise, 'Salary advance, ' || e.name AS label FROM salary_advances s JOIN employees e ON e.id = s.employee_id WHERE s.voided_at IS NULL AND s.method <> 'cash'" },
  partner: { side: "debit", sql: "SELECT x.id, x.paid_on AS d, (x.amount_paise - x.tds_paise) AS paise, 'Partner, ' || p.name AS label FROM partner_entries x JOIN partners p ON p.id = x.partner_id WHERE x.voided_at IS NULL AND x.paid_on IS NOT NULL AND x.paid_method <> 'cash'" },
};
const LIVE_SQL = (Object.keys(LIVE) as Kind[]).map((k) => `SELECT '${k}' AS kind, '${LIVE[k].side}' AS side, z.id, z.d::date AS d, z.paise::bigint AS paise, z.label FROM (${LIVE[k].sql}) z`).join(" UNION ALL ");
const LINES = `SELECT l.id, l.on_date::text AS on, l.narration, l.reference, l.credit_paise, l.debit_paise, l.balance_paise, l.ignored,
    (SELECT COALESCE(json_agg(json_build_object('kind', v.kind, 'id', v.id, 'label', v.label, 'paise', v.paise)), '[]'::json) FROM bank_links k JOIN live v ON v.kind = k.kind AND v.id = k.ref_id WHERE k.line_id = l.id) AS links
  FROM bank_lines l`;

/** How the bank says it was paid, for the receipt. */
const methodOf = (narration: string): PaymentMethod => (/\bUPI\b/i.test(narration) ? "upi" : /\b(CHQ|CHEQUE|CLG|CLEARING)\b/i.test(narration) ? "cheque" : "bank_transfer");
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 4 && !/^(shri|smt|bank|limited|private|with|from|transfer|payment|and|company)$/.test(w));

interface Due { id: number; bill_no: string; client_id: number; client_name: string; fees: number; balance: number; on: string }
/** Bills a receipt may be for, the likeliest first, each with why. Nothing is recorded until the user says so. */
export function suggest(line: { credit_paise: number; narration: string; on: string }, dues: Due[]) {
  const text = ` ${line.narration.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const squeezed = line.narration.toLowerCase().replace(/[^a-z0-9]/g, "");
  const byClient = new Map<number, Due[]>();
  for (const d of dues.filter((x) => x.on <= line.on)) byClient.set(d.client_id, [...(byClient.get(d.client_id) ?? []), d]);
  const out: { score: number; why: string; client_id: number; client_name: string; bills: { bill_id: number; bill_no: string; balance_paise: number; amount_paise: number; tds_paise: number }[] }[] = [];
  for (const [client_id, bills] of byClient) {
    const w = words(bills[0].client_name);
    const hits = w.filter((x) => text.includes(` ${x}`)).length;
    const named = w.length > 0 && hits >= Math.min(2, w.length);
    const add = (list: Due[], tds: (d: Due) => number, score: number, why: string) => out.push({ score: score + (named ? 50 : hits ? 15 : 0), why: [why, named ? "the name matches" : ""].filter(Boolean).join(", "), client_id, client_name: bills[0].client_name,
      bills: list.map((d) => ({ bill_id: d.id, bill_no: d.bill_no, balance_paise: d.balance, amount_paise: d.balance - tds(d), tds_paise: tds(d) })) });
    const tax = (d: Due) => Math.min(d.balance, Math.round(d.fees / 1000) * 100);
    for (const d of bills) {
      const no = d.bill_no.replace(/[^a-z0-9]/gi, "").toLowerCase();
      const cited = no.length >= 6 && squeezed.includes(no);
      if (d.balance === line.credit_paise) add([d], () => 0, 40 + (cited ? 60 : 0), "exactly the balance");
      else if (tax(d) > 0 && d.balance - tax(d) === line.credit_paise) add([d], tax, 35 + (cited ? 60 : 0), "the balance less 10% TDS");
      else if ((cited || (named && bills.length === 1)) && line.credit_paise < d.balance) out.push({ score: cited ? 80 : 45, why: cited ? "part payment, the bill number is in the description" : "part payment, the name matches", client_id, client_name: d.client_name, bills: [{ bill_id: d.id, bill_no: d.bill_no, balance_paise: d.balance, amount_paise: line.credit_paise, tds_paise: 0 }] });
    }
    if (bills.length > 1) {
      if (bills.reduce((t, d) => t + d.balance, 0) === line.credit_paise) add(bills, () => 0, 38, `all ${bills.length} bills together`);
      else if (bills.reduce((t, d) => t + d.balance - tax(d), 0) === line.credit_paise) add(bills, tax, 33, `all ${bills.length} bills together, less 10% TDS`);
      else if (named && !out.some((o) => o.client_id === client_id)) {
        // The name matches but no amount does: the oldest bills first, as far as the money goes.
        let rest = line.credit_paise;
        const list = bills.map((d) => { const a = Math.min(rest, d.balance); rest -= a; return { bill_id: d.id, bill_no: d.bill_no, balance_paise: d.balance, amount_paise: a, tds_paise: 0 }; }).filter((x) => x.amount_paise > 0);
        if (rest === 0) out.push({ score: 30, why: "the name matches, oldest bills first", client_id, client_name: bills[0].client_name, bills: list });
      }
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 4);
}

/** Income and costs of a year, month by month. Fees are counted when billed, not when received. */
export async function profitFor(q: Queryable, fy: number, payroll: boolean) {
  const range = [`${fy}-04-01`, `${fy + 1}-03-31`];
  const by = async (sql: string) => (await q.query<{ m: string; k: string; v: number }>(sql, range)).rows;
  const month = (col: string) => `to_char(${col}, 'YYYY-MM') AS m`;
  const income = [
    ...(await by(`SELECT ${month("bill_date")}, 'Fees billed' AS k, SUM(subtotal_paise)::bigint AS v FROM bills WHERE status = 'active' AND NOT is_opening AND bill_date BETWEEN $1::date AND $2::date GROUP BY 1`)),
    ...(await by(`SELECT ${month("n.cn_date")}, 'Less: credit notes' AS k, -SUM(n.subtotal_paise)::bigint AS v FROM credit_notes n JOIN bills b ON b.id = n.bill_id WHERE b.status = 'active' AND n.cn_date BETWEEN $1::date AND $2::date GROUP BY 1`)),
    ...(await by(`SELECT ${month("d.given_on")}, 'Less: discounts and amounts given up' AS k, -SUM(d.amount_paise)::bigint AS v FROM discounts d JOIN bills b ON b.id = d.bill_id WHERE d.voided_at IS NULL AND b.status = 'active' AND d.given_on BETWEEN $1::date AND $2::date GROUP BY 1`)),
  ];
  const costs = [
    ...(payroll ? await by(`SELECT ${month("month")}, 'Salaries' AS k, SUM(gross_paise)::bigint AS v FROM payroll_lines WHERE month BETWEEN $1::date AND $2::date GROUP BY 1`) : []),
    ...(await by(`SELECT ${month("spent_on")}, category AS k, SUM(amount_paise)::bigint AS v FROM expenses WHERE voided_at IS NULL AND spent_on BETWEEN $1::date AND $2::date GROUP BY 1, 2`)),
  ];
  const partners = payroll ? await by(`SELECT ${month("entry_date")}, CASE WHEN kind = 'interest' THEN 'Interest to partners' ELSE 'Remuneration to partners' END AS k, SUM(amount_paise)::bigint AS v FROM partner_entries WHERE voided_at IS NULL AND entry_date BETWEEN $1::date AND $2::date GROUP BY 1, 2`) : [];
  const months = Array.from({ length: 12 }, (_x, i) => (i < 9 ? `${fy}-${String(i + 4).padStart(2, "0")}` : `${fy + 1}-${String(i - 8).padStart(2, "0")}`));
  const table = (rows: { m: string; k: string; v: number }[], always: string[]) => {
    const names = [...new Set([...always, ...rows.map((r) => r.k).sort((a, b) => a.localeCompare(b))])];
    return names.map((name) => { const m = months.map((x) => rows.filter((r) => r.k === name && r.m === x).reduce((t, r) => t + r.v, 0)); return { name, months: m, total: m.reduce((a, b) => a + b, 0) }; });
  };
  const sum = (t: { months: number[] }[]) => months.map((_m, i) => t.reduce((a, r) => a + r.months[i], 0));
  const [i, c, p] = [table(income, ["Fees billed"]), table(costs, payroll ? ["Salaries"] : []), table(partners, [])];
  const [si, sc, sp] = [sum(i), sum(c), sum(p)];
  const all = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const before = si.map((v, n) => v - sc[n]);
  const after = before.map((v, n) => v - sp[n]);
  return { fy, label: fyLabel(fy), months, income: i, costs: c, partners: p, totals: { income: all(si), costs: all(sc), before_partners: all(before), partners: all(sp), profit: all(after) }, income_months: si, costs_months: sc, before_months: before, profit_months: after };
}

/** Mounted at /api, administrators only: office expenses, bank statements matched with bills and expenses, and the profit summary. */
export function bookRoutes(db: Db, files: ClientFiles, payroll: boolean): Router {
  const router = Router();

  // ---- Expenses
  const EXPENSE = "SELECT id, spent_on::text AS spent_on, category, paid_to, amount_paise, method, reference, notes, voided_at, void_reason FROM expenses";
  router.get("/expenses", async (req, res) => {
    const fy = readFy(req.query.fy);
    const items = (await db.query<any>(`${EXPENSE} WHERE spent_on BETWEEN $1::date AND $2::date ORDER BY spent_on DESC, id DESC`, [`${fy}-04-01`, `${fy + 1}-03-31`])).rows;
    const used = (await db.query<{ category: string }>("SELECT DISTINCT category FROM expenses ORDER BY category")).rows.map((r) => r.category);
    res.json({ items, total_paise: items.filter((e) => !e.voided_at).reduce((t, e) => t + e.amount_paise, 0), categories: [...new Set([...CATEGORIES, ...used])] });
  });
  const addExpense = async (q: Queryable, i: z.infer<typeof expenseSchema>, userId: number) => {
    if (i.spent_on > todayISO()) throw new HttpError(400, "The date can't be in the future");
    return (await q.query<{ id: number }>("INSERT INTO expenses (spent_on, category, paid_to, amount_paise, method, reference, notes, created_by) VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8) RETURNING id", [i.spent_on, i.category, i.paid_to, i.amount_paise, i.method, i.reference, i.notes, userId])).rows[0].id;
  };
  router.post("/expenses", async (req, res) => {
    const id = await addExpense(db, expenseSchema.parse(req.body), req.user!.id);
    res.status(201).json((await db.query(`${EXPENSE} WHERE id = $1`, [id])).rows[0]);
  });
  router.post("/expenses/:id/void", async (req, res) => {
    const { reason } = reasonSchema.parse(req.body);
    const r = await db.query("UPDATE expenses SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1 AND voided_at IS NULL", [Number(req.params.id), req.user!.id, reason]);
    if (!r.rowCount) throw new HttpError(404, "Expense not found, or already voided");
    res.json((await db.query(`${EXPENSE} WHERE id = $1`, [Number(req.params.id)])).rows[0]);
  });

  // ---- Bank statement
  router.put("/bank/import", express.raw({ type: () => true, limit: "10mb" }), async (req, res) => {
    const file = req.body as unknown;
    if (!Buffer.isBuffer(file) || !file.length) throw new HttpError(400, "Choose the statement file");
    const { lines, skipped } = await readStatement(file);
    const known = new Set((await db.query<{ line_key: string }>("SELECT line_key FROM bank_lines WHERE line_key = ANY($1::text[])", [lines.map((l) => l.key)])).rows.map((r) => r.line_key));
    const fresh = lines.filter((l) => !known.has(l.key));
    const save = req.query.save === "true";
    if (save) await db.tx(async (q) => { for (const l of fresh) await q.query("INSERT INTO bank_lines (line_key, on_date, narration, reference, credit_paise, debit_paise, balance_paise) VALUES ($1, $2::date, $3, $4, $5, $6, $7) ON CONFLICT (line_key) DO NOTHING", [l.key, l.on, l.narration, l.reference, l.credit, l.debit, l.balance]); });
    const dates = lines.map((l) => l.on).sort();
    res.json({ saved: save, lines: lines.length, fresh: fresh.length, already: lines.length - fresh.length, skipped, from: dates[0], to: dates[dates.length - 1],
      credit_paise: lines.reduce((t, l) => t + l.credit, 0), debit_paise: lines.reduce((t, l) => t + l.debit, 0), sample: fresh.slice(0, 5).map((l) => ({ on: l.on, narration: l.narration, credit_paise: l.credit, debit_paise: l.debit })) });
  });

  router.get("/bank/lines", async (req, res) => {
    const show = String(req.query.show ?? "open");
    if (!["open", "done", "ignored"].includes(show)) throw new HttpError(400, "show must be open, done or ignored");
    const rows = (await db.query<any>(`WITH live AS (${LIVE_SQL}) SELECT * FROM (${LINES}) x WHERE CASE $1 WHEN 'ignored' THEN x.ignored IS NOT NULL WHEN 'done' THEN x.ignored IS NULL AND json_array_length(x.links) > 0 ELSE x.ignored IS NULL AND json_array_length(x.links) = 0 END ORDER BY x.on DESC, x.id DESC LIMIT 500`, [show])).rows;
    const counts = (await db.query<any>(`WITH live AS (${LIVE_SQL}), m AS (SELECT DISTINCT k.line_id FROM bank_links k JOIN live v ON v.kind = k.kind AND v.id = k.ref_id)
      SELECT count(*) FILTER (WHERE ignored IS NULL AND m.line_id IS NULL)::int AS open, count(*) FILTER (WHERE ignored IS NULL AND m.line_id IS NOT NULL)::int AS done, count(*) FILTER (WHERE ignored IS NOT NULL)::int AS ignored FROM bank_lines l LEFT JOIN m ON m.line_id = l.id`)).rows[0];
    if (show !== "open") return void res.json({ items: rows, counts });
    // Entries already made by hand with the same amount within a week, and not yet tied to another line.
    const free = (await db.query<any>(`WITH live AS (${LIVE_SQL}) SELECT v.kind, v.side, v.id, v.d::text AS d, v.paise, v.label FROM live v WHERE NOT EXISTS (SELECT 1 FROM bank_links k WHERE k.kind = v.kind AND k.ref_id = v.id)`)).rows;
    const dues = (await db.query<Due>(`SELECT b.id, b.bill_no, b.client_id, c.name AS client_name, b.subtotal_paise AS fees, ${BALANCE_SQL}::bigint AS balance, b.bill_date::text AS on FROM bills b JOIN clients c ON c.id = b.client_id ${PAID_JOIN} ${CREDITED_JOIN} ${DISCOUNT_JOIN} WHERE b.status = 'active' AND ${BALANCE_SQL} > 0 ORDER BY b.bill_date, b.id`)).rows;
    res.json({ counts, items: rows.map((l) => ({
      ...l, method: methodOf(l.narration),
      recorded: free.filter((v) => v.side === (l.credit_paise ? "credit" : "debit") && v.paise === (l.credit_paise || l.debit_paise) && v.d >= addDays(l.on, -7) && v.d <= addDays(l.on, 7)).slice(0, 4).map((v) => ({ kind: v.kind, id: v.id, label: v.label, on: v.d })),
      suggestions: l.credit_paise ? suggest(l, dues) : [],
    })) });
  });

  /** Locks a line that is still open. */
  const openLine = async (q: Queryable, id: number) => {
    await q.query("SELECT 1 FROM bank_lines WHERE id = $1 FOR UPDATE", [id]);
    const l = (await q.query<any>(`WITH live AS (${LIVE_SQL}) ${LINES} WHERE l.id = $1`, [id])).rows[0];
    if (!l) throw new HttpError(404, "Statement line not found");
    if (l.ignored || l.links.length) throw new HttpError(409, "This line has already been dealt with");
    return l;
  };
  const link = (q: Queryable, line: number, kind: Kind, ref: number) => q.query("INSERT INTO bank_links (line_id, kind, ref_id) VALUES ($1, $2, $3)", [line, kind, ref]);

  /** Money received: recorded as payments on the chosen bills, and what is over as an advance. */
  router.post("/bank/lines/:id/settle", async (req, res) => {
    const i = settleSchema.parse(req.body);
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      const l = await openLine(q, id);
      if (!l.credit_paise) throw new HttpError(400, "This line is money paid out");
      if (new Set(i.bills.map((b) => b.bill_id)).size !== i.bills.length) throw new HttpError(400, "A bill is on the list twice");
      const used = i.bills.reduce((t, b) => t + b.amount_paise, 0);
      const rest = l.credit_paise - used;
      if (rest < 0) throw new HttpError(400, `The bills add up to ${rupeesText(used)}, more than the ${rupeesText(l.credit_paise)} received`);
      if (rest > 0 && !i.advance_client_id) throw new HttpError(400, `${rupeesText(rest)} is left over. Put it on another bill, or keep it as an advance`);
      const [method, reference] = [methodOf(l.narration), (l.reference ?? l.narration).slice(0, 100)];
      for (const b of i.bills) {
        const p = await recordPayment(q, { billId: b.bill_id, amount: b.amount_paise, tds: b.tds_paise, paidOn: l.on, method, reference, notes: null, userId: req.user!.id });
        await link(q, id, "payment", p.paymentId!);
      }
      if (rest > 0) {
        await assertClientUsable(q, i.advance_client_id!);
        const no = await nextDocumentNumber(q, "ADV", l.on);
        const a = (await q.query<{ id: number }>("INSERT INTO advances (adv_no, client_id, amount_paise, received_on, method, reference, created_by) VALUES ($1, $2, $3, $4::date, $5, $6, $7) RETURNING id", [no, i.advance_client_id, rest, l.on, method, reference, req.user!.id])).rows[0].id;
        await link(q, id, "advance", a);
      }
    });
    for (const b of i.bills) await files.syncBill(b.bill_id);
    res.json({ ok: true });
  });
  /** Ties the line to an entry already made by hand, so it is not recorded a second time. */
  router.post("/bank/lines/:id/link", async (req, res) => {
    const i = z.object({ kind: LINK, id: z.number().int().positive() }).parse(req.body);
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      const l = await openLine(q, id);
      const v = (await q.query<any>(`WITH live AS (${LIVE_SQL}) SELECT * FROM live WHERE kind = $1 AND id = $2`, [i.kind, i.id])).rows[0];
      if (!v) throw new HttpError(404, "That entry was not found");
      if (v.side !== (l.credit_paise ? "credit" : "debit") || v.paise !== (l.credit_paise || l.debit_paise)) throw new HttpError(400, "The amounts are not the same");
      if ((await q.query("SELECT 1 FROM bank_links WHERE kind = $1 AND ref_id = $2", [i.kind, i.id])).rowCount) throw new HttpError(409, "That entry is already matched with another line");
      await link(q, id, i.kind, i.id);
    });
    res.json({ ok: true });
  });
  router.post("/bank/lines/:id/expense", async (req, res) => {
    const i = expenseSchema.pick({ category: true, paid_to: true, notes: true }).parse(req.body);
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      const l = await openLine(q, id);
      if (!l.debit_paise) throw new HttpError(400, "This line is money received");
      const e = await addExpense(q, { ...i, spent_on: l.on, amount_paise: l.debit_paise, method: methodOf(l.narration), reference: (l.reference ?? l.narration).slice(0, 100) }, req.user!.id);
      await link(q, id, "expense", e);
    });
    res.json({ ok: true });
  });
  /** Not about a bill or an expense: a transfer between own accounts, partners' own money, tax paid. */
  router.post("/bank/lines/:id/ignore", async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(1, "Write what it is").max(200) }).parse(req.body);
    const id = Number(req.params.id);
    await db.tx(async (q) => { await openLine(q, id); await q.query("UPDATE bank_lines SET ignored = $2 WHERE id = $1", [id, reason]); });
    res.json({ ok: true });
  });
  /** Opens a line again. A payment or expense recorded from it stays; void that one where it was made. */
  router.post("/bank/lines/:id/reopen", async (req, res) => {
    const id = Number(req.params.id);
    const r = await db.query("UPDATE bank_lines SET ignored = NULL WHERE id = $1", [id]);
    if (!r.rowCount) throw new HttpError(404, "Statement line not found");
    await db.query("DELETE FROM bank_links WHERE line_id = $1", [id]);
    res.json({ ok: true });
  });

  // ---- Profit summary
  router.get("/profit", async (req, res) => { res.json(await profitFor(db, readFy(req.query.fy), payroll)); });
  router.get("/profit.xlsx", async (req, res) => {
    const p = await profitFor(db, readFy(req.query.fy), payroll);
    const org = await loadSettings(db);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Profit summary", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToHeight: 0, paperSize: 9 } });
    ws.getCell("A1").value = org.org_name || "Profit summary";
    ws.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF1B2F7F" } };
    ws.getCell("A2").value = `Profit summary, FY ${p.label}. Fees are counted when billed. Not the final accounts: no depreciation or income tax.`;
    ws.getRow(4).values = ["", ...p.months.map((m) => new Date(`${m}-01T00:00:00Z`)), "Year"];
    ws.getRow(4).eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B2F7F" } }; c.numFmt = "mmm yyyy"; });
    ws.getColumn(1).width = 36;
    for (let c = 2; c <= 14; c++) ws.getColumn(c).width = 13.5;
    const L = (c: number) => String.fromCharCode(64 + c);
    let n = 5;
    const line = (label: string, values: number[], f: ((col: string) => string) | null, bold = false) => {
      const row = ws.getRow(n);
      row.getCell(1).value = label;
      values.forEach((v, i) => { row.getCell(2 + i).value = f ? { formula: f(L(2 + i)), result: v / 100 } : v / 100; });
      const total = values.reduce((a, b) => a + b, 0) / 100;
      row.getCell(14).value = f ? { formula: f("N"), result: total } : { formula: `SUM(B${n}:M${n})`, result: total };
      for (let c = 1; c <= 14; c++) { if (c > 1) row.getCell(c).numFmt = RUPEES; if (bold) { row.getCell(c).font = { bold: true }; row.getCell(c).border = { top: { style: "thin" } }; } }
      return n++;
    };
    const block = (rows: { name: string; months: number[] }[], label: string, sums: number[]) => {
      const first = n;
      for (const r of rows) line(r.name, r.months, null);
      const end = n - 1;
      const at = line(label, sums, rows.length ? (c) => `SUM(${c}${first}:${c}${end})` : () => "0", true);
      n++;
      return at;
    };
    const a = block(p.income, "Net fees", p.income_months);
    const b = block(p.costs, "Total costs", p.costs_months);
    const before = line("Profit before partners", p.before_months, (c) => `${c}${a}-${c}${b}`, true);
    if (p.partners.length) {
      n++;
      const s = block(p.partners, "To partners", p.partners[0].months.map((_v, i) => p.partners.reduce((t, r) => t + r.months[i], 0)));
      line("Profit left", p.profit_months, (c) => `${c}${before}-${c}${s}`, true);
    }
    res.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").set("Content-Disposition", `attachment; filename="Profit summary FY ${p.label}.xlsx"`).send(Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer));
  });
  return router;
}
