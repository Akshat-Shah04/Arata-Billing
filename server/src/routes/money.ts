import { FORMAL_SQL } from "../lib/clientName.js";
import ExcelJS from "exceljs";
import { Router, type Response } from "express";
import { z } from "zod";
import type { Db, Queryable } from "../db/index.js";
import { getBill, billSums } from "../lib/billData.js";
import { assertClientUsable, assertReasonableTotal, assertServicesExist, itemSchema } from "../lib/billInput.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { HttpError } from "../lib/errors.js";
import { PAYMENT_METHODS, prettyDate } from "../lib/format.js";
import { addDays, fyLabel, fyStartOf, todayISO } from "../lib/fy.js";
import { addHistory, rupeesText } from "../lib/history.js";
import { nextDocumentNumber } from "../lib/numbering.js";
import { optionalText } from "../lib/paging.js";
import { dueClients } from "../lib/reminders.js";
import { REPEAT_COLUMNS, itemsFor, makeNext, moveOn, type RepeatBill } from "../lib/repeats.js";
import { requireAdmin } from "../middleware/auth.js";
import { loadSettings } from "./settings.js";

const RUPEES = "#,##,##0.00;[Red]-#,##,##0.00";
const reasonSchema = z.object({ reason: z.string().trim().min(3, "Please give a reason (at least 3 characters)").max(300) });
const amount = z.number().int().min(1, "must be more than zero").max(1_000_000_000_000);
const advanceSchema = z.object({
  client_id: z.number().int().positive(), amount_paise: amount, received_on: z.iso.date().nullish(),
  method: z.enum(PAYMENT_METHODS, "Choose how it was paid: cash, UPI, bank transfer, cheque, card or other"), reference: optionalText(100), notes: optionalText(300),
});
const useSchema = z.object({ bill_id: z.number().int().positive(), amount_paise: amount, on: z.iso.date().nullish() });
const repeatSchema = z.object({
  client_id: z.number().int().positive(),
  items: z.array(itemSchema.omit({ fy_start: true }).extend({ years_back: z.number().int().min(0).max(1).default(0) })).min(1, "Add at least one item").max(100),
  notes: optionalText(1000),
  every_months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)], "Choose monthly, quarterly, half-yearly or yearly"),
  next_on: z.iso.date(), ends_on: z.iso.date().nullish(), automatic: z.boolean(), active: z.boolean().default(true),
});

const ADVANCES = `SELECT a.id, a.adv_no, a.client_id, c.name AS client_name, (${FORMAL_SQL}) AS client_title, a.amount_paise, a.received_on::text AS received_on, a.method, a.reference, a.notes, a.voided_at, a.void_reason,
    u.used_paise, (CASE WHEN a.voided_at IS NULL THEN a.amount_paise - u.used_paise ELSE 0 END)::bigint AS left_paise, u.bills
  FROM advances a JOIN clients c ON c.id = a.client_id
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(p.amount_paise), 0)::bigint AS used_paise, string_agg(b.bill_no, ', ' ORDER BY p.id) AS bills
    FROM payments p JOIN bills b ON b.id = p.bill_id WHERE p.advance_id = a.id AND p.voided_at IS NULL) u`;

function readFy(v: unknown): number {
  if (v === undefined || v === "") return fyStartOf(todayISO());
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1990 || n > 2200) throw new HttpError(400, "fy must be a year like 2026");
  return n;
}
function sendXlsx(res: Response, wb: ExcelJS.Workbook, name: string): Promise<void> {
  return wb.xlsx.writeBuffer().then((b) => {
    res.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").set("Content-Disposition", `attachment; filename="${name}"`).send(Buffer.from(b as ArrayBuffer));
  });
}
function sheet(wb: ExcelJS.Workbook, name: string, heading: string, sub: string, cols: [string, number, boolean?][]) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToHeight: 0, paperSize: 9 } });
  ws.getCell("A1").value = heading;
  ws.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF1B2F7F" } };
  ws.getCell("A2").value = sub;
  ws.getRow(4).values = cols.map(([h]) => h);
  ws.getRow(4).eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B2F7F" } }; });
  cols.forEach(([, w, isMoney], i) => { ws.getColumn(i + 1).width = w; if (isMoney) ws.getColumn(i + 1).numFmt = RUPEES; });
  return ws;
}
/** Totals as formulas under the listed columns, so they follow any row that is corrected or removed. */
function totalRow(ws: ExcelJS.Worksheet, rows: number, letters: string[], values: number[]) {
  const n = 5 + rows;
  ws.getCell(`A${n}`).value = "Total";
  letters.forEach((l, i) => { ws.getCell(`${l}${n}`).value = rows ? { formula: `SUM(${l}5:${l}${n - 1})`, result: values[i] } : 0; });
  ws.getRow(n).eachCell((c) => { c.font = { bold: true }; c.border = { top: { style: "thin" }, bottom: { style: "double" } }; });
}
const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Dues by how long they are past their due date. An unused advance is shown beside them, not taken off. */
export async function agedDues(q: Queryable, today = todayISO()) {
  const advances = new Map((await q.query<{ client_id: number; left_paise: number }>(`SELECT client_id, SUM(left_paise)::bigint AS left_paise FROM (${ADVANCES}) x GROUP BY client_id`)).rows.map((r) => [r.client_id, r.left_paise]));
  const empty = () => ({ not_due: 0, d30: 0, d60: 0, d90: 0, older: 0 });
  const totals = { ...empty(), total: 0, advance: 0 };
  const items = (await dueClients(q, today)).map((c) => {
    const a = empty();
    for (const b of c.bills) a[!b.overdue ? "not_due" : b.days_overdue <= 30 ? "d30" : b.days_overdue <= 60 ? "d60" : b.days_overdue <= 90 ? "d90" : "older"] += b.balance_paise;
    const row = { client_id: c.client_id, client_name: c.client_name, client_title: c.client_title, client_phone: c.client_phone, group_name: c.group_name, bills: c.bills.length, oldest_days: c.days_overdue, repeat: c.bills.some((b) => b.repeat_id !== null), ...a, total: c.balance_paise, advance: advances.get(c.client_id) ?? 0 };
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += row[k];
    return row;
  });
  return { on: today, items, totals };
}

/**
 * Mounted at /api: money that is not a plain payment.
 *   advances            received before there is a bill, and set off against bills
 *   repeat-bills        bills that come back every month, quarter, half-year or year
 *   tds                 tax clients deducted, for matching with Form 26AS (admin)
 *   ages                dues by how long they are overdue (admin)
 */
export function moneyRoutes(db: Db, files: ClientFiles): Router {
  const router = Router();

  // ---- Advances
  router.get("/advances", async (req, res) => {
    const id = req.query.client_id ? Number(req.query.client_id) : null;
    if (id !== null && !Number.isInteger(id)) throw new HttpError(400, "client_id must be a number");
    res.json({ items: (await db.query(`${ADVANCES} WHERE ($1::int IS NULL OR a.client_id = $1::int) ORDER BY a.received_on DESC, a.id DESC LIMIT 500`, [id])).rows });
  });
  router.post("/advances", async (req, res) => {
    const i = advanceSchema.parse(req.body);
    const on = i.received_on ?? todayISO();
    if (on > todayISO()) throw new HttpError(400, "The date can't be in the future");
    const id = await db.tx(async (q) => {
      await assertClientUsable(q, i.client_id);
      const no = await nextDocumentNumber(q, "ADV", on);
      return (await q.query<{ id: number }>(
        "INSERT INTO advances (adv_no, client_id, amount_paise, received_on, method, reference, notes, created_by) VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8) RETURNING id",
        [no, i.client_id, i.amount_paise, on, i.method, i.reference, i.notes, req.user!.id])).rows[0].id;
    });
    res.status(201).json((await db.query(`${ADVANCES} WHERE a.id = $1`, [id])).rows[0]);
  });
  /** Sets off an unused advance of the bill's own client, the oldest advance first. */
  router.post("/advances/use", async (req, res) => {
    const i = useSchema.parse(req.body);
    const on = i.on ?? todayISO();
    if (on > todayISO()) throw new HttpError(400, "The date can't be in the future");
    await db.tx(async (q) => {
      const bill = (await q.query<{ client_id: number; status: string; total_paise: number }>("SELECT client_id, status, total_paise FROM bills WHERE id = $1 FOR UPDATE", [i.bill_id])).rows[0];
      if (!bill) throw new HttpError(404, "Bill not found");
      if (bill.status === "cancelled") throw new HttpError(409, "A cancelled bill can't take payments");
      const s = await billSums(q, i.bill_id);
      const balance = bill.total_paise - s.paid - s.credited - s.discounted;
      if (i.amount_paise > balance) throw new HttpError(400, `That is more than the balance due (${rupeesText(Math.max(0, balance))})`);
      await q.query("SELECT id FROM advances WHERE client_id = $1 FOR UPDATE", [bill.client_id]);
      const free = (await q.query<any>(`${ADVANCES} WHERE a.client_id = $1 AND a.voided_at IS NULL AND a.received_on <= $2::date ORDER BY a.received_on, a.id`, [bill.client_id, on])).rows.filter((a) => a.left_paise > 0);
      const available = free.reduce((t, a) => t + a.left_paise, 0);
      if (i.amount_paise > available) throw new HttpError(400, `Only ${rupeesText(available)} of advance is unused on ${prettyDate(on)}`);
      let rest = i.amount_paise;
      for (const a of free) {
        const part = Math.min(rest, a.left_paise);
        if (part <= 0) break;
        const no = await nextDocumentNumber(q, "ADJ", on);
        await q.query("INSERT INTO payments (bill_id, amount_paise, paid_on, method, reference, created_by, receipt_no, advance_id) VALUES ($1, $2, $3::date, 'advance', $4, $5, $6, $7)",
          [i.bill_id, part, on, a.adv_no, req.user!.id, no, a.id]);
        await addHistory(q, { billId: i.bill_id, userId: req.user!.id, action: "payment_added", summary: `Advance ${a.adv_no} used: ${rupeesText(part)}, ${no}` });
        rest -= part;
      }
    });
    await files.syncBill(i.bill_id);
    res.json(await getBill(db, i.bill_id));
  });
  router.post("/advances/:id/void", requireAdmin, async (req, res) => {
    const { reason } = reasonSchema.parse(req.body);
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      await q.query("SELECT 1 FROM advances WHERE id = $1 FOR UPDATE", [id]);
      const a = (await q.query<any>(`${ADVANCES} WHERE a.id = $1`, [id])).rows[0];
      if (!a) throw new HttpError(404, "Advance not found");
      if (a.voided_at) throw new HttpError(409, "This advance has already been voided");
      if (a.used_paise > 0) throw new HttpError(409, `${rupeesText(a.used_paise)} of this advance is used on bill ${a.bills}. Void that entry on the bill first.`);
      await q.query("UPDATE advances SET voided_at = now(), voided_by = $2, void_reason = $3 WHERE id = $1", [id, req.user!.id, reason]);
    });
    res.json((await db.query(`${ADVANCES} WHERE a.id = $1`, [id])).rows[0]);
  });

  // ---- Repeat bills
  const repeats = async (q: Queryable, where: string, params: unknown[]) =>
    (await q.query<RepeatBill>(`SELECT ${REPEAT_COLUMNS} FROM repeat_bills r JOIN clients c ON c.id = r.client_id WHERE ${where} ORDER BY r.active DESC, r.next_on, r.id`, params)).rows;
  const one = async (q: Queryable, id: number) => {
    const r = (await repeats(q, "r.id = $1", [id]))[0];
    if (!r) throw new HttpError(404, "Repeat bill not found");
    return r;
  };
  router.get("/repeat-bills", async (_req, res) => {
    const today = todayISO();
    const fees = new Map((await db.query<{ id: number; price_paise: number; name: string }>("SELECT id, name, price_paise FROM services")).rows.map((s) => [s.id, s]));
    const items = (await repeats(db, "TRUE", [])).map((r) => {
      const next = itemsFor(r.items, r.next_on);
      // The service's fee was changed since. The repeat bill keeps its own fee until someone says otherwise.
      const other_fees = r.active ? r.items.flatMap((i) => { const s = i.service_id ? fees.get(i.service_id) : undefined; return s && i.kind !== "reimbursement" && s.price_paise !== i.unit_price_paise ? [{ service_id: s.id, name: s.name, here_paise: i.unit_price_paise, now_paise: s.price_paise }] : []; }) : [];
      return { ...r, other_fees, next_items: next, amount_paise: next.reduce((t, i) => t + i.quantity * i.unit_price_paise, 0), waiting: r.active && r.next_on <= today && (!r.automatic || r.last_error !== null) };
    });
    res.json({ items, waiting: items.filter((r) => r.waiting).length });
  });
  const save = async (q: Queryable, body: unknown, userId: number, id: number | null) => {
    const i = repeatSchema.parse(body);
    assertReasonableTotal(i.items);
    if (i.ends_on && i.ends_on < i.next_on) throw new HttpError(400, "The last date can't be before the next bill's date");
    if (i.next_on < addDays(todayISO(), -366)) throw new HttpError(400, "The next bill's date can be at most a year ago");
    await assertClientUsable(q, i.client_id);
    await assertServicesExist(q, i.items.map((x) => ({ ...x, fy_start: null })));
    const values = [i.client_id, JSON.stringify(i.items), i.notes, i.every_months, Number(i.next_on.slice(8, 10)), i.next_on, i.ends_on ?? null, i.automatic, i.active];
    if (id === null) return (await q.query<{ id: number }>("INSERT INTO repeat_bills (client_id, items, notes, every_months, on_day, next_on, ends_on, automatic, active, created_by) VALUES ($1, $2::jsonb, $3, $4, $5, $6::date, $7::date, $8, $9, $10) RETURNING id", [...values, userId])).rows[0].id;
    const old = await one(q, id);
    // A date that was not touched keeps the day it was set up for (31 stays 31 while February shows 28).
    if (old.next_on === i.next_on) values[4] = old.on_day;
    await q.query("UPDATE repeat_bills SET client_id = $1, items = $2::jsonb, notes = $3, every_months = $4, on_day = $5, next_on = $6::date, ends_on = $7::date, automatic = $8, active = $9, last_error = NULL WHERE id = $10", [...values, id]);
    return id;
  };
  router.post("/repeat-bills", async (req, res) => {
    const id = await db.tx((q) => save(q, req.body, req.user!.id, null));
    res.status(201).json(await one(db, id));
  });
  router.put("/repeat-bills/:id", async (req, res) => {
    const id = Number(req.params.id);
    await db.tx((q) => save(q, req.body, req.user!.id, id));
    res.json(await one(db, id));
  });
  /** Approves the bill that is waiting: it is made and dated the day it fell due. */
  router.post("/repeat-bills/:id/make", async (req, res) => {
    const id = Number(req.params.id);
    const bill = await db.tx(async (q) => {
      await q.query("SELECT 1 FROM repeat_bills WHERE id = $1 FOR UPDATE", [id]);
      const r = await one(q, id);
      if (!r.active) throw new HttpError(409, "This repeat bill has been stopped");
      if (r.next_on > todayISO()) throw new HttpError(409, `The next bill is due on ${prettyDate(r.next_on)}`);
      return makeNext(q, r, req.user!.id);
    });
    await files.syncBill(bill);
    res.status(201).json(await getBill(db, bill));
  });
  /** Leaves this one out and goes to the next date. */
  router.post("/repeat-bills/:id/skip", async (req, res) => {
    const id = Number(req.params.id);
    await db.tx(async (q) => {
      await q.query("SELECT 1 FROM repeat_bills WHERE id = $1 FOR UPDATE", [id]);
      const r = await one(q, id);
      if (!r.active) throw new HttpError(409, "This repeat bill has been stopped");
      await moveOn(q, r);
    });
    res.json(await one(db, id));
  });

  // ---- TDS deducted by clients
  const tdsRows = async (fy: number) => (await db.query<any>(
    `SELECT p.id, p.receipt_no, p.paid_on::text AS on, p.amount_paise, p.tds_seen_on::text AS seen_on, b.id AS bill_id, b.bill_no, b.bill_date::text AS bill_date, b.subtotal_paise AS fees_paise,
            c.id AS client_id, c.name AS client_name, (${FORMAL_SQL}) AS client_title, c.pan AS client_pan
     FROM payments p JOIN bills b ON b.id = p.bill_id JOIN clients c ON c.id = b.client_id
     WHERE p.method = 'tds' AND p.voided_at IS NULL AND p.paid_on BETWEEN $1::date AND $2::date ORDER BY lower(c.name), c.id, p.paid_on, p.id`, [`${fy}-04-01`, `${fy + 1}-03-31`])).rows;
  router.get("/tds", requireAdmin, async (req, res) => {
    const fy = readFy(req.query.fy);
    const items = await tdsRows(fy);
    const sum = (rows: any[]) => rows.reduce((t, r) => t + r.amount_paise, 0);
    res.json({ fy, label: fyLabel(fy), items, total_paise: sum(items), seen_paise: sum(items.filter((r) => r.seen_on)) });
  });
  router.get("/tds.xlsx", requireAdmin, async (req, res) => {
    const fy = readFy(req.query.fy);
    const rows = await tdsRows(fy);
    const org = await loadSettings(db);
    const wb = new ExcelJS.Workbook();
    const ws = sheet(wb, "TDS by clients", org.org_name || "TDS deducted by clients", `TDS deducted by clients, FY ${fyLabel(fy)}, for matching with Form 26AS`,
      [["Client", 34], ["PAN of client", 14], ["Quarter", 9], ["Date", 12], ["Bill", 16], ["Fees on bill", 15, true], ["TDS", 14, true], ["Found in 26AS on", 17]]);
    rows.forEach((r, i) => {
      const row = ws.getRow(5 + i);
      row.values = [r.client_name, r.client_pan ?? "", `Q${Math.floor(((Number(r.on.slice(5, 7)) + 8) % 12) / 3) + 1}`, asDate(r.on), r.bill_no, r.fees_paise / 100, r.amount_paise / 100, r.seen_on ? asDate(r.seen_on) : "Not yet"];
      row.getCell(4).numFmt = "dd/mm/yyyy";
      row.getCell(8).numFmt = "dd/mm/yyyy";
    });
    totalRow(ws, rows.length, ["G"], [rows.reduce((t, r) => t + r.amount_paise, 0) / 100]);
    await sendXlsx(res, wb, `TDS by clients FY ${fyLabel(fy)}.xlsx`);
  });
  router.put("/tds/:id/seen", requireAdmin, async (req, res) => {
    const { seen } = z.object({ seen: z.boolean() }).parse(req.body);
    const r = await db.query("UPDATE payments SET tds_seen_on = $2::date WHERE id = $1 AND method = 'tds' AND voided_at IS NULL", [Number(req.params.id), seen ? todayISO() : null]);
    if (!r.rowCount) throw new HttpError(404, "TDS entry not found");
    res.json({ ok: true });
  });

  // ---- Dues by age
  router.get("/ages", requireAdmin, async (_req, res) => { res.json(await agedDues(db)); });
  router.get("/ages.xlsx", requireAdmin, async (_req, res) => {
    const a = await agedDues(db);
    const org = await loadSettings(db);
    const wb = new ExcelJS.Workbook();
    const ws = sheet(wb, "Dues by age", org.org_name || "Dues by age", `Dues by age as on ${prettyDate(a.on)} (days past the due date)`,
      [["Client", 34], ["Mobile", 14], ["Bills", 7], ["Not due yet", 15, true], ["1 to 30 days", 15, true], ["31 to 60 days", 15, true], ["61 to 90 days", 15, true], ["Over 90 days", 15, true], ["Total due", 16, true], ["Unused advance", 15, true]]);
    a.items.forEach((r, i) => {
      const n = 5 + i;
      ws.getRow(n).values = [r.client_name, r.client_phone ?? "", r.bills, r.not_due / 100, r.d30 / 100, r.d60 / 100, r.d90 / 100, r.older / 100, { formula: `SUM(D${n}:H${n})`, result: r.total / 100 }, r.advance / 100];
    });
    const t = a.totals;
    totalRow(ws, a.items.length, ["D", "E", "F", "G", "H", "I", "J"], [t.not_due, t.d30, t.d60, t.d90, t.older, t.total, t.advance].map((v) => v / 100));
    await sendXlsx(res, wb, `Dues by age ${a.on}.xlsx`);
  });

  return router;
}
