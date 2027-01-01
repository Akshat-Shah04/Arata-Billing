import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { createBackups } from "../src/lib/backups.js";
import { createSmtpMailer, explainMailError, providerFor, recordMail, type Mailer } from "../src/lib/mailer.js";

let db: Db;
let api: ReturnType<typeof request>;
let token = "";
let refuse = "";
let sent: string[] = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-"));
const mailer: Mailer = {
  async send(m) { if (refuse) { await recordMail(db, refuse); throw new Error(refuse); } sent.push(m.to); },
  async check() { await recordMail(db, refuse || null); if (refuse) throw new Error(refuse); },
};
const call = async (method: "get" | "put" | "post", url: string, body?: object, status = 200) => {
  const r = await api[method](url).set({ Authorization: `Bearer ${token}` }).send(body);
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};
const item = (s: any, key: string) => s.items.find((i: any) => i.key === key);
const firm = { org_name: "Arata Associates LLP", org_address: "Ahmedabad", org_mobile: "9825012345", org_email: "office@example.com", gst_enabled: false, gst_rate_percent: 18 };

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  const backups = createBackups(db, { dir: path.join(dir, "backups"), clientFilesDir: null });
  api = request(createApp(db, undefined, backups, mailer, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
});
afterAll(async () => { await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("the setup check, from an empty installation to a finished one", () => {
  it("a new installation: names every needed thing that is empty", async () => {
    const s = await call("get", "/api/setup");
    expect(s.fresh).toBe(true);
    expect(s.items.filter((i: any) => i.required).map((i: any) => [i.key, i.state])).toEqual([["firm", "missing"], ["payment", "missing"], ["account", "missing"], ["mail", "missing"], ["backup", "missing"]]);
    expect(s.needed).toBe(5);
    expect(item(s, "firm").detail).toBe("Still empty: firm name, address, mobile number, firm email");
  });

  it("says exactly what is left when a step is half done", async () => {
    await call("put", "/api/settings", { ...firm, org_address: " ", bank_account_number: "123456" });
    const s = await call("get", "/api/setup");
    expect(s.fresh).toBe(true); // still nothing in use, so the main page keeps opening the setup steps
    expect(item(s, "firm")).toMatchObject({ state: "missing", detail: "Still empty: address" });
    expect(item(s, "payment")).toMatchObject({ state: "missing", detail: "Still empty: IFSC code" });
  });

  it("asks for the GSTIN only when GST is charged", async () => {
    await call("put", "/api/settings", { ...firm, upi_id: "arata@bank", gst_enabled: true }, 400); // not registered: may not charge it
    await call("put", "/api/settings", { ...firm, upi_id: "arata@bank", gst_enabled: true, org_gstin: "24AAAFE1234F1Z7" }, 400); // one wrong character
    await call("put", "/api/settings", { ...firm, upi_id: "arata@bank", gst_enabled: true, org_gstin: "24AAAFE1234F1Z6" });
    expect(item(await call("get", "/api/setup"), "gst")).toMatchObject({ state: "missing", detail: "Still empty: state" });
    await call("put", "/api/settings", { ...firm, upi_id: "arata@bank" });
    const s = await call("get", "/api/setup");
    expect(item(s, "gst")).toBeUndefined();
    expect([item(s, "firm").state, item(s, "payment").state]).toEqual(["done", "done"]);
  });

  it("email counts only once a test has gone out, and again after the login is changed", async () => {
    const mail = { smtp_host: "smtp.gmail.com", smtp_port: 587, smtp_secure: false, smtp_user: "a@gmail.com", smtp_from: "Arata <a@gmail.com>", app_url: "" };
    await call("put", "/api/settings/mail", mail);
    expect(item(await call("get", "/api/setup"), "mail").detail).toBe("Still empty: mail password");
    await call("put", "/api/settings/mail", { ...mail, smtp_password: "abcd efgh ijkl mnop" });
    expect((await db.query<any>("SELECT value FROM settings WHERE key = 'smtp_password'")).rows[0].value).toBe("abcdefghijklmnop"); // the spaces are only for reading
    expect(item(await call("get", "/api/setup"), "mail").detail).toMatch(/not tested yet/);
    expect((await call("post", "/api/settings/mail/test", { to: "a@gmail.com" })).sent_to).toBe("a@gmail.com");
    expect(sent).toEqual(["a@gmail.com"]);
    expect(item(await call("get", "/api/setup"), "mail").state).toBe("done");
    await call("put", "/api/settings/mail", { ...mail, smtp_from: "Arata Associates <a@gmail.com>" }); // only the name shown: still tested
    expect(item(await call("get", "/api/setup"), "mail").state).toBe("done");
    await call("put", "/api/settings/mail", { ...mail, smtp_password: "zzzzzzzzzzzzzzzz" });
    expect(item(await call("get", "/api/setup"), "mail").state).toBe("missing");
    await call("post", "/api/settings/mail/test", { to: "a@gmail.com" });
  });

  it("raises a problem when email stops working later, and clears it when it works again", async () => {
    refuse = "Google did not accept the password.";
    let s = await call("post", "/api/setup/check");
    expect(item(s, "mail")).toMatchObject({ state: "problem", detail: "Emails are not going out. Google did not accept the password." });
    expect(s.problems).toBe(1);
    refuse = "";
    s = await call("post", "/api/setup/check");
    expect(item(s, "mail").state).toBe("done");
  });

  it("a second backup copy, and what happens when the pen drive is pulled out", async () => {
    const copy = path.join(dir, "pen-drive", "Billing backups");
    await call("put", "/api/backup/location", { copy_dir: copy });
    let s = await call("post", "/api/setup/check");
    expect(item(s, "backup").state).toBe("done");
    expect(fs.readdirSync(copy).length).toBe(1);
    fs.rmSync(path.join(dir, "pen-drive"), { recursive: true });
    fs.writeFileSync(path.join(dir, "pen-drive"), "gone");
    s = await call("post", "/api/setup/check");
    expect(item(s, "backup").state).toBe("problem");
    fs.rmSync(path.join(dir, "pen-drive"));
    expect(item(await call("post", "/api/setup/check"), "backup").state).toBe("done");
  });

  it("finished: nothing needed is left; a step can be marked not needed, but not the firm's own details", async () => {
    await call("put", "/api/setup/skip", { key: "firm", skipped: true }, 400);
    expect((await call("put", "/api/setup/skip", { key: "account", skipped: true })).needed).toBe(0);
    expect(item(await call("put", "/api/setup/skip", { key: "account", skipped: false }), "account").state).toBe("missing");
    await call("put", "/api/auth/account", { full_name: "Admin", email: "me@example.com", current_password: "first-password" });
    expect(await call("get", "/api/setup")).toMatchObject({ needed: 0, problems: 0 });
  });

  it("points out clients who owe money and can't be reached", async () => {
    const c = await call("post", "/api/clients", { name: "No Contact" }, 201);
    expect(item(await call("get", "/api/setup"), "contacts")).toBeUndefined();
    await call("post", "/api/bills", { client_id: c.id, items: [{ description: "Work", quantity: 1, unit_price_paise: 100 }] }, 201);
    expect(item(await call("get", "/api/setup"), "contacts").detail).toBe("Owe money, but have neither: No Contact");
  });
});

describe("mail server help", () => {
  it("works out who runs a mailbox", () => {
    expect(providerFor("a@gmail.com", [])).toMatchObject({ provider: "google", host: "smtp.gmail.com", port: 587 });
    expect(providerFor("office@firm.in", ["aspmx.l.google.com", "ALT1.ASPMX.L.GOOGLE.COM"])).toMatchObject({ provider: "google" });
    expect(providerFor("office@firm.in", ["mx.zoho.in"])).toMatchObject({ provider: "zoho", host: "smtppro.zoho.in" });
    expect(providerFor("office@firm.in", ["firm-in.mail.protection.outlook.com"])).toMatchObject({ provider: "microsoft" });
    expect(providerFor("a@hotmail.com", [])).toMatchObject({ provider: "microsoft-personal" });
    for (const mx of [[], ["mail.firm.in"], ["notgoogle.com"]]) expect(providerFor("office@firm.in", mx)).toMatchObject({ provider: "other", host: "" });
  });

  it("explains the usual failures, and does not blame the settings for one bad address", () => {
    const say = (e: object, host = "smtp.gmail.com") => explainMailError({ message: "", ...e } as never, host);
    expect(say({ code: "EAUTH", responseCode: 535 })).toMatchObject({ setup: true, message: expect.stringContaining("16-letter app password") });
    expect(say({ code: "EAUTH", message: "535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled" }, "smtp.office365.com").message).toContain("Microsoft 365 administrator");
    expect(say({ code: "EDNS" }).message).toContain("could not be found");
    expect(say({ code: "ETIMEDOUT" }).message).toContain("did not answer");
    expect(say({ code: "EENVELOPE", responseCode: 550, message: "550 no such user" })).toEqual({ setup: false, message: "The mail server refused the email: 550 no such user" });
  });

  it("records a real connection failure as a setup problem", async () => {
    const real = createSmtpMailer(db);
    await db.query("UPDATE settings SET value = '127.0.0.1' WHERE key = 'smtp_host'");
    await db.query("UPDATE settings SET value = '1' WHERE key = 'smtp_port'");
    await expect(real.send({ to: "x@example.com", subject: "x", text: "x", html: "x" })).rejects.toThrow(/did not answer/);
    expect(item(await call("get", "/api/setup"), "mail").state).toBe("problem");
  });
});
