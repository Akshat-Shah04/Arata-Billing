import { FORMAL_SQL } from "./clientName.js";
import type { Db, Queryable } from "../db/index.js";
import { loadLogo, loadSettings, type Settings } from "../routes/settings.js";
import { BALANCE_SQL, CREDITED_JOIN, DISCOUNT_JOIN, PAID_JOIN, UNUSED_ADVANCE_SQL, getBill } from "./billData.js";
import { logActivity } from "./activity.js";
import { esc } from "./documentHtml.js";
import { renderBillPdf } from "./documentPdf.js";
import { HttpError } from "./errors.js";
import { greet, mainContacts } from "./greet.js";
import { money, paymentLines, prettyDate } from "./format.js";
import { todayISO } from "./fy.js";
import { addHistory } from "./history.js";
import { signed } from "./signature.js";
import { qrPng, upiLink } from "./upi.js";
import { loadMailSettings, mailConfigured, type Mail, type Mailer } from "./mailer.js";

/**
 * Reminders for unpaid and overdue bills. One message covers one client and lists the bills they owe on.
 *
 * WhatsApp: the software writes the message and opens the chat; a person presses send.
 * Email: sent by hand from the Reminders page, or automatically once a day when switched on. Automatic emails:
 *   - before the due date: one email per bill, when it is due within `days_before` days
 *   - after the due date: every `every_days` days, at most `max_per_bill` times for each bill
 *   - never sooner than `every_days` after the last reminder to that client on any channel, so a client who was
 *     sent a WhatsApp message yesterday does not get an email today
 * A client or a single bill can be left out (reminders_off).
 */

export interface ReminderSettings {
  email_on: boolean;
  days_before: number;
  every_days: number;
  max_per_bill: number;
  /** Hour of the day (0 to 23, this PC's clock) from which the day's emails go out. */
  hour: number;
  skip_sunday: boolean;
  text_unpaid: string;
  text_overdue: string;
}

export const DEFAULT_TEXT_UNPAID = `Namaste {client}.
A reminder for your payment.

{bills}

{payment}

{firm}`;
export const DEFAULT_TEXT_OVERDUE = DEFAULT_TEXT_UNPAID;

/** The wording up to version 1.1.0. Whoever never changed it gets the new one, which does not give the bill's number. */
const OLD_TEXTS = [`Dear {client},

This is a reminder that {amount} is payable towards our professional fees:

{bills}

Kindly arrange the payment by the due date. If you have already paid, please share the payment details so that we can update our records.

{payment}

Regards,
{firm}`, `Dear {client},

As per our records, {amount} is outstanding towards our professional fees:

{bills}

Kindly arrange the payment at the earliest. If you have already paid, please share the payment details so that we can update our records.

{payment}

Regards,
{firm}`];
const wording = (saved: string | undefined, standard: string) => (!saved || OLD_TEXTS.includes(saved.replace(/\r\n/g, "\n").trim()) ? standard : saved);

export async function loadReminderSettings(q: Queryable): Promise<ReminderSettings> {
  const { rows } = await q.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'reminder\\_%'");
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    email_on: m.reminder_email_on === "true",
    days_before: Number(m.reminder_days_before ?? 3),
    every_days: Number(m.reminder_every_days ?? 7),
    max_per_bill: Number(m.reminder_max_per_bill ?? 4),
    hour: Number(m.reminder_hour ?? 10),
    skip_sunday: m.reminder_skip_sunday !== "false",
    text_unpaid: wording(m.reminder_text_unpaid, DEFAULT_TEXT_UNPAID),
    text_overdue: wording(m.reminder_text_overdue, DEFAULT_TEXT_OVERDUE),
  };
}

export interface DueBill {
  id: number;
  bill_no: string;
  bill_date: string;
  due_date: string | null;
  total_paise: number;
  balance_paise: number;
  overdue: boolean;
  days_overdue: number;
  reminders_off: boolean;
  /** Made by a repeat bill. */
  repeat_id: number | null;
  /** Automatic emails already sent for this bill, before and after its due date. */
  auto_before: number;
  auto_overdue: number;
}

export interface DueClient {
  client_id: number;
  client_name: string;
  client_title: string | null;
  /** "Mr. Nilesh Parikh, M/s. Sunrise Traders": how a message greets them, and whose mobile it goes to. */
  greet_name: string;
  to_phone: string | null;
  client_phone: string | null;
  client_email: string | null;
  group_name: string | null;
  reminders_off: boolean;
  bills: DueBill[];
  balance_paise: number;
  overdue_paise: number;
  days_overdue: number;
  /** Received in advance and not used yet: use it on a bill before asking for more. */
  advance_paise: number;
  last_reminder_on: string | null;
  last_reminder_channel: "email" | "whatsapp" | null;
  reminders_sent: number;
}

/** Whole days from one "YYYY-MM-DD" date to another. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Every client with money still due, the most overdue first. */
export async function dueClients(q: Queryable, today: string = todayISO(), clientId: number | null = null): Promise<DueClient[]> {
  const { rows } = await q.query<any>(
    `SELECT b.id, b.bill_no, b.bill_date::text AS bill_date, b.due_date::text AS due_date, b.total_paise, ${BALANCE_SQL}::bigint AS balance_paise,
            b.reminders_off, b.repeat_id, (${UNUSED_ADVANCE_SQL}) AS advance_paise, c.id AS client_id, c.name AS client_name, (${FORMAL_SQL}) AS client_title, c.phone AS client_phone, c.email AS client_email,
            c.reminders_off AS client_off, (SELECT g.name FROM client_groups g WHERE g.id = c.group_id) AS group_name,
            (SELECT COUNT(*) FROM reminder_bills rb JOIN reminders r ON r.id = rb.reminder_id
              WHERE rb.bill_id = b.id AND r.automatic AND r.status = 'sent' AND NOT rb.overdue)::int AS auto_before,
            (SELECT COUNT(*) FROM reminder_bills rb JOIN reminders r ON r.id = rb.reminder_id
              WHERE rb.bill_id = b.id AND r.automatic AND r.status = 'sent' AND rb.overdue)::int AS auto_overdue
     FROM bills b
     JOIN clients c ON c.id = b.client_id
     ${PAID_JOIN}
     ${CREDITED_JOIN}
     ${DISCOUNT_JOIN}
     WHERE b.status = 'active' AND NOT c.is_deleted AND ${BALANCE_SQL} > 0 AND ($1::int IS NULL OR c.id = $1::int)
     ORDER BY b.due_date NULLS LAST, b.bill_date, b.id`,
    [clientId],
  );
  const last = new Map(
    (
      await q.query<{ client_id: number; sent_on: string; channel: "email" | "whatsapp"; n: number }>(
        `SELECT DISTINCT ON (client_id) client_id, sent_on::text AS sent_on, channel, COUNT(*) OVER (PARTITION BY client_id)::int AS n
         FROM reminders WHERE status <> 'failed' ORDER BY client_id, sent_on DESC, id DESC`,
      )
    ).rows.map((r) => [r.client_id, r]),
  );

  const clients = new Map<number, DueClient>();
  for (const r of rows) {
    let c = clients.get(r.client_id);
    if (!c) {
      const l = last.get(r.client_id);
      c = {
        client_id: r.client_id, client_name: r.client_name, client_title: r.client_title, greet_name: r.client_name, to_phone: r.client_phone, client_phone: r.client_phone, client_email: r.client_email, group_name: r.group_name,
        reminders_off: r.client_off, bills: [], balance_paise: 0, overdue_paise: 0, days_overdue: 0, advance_paise: r.advance_paise,
        last_reminder_on: l?.sent_on ?? null, last_reminder_channel: l?.channel ?? null, reminders_sent: l?.n ?? 0,
      };
      clients.set(r.client_id, c);
    }
    const days = r.due_date ? daysBetween(r.due_date, today) : 0;
    const overdue = days > 0;
    c.bills.push({
      id: r.id, bill_no: r.bill_no, bill_date: r.bill_date, due_date: r.due_date, total_paise: r.total_paise, balance_paise: r.balance_paise,
      overdue, days_overdue: overdue ? days : 0, reminders_off: r.reminders_off, repeat_id: r.repeat_id, auto_before: r.auto_before, auto_overdue: r.auto_overdue,
    });
    c.balance_paise += r.balance_paise;
    if (overdue) {
      c.overdue_paise += r.balance_paise;
      c.days_overdue = Math.max(c.days_overdue, days);
    }
  }
  for (const [id, a] of await mainContacts(q, [...clients.keys()])) { const g = greet(a); Object.assign(clients.get(id)!, { greet_name: g.name, to_phone: g.phone }); }
  return [...clients.values()].sort((a, b) => b.days_overdue - a.days_overdue || b.balance_paise - a.balance_paise || a.client_name.localeCompare(b.client_name));
}

/** The bills that would go in this client's automatic email today (empty = no email today). */
export function automaticBills(c: DueClient, s: ReminderSettings, today: string): DueBill[] {
  if (c.reminders_off || !c.client_email || c.advance_paise > 0) return [];
  const since = c.last_reminder_on ? daysBetween(c.last_reminder_on, today) : Infinity;
  if (since < 1) return []; // already reminded today
  const bills = c.bills.filter((b) => !b.reminders_off);
  const before = s.days_before > 0 ? bills.filter((b) => !b.overdue && b.due_date && daysBetween(today, b.due_date) <= s.days_before && b.auto_before === 0) : [];
  const after = since >= s.every_days ? bills.filter((b) => b.overdue && b.auto_overdue < s.max_per_bill) : [];
  return [...after, ...before];
}

/** Why a client will not get an automatic email, or null when they can. Shown on the Reminders page. */
export function automaticStatus(c: DueClient, s: ReminderSettings, today: string): string {
  if (c.reminders_off) return "Reminders off";
  if (!c.client_email) return "No email address";
  if (c.advance_paise > 0) return "Has an advance";
  if (automaticBills(c, s, today).length) return "Next run";
  const bills = c.bills.filter((b) => !b.reminders_off);
  if (!bills.length) return "Reminders off";
  const waiting = bills.some((b) => (b.overdue ? b.auto_overdue < s.max_per_bill : b.due_date && s.days_before > 0 && b.auto_before === 0));
  return waiting ? "Later" : bills.some((b) => b.overdue) ? "Limit reached" : "Later";
}

/** One bill: what is due, when it was issued and when it is due. Several: a line each, and the total. The bill's number is left out on purpose. */
export function billLines(bills: DueBill[]): string {
  if (bills.length === 1) {
    const b = bills[0];
    return [`Amount: ${money(b.balance_paise)}`, `Issued on: ${prettyDate(b.bill_date)}`, b.due_date && `Due date: ${prettyDate(b.due_date)}`].filter(Boolean).join("\n");
  }
  return [...bills.map((b, n) => `${n + 1}. ${money(b.balance_paise)}, issued on ${prettyDate(b.bill_date)}${b.due_date ? `, due date ${prettyDate(b.due_date)}` : ""}`), `Total: ${money(bills.reduce((t, b) => t + b.balance_paise, 0))}`].join("\n");
}

/** How to pay: what is filled in under Settings, or else the usual ways. */
export function payText(org: Settings): string {
  const bank = paymentLines(org).filter(([k]) => k !== "UPI ID");
  const ways = [org.upi_id && `Pay by UPI: ${org.upi_id}`, bank.length > 1 && `${org.upi_id ? "Or by" : "Pay by"} bank transfer:\n${bank.map(([k, v]) => `${k}: ${v}`).join("\n")}`].filter(Boolean);
  return [ways.length ? ways.join("\n") : "Pay by: UPI, bank transfer, cheque or cash", org.payment_instructions].filter(Boolean).join("\n");
}

/** The message for these bills, from the wording saved in the reminder settings. */
export function reminderText(c: { client_name: string; greet_name?: string }, bills: DueBill[], s: ReminderSettings, org: Settings): string {
  const values: Record<string, string> = {
    client: c.greet_name || c.client_name,
    amount: money(bills.reduce((t, b) => t + b.balance_paise, 0)),
    bills: billLines(bills),
    payment: payText(org),
    firm: [org.org_name, org.org_mobile && `Mobile: ${org.org_mobile}`].filter(Boolean).join("\n"),
  };
  const template = bills.some((b) => b.overdue) ? s.text_overdue : s.text_unpaid;
  // A placeholder with nothing to show leaves no gap behind.
  return template.replace(/\{(client|amount|bills|payment|firm)\}/g, (_m, k: string) => values[k]).replace(/\n{3,}/g, "\n\n").trim();
}

export const reminderSubject = (bills: DueBill[], org: Settings): string =>
  `${bills.some((b) => b.overdue) ? "Payment overdue" : "Payment reminder"}${org.org_name ? ` from ${org.org_name}` : ""}`;

/** The client's outstanding bills with these ids. Refuses anything already paid, cancelled or not theirs. */
export async function pickBills(q: Queryable, clientId: number, billIds: number[]): Promise<{ client: DueClient; bills: DueBill[] }> {
  const client = (await dueClients(q, todayISO(), clientId))[0];
  if (!client) throw new HttpError(409, "Nothing is due from this client any more");
  const bills = client.bills.filter((b) => billIds.includes(b.id));
  if (bills.length !== new Set(billIds).size) throw new HttpError(409, "One of these bills is no longer due. Refresh the page and try again.");
  return { client, bills };
}

interface RecordInput {
  client: DueClient; bills: DueBill[]; channel: "email" | "whatsapp"; status: "sent" | "opened" | "failed"; automatic: boolean;
  sentTo: string | null; message: string; error?: string; userId: number | null;
}

/** Saves the reminder, and notes it in each bill's history when a person sent it. */
export async function recordReminder(db: Db, r: RecordInput): Promise<number> {
  return db.tx(async (q) => {
    const id = (
      await q.query<{ id: number }>(
        `INSERT INTO reminders (client_id, channel, status, automatic, sent_to, message, error, total_paise, sent_on, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [r.client.client_id, r.channel, r.status, r.automatic, r.sentTo, r.message, r.error ?? null, r.bills.reduce((t, b) => t + b.balance_paise, 0), todayISO(), r.userId],
      )
    ).rows[0].id;
    for (const b of r.bills) {
      await q.query("INSERT INTO reminder_bills (reminder_id, bill_id, balance_paise, overdue) VALUES ($1, $2, $3, $4)", [id, b.id, b.balance_paise, b.overdue]);
      if (r.userId !== null && r.status !== "failed") {
        await addHistory(q, {
          billId: b.id, userId: r.userId, action: "reminder_sent",
          summary: r.channel === "email" ? `Payment reminder emailed to ${r.sentTo}` : "Payment reminder opened in WhatsApp",
        });
      }
    }
    return id;
  });
}

const MAX_PDFS = 5;

/** Emails one client about these bills, with the bills attached as PDFs, and records it (also when it fails). */
export async function emailReminder(db: Db, mailer: Mailer, o: { client: DueClient; bills: DueBill[]; to: string; message: string; automatic: boolean; userId: number | null }): Promise<void> {
  const [org, logo] = await Promise.all([loadSettings(db), loadLogo(db)]);
  const attachments: NonNullable<Mail["attachments"]> = [];
  for (const b of o.bills.slice(0, MAX_PDFS)) {
    const bill = await getBill(db, b.id);
    if (bill) attachments.push({ filename: `Bill of ${prettyDate(b.bill_date)}${o.bills.filter((x) => x.bill_date === b.bill_date).length > 1 ? ` (${o.bills.indexOf(b) + 1})` : ""}.pdf`, content: await renderBillPdf(bill, await signed(db, org, { kind: "bill", no: bill.bill_no, name: bill.client_name, on: bill.bill_date, paise: bill.total_paise }), logo), contentType: "application/pdf" });
  }
  const due = o.bills.reduce((t, b) => t + b.balance_paise, 0);
  const link = upiLink(org, due, "Professional fees");
  if (link) attachments.push({ filename: `Scan to pay ${money(due).replace(/[^\d.,]/g, "")}.png`, content: await qrPng(link), contentType: "image/png" });
  const record = { client: o.client, bills: o.bills, channel: "email" as const, automatic: o.automatic, sentTo: o.to, message: o.message, userId: o.userId };
  try {
    await mailer.send({
      to: o.to,
      subject: reminderSubject(o.bills, org),
      text: o.message,
      html: `<div style="font:15px/1.5 Segoe UI,Arial,sans-serif;white-space:pre-line">${esc(o.message)}</div>`,
      attachments,
    });
  } catch (e) {
    await recordReminder(db, { ...record, status: "failed", error: (e as Error).message });
    throw e;
  }
  await recordReminder(db, { ...record, status: "sent" });
}

export interface AutoRun { ran_on: string; sent: number; failed: number; note: string }

const setSetting = (q: Queryable, key: string, value: string) =>
  q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);

export async function lastAutoRun(q: Queryable): Promise<AutoRun | null> {
  const v = (await q.query<{ value: string }>("SELECT value FROM settings WHERE key = 'reminder_last_run'")).rows[0]?.value;
  return v ? (JSON.parse(v) as AutoRun) : null;
}

/**
 * Sends the day's automatic emails, once a day. Called every few minutes; returns null when there is nothing to do yet.
 * If the PC was off at the chosen hour, the emails go out when it is next on that day.
 */
export async function runAutomaticReminders(db: Db, mailer: Mailer, now: Date = new Date()): Promise<AutoRun | null> {
  const s = await loadReminderSettings(db);
  const today = todayISO(now);
  if (!s.email_on || now.getHours() < s.hour || (s.skip_sunday && now.getDay() === 0)) return null;
  if (!mailConfigured(await loadMailSettings(db))) return null;
  if ((await lastAutoRun(db))?.ran_on === today) return null;

  // Marked as run before the first email, so a restart half way through can never send the same emails twice in a day.
  await setSetting(db, "reminder_last_run", JSON.stringify({ ran_on: today, sent: 0, failed: 0, note: "Started but did not finish" } satisfies AutoRun));
  const org = await loadSettings(db);
  const run: AutoRun = { ran_on: today, sent: 0, failed: 0, note: "" };
  let failuresInARow = 0;
  for (const c of await dueClients(db, today)) {
    const bills = automaticBills(c, s, today);
    if (!bills.length) continue;
    try {
      await emailReminder(db, mailer, { client: c, bills, to: c.client_email!, message: reminderText(c, bills, s, org), automatic: true, userId: null });
      run.sent++;
      failuresInARow = 0;
    } catch (e) {
      run.failed++;
      run.note = (e as Error).message;
      if (++failuresInARow === 3) {
        run.note = `Stopped after three failures in a row: ${run.note}`;
        break;
      }
    }
  }
  await setSetting(db, "reminder_last_run", JSON.stringify(run));
  if (run.sent || run.failed) await logActivity(db, null, "Automatic reminders sent", `${run.sent} sent${run.failed ? `, ${run.failed} failed` : ""}`);
  return run;
}

/** Checks every 10 minutes whether the day's emails are due. */
export function startReminderSchedule(db: Db, mailer: Mailer): NodeJS.Timeout {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await runAutomaticReminders(db, mailer);
      if (r) console.log(`payment reminders: ${r.sent} sent, ${r.failed} failed${r.note ? ` (${r.note})` : ""}`);
    } catch (e) {
      console.error("payment reminders failed:", (e as Error).message);
    } finally {
      busy = false;
    }
  };
  setTimeout(tick, 60_000).unref();
  const timer = setInterval(tick, 10 * 60_000);
  timer.unref();
  return timer;
}
