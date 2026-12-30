import nodemailer from "nodemailer";
import type { Db, Queryable } from "../db/index.js";
import { HttpError } from "./errors.js";

/**
 * Sends email through the firm's own mail server (SMTP), set up by an admin under Settings → Email.
 * Used for password reset links and for emailing payment receipts to clients. Works with Gmail (smtp.gmail.com, port 587, an "app password"), Outlook / Microsoft
 * 365 (smtp.office365.com, 587), Zoho, or any provider that gives SMTP details.
 */

export interface MailSettings {
  host: string;
  port: number;
  /** true = SSL from the start (usually port 465); false = upgrade with STARTTLS (usually port 587). */
  secure: boolean;
  user: string;
  password: string;
  from: string;
  /** The address staff type to open the software, e.g. http://OFFICE-PC:4000. Used in links inside emails. */
  appUrl: string;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Files sent with the email, e.g. a receipt as a PDF. */
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
  /** Logs in to the mail server without sending anything. Throws a message a person can act on. */
  check?(): Promise<void>;
}

const KEYS = ["smtp_host", "smtp_port", "smtp_secure", "smtp_user", "smtp_password", "smtp_from", "app_url"] as const;

export async function loadMailSettings(q: Queryable): Promise<MailSettings> {
  const { rows } = await q.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key = ANY($1::text[])", [KEYS]);
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    host: m.smtp_host ?? "",
    port: Number(m.smtp_port || 587),
    secure: m.smtp_secure === "true",
    user: m.smtp_user ?? "",
    password: m.smtp_password ?? "",
    from: m.smtp_from ?? "",
    appUrl: m.app_url ?? "",
  };
}

export const mailConfigured = (s: MailSettings) => Boolean(s.host && s.from);

const APP_PASSWORDS = "https://myaccount.google.com/apppasswords";
const save = (q: Queryable, key: string, value: string) =>
  q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);

/** Remembers that the mail server accepted us, or why it did not, for the setup check. */
export async function recordMail(q: Queryable, error: string | null) {
  await save(q, "mail_error", error ?? "");
  if (error === null) await save(q, "mail_ok_at", new Date().toISOString());
}

/**
 * What went wrong with the mail server in words a person can act on. `setup` is true when the settings themselves are at
 * fault (so every email will fail), false for one bad address or an email that was turned down.
 */
export function explainMailError(e: { code?: string; responseCode?: number; message: string }, host: string): { message: string; setup: boolean } {
  const google = /(gmail|google)/i.test(host);
  const microsoft = /(office365|outlook|hotmail)/i.test(host);
  const text = e.message ?? "";
  if (microsoft && /5\.7\.(30|139)|basic authentication|SmtpClientAuthentication/i.test(text))
    return { setup: true, message: "Microsoft refused the login: it no longer accepts a password from programs unless your Microsoft 365 administrator allows it (SMTP AUTH). The simplest way round is to send from a Gmail address." };
  if (e.code === "EAUTH" || [530, 534, 535].includes(e.responseCode ?? 0))
    return {
      setup: true,
      message: google
        ? `Google did not accept the password. It must be a 16-letter app password, not your normal Gmail password. If it worked before, your Google password was probably changed, which cancels app passwords: make a new one at ${APP_PASSWORDS} and save it here.`
        : "The mail server did not accept the username or password. If two-step login is on for this mailbox, make an app password with your email provider and use that.",
    };
  if (["EDNS", "ENOTFOUND", "EAI_AGAIN"].includes(e.code ?? "")) return { setup: true, message: `The mail server "${host}" could not be found. Check that this computer is on the internet and that the server's name is right.` };
  if (["ECONNECTION", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "ESOCKET", "ETLS"].includes(e.code ?? ""))
    return { setup: true, message: `The mail server "${host}" did not answer. Check the internet connection and the port (587 with STARTTLS, or 465 with SSL). An antivirus or office firewall can also block it.` };
  return { setup: false, message: `The mail server refused the email: ${text}` };
}

export interface Provider { provider: "google" | "microsoft" | "microsoft-personal" | "zoho" | "other"; host: string; port: number; secure: boolean }
const via = (provider: Provider["provider"], host: string): Provider => ({ provider, host, port: 587, secure: false });

/** Who runs a mailbox, from its address and (for a firm's own domain) the servers its domain receives mail on. */
export function providerFor(email: string, mx: string[]): Provider {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (/^(gmail|googlemail)\.com$/.test(domain)) return via("google", "smtp.gmail.com");
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) return via("microsoft-personal", "");
  if (/^zoho(mail)?\.in$/.test(domain)) return via("zoho", "smtp.zoho.in");
  if (/^zoho(mail)?\.com$/.test(domain)) return via("zoho", "smtp.zoho.com");
  const servers = mx.map((m) => m.toLowerCase());
  if (servers.some((m) => /(^|\.)(google|googlemail)\.com$/.test(m))) return via("google", "smtp.gmail.com");
  if (servers.some((m) => m.endsWith(".protection.outlook.com"))) return via("microsoft", "smtp.office365.com");
  const zoho = servers.map((m) => /(^|\.)zoho\.(in|com|eu)$/.exec(m)?.[2]).find(Boolean);
  if (zoho) return via("zoho", `smtppro.zoho.${zoho}`);
  return via("other", "");
}

/** The real mailer: reads the settings each time, so a change in Settings applies at once. */
export function createSmtpMailer(db: Db): Mailer {
  async function use(task: (t: ReturnType<typeof nodemailer.createTransport>, s: MailSettings) => Promise<unknown>) {
    const s = await loadMailSettings(db);
    if (!mailConfigured(s)) throw new HttpError(409, "Email is not set up. An admin can add the mail server under Settings → Email.");
    const transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.secure,
      auth: s.user ? { user: s.user, pass: s.password } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
    });
    try {
      await task(transport, s);
    } catch (e) {
      const why = explainMailError(e as Error & { code?: string }, s.host);
      if (why.setup) await recordMail(db, why.message);
      throw new HttpError(502, why.message);
    } finally {
      transport.close();
    }
    await recordMail(db, null);
  }
  return {
    send: (mail) => use((t, s) => t.sendMail({ from: s.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, attachments: mail.attachments })),
    check: () => use((t) => t.verify()),
  };
}
