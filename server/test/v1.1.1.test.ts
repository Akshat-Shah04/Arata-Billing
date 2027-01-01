import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { finishUpdate } from "../src/lib/finishUpdate.js";
import { formalName, greeting, gstinCheckOk, panDisagrees, readTitle } from "../src/lib/clientName.js";
import { addDays, todayISO } from "../src/lib/fy.js";
import { upiLink } from "../src/lib/upi.js";
import type { Mail } from "../src/lib/mailer.js";

/** v1.1.1: how clients are addressed, lists read whatever their headings, visitors, weekly offs for each person, records that stay as they were. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const sent: Mail[] = [];
const today = todayISO();
type M = "get" | "post" | "put" | "delete";
const call = (m: M, url: string, body?: object) => api[m](url).set({ Authorization: `Bearer ${token}` }).send(body);
const ok = async (m: M, url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${m} ${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const no = async (m: M, url: string, body: object, status: number, words: RegExp) => { const r = await call(m, url, body); expect([r.status, r.body.error]).toEqual([status, expect.stringMatching(words)]); };
const pdf = (res: any, done: any) => { const p: Buffer[] = []; res.on("data", (d: Buffer) => p.push(d)); res.on("end", () => done(null, Buffer.concat(p))); };
async function book(...sheets: unknown[][][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  sheets.forEach((rows, i) => { const ws = wb.addWorksheet(`Sheet ${i + 1}`); rows.forEach((r) => ws.addRow(r)); });
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
const send = (file: Buffer, query = "") => api.put(`/api/clients/import${query}`).set({ Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" }).send(file);
const fee = (rupees: number, service_id?: number) => [{ description: "Fees", quantity: 1, unit_price_paise: rupees * 100, ...(service_id ? { service_id } : {}) }];

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, { send: async (m) => { sent.push(m); } }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  await ok("put", "/api/settings", { org_name: "Example Associates LLP", gst_enabled: false, gst_rate_percent: 18 });
});
afterAll(async () => { await db.close(); });

describe("how a client is addressed", () => {
  it("gives a person Mr., Mrs., Ms. or Dr., a firm M/s., and an HUF or trust neither", () => {
    expect(formalName({ name: "Nilesh Parikh", title: "Mr." })).toBe("Mr. Nilesh Parikh");
    expect(formalName({ name: "Sunrise Traders", kind: "partnership" })).toBe("M/s. Sunrise Traders");
    expect(formalName({ name: "Sunrise Traders", pan: "AAAFS1234A" })).toBe("M/s. Sunrise Traders");
    expect(formalName({ name: "Parikh HUF", kind: "huf" })).toBe("Parikh HUF");
    expect(formalName({ name: "M/s Old Name", kind: "firm" })).toBe("M/s Old Name");
    expect(formalName({ name: "Asha Shah" })).toBe("Asha Shah");
    expect(greeting({ name: "Sunrise Traders", kind: "partnership" }, { name: "Nilesh Parikh", title: "Mr." })).toBe("Mr. Nilesh Parikh, M/s. Sunrise Traders");
    expect([readTitle("Smt. Asha Shah"), readTitle("Shri Ram"), readTitle("M/s. Om Textiles"), readTitle("Mrunal Shah"), readTitle("Mr.")]).toEqual([
      { name: "Asha Shah", title: "Mrs.", firm: false }, { name: "Ram", title: "Mr.", firm: false }, { name: "Om Textiles", title: null, firm: true }, { name: "Mrunal Shah", title: null, firm: false }, { name: "Mr.", title: null, firm: false }]);
  });

  it("checks the PAN's shape and its fourth letter, and the GSTIN's last character", async () => {
    expect(gstinCheckOk("27AAPFU0939F1ZV")).toBe(true);
    expect(gstinCheckOk("27AAPFU0939F1ZW")).toBe(false);
    expect(panDisagrees("person", "AAAFS1234A")).toMatch(/fourth letter, F, is for a partnership/);
    expect(panDisagrees("proprietorship", "ABCPS1234A")).toBeNull();
    await no("post", "/api/clients", { name: "A", pan: "ABC" }, 400, /5 letters, 4 digits/);
    await no("post", "/api/clients", { name: "A", gstin: "24AAAAA0000A1Z5" }, 400, /last character/);
    await no("post", "/api/clients", { name: "A", kind: "company", pan: "ABCPS1234A" }, 400, /is for a person/);
  });

  it("keeps the title apart from the name, and knows a firm by its PAN", async () => {
    const a = await ok("post", "/api/clients", { name: "Smt Asha Shah", phone: "9800000001" });
    expect([a.name, a.title, a.kind, a.formal_title]).toEqual(["Asha Shah", "Mrs.", "person", "Mrs."]);
    const f = await ok("post", "/api/clients", { name: "Sunrise Traders", pan: "AAAFS1234A", title: "Mr." });
    expect([f.kind, f.title, f.formal_title]).toEqual(["firm", null, "M/s."]);
    await no("put", "/api/clients/titles", { items: [{ id: f.id, title: "Mr.", kind: null }] }, 400, /Sunrise Traders: .*partnership/);
    expect((await ok("put", "/api/clients/titles", { items: [{ id: a.id, title: "Ms.", kind: null }, { id: f.id, title: null, kind: "partnership" }] })).changed).toBe(2);
    expect((await ok("get", `/api/clients/${a.id}`)).formal_title).toBe("Ms.");
  });

  it("a firm is found by its owner, and its messages go to the main contact", async () => {
    const f = (await ok("get", "/api/clients?q=sunrise")).items[0];
    expect((await ok("get", "/api/office/checks")).items.find((c: any) => c.id === "no_owner").count).toBe(1);
    await ok("put", `/api/status/${f.id}/client`, { service_ids: [], contacts: [{ name: "Meena Parikh", title: "Mrs.", relation: "Partner", phone: "9800000011" }, { name: "Mr. Nilesh Parikh", relation: "Partner", phone: "9800000012", is_main: true }] });
    expect((await ok("get", "/api/office/checks")).items.find((c: any) => c.id === "no_owner")?.count ?? 0).toBe(0);
    for (const q of ["nilesh", "9800000012"]) expect((await ok("get", `/api/clients?q=${q}`)).items.map((c: any) => c.id)).toEqual([f.id]);
    const s = await ok("get", `/api/status/${f.id}`);
    expect(s.contacts.map((c: any) => [c.name, c.title, c.is_main])).toEqual([["Nilesh Parikh", "Mr.", true], ["Meena Parikh", "Mrs.", false]]);
    const b = await ok("post", "/api/bills", { client_id: f.id, bill_date: addDays(today, -20), due_date: addDays(today, -5), items: fee(5000) });
    const d = await ok("post", "/api/reminders/draft", { client_id: f.id, bill_ids: [b.id] });
    expect(d.message).toMatch(/^Namaste Mr\. Nilesh Parikh, M\/s\. Sunrise Traders\.\n/);
    expect(d.message).toMatch(/Amount: ₹5,000\.00\nIssued on: .*\nDue date: /);
    expect(d.message).toContain("Pay by: UPI, bank transfer, cheque or cash");
    expect(d.message + d.subject).not.toContain(b.bill_no);
    expect((await ok("get", "/api/reminders")).items[0].to_phone).toBe("9800000012");
  });
});

describe("a list of clients, whatever it is called and whatever its headings are", () => {
  it("reads a CSV with other headings, and never Aadhaar numbers, passwords or bank details", async () => {
    const csv = Buffer.from("My office master list,,,,,,,\nSr No,Assessee,Cell No.,Permanent Account No,Aadhaar No,Portal Password,Bank A/c No,Remarks\n1,Mr. Kiran Joshi,+91 98000 00021,ABCPK1234A,1234 5678 9012,secret1,00112233445566,old\n2,M/s Om Textiles,9800000022,AAAFO1234B,2345 6789 0123,secret2,0099,x\n3,Kiran Joshi,,ABCPK1234A,,,,\n");
    const p = (await send(csv)).body;
    expect(p.counts).toEqual({ new: 2, opening: 0, fill: 0, same: 1, wrong: 0 });
    expect(p.never_read).toEqual(["Aadhaar No", "Portal Password", "Bank A/c No"]);
    expect(JSON.stringify(p)).not.toMatch(/secret|1234 5678 9012|00112233445566/);
    expect((await send(csv, "?save=true")).body.saved).toBe(true);
    const k = (await ok("get", "/api/clients?q=kiran")).items[0];
    expect([k.name, k.title, k.phone, k.pan]).toEqual(["Kiran Joshi", "Mr.", "9800000021", "ABCPK1234A"]);
    expect((await ok("get", "/api/clients?q=om%20textiles")).items[0].formal_title).toBe("M/s.");
  });

  it("finds the sheet with the clients, the salutation and the proprietor", async () => {
    const f = await book([["Notes"], ["nothing here"]], [["Salutation", "First Name", "Surname", "Mobile No", "Status", "Name of Proprietor", "Proprietor Mobile"],
      ["Smt", "Rina", "Dave", 9800000031, "Individual", "", ""], ["", "Dave", "Stores", "", "Proprietorship", "Shri Hemant Dave", "98000 00032"]]);
    const p = (await send(f, "?save=true")).body;
    expect([p.sheet, p.counts.new]).toEqual(["Sheet 2", 2]);
    const [stores, rina] = (await ok("get", "/api/clients?q=dave")).items;
    expect([rina.name, rina.title, rina.kind]).toEqual(["Rina Dave", "Mrs.", "person"]);
    expect([stores.name, stores.kind, stores.formal_title]).toEqual(["Dave Stores", "proprietorship", "M/s."]);
    expect((await ok("get", `/api/status/${stores.id}`)).contacts).toMatchObject([{ name: "Hemant Dave", title: "Mr.", relation: "Proprietor", phone: "9800000032", is_main: true }]);
  });

  it("fills in only what is missing, and adds a namesake only when ticked", async () => {
    const f = await book([["Name", "Mobile", "City"], ["Kiran Joshi", "9800000021", "Ahmedabad"], ["Rina Dave", "9800000039", ""]]);
    const p = (await send(f)).body;
    expect(p.rows.map((r: any) => [r.state, r.can_tick])).toEqual([["fill", false], ["wrong", true]]);
    await send(f, "?save=true&yes=3");
    expect((await ok("get", "/api/clients?q=kiran")).items[0]).toMatchObject({ city: "Ahmedabad", phone: "9800000021", title: "Mr." });
    expect((await ok("get", "/api/clients?q=rina")).total).toBe(2);
  });

  it("a column chosen by hand is used, but not a private one", async () => {
    const f = await book([["Code", "X1", "X2", "Password"], ["1", "Zed One", "Zed Two", "p1"], ["2", "Yan One", "Yan Two", "p2"]]);
    expect((await send(f, `?map=${encodeURIComponent('{"name":2}')}`)).body.rows.map((r: any) => r.name)).toEqual(["Zed Two", "Yan Two"]);
    expect((await send(f, `?map=${encodeURIComponent('{"name":3}')}`)).status).toBe(400);
    expect((await send(f, "?map=xx")).status).toBe(400);
  });
});

describe("records stay as they were", () => {
  it("a bill keeps the client's details it was made with, until someone brings them up to date", async () => {
    const c = await ok("post", "/api/clients", { name: "Moving Client", address: "1, Old Road\nNear the lake\nFirst floor", city: "Ahmedabad", phone: "9800000041" });
    const b = await ok("post", "/api/bills", { client_id: c.id, items: fee(100) });
    await ok("put", `/api/clients/${c.id}`, { name: "Moved Client", address: "2, New Road", city: "Surat", phone: "9800000041" });
    const later = await ok("get", `/api/bills/${b.id}`);
    expect([later.bill_to, later.client_address, later.client_changed]).toEqual(["Moving Client", "1, Old Road\nNear the lake\nFirst floor", true]);
    const now = await ok("post", `/api/bills/${b.id}/client-details`, {});
    expect([now.bill_to, now.client_address, now.client_changed]).toEqual(["Moved Client", "2, New Road", false]);
  });

  it("services: no two of one name, the earlier fee is kept, and repeat bills say when theirs is old", async () => {
    const doc = (await ok("get", "/api/doc-types")).items[0].id;
    const s = await ok("post", "/api/services", { name: "Monthly GST work", price_paise: 100000, docs: [doc] });
    await no("post", "/api/services", { name: " monthly  gst WORK ", price_paise: 1 }, 409, /already in the list/);
    expect((await ok("get", "/api/work/kinds")).items.find((k: any) => k.title === "Monthly GST work").docs).toEqual([doc]);
    const c = (await ok("get", "/api/clients?q=asha")).items[0];
    const old = await ok("post", "/api/bills", { client_id: c.id, items: fee(1000, s.id) });
    await ok("post", "/api/repeat-bills", { client_id: c.id, items: [{ service_id: s.id, description: "GST", quantity: 1, unit_price_paise: 100000, years_back: 0 }], every_months: 1, next_on: addDays(today, 5), automatic: false });
    const t = await ok("put", `/api/services/${s.id}`, { name: "Monthly GST work", price_paise: 150000 });
    expect([t.was, t.repeats_other_fee, t.docs]).toEqual([[{ price_paise: 100000, until_on: today }], 1, [doc]]);
    expect((await ok("get", `/api/bills/${old.id}`)).items[0].unit_price_paise).toBe(100000);
    expect((await ok("get", "/api/repeat-bills")).items[0].other_fees).toEqual([{ service_id: s.id, name: "Monthly GST work", here_paise: 100000, now_paise: 150000 }]);
    expect((await ok("put", `/api/services/${s.id}`, { name: "Monthly GST work", price_paise: 150000, change_repeats: true })).repeats_changed).toBe(1);
    expect((await ok("get", "/api/repeat-bills")).items[0].other_fees).toEqual([]);
  });

  it("a payslip does not change when the salary, code, joining date or bank account does", async () => {
    const pay = { basic_paise: 2000000, hra_paise: 0, other_paise: 0 };
    const base = { name: "Old Hand", joined_on: "2026-04-01", tax_regime: "new", employee_code: "E1", bank_account_number: "111122223333" };
    const e = await ok("post", "/api/payroll/employees", { ...base, salary: pay });
    const done = await ok("post", "/api/payroll/months/2026-04/finalise");
    await ok("post", `/api/payroll/employees/${e.id}/salary`, { month: "2026-05", basic_paise: 3000000, hra_paise: 0, other_paise: 0 });
    await ok("put", `/api/payroll/employees/${e.id}`, { ...base, employee_code: "E9", bank_account_number: "999988887777" });
    expect((await ok("get", "/api/payroll/months/2026-04")).lines[0].basic_paise).toBe(2000000);
    const row = async () => (await db.query<any>("SELECT employee_code, bank_last4, joined_on::text AS j FROM payroll_lines WHERE id = $1", [done.lines[0].id])).rows[0];
    expect(await row()).toEqual({ employee_code: "E1", bank_last4: "3333", j: "2026-04-01" });
    expect((await api.get(`/api/payroll/lines/${done.lines[0].id}/payslip.pdf`).set({ Authorization: `Bearer ${token}` }).buffer(true).parse(pdf)).body.subarray(0, 4).toString()).toBe("%PDF");
    // A payslip from before this version takes the account as it is at the update, once.
    await db.query("UPDATE payroll_lines SET kept = FALSE, bank_last4 = NULL");
    await finishUpdate(db); await finishUpdate(db);
    expect((await row()).bank_last4).toBe("7777");
    await no("post", `/api/payroll/employees/${e.id}/salary`, { month: "2026-04", ...pay }, 409, /already finalised/);
  });
});

describe("attendance", () => {
  const month = "2026-06";
  const see = async () => (await ok("get", `/api/payroll/attendance?month=${month}`)).employees;
  it("each person can have their own weekly off, from a day onwards", async () => {
    const pay = { basic_paise: 1000000, hra_paise: 0, other_paise: 0 };
    const sat = await ok("post", "/api/payroll/employees", { name: "Sat Off", joined_on: "2026-06-01", tax_regime: "new", week_off: [6], salary: pay });
    const a = (await see());
    // June 2026 starts on a Monday: four Saturdays, four Sundays.
    expect(a.find((e: any) => e.id === sat.id).week_off).toEqual(["2026-06-06", "2026-06-13", "2026-06-20", "2026-06-27"]);
    expect(a.find((e: any) => e.name === "Old Hand").week_off).toEqual(["2026-06-07", "2026-06-14", "2026-06-21", "2026-06-28"]);
    await ok("put", `/api/payroll/employees/${sat.id}`, { name: "Sat Off", joined_on: "2026-06-01", tax_regime: "new", week_off: [3], week_off_from: "2026-06-15" });
    expect((await see()).find((e: any) => e.id === sat.id).week_off).toEqual(["2026-06-06", "2026-06-13", "2026-06-17", "2026-06-24"]);
    await ok("put", "/api/payroll/attendance/rules", { week_off: [0, 6], self_on: false });
    expect((await see()).find((e: any) => e.name === "Old Hand").week_off).toHaveLength(4);
    await ok("put", "/api/payroll/attendance/rules", { week_off: [0], self_on: false });
  });

  it("marks a long leave by its first and last day, leaving weekly offs alone", async () => {
    const e = (await see()).find((x: any) => x.name === "Old Hand");
    expect((await ok("put", "/api/payroll/attendance/range", { employee_ids: [e.id], from: "2026-06-05", to: "2026-06-10", status: "L" })).marked).toBe(5);
    const own = (await see()).find((x: any) => x.id === e.id);
    expect([own.counts.L, own.marks["2026-06-07"]]).toEqual([5, undefined]);
    expect((await ok("put", "/api/payroll/attendance/range", { employee_ids: [e.id], from: "2026-06-05", to: "2026-06-10", status: null })).marked).toBe(5);
    await no("put", "/api/payroll/attendance/range", { employee_ids: [e.id], from: "2026-06-10", to: "2026-06-05", status: "L" }, 400, /before the first/);
    await no("put", "/api/payroll/attendance/range", { employee_ids: [e.id], from: today, to: addDays(today, 3), status: "P" }, 400, /not come yet/);
    await no("put", "/api/payroll/attendance/range", { employee_ids: [e.id], from: "2026-04-28", to: "2026-05-02", status: "A" }, 409, /finalised/);
    expect((await ok("get", "/api/payroll/attendance?month=2026-05")).employees.find((x: any) => x.id === e.id).counts.A).toBe(0);
  });
});

describe("people who come in", () => {
  it("are seen now or kept for the evening, with a message that says when", async () => {
    const c = (await ok("get", "/api/clients?q=kiran")).items[0];
    const other = (await ok("get", "/api/clients?q=asha")).items[0];
    const t = (await ok("post", "/api/work", { client_ids: [c.id], title: "Income tax return" })).items[0];
    const now = await ok("post", "/api/visits", { client_id: c.id, want: "sign", plan: "now" });
    const later = await ok("post", "/api/visits", { client_id: c.id, want: "talk", plan: "later", task_id: t.id, kept: "Form 16, bank passbook" });
    await ok("post", "/api/visits", { client_id: c.id, want: "new", plan: "later", for_on: addDays(today, 2) });
    const v = await ok("get", "/api/visits");
    expect([v.hours_text, v.waiting.length, v.today_later.length, v.coming.length, v.done.length]).toEqual(["4 to 6 pm", 1, 1, 1, 0]);
    const m = await ok("get", `/api/visits/${later.id}/message`);
    expect(m.message).toMatch(/^Namaste Mr\. Kiran Joshi\.\nYour work, Income tax return, is with us\. We have kept today, 4 to 6 pm for it[\s\S]*Papers with us: Form 16, bank passbook\.[\s\S]*Example Associates LLP$/);
    await ok("post", `/api/visits/${now.id}/done`); await no("post", `/api/visits/${now.id}/done`, {}, 409, /already done/);
    expect((await ok("get", "/api/visits")).done.map((x: any) => x.id)).toEqual([now.id]);
    await ok("post", `/api/visits/${now.id}/reopen`);
    await no("post", "/api/visits", { client_id: other.id, want: "ask", plan: "now", task_id: t.id }, 400, /another client/);
    await no("post", "/api/visits", { client_id: c.id, want: "ask", plan: "later", for_on: addDays(today, -1) }, 400, /today or a later/);
    await no("put", "/api/visits/hours", { from: 18, till: 16, check_days: 15 }, 400, /later than the start/);
    expect(await ok("put", "/api/visits/hours", { from: 11, till: 13, check_days: 10 })).toEqual({ from: 11, till: 13, check_days: 10 });
    expect((await ok("get", "/api/visits")).hours_text).toBe("11 am to 1 pm");
  });

  it("the check list has open work due soon or late, and nothing else", async () => {
    const c = (await ok("get", "/api/clients?q=asha")).items[0];
    for (const [title, d] of [["Late", -2], ["Soon", 10], ["Far", 11]] as const) await ok("post", "/api/work", { client_ids: [c.id], title, due_on: addDays(today, d) });
    expect((await ok("get", "/api/office/check")).items.map((t: any) => t.title)).toEqual(["Late", "Soon"]);
  });
});

it("the payment link and the email give no bill number", async () => {
  expect(decodeURIComponent(upiLink({ org_name: "X", upi_id: "asha@upi" } as any, 100, "Professional fees")!)).toContain("Professional fees");
  const c = (await ok("get", "/api/clients?q=sunrise")).items[0];
  const b = (await ok("get", `/api/bills?client_id=${c.id}`)).items[0];
  await ok("put", "/api/settings/mail", { smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: "x", smtp_from: "billing@example.com", app_url: "" });
  await ok("post", "/api/reminders/email", { client_id: c.id, bill_ids: [b.id], to: "a@example.com", message: "Please pay" });
  const m = sent.at(-1)!;
  expect(JSON.stringify([m.subject, m.text, m.html, m.attachments!.map((a) => a.filename)])).not.toContain(b.bill_no.split("/")[1]);
});
