import fs from "node:fs/promises";
import path from "node:path";
import type { AppOptions } from "../config.js";
import type { Db } from "../db/index.js";
import { loadSettings, loadImage } from "../routes/settings.js";
import { vaultMissing } from "./vault.js";
import type { Backups } from "./backups.js";
import type { ClientFiles } from "./clientFiles.js";
import { todayISO } from "./fy.js";
import { loadMailSettings } from "./mailer.js";
import { dueClients, loadReminderSettings } from "./reminders.js";

export const SETUP_KEYS = ["firm", "payment", "gst", "account", "mail", "backup", "folders", "key", "logo", "services", "clients", "contacts", "reminders", "payroll"] as const;
export type SetupKey = (typeof SETUP_KEYS)[number];
/** Steps a firm may decide it does not want. The rest are needed for the software to work properly. */
export const SKIPPABLE: SetupKey[] = ["payment", "account", "mail", "backup", "logo", "services", "clients", "contacts", "reminders", "payroll"];

export interface SetupItem {
  key: SetupKey;
  title: string;
  /** done, missing (never filled in), problem (was fine and has stopped working) or skipped ("not needed"). */
  state: "done" | "missing" | "problem" | "skipped";
  /** Needed for the software to work properly. The others are suggestions. */
  required: boolean;
  /** What exactly is empty or wrong, or what is in place. */
  detail: string;
  /** Why it matters. */
  why: string;
  skippable: boolean;
}

/** Looks at every setting the software needs and says which are empty, and what has stopped working. */
export async function setupStatus(db: Db, app: AppOptions, files: ClientFiles, backups: Backups) {
  const [org, mail, rem, logo, backup] = await Promise.all([loadSettings(db), loadMailSettings(db), loadReminderSettings(db), loadImage(db, "logo"), backups.status()]);
  const stored = Object.fromEntries((await db.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key IN ('mail_ok_at', 'mail_error', 'setup_skipped')")).rows.map((r) => [r.key, r.value]));
  const skipped = new Set((stored.setup_skipped ?? "").split(",").filter(Boolean));
  const n = (
    await db.query<{ services: number; clients: number; bills: number; admins: number; employees: number; partners: number }>(
      `SELECT (SELECT COUNT(*) FROM services WHERE is_active)::int AS services, (SELECT COUNT(*) FROM clients WHERE NOT is_deleted)::int AS clients, (SELECT COUNT(*) FROM bills)::int AS bills,
              (SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active AND COALESCE(email, '') <> '')::int AS admins,
              (SELECT COUNT(*) FROM employees)::int AS employees, (SELECT COUNT(*) FROM partners)::int AS partners`,
    )
  ).rows[0];
  const items: SetupItem[] = [];
  const add = (key: SetupKey, title: string, required: boolean, why: string, problem: string | null, missing: string[] | string | null, done: string) => {
    const empty = Array.isArray(missing) ? (missing.length ? `Still empty: ${missing.join(", ")}` : null) : missing;
    const skippable = SKIPPABLE.includes(key);
    const skip = skippable && skipped.has(key);
    items.push({ key, title, required, why, skippable, state: skip ? "skipped" : problem ? "problem" : empty ? "missing" : "done", detail: skip ? "You chose not to use this" : (problem ?? empty ?? done) });
  };
  const blank = (pairs: [string, unknown][]) => pairs.filter(([, v]) => !String(v ?? "").trim()).map(([label]) => label);

  // First, because nothing with an account number can be saved before this is solved.
  if (vaultMissing())
    add("key", "Reading PAN and account numbers", true, "They are stored encrypted, and the key is not on this PC because the data came from another one. Nothing is lost yet.",
      "PAN, account numbers and the mail password can't be read on this PC yet. Log out, then log in with the password that was in use when the backup was made.", null, "");
  add("firm", "Your firm's details", true, "Printed at the top of every bill, credit note, receipt, statement and payslip.", null,
    blank([["firm name", org.org_name], ["address", org.org_address], ["mobile number", org.org_mobile], ["firm email", org.org_email]]), org.org_name);
  if (org.gst_enabled)
    add("gst", "Your GSTIN", true, "GST is being charged on new bills, and a tax invoice must show your GSTIN.", null, blank([["GSTIN", org.org_gstin], ["state", org.org_state]]), org.org_gstin);
  const bank = blank([["account number", org.bank_account_number], ["IFSC code", org.bank_ifsc]]);
  add("payment", "Where clients pay you", true, "Printed on bills and written into every payment reminder. Without it a client can't tell where to pay.", null,
    org.upi_id.trim() || !bank.length ? null : bank.length === 2 ? "Still empty: bank account and UPI ID (one of them is enough)" : bank, org.upi_id || `${org.bank_name} ${org.bank_ifsc}`.trim());
  add("account", "Your own email", true, "\u201cForgot password\u201d sends its link here. Without it, a forgotten password locks you out.", null, n.admins ? null : ["your email address"], "Saved");
  const untested = !stored.mail_ok_at;
  add("mail", "Sending emails", true, "Receipts, payment reminders and payslips go out by email from this address.",
    stored.mail_error ? `Emails are not going out. ${stored.mail_error}` : null,
    mail.host && mail.from ? (mail.user && !mail.password ? ["mail password"] : untested ? "Saved, but not tested yet. Send a test email." : null) : "Not set up yet", `Sending from ${mail.from}`);
  if (backup.enabled)
    add("backup", "A second backup copy", true, "Backups are made every day, but only on this computer. If its disk fails, they go with it.",
      backup.lastError ? `The last backup had a problem: ${backup.lastError}` : null, backup.copyDir ? null : "No second place chosen yet", `Also copied to ${backup.copyDir}`);
  const folder = files.status();
  if (folder.enabled && folder.lastError) add("folders", "Client folders", true, "Every client has a folder with a copy of their bills.", `The last update failed: ${folder.lastError}`, null, "");

  const due = await dueClients(db, todayISO());
  const unreachable = due.filter((c) => !c.client_phone && !c.client_email);
  // A copy made for one firm has its logo already: nothing to upload.
  if (!logo?.builtIn) add("logo", "Your logo", false, "Printed on bills, receipts and payslips.", null, logo ? null : "No logo yet", "Saved");
  add("services", "Your services and usual fees", false, "Pick them from a list when making a bill, instead of typing.", null, n.services ? null : "No services yet", `${n.services} saved`);
  add("clients", "Your clients", false, "Add clients before the first bill.", null, n.clients ? null : "No clients yet", `${n.clients} saved`);
  if (unreachable.length)
    add("contacts", "Clients who can't be reminded", false, "A reminder needs a mobile number or an email address.", null, `Owe money, but have neither: ${unreachable.slice(0, 5).map((c) => c.client_name).join(", ")}${unreachable.length > 5 ? ` and ${unreachable.length - 5} more` : ""}`, "");
  add("reminders", "Automatic reminder emails", false, "Clients with unpaid bills are emailed by themselves. You choose when they start.", null, rem.email_on ? null : "Off until you switch them on", "On");
  if (app.payroll) add("payroll", "Employees and partners", false, "Needed only for payroll.", null, n.employees || n.partners ? null : "None added yet", `${n.employees} employees, ${n.partners} partners`);

  const open = (i: SetupItem) => i.state === "missing" || i.state === "problem";
  return {
    items,
    /** Needed things that are empty or broken: the alert on every page. */
    needed: items.filter((i) => i.required && open(i)).length,
    problems: items.filter((i) => i.required && i.state === "problem").length,
    /** A new installation: not used yet, with something still to fill in. */
    fresh: n.clients === 0 && n.bills === 0 && items.some((i) => i.required && open(i)),
  };
}

/** Places on a Windows PC that would do for the second backup copy: other drives, and OneDrive or Google Drive folders. */
export async function backupPlaces(platform = process.platform): Promise<{ label: string; path: string }[]> {
  if (platform !== "win32") return [];
  const found: { label: string; path: string }[] = [];
  const there = (p: string) => fs.access(p).then(() => true, () => false);
  const users = "C:\\Users";
  for (const user of await fs.readdir(users).catch(() => [] as string[])) {
    for (const f of await fs.readdir(path.join(users, user)).catch(() => [] as string[])) {
      if (/^OneDrive/i.test(f) || /^(My Drive|Google Drive)$/i.test(f)) found.push({ label: `${f} (${user})`, path: path.join(users, user, f, "Billing backups") });
    }
  }
  for (const letter of "DEFGHIJKLMNOPQRSTUVWXYZ") if (await there(`${letter}:\\`)) found.push({ label: `Drive ${letter}:`, path: `${letter}:\\Billing backups` });
  return found;
}
