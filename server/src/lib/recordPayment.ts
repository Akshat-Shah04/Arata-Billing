import type { Queryable } from "../db/index.js";
import { billSums } from "./billData.js";
import { HttpError } from "./errors.js";
import { METHOD_LABELS, type PaymentMethod, type SettledBy } from "./format.js";
import { addHistory, rupeesText } from "./history.js";
import { nextDocumentNumber } from "./numbering.js";

export interface NewPayment { billId: number; amount: number; tds: number; paidOn: string; method: PaymentMethod; reference: string | null; notes: string | null; userId: number }

/**
 * Records money received on a bill, with any TDS the client kept back, and gives each its number. Call it inside a
 * transaction. Returns what is left on the bill and the id of the payment (null when it was only TDS).
 */
export async function recordPayment(q: Queryable, p: NewPayment): Promise<{ rest: number; paymentId: number | null }> {
  const bill = (await q.query<{ status: string; total_paise: number; subtotal_paise: number; is_opening: boolean }>("SELECT status, total_paise, subtotal_paise, is_opening FROM bills WHERE id = $1 FOR UPDATE", [p.billId])).rows[0];
  if (!bill) throw new HttpError(404, "Bill not found");
  if (bill.status === "cancelled") throw new HttpError(409, "A cancelled bill can't take payments");

  const sums = await billSums(q, p.billId);
  const balance = bill.total_paise - sums.credited - sums.paid - sums.discounted;
  if (balance <= 0) throw new HttpError(400, "This bill has nothing left to pay");
  const settled = p.amount + p.tds;
  if (settled > balance) throw new HttpError(400, `That is more than the balance due (${rupeesText(balance)})`);
  // Tax is deducted from fees only, not from GST or from amounts paid on the client's behalf.
  if (!bill.is_opening && p.tds > bill.subtotal_paise) throw new HttpError(400, `TDS can't be more than the fees on this bill (${rupeesText(bill.subtotal_paise)})`);

  // Every payment gets an acknowledgement receipt, numbered by the date the money came in. The number is taken after
  // every check has passed and rolls back with this transaction if anything fails, so the series has no gaps.
  let paymentId: number | null = null;
  const parts: ["RCT" | "TDS", SettledBy, number][] = [["RCT", p.method, p.amount], ["TDS", "tds", p.tds]];
  for (const [series, method, paise] of parts.filter(([, , x]) => x > 0)) {
    const no = await nextDocumentNumber(q, series, p.paidOn);
    const { id } = (await q.query<{ id: number }>(
      `INSERT INTO payments (bill_id, amount_paise, paid_on, method, reference, notes, created_by, receipt_no)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8) RETURNING id`,
      [p.billId, paise, p.paidOn, method, series === "TDS" ? null : p.reference, series === "TDS" ? null : p.notes, p.userId, no],
    )).rows[0];
    if (series === "RCT") paymentId = id;
    await addHistory(q, {
      billId: p.billId, userId: p.userId, action: "payment_added",
      summary: series === "TDS" ? `TDS of ${rupeesText(paise)} deducted by the client, ${no}` : `Payment of ${rupeesText(paise)} by ${METHOD_LABELS[method]}${p.reference ? ` (${p.reference})` : ""}, receipt ${no}`,
    });
  }
  return { rest: balance - settled, paymentId };
}
