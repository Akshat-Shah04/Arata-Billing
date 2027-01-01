import { prettyDate } from "../src/lib/format.js";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { addDays, todayISO } from "../src/lib/fy.js";
import type { Mail, Mailer } from "../src/lib/mailer.js";
import { automaticBills, daysBetween, dueClients, loadReminderSettings, runAutomaticReminders } from "../src/lib/reminders.js";
import { VERSION } from "../src/lib/version.js";
import { annualTaxNewRegime, partnerRemunerationLimit, partnerTds } from "../src/lib/tax.js";

let db: Db;
let api: ReturnType<typeof request>;
let admin = "";
const auth = (t = admin) => ({ Authorization: `Bearer ${t}` });
const sent: Mail[] = [];
let refuse = false;
const mailer: Mailer = { async send(m) { if (refuse) throw new Error("mailbox unavailable"); sent.push(m); } };
const RS = 100;
const binary = (res: any, cb: (e: Error | null, b?: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};
const ok = (res: any, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body;
};
const get = async (url: string) => ok(await api.get(url).set(auth()));
const post = async (url: string, body: object = {}, status = 200) => ok(await api.post(url).set(auth()).send(body), status);
const put = async (url: string, body: object, status = 200) => ok(await api.put(url).set(auth()).send(body), status);

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, mailer, { name: "Arata Associates LLP", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'The Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  admin = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
});
afterAll(async () => { await db.close(); });

describe("one administrator, no staff accounts", () => {
  it("says what this copy is before logging in, and nothing private", async () => {
    expect((await api.get("/api/app")).body).toEqual({ version: VERSION, name: "Arata Associates LLP", single_admin: true, payroll: true, mark_version: 0,
      place: "main", asked: null, desk_on: false, attend_on: false });
  });

  it("refuses to list, add or change accounts", async () => {
    await ok(await api.get("/api/users").set(auth()), 403);
    await ok(await api.post("/api/users").set(auth()).send({ username: "asha", password: "asha-password", full_name: "Asha", role: "staff" }), 403);
    await ok(await api.patch("/api/users/1").set(auth()).send({ role: "staff" }), 403);
    expect((await db.query("SELECT 1 FROM users")).rowCount).toBe(1);
  });

  it("does not let any other account in, even one already in a restored database", async () => {
    const hash = await bcrypt.hash("other-password", 4);
    await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('old.staff', $1, 'Old', 'staff'), ('second.admin', $1, 'Second', 'admin')", [hash]);
    for (const username of ["old.staff", "second.admin"]) ok(await api.post("/api/auth/login").send({ username, password: "other-password" }), 403);
    await db.query("DELETE FROM users WHERE username IN ('old.staff', 'second.admin')");
  });

  it("changes the administrator's own details and password only with the current password", async () => {
    const body = { full_name: "The Admin", email: "admin@example.com" };
    ok(await api.put("/api/auth/account").set(auth()).send({ ...body, current_password: "wrong", new_password: "second-password" }), 400);
    ok(await api.put("/api/auth/account").set(auth()).send({ ...body, current_password: "first-password", new_password: "short" }), 400);
    const r = ok(await api.put("/api/auth/account").set(auth()).send({ ...body, current_password: "first-password", new_password: "second-password" }));
    admin = r.token;
    expect((await get("/api/auth/account")).email).toBe("admin@example.com");
    ok(await api.post("/api/auth/login").send({ username: "admin", password: "first-password" }), 401);
    ok(await api.post("/api/auth/login").send({ username: "admin", password: "second-password" }));
  });

  it("keeps payroll out of a copy that does not have it, and staff accounts working there", async () => {
    const other = request(createApp(db, undefined, undefined, mailer, { name: "Billing Software", singleAdmin: false, payroll: false, documentStyle: "classic" }));
    ok(await other.get("/api/payroll/employees").set(auth()), 404);
    ok(await other.get("/api/users").set(auth()));
  });
});

describe("the firm's letterhead", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

  it("shows the mark before logging in, but lets only the administrator change it", async () => {
    ok(await api.put("/api/settings/mark").set("Content-Type", "image/png").send(png), 401);
    ok(await api.put("/api/settings/mark").set(auth()).set("Content-Type", "image/png").send(Buffer.from("<svg onload=alert(1)>")), 400);
    for (const kind of ["mark", "logo"]) ok(await api.put(`/api/settings/${kind}`).set(auth()).set("Content-Type", "image/png").send(png));
    expect((await api.get("/api/app")).body.mark_version).toBeGreaterThan(0);
    expect((await api.get("/api/app/mark")).headers["content-type"]).toBe("image/png");
  });

  it("keeps the new details when an older screen does not send them, and prints every style", async () => {
    const base = { org_name: "Arata Associates LLP", gst_enabled: false, gst_rate_percent: 18 };
    await put("/api/settings", { ...base, org_mobile: "9825012345", org_mobile2: "98250 54321", org_email: "office@example.com", org_registration: "LLPIN: AAA-0000" });
    await put("/api/settings", { ...base, org_email: "nonsense" }, 400);
    expect(await put("/api/settings", base)).toMatchObject({ org_mobile2: "9825054321", org_email: "office@example.com", org_registration: "LLPIN: AAA-0000" });
    const c = await client();
    const b = await bill(c.id, 100, 5);
    for (const document_style of ["classic", "royal", "letterhead"]) {
      await put("/api/settings", { ...base, document_style });
      const pdf = await api.get(`/api/bills/${b.id}/pdf`).set(auth()).buffer(true).parse(binary as never);
      expect(pdf.body.subarray(0, 5).toString()).toBe("%PDF-");
    }
  });
});

/* ====================================================================== */

const today = todayISO();
let seq = 0;
async function client(extra: object = {}) {
  return post("/api/clients", { name: `Client ${++seq}`, phone: "9825012345", email: `c${seq}@example.com`, ...extra }, 201);
}
/** A bill whose due date is `dueIn` days from today (negative = overdue). */
async function bill(clientId: number, rupees: number, dueIn: number) {
  const due = addDays(today, dueIn);
  return post("/api/bills", { client_id: clientId, bill_date: addDays(due, -15), due_date: due, items: [{ description: "Accounting", quantity: 1, unit_price_paise: rupees * RS }] }, 201);
}
const settings = { email_on: true, days_before: 3, every_days: 7, max_per_bill: 2, hour: 10, skip_sunday: false, text_unpaid: "", text_overdue: "" };
/** 11 in the morning, `days` from today. */
const at = (days: number, hour = 11) => { const d = new Date(`${addDays(today, days)}T00:00:00`); d.setHours(hour); return d; };
const find = async (id: number) => (await get("/api/reminders")).items.find((c: any) => c.client_id === id);

describe("payment reminders", () => {
  beforeEach(async () => {
    sent.length = 0;
    refuse = false;
    await db.exec("DELETE FROM reminder_bills; DELETE FROM reminders; DELETE FROM settings WHERE key = 'reminder_last_run'; UPDATE bills SET status = 'cancelled'");
  });

  it("needs the mail server before automatic emails can be switched on", async () => {
    await put("/api/reminders/settings", settings, 409);
    await put("/api/settings/mail", { smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: "x", smtp_from: "billing@example.com", app_url: "" });
    await put("/api/reminders/settings", { ...settings, text_overdue: "Please pay us" }, 400); // no {amount} or {bills}
    expect((await put("/api/reminders/settings", settings)).email_on).toBe(true);
  });

  it("lists only clients who still owe money, with part payments taken off, most overdue first", async () => {
    const [a, b, c] = [await client(), await client(), await client()];
    const part = await bill(a.id, 5000, -10);
    await post(`/api/bills/${part.id}/payments`, { amount_paise: 2000 * RS, method: "upi" }, 201);
    await bill(b.id, 9000, 5);
    const full = await bill(c.id, 1000, -30);
    await post(`/api/bills/${full.id}/payments`, { amount_paise: 1000 * RS, method: "cash" }, 201);
    const r = await get("/api/reminders");
    expect(r.items.map((x: any) => [x.client_id, x.balance_paise, x.overdue_paise, x.days_overdue])).toEqual([[a.id, 3000 * RS, 3000 * RS, 10], [b.id, 9000 * RS, 0, 0]]);
    expect(r.totals).toMatchObject({ clients: 2, balance_paise: 12000 * RS, overdue_paise: 3000 * RS, overdue_clients: 1 });
  });

  it("writes one message for all the bills, with what is due on each", async () => {
    await put("/api/settings", { org_name: "Arata Associates LLP", org_mobile: "9825012345", upi_id: "arata@bank", gst_enabled: false, gst_rate_percent: 18 });
    const a = await client();
    const [x, y] = [await bill(a.id, 5000, -10), await bill(a.id, 2500, 2)];
    const d = await post("/api/reminders/draft", { client_id: a.id, bill_ids: [x.id, y.id] });
    for (const s of [`Namaste ${a.name}.`, "1. ₹5,000.00, issued on ", "2. ₹2,500.00, issued on ", ", due date ", "Total: ₹7,500.00", "Pay by UPI: arata@bank", "Arata Associates LLP"]) expect(d.message).toContain(s);
    // The bill's number is never given.
    for (const s of [x.bill_no, y.bill_no]) expect(d.message + d.subject).not.toContain(s);
    expect(d.message).not.toMatch(/\{|\n\n\n/);
    expect(d.subject).toBe("Payment overdue from Arata Associates LLP");
    // Someone else's bill, or one paid meanwhile, is refused.
    const b = await client();
    await post("/api/reminders/draft", { client_id: b.id, bill_ids: [x.id] }, 409);
  });

  it("emails a client by hand with the bill attached, records WhatsApp, and notes both on the bill", async () => {
    const a = await client();
    const x = await bill(a.id, 5000, -10);
    await post("/api/reminders/email", { client_id: a.id, bill_ids: [x.id], to: "boss@client.in", message: "Please pay" });
    expect(sent[0]).toMatchObject({ to: "boss@client.in", text: "Please pay" });
    expect(sent[0].attachments![0].filename).toBe(`Bill of ${prettyDate(x.bill_date)}.pdf`);
    expect(sent[0].attachments![0].content.subarray(0, 5).toString()).toBe("%PDF-");
    await post("/api/reminders/whatsapp", { client_id: a.id, bill_ids: [x.id], message: "Please pay" }, 201);
    expect(await find(a.id)).toMatchObject({ reminders_sent: 2, last_reminder_channel: "whatsapp", last_reminder_on: today });
    const history = (await get(`/api/bills/${x.id}/history`)).items.map((h: any) => h.summary);
    expect(history).toEqual(expect.arrayContaining(["Payment reminder emailed to boss@client.in", "Payment reminder opened in WhatsApp"]));
  });

  it("sends the day's emails once, from the chosen hour, and never on Sunday when that is off", async () => {
    const a = await client();
    await bill(a.id, 5000, -1);
    expect(await runAutomaticReminders(db, mailer, at(0, 9))).toBeNull();
    const sunday = at((7 - at(0).getDay()) % 7);
    await put("/api/reminders/settings", { ...settings, skip_sunday: true });
    expect(await runAutomaticReminders(db, mailer, sunday)).toBeNull();
    await put("/api/reminders/settings", settings);
    expect(await runAutomaticReminders(db, mailer, at(0))).toMatchObject({ sent: 1, failed: 0 });
    expect(await runAutomaticReminders(db, mailer, at(0, 15))).toBeNull();
    expect(sent.map((m) => m.to)).toEqual([a.email]);
    await put("/api/reminders/settings", { ...settings, email_on: false });
    expect(await runAutomaticReminders(db, mailer, at(1))).toBeNull();
    await put("/api/reminders/settings", settings);
  });

  it("reminds once before the due date, then every 7 days up to the limit", async () => {
    const a = await client();
    const x = await bill(a.id, 5000, 2);
    const s = await loadReminderSettings(db);
    // Walks forward a day at a time, recording a sent email whenever the rule says so.
    const days: number[] = [];
    for (let d = 0; d <= 40; d++) {
      const on = addDays(today, d);
      const c = (await dueClients(db, on, a.id))[0];
      const bills = automaticBills(c, s, on);
      if (!bills.length) continue;
      days.push(d);
      const id = (await db.query<{ id: number }>("INSERT INTO reminders (client_id, channel, status, automatic, message, total_paise, sent_on) VALUES ($1, 'email', 'sent', TRUE, 'x', 1, $2) RETURNING id", [a.id, on])).rows[0].id;
      await db.query("INSERT INTO reminder_bills VALUES ($1, $2, 1, $3)", [id, x.id, bills[0].overdue]);
    }
    expect(days).toEqual([0, 7, 14]); // before the due date; then two overdue ones (max_per_bill = 2)
    expect(daysBetween(today, addDays(today, 14))).toBe(14);
  });

  it("holds back after a WhatsApp message, and leaves out clients and bills switched off or without an email", async () => {
    const [a, b, c, d] = [await client(), await client(), await client({ email: "" }), await client()];
    const xs = [await bill(a.id, 100, -5), await bill(b.id, 100, -5), await bill(c.id, 100, -5), await bill(d.id, 100, -5)];
    await post("/api/reminders/whatsapp", { client_id: a.id, bill_ids: [xs[0].id], message: "Hi" }, 201);
    await put(`/api/reminders/clients/${b.id}`, { off: true });
    await put(`/api/reminders/bills/${xs[3].id}`, { off: true });
    expect([(await find(a.id)).automatic, (await find(b.id)).automatic, (await find(c.id)).automatic, (await find(d.id)).automatic]).toEqual(["Later", "Reminders off", "No email address", "Reminders off"]);
    expect(await runAutomaticReminders(db, mailer, at(0))).toMatchObject({ sent: 0, failed: 0 });
  });

  it("records a refused email as failed, does not count it as a reminder, and gives up after three in a row", async () => {
    for (let i = 0; i < 5; i++) await bill((await client()).id, 100, -5);
    refuse = true;
    const r = await runAutomaticReminders(db, mailer, at(0));
    expect(r).toMatchObject({ sent: 0, failed: 3 });
    expect(r!.note).toContain("mailbox unavailable");
    const l = await get("/api/reminders/log");
    expect(l.items[0]).toMatchObject({ status: "failed", automatic: true, error: "mailbox unavailable" });
    expect((await get("/api/reminders")).totals.next_run).toBe(5);
  });
});

/* ====================================================================== */

describe("tax rules", () => {
  it("works out the year's tax under the new regime, with the rebate and marginal relief", () => {
    const t = (rupees: number) => annualTaxNewRegime(2026, rupees * RS)! / RS;
    expect(t(1_275_000)).toBe(0); // taxable exactly 12,00,000
    expect(t(1_300_000)).toBe(26_000); // slab tax 63,750, relief to 25,000, plus 4% cess
    expect(t(1_500_000)).toBe(97_500);
    expect(t(2_475_000)).toBe(312_000); // taxable 24,00,000: 3,00,000 plus cess
    expect(annualTaxNewRegime(2027, 1_500_000 * RS)).toBeNull(); // a year whose slabs are not loaded
    expect(annualTaxNewRegime(2026, 6_000_000 * RS)).toBeNull(); // surcharge
  });

  it("deducts 10% from partners on the whole total once it goes over Rs 20,000", () => {
    expect(partnerTds(20_000 * RS, 0, 0, false)).toBe(0);
    expect(partnerTds(15_000 * RS, 20_000 * RS, 0, false)).toBe(3_500 * RS);
    expect(partnerTds(10_000 * RS, 35_000 * RS, 3_500 * RS, false)).toBe(1_000 * RS);
    expect(partnerTds(15_000 * RS, 0, 0, true)).toBe(1_500 * RS);
    expect(partnerTds(1_000 * RS, 20_000 * RS, 0, false)).toBe(1_000 * RS); // never more than the entry
  });

  it("limits partners' remuneration by book profit", () => {
    const l = (rupees: number) => partnerRemunerationLimit(rupees * RS) / RS;
    expect(l(-50_000)).toBe(300_000);
    expect(l(300_000)).toBe(300_000);
    expect(l(600_000)).toBe(540_000);
    expect(l(1_000_000)).toBe(780_000);
  });
});

describe("payroll", () => {
  beforeAll(() => { refuse = false; });
  const base = { designation: "Accountant", tax_regime: "new", joined_on: "2026-04-01" };
  let hiren: any, nidhi: any;
  const month = (m: string) => get(`/api/payroll/months/${m}`);
  const lineOf = (p: any, e: any) => p.lines.find((l: any) => l.employee_id === e.id);

  it("adds employees with a salary", async () => {
    hiren = await post("/api/payroll/employees", { ...base, name: "Hiren", email: "hiren@example.com", born_on: "1995-01-31", salary: { basic_paise: 10_000 * RS, hra_paise: 3_000 * RS, other_paise: 2_000 * RS } }, 201);
    nidhi = await post("/api/payroll/employees", { ...base, name: "Nidhi", joined_on: "2026-04-16", salary: { basic_paise: 12_000 * RS, hra_paise: 0, other_paise: 0 } }, 201);
    await post("/api/payroll/employees", { ...base, name: "Bad PAN", pan: "123", salary: { basic_paise: 1, hra_paise: 0, other_paise: 0 } }, 400);
  });

  it("only records absences at first; a cut typed by hand reduces the gross and the tax on it", async () => {
    expect((await get("/api/payroll/settings")).cut_absence).toBe(false);
    await put("/api/payroll/attendance", { employee_id: hiren.id, day: "2026-04-06", status: "A" });
    expect(lineOf(await month("2026-04"), hiren)).toMatchObject({ paid_days: 30, unpaid_days: 1, cut_paise: 0, gross_paise: 15_000 * RS });
    const input = { bonus_paise: 0, deduction_paise: 0, tds_paise: null, recovery_paise: null, note: "" };
    // Cut to exactly 12,000: no profession tax either.
    const p = await put(`/api/payroll/months/2026-04/lines/${hiren.id}`, { ...input, cut_paise: 3_000 * RS });
    expect(lineOf(p, hiren)).toMatchObject({ cut_paise: 3_000 * RS, gross_paise: 12_000 * RS, pt_paise: 0, net_paise: 12_000 * RS });
    expect(lineOf(await put(`/api/payroll/months/2026-04/lines/${hiren.id}`, { ...input, cut_paise: 16_000 * RS }), hiren).problem).toContain("salary cut");
    await put(`/api/payroll/months/2026-04/lines/${hiren.id}`, input);
  });

  it("pays by days when that is switched on: absences, half days, and joining in the middle of a month", async () => {
    await put("/api/payroll/settings", { above_paise: 12_000 * RS, amount_paise: 200 * RS, cut_absence: true });
    for (const [d, s] of [["2026-04-06", "A"], ["2026-04-07", "H"], ["2026-04-08", "L"]]) await put("/api/payroll/attendance", { employee_id: hiren.id, day: d, status: s });
    await put("/api/payroll/attendance", { employee_id: nidhi.id, day: "2026-04-10", status: "A" }, 400); // not employed yet
    const p = await month("2026-04");
    expect(p.status).toBe("draft");
    // 28.5 of 30 days: 9,500 + 2,850 + 1,900
    expect(lineOf(p, hiren)).toMatchObject({ paid_days: 28.5, unpaid_days: 1.5, leave_days: 1, basic_paise: 9_500 * RS, hra_paise: 2_850 * RS, other_paise: 1_900 * RS, gross_paise: 14_250 * RS, pt_paise: 200 * RS, tds_paise: 0, net_paise: 14_050 * RS });
    // 15 of 30 days, and under the profession tax limit
    expect(lineOf(p, nidhi)).toMatchObject({ paid_days: 15, gross_paise: 6_000 * RS, pt_paise: 0, net_paise: 6_000 * RS });
  });

  it("charges profession tax only above Rs 12,000, not at it", async () => {
    expect(lineOf(await month("2026-05"), nidhi)).toMatchObject({ gross_paise: 12_000 * RS, pt_paise: 0 });
  });

  it("takes an advance back month by month until it is cleared", async () => {
    await post("/api/payroll/advances", { employee_id: hiren.id, given_on: "2026-04-20", amount_paise: 5_000 * RS, recovery_paise: 3_000 * RS, method: "cash" }, 201);
    expect(lineOf(await month("2026-04"), hiren)).toMatchObject({ recovery_paise: 3_000 * RS, net_paise: 11_050 * RS });
    const april = await post("/api/payroll/months/2026-04/finalise");
    expect(april).toMatchObject({ status: "final", totals: { gross_paise: 20_250 * RS, net_paise: 17_050 * RS } });
    expect(lineOf(await month("2026-05"), hiren).recovery_paise).toBe(2_000 * RS); // only what is left
    await put(`/api/payroll/months/2026-05/lines/${hiren.id}`, { bonus_paise: 0, deduction_paise: 0, tds_paise: null, recovery_paise: 2_500 * RS, note: "" });
    expect((await post("/api/payroll/months/2026-05/finalise", {}, 409)).error).toContain("more than what is due");
    await put(`/api/payroll/months/2026-05/lines/${hiren.id}`, { bonus_paise: 1_500 * RS, cut_paise: 500 * RS, deduction_paise: 100 * RS, tds_paise: null, recovery_paise: null, note: "Festival bonus" });
    expect(lineOf(await month("2026-05"), hiren)).toMatchObject({ gross_paise: 16_000 * RS, net_paise: (16_000 - 200 - 2_000 - 100) * RS });
  });

  it("keeps a finalised month fixed until it is reopened", async () => {
    await put("/api/payroll/attendance", { employee_id: hiren.id, day: "2026-04-09", status: "A" }, 409);
    await post(`/api/payroll/employees/${hiren.id}/salary`, { month: "2026-04", basic_paise: 1 * RS, hra_paise: 0, other_paise: 0 }, 409);
    await post("/api/payroll/advances", { employee_id: hiren.id, given_on: "2026-04-25", amount_paise: 100, recovery_paise: 100, method: "cash" }, 409);
    await post(`/api/payroll/employees/${hiren.id}/salary`, { month: "2026-06", basic_paise: 20_000 * RS, hra_paise: 0, other_paise: 0 });
    expect(lineOf(await month("2026-04"), hiren).gross_paise).toBe(14_250 * RS);
    expect(lineOf(await month("2026-06"), hiren).gross_paise).toBe(20_000 * RS);

    const id = lineOf(await month("2026-04"), hiren).id;
    await post(`/api/payroll/lines/${id}/pay`, { paid_on: "2026-05-05", method: "bank_transfer", reference: "UTR1" });
    await post("/api/payroll/months/2026-04/reopen", {}, 409); // paid
    await post(`/api/payroll/lines/${id}/unpay`);
    expect((await post("/api/payroll/months/2026-04/reopen")).status).toBe("draft");
    await post("/api/payroll/months/2026-04/finalise");
    await post("/api/payroll/months/2026-05/finalise");
    await post("/api/payroll/months/2026-04/reopen", {}, 409); // a later month is finalised
  });

  it("spreads the year's TDS over the months, and asks for it when it can't be worked out", async () => {
    const senior = await post("/api/payroll/employees", { ...base, name: "Senior", joined_on: "2026-10-01", salary: { basic_paise: 250_000 * RS, hra_paise: 0, other_paise: 0 } }, 201);
    // Six months x 2,50,000 = 15,00,000, tax 97,500, over 6 months
    expect(lineOf(await month("2026-10"), senior).tds_paise).toBe(16_250 * RS);
    const old = await post("/api/payroll/employees", { ...base, name: "Old regime", tax_regime: "old", joined_on: "2026-10-01", salary: { basic_paise: 60_000 * RS, hra_paise: 0, other_paise: 0 } }, 201);
    expect(lineOf(await month("2026-10"), old).problem).toContain("Type the TDS");
    expect((await post("/api/payroll/months/2026-10/finalise", {}, 409)).error).toContain("Old regime");
    await put(`/api/payroll/months/2026-10/lines/${old.id}`, { bonus_paise: 0, deduction_paise: 0, tds_paise: 0, recovery_paise: null, note: "" });
    await post("/api/payroll/months/2026-10/finalise");
    expect(lineOf(await month("2026-11"), senior).tds_paise).toBe(16_250 * RS);
    // Leaving early: nothing more is expected after November, so the tax is worked out on what was really paid.
    await put(`/api/payroll/employees/${senior.id}`, { ...base, name: "Senior", joined_on: "2026-10-01", left_on: "2026-11-30" });
    expect(lineOf(await month("2026-11"), senior).tds_paise).toBe(0);
  });

  it("makes payslips, and emails one", async () => {
    sent.length = 0;
    const id = lineOf(await month("2026-05"), hiren).id;
    const pdf = await api.get(`/api/payroll/lines/${id}/payslip.pdf`).set(auth()).buffer(true).parse(binary as never);
    expect(pdf.body.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.headers["content-disposition"]).toContain("Payslip May 2026 - Hiren.pdf");
    await post(`/api/payroll/lines/${id}/email`);
    expect(sent[0]).toMatchObject({ to: "hiren@example.com", subject: "Payslip for May 2026" });
  });

  it("does not finalise a month that has not started", async () => {
    await post(`/api/payroll/months/${Number(today.slice(0, 4)) + 1}-12/finalise`, {}, 409);
  });
});

describe("partners", () => {
  it("credits remuneration with TDS in date order, and removes only the last entry", async () => {
    await post("/api/payroll/partners", { name: "Partner One", pan: "", is_working: true }, 400);
    await post("/api/payroll/partners", { name: "Partner One", pan: "abcde1234f", is_working: true }, 201);
    const p = (await get("/api/payroll/partners?fy=2026")).partners[0];
    expect(p.pan).toBe("ABCDE1234F");
    const add = (entry_date: string, amount: number, extra: object = {}, status = 201) => post("/api/payroll/partner-entries", { partner_id: p.id, entry_date, kind: "remuneration", amount_paise: amount * RS, expect_over_limit: false, ...extra }, status);
    await add("2026-10-31", 20_000);
    await add("2026-11-30", 15_000, { kind: "interest" });
    await add("2026-11-01", 5_000, {}, 409); // earlier than the last entry
    const r = await get("/api/payroll/partners?fy=2026");
    expect(r.entries.map((e: any) => e.tds_paise)).toEqual([0, 3_500 * RS]);
    expect(r.partners[0]).toMatchObject({ credited_paise: 35_000 * RS, interest_paise: 15_000 * RS, tds_paise: 3_500 * RS });
    await post(`/api/payroll/partner-entries/${r.entries[0].id}/void`, { reason: "Wrong" }, 409);
    await post(`/api/payroll/partner-entries/${r.entries[1].id}/pay`, { paid_on: "2026-11-01", method: "upi" }, 400); // before the credit
    await post(`/api/payroll/partner-entries/${r.entries[1].id}/pay`, { paid_on: "2026-12-02", method: "upi" });
    // Interest is not counted against the remuneration limit.
    expect(await get(`/api/payroll/partner-limit?fy=2026&book_profit_paise=${-10_000 * RS}`)).toEqual({ limit_paise: 300_000 * RS, credited_paise: 20_000 * RS, over_paise: 0 });
  });

  it("puts the year in Excel with formulas that agree with the stored figures", async () => {
    const res = await api.get("/api/payroll/register.xlsx?fy=2026").set(auth()).buffer(true).parse(binary as never);
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const reg = wb.getWorksheet("Salary register")!;
    expect((reg.getCell("K5").value as any).formula).toBe("SUM(F5:I5)-J5");
    const checks = wb.getWorksheet("Checks")!;
    for (let n = 5; n <= 9; n++) expect(checks.getCell(`D${n}`).value).toMatchObject({ result: "PASS" });
  });
});
