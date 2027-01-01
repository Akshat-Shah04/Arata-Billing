import { FORMAL_SQL } from "../lib/clientName.js";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { greeting, isFirm } from "../lib/clientName.js";
import { mainContacts } from "../lib/greet.js";
import { HttpError } from "../lib/errors.js";
import { todayISO } from "../lib/fy.js";
import { loadMailSettings, mailConfigured, type Mailer } from "../lib/mailer.js";
import { parsePaging } from "../lib/paging.js";
import {
  DEFAULT_TEXT_OVERDUE, DEFAULT_TEXT_UNPAID, automaticBills, automaticStatus, dueClients, emailReminder, lastAutoRun, loadReminderSettings,
  pickBills, recordReminder, reminderSubject, reminderText,
} from "../lib/reminders.js";
import { requireAdmin } from "../middleware/auth.js";
import { loadSettings } from "./settings.js";

const pick = {
  client_id: z.number().int().positive(),
  bill_ids: z.array(z.number().int().positive()).min(1, "Choose at least one bill").max(100),
};
const draftSchema = z.object({ ...pick, contact_id: z.number().int().positive().nullish() });
const messageField = z.string().trim().min(1, "The message is empty").max(4000);
const emailSchema = z.object({ ...pick, to: z.email("That doesn't look like an email address").max(200), message: messageField });
const whatsappSchema = z.object({ ...pick, message: messageField, phone: z.string().max(20).nullish() });
const offSchema = z.object({ off: z.boolean() });

const template = z
  .string()
  .trim()
  .max(2000)
  .refine((t) => t === "" || t.includes("{bills}"), "The wording must include {bills}, so the client can see what is due");
const settingsSchema = z.object({
  email_on: z.boolean(),
  days_before: z.number().int().min(0).max(30),
  every_days: z.number().int().min(1).max(90),
  max_per_bill: z.number().int().min(1).max(20),
  hour: z.number().int().min(0).max(23),
  skip_sunday: z.boolean(),
  text_unpaid: template,
  text_overdue: template,
});

/**
 * Mounted at /api/reminders.
 *   GET  /                    who owes money, when they were last reminded, and who gets the next automatic email
 *   POST /draft               the message for some of a client's bills
 *   POST /email               send it by email now
 *   POST /whatsapp            note that WhatsApp was opened with it
 *   GET  /log                 every reminder so far, newest first
 *   PUT  /clients/:id, /bills/:id   { off } leave a client or a bill out of reminders
 *   GET, PUT /settings        the automatic emails and the wording (changing them: admin only)
 */
export function reminderRoutes(db: Db, mailer: Mailer): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const today = todayISO();
    const [clients, s, mail, last] = await Promise.all([dueClients(db, today), loadReminderSettings(db), loadMailSettings(db), lastAutoRun(db)]);
    const items = clients.map((c) => ({ ...c, automatic: automaticStatus(c, s, today), automatic_bill_ids: automaticBills(c, s, today).map((b) => b.id) }));
    res.json({
      items,
      today,
      email_on: s.email_on,
      mail_configured: mailConfigured(mail),
      last_run: last,
      totals: {
        clients: items.length,
        balance_paise: items.reduce((t, c) => t + c.balance_paise, 0),
        overdue_paise: items.reduce((t, c) => t + c.overdue_paise, 0),
        overdue_clients: items.filter((c) => c.overdue_paise > 0).length,
        next_run: items.filter((c) => c.automatic_bill_ids.length > 0).length,
      },
    });
  });

  router.post("/draft", async (req, res) => {
    const input = draftSchema.parse(req.body);
    const { client, bills } = await pickBills(db, input.client_id, input.bill_ids);
    const [s, org] = await Promise.all([loadReminderSettings(db), loadSettings(db)]);
    // For a firm: whom to write to. The message greets the one who is chosen.
    const people = (await db.query<any>("SELECT id, name, title, relation, phone, is_main FROM client_contacts WHERE client_id = $1 ORDER BY is_main DESC, id", [client.client_id])).rows;
    const to = (await mainContacts(db, [client.client_id])).get(client.client_id)!;
    const chosen = people.find((p) => p.id === input.contact_id);
    const greet_name = chosen ? greeting(to, chosen) : client.greet_name;
    res.json({ message: reminderText({ ...client, greet_name }, bills, s, org), subject: reminderSubject(bills, org), firm: isFirm(to), people, phone: chosen?.phone ?? client.to_phone });
  });

  router.post("/email", async (req, res) => {
    const input = emailSchema.parse(req.body);
    const { client, bills } = await pickBills(db, input.client_id, input.bill_ids);
    if (!mailConfigured(await loadMailSettings(db))) throw new HttpError(409, "Email is not set up. An admin can add the mail server under Settings → Email.");
    try {
      await emailReminder(db, mailer, { client, bills, to: input.to, message: input.message, automatic: false, userId: req.user!.id });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `The mail server refused the email: ${(e as Error).message}`);
    }
    res.json({ sent_to: input.to });
  });

  router.post("/whatsapp", async (req, res) => {
    const input = whatsappSchema.parse(req.body);
    const { client, bills } = await pickBills(db, input.client_id, input.bill_ids);
    await recordReminder(db, { client, bills, channel: "whatsapp", status: "opened", automatic: false, sentTo: input.phone || client.to_phone, message: input.message, userId: req.user!.id });
    res.status(201).json({ ok: true });
  });

  router.get("/log", async (req, res) => {
    const { page, limit, offset } = parsePaging(req.query);
    const total = (await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM reminders")).rows[0].n;
    const { rows } = await db.query(
      `SELECT r.id, r.channel, r.status, r.automatic, r.sent_to, r.message, r.error, r.total_paise, r.created_at, c.name AS client_name, (${FORMAL_SQL}) AS client_title, u.full_name AS created_by_name,
              (SELECT string_agg(b.bill_no, ', ' ORDER BY b.id) FROM reminder_bills rb JOIN bills b ON b.id = rb.bill_id WHERE rb.reminder_id = r.id) AS bill_nos
       FROM reminders r JOIN clients c ON c.id = r.client_id LEFT JOIN users u ON u.id = r.created_by
       ORDER BY r.id DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    res.json({ items: rows, total, page, limit });
  });

  for (const [path, table] of [["clients", "clients"], ["bills", "bills"]] as const) {
    router.put(`/${path}/:id`, async (req, res) => {
      const { off } = offSchema.parse(req.body);
      const { rowCount } = await db.query(`UPDATE ${table} SET reminders_off = $2 WHERE id = $1`, [Number(req.params.id), off]);
      if (!rowCount) throw new HttpError(404, "Not found");
      res.json({ off });
    });
  }

  const settingsView = async () => ({ ...(await loadReminderSettings(db)), default_text_unpaid: DEFAULT_TEXT_UNPAID, default_text_overdue: DEFAULT_TEXT_OVERDUE });
  router.get("/settings", async (_req, res) => {
    res.json(await settingsView());
  });

  router.put("/settings", requireAdmin, async (req, res) => {
    const s = settingsSchema.parse(req.body);
    if (s.email_on && !mailConfigured(await loadMailSettings(db))) throw new HttpError(409, "Set up the mail server under Settings → Email first, then switch automatic emails on.");
    await db.tx(async (q) => {
      for (const [key, value] of Object.entries(s)) {
        await q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [`reminder_${key}`, String(value)]);
      }
    });
    res.json(await settingsView());
  });

  return router;
}
