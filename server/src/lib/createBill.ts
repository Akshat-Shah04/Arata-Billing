import type { Queryable } from "../db/index.js";
import { loadSettings } from "../routes/settings.js";
import { assertClientUsable, assertServicesExist, insertItems, type ItemInput } from "./billInput.js";
import { FORMAL_SQL } from "./clientName.js";
import { HttpError } from "./errors.js";
import { addDays } from "./fy.js";
import { addHistory, rupeesText } from "./history.js";
import { calculateTotals } from "./money.js";
import { nextDocumentNumber } from "./numbering.js";

export interface NewBill { clientId: number; billDate: string; fyStart: number; dueDate?: string | null; notes?: string | null; items: ItemInput[]; repeatId?: number | null; /** What the client owed before this software: its own number series, no GST, not counted as fees. */ opening?: boolean; userId: number }

/** Writes the client's details of this moment on the bill, where they stay whatever happens to the client later. */
export const keepClient = (q: Queryable, billId: number) =>
  q.query(`UPDATE bills b SET to_name = concat_ws(' ', ${FORMAL_SQL}, c.name), to_address = c.address, to_city = c.city, to_gstin = c.gstin, to_pan = c.pan, to_phone = c.phone, to_file_no = c.file_no
    FROM clients c WHERE c.id = b.client_id AND b.id = $1`, [billId]);

/** Saves a bill and takes its number. Call it inside a transaction: everything that can reject the bill comes before the number. */
export async function createBill(q: Queryable, b: NewBill): Promise<number> {
  await assertClientUsable(q, b.clientId);
  await assertServicesExist(q, b.items);
  // GST is read once, here, and stored on the bill as a snapshot.
  const settings = await loadSettings(q);
  const rate = settings.gst_enabled && !b.opening ? settings.gst_rate_percent : 0;
  const totals = calculateTotals(b.items, rate);
  const dueDate = b.dueDate ?? addDays(b.billDate, settings.payment_terms_days);
  if (dueDate < b.billDate) throw new HttpError(400, "The due date cannot be before the bill date");

  const billNo = await nextDocumentNumber(q, b.opening ? "OB" : "INV", b.fyStart);
  const { id } = (
    await q.query<{ id: number }>(
      `INSERT INTO bills (bill_no, fy_start, client_id, bill_date, due_date, notes, subtotal_paise,
                          gst_rate_percent, gst_paise, reimbursement_paise, total_paise, created_by, repeat_id, is_opening, to_name)
       VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9, $10, $11, $12, $13, $14, '') RETURNING id`,
      [billNo, b.fyStart, b.clientId, b.billDate, dueDate, b.notes ?? null, totals.subtotal_paise,
       rate, totals.gst_paise, totals.reimbursement_paise, totals.total_paise, b.userId, b.repeatId ?? null, b.opening ?? false],
    )
  ).rows[0];
  await keepClient(q, id);
  await insertItems(q, id, b.items, b.fyStart);
  await addHistory(q, { billId: id, userId: b.userId, action: "created", summary: `${b.opening ? "Opening balance" : "Bill"} ${billNo} created for ${rupeesText(totals.total_paise)}${b.repeatId ? " as a repeat bill" : ""}` });
  return id;
}
