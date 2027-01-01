import { FORMAL_SQL } from "./clientName.js";
import { logActivity } from "./activity.js";
import type { Db, Queryable } from "../db/index.js";
import type { ClientFiles } from "./clientFiles.js";
import { createBill } from "./createBill.js";
import type { ItemInput } from "./billInput.js";
import { fyLabel, fyStartOf, todayISO } from "./fy.js";

/** One line of a repeat bill. `years_back`: 1 for work about the year before (an income tax return made in June 2027 is for FY 2026-27). */
export type RepeatItem = Omit<ItemInput, "fy_start"> & { years_back: number };
export interface RepeatBill {
  id: number; client_id: number; client_name: string; client_deleted: boolean; items: RepeatItem[]; notes: string | null; every_months: number; on_day: number;
  next_on: string; ends_on: string | null; automatic: boolean; active: boolean; last_error: string | null; created_by: number; bills: number; last_bill_no: string | null;
}

export const REPEAT_COLUMNS = `r.id, r.client_id, c.name AS client_name, (${FORMAL_SQL}) AS client_title, c.is_deleted AS client_deleted, r.items, r.notes, r.every_months, r.on_day, r.next_on::text AS next_on,
  r.ends_on::text AS ends_on, r.automatic, r.active, r.last_error, r.created_by,
  (SELECT COUNT(*) FROM bills b WHERE b.repeat_id = r.id)::int AS bills, (SELECT b.bill_no FROM bills b WHERE b.repeat_id = r.id ORDER BY b.id DESC LIMIT 1) AS last_bill_no`;

/** The same day some months later, or the month's last day when it is shorter (31 January, 28 February, 31 March). */
export function addMonths(iso: string, months: number, day: number): string {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)) - 1 + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** {month}, {last month}, {fy} and {last fy} in a line's words, for a bill of this date. */
export function fillWords(text: string, on: string): string {
  const name = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
  const words: Record<string, string> = { month: name(on), "last month": name(addMonths(on, -1, 1)), fy: fyLabel(fyStartOf(on)), "last fy": fyLabel(fyStartOf(on) - 1) };
  return text.replace(/\{(month|last month|fy|last fy)\}/gi, (_m, k: string) => words[k.toLowerCase()]);
}

export const itemsFor = (items: RepeatItem[], on: string): ItemInput[] =>
  items.map(({ years_back, ...i }) => ({
    ...i, description: fillWords(i.description, on).slice(0, 300), details: i.details ? fillWords(i.details, on).slice(0, 500) : null,
    fy_start: i.kind === "reimbursement" ? null : fyStartOf(on) - years_back,
  }));

/** Makes the bill that is next and moves the repeat on. The bill is dated the day it fell due, so nothing changes if the PC was off. */
export async function makeNext(q: Queryable, r: RepeatBill, userId: number): Promise<number> {
  const id = await createBill(q, { clientId: r.client_id, billDate: r.next_on, fyStart: fyStartOf(r.next_on), notes: r.notes, items: itemsFor(r.items, r.next_on), repeatId: r.id, userId });
  await moveOn(q, r);
  return id;
}

export async function moveOn(q: Queryable, r: RepeatBill): Promise<void> {
  const next = addMonths(r.next_on, r.every_months, r.on_day);
  await q.query("UPDATE repeat_bills SET next_on = $2::date, active = $3, last_error = NULL WHERE id = $1", [r.id, next, !(r.ends_on && next > r.ends_on)]);
}

/** Makes every automatic bill that has fallen due. Each is its own transaction: one that fails keeps its reason and does not stop the others. */
export async function runRepeats(db: Db, files: ClientFiles, today: string = todayISO()): Promise<{ made: number; failed: number }> {
  const result = { made: 0, failed: 0 };
  const due = (await db.query<{ id: number }>("SELECT id FROM repeat_bills WHERE active AND automatic AND next_on <= $1::date ORDER BY next_on, id", [today])).rows;
  for (const { id } of due) {
    for (let n = 0; n < 24; n++) {
      try {
        const bill = await db.tx(async (q) => {
          // Locked and read again, so two runs at the same moment can never make the same bill twice.
          await q.query("SELECT 1 FROM repeat_bills WHERE id = $1 FOR UPDATE", [id]);
          const r = (await q.query<RepeatBill>(`SELECT ${REPEAT_COLUMNS} FROM repeat_bills r JOIN clients c ON c.id = r.client_id WHERE r.id = $1 AND r.active AND r.automatic AND r.next_on <= $2::date`, [id, today])).rows[0];
          if (!r) return null;
          const made = await makeNext(q, r, r.created_by);
          await logActivity(q, null, "Repeat bill made by itself", (await q.query<{ d: string }>("SELECT 'Bill ' || b.bill_no || ', ' || c.name AS d FROM bills b JOIN clients c ON c.id = b.client_id WHERE b.id = $1", [made])).rows[0].d);
          return made;
        });
        if (bill === null) break;
        result.made++;
        await files.syncBill(bill);
      } catch (e) {
        result.failed++;
        await db.query("UPDATE repeat_bills SET last_error = $2 WHERE id = $1", [id, (e as Error).message]);
        break;
      }
    }
  }
  return result;
}

/** At the start and every hour after it. */
export function startRepeatSchedule(db: Db, files: ClientFiles): void {
  const go = () => runRepeats(db, files).then((r) => (r.made || r.failed) && console.log(`repeat bills: ${r.made} made, ${r.failed} failed`)).catch((e) => console.error("repeat bills failed:", (e as Error).message));
  void go();
  setInterval(go, 60 * 60_000).unref();
}
