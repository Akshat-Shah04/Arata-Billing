import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { addDays, fyStartOf, todayISO } from "../src/lib/fy.js";
import type { Mail } from "../src/lib/mailer.js";
import { collectTally } from "../src/lib/tally.js";
import { readAmount, readDate } from "../src/lib/xlsxRead.js";
import { loadSettings } from "../src/routes/settings.js";

/** v0.6, stage 2: clients and opening balances from Excel, the work tracker with its documents, the DSC register. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const sent: Mail[] = [];
const today = todayISO();
const auth = () => ({ Authorization: `Bearer ${token}` });
const call = (m: "get" | "post" | "put" | "delete", url: string, body?: object) => api[m](url).set(auth()).send(body);
const ok = async (m: "get" | "post" | "put" | "delete", url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const binary = (res: any, done: any) => { const p: Buffer[] = []; res.on("data", (d: Buffer) => p.push(d)); res.on("end", () => done(null, Buffer.concat(p))); };
async function sheet(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Any name");
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
const send = (file: Buffer, save = false) => api.put(`/api/clients/import${save ? "?save=true" : ""}`).set(auth()).set("Content-Type", "application/octet-stream").send(file);

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, { send: async (m) => { sent.push(m); } }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  await ok("put", "/api/settings", { org_name: "Arata Associates LLP", gst_enabled: true, org_gstin: "24AAAFE1234F1Z6", gst_rate_percent: 18 });
});
afterAll(async () => { await db.close(); });

describe("clients from Excel", () => {
  const HEAD = ["Name", "Mobile", "Email", "PAN", "GSTIN", "File No.", "Group", "Address", "City", "Referred by", "Opening balance", "As on date"];

  it("reads Indian dates and amounts, and refuses what is neither", () => {
    expect(["31/03/2026", "31-3-26", "31-Mar-2026", "31 March 2026", "2026-03-31", "31/03/2026 10:20"].map(readDate)).toEqual(Array(6).fill("2026-03-31"));
    expect(["31/02/2026", "03/31/2026", "hello", "12345", ""].map(readDate)).toEqual([null, null, null, null, null]);
    expect(["₹1,23,456.50", "1234.5", "(500)", "-20", "1,000/-", "Rs. 75"].map(readAmount)).toEqual([12345650, 123450, -50000, -2000, 100000, 7500]);
    expect(["abc", "1.2.3", "12-13"].map(readAmount)).toEqual([null, null, null]);
  });

  it("the sheet it gives has the headings it reads", async () => {
    const r = await api.get("/api/clients/import/sheet.xlsx").set(auth()).buffer(true).parse(binary);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    expect((wb.worksheets[0].getRow(1).values as string[]).slice(1)).toEqual([...HEAD, "Owner or contact person", "Mobile of contact person"]);
    expect((await send(r.body)).body.error).toMatch(/no clients under the headings/);
  });

  it("shows what is not clear row by row, and adds only the rows that are", async () => {
    const bad = await sheet([["Firm's own title"], HEAD, ["Good One", 9876543210, "", "", "", "", "", "", "", "", 5000, new Date(Date.UTC(2026, 2, 31))], ["", "98"], ["Odd PAN", "", "", "ABC"], ["Good one", "", "", "", "", "", "", "", "", "", "12 lakh"], ["Advance", "", "", "", "", "", "", "", "", "", -500], ["Total", "", "", "", "", "", "", "", "", "", 4500]]);
    const p = (await send(bad)).body;
    expect([p.saved, p.counts, p.opening_paise]).toEqual([false, { new: 2, opening: 0, fill: 0, same: 0, wrong: 3 }, 500000]);
    expect(p.rows.map((r: any) => [r.row, r.state])).toEqual([[3, "new"], [4, "wrong"], [5, "new"], [6, "wrong"], [7, "wrong"]]);
    expect(p.rows[2].message).toMatch(/PAN “ABC” is not right, so it is left blank/);
    expect((await ok("get", "/api/clients")).total).toBe(0);
    expect((await send(await sheet([HEAD, ["", "98"]]), true)).body.error).toMatch(/nothing to add/);
    expect((await send(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]))).body.error).toMatch(/not an Excel or CSV file/);
    expect((await send(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))).body.error).toMatch(/old .xls/);
  });

  it("adds clients, their groups and what they owe, once, without counting it as fees", async () => {
    const good = await sheet([HEAD, ["Asha Patel", "+91 98765 43210", "asha@example.com", "abcde1234f", "", "F1", "Patel family", "", "Ahmedabad", "", "₹12,500.00", "31/03/2026"], ["Bina Patel", "", "", "", "", "", "patel FAMILY", "", "", "", "", ""]]);
    expect((await send(good)).body.counts).toEqual({ new: 2, opening: 0, fill: 0, same: 0, wrong: 0 });
    expect((await send(good, true)).body.saved).toBe(true);
    const clients = (await ok("get", "/api/clients")).items;
    expect(clients.map((c: any) => [c.name, c.phone, c.pan, c.group_name])).toEqual([["Asha Patel", "9876543210", "ABCDE1234F", "Patel family"], ["Bina Patel", null, null, "Patel family"]]);
    const b = (await ok("get", `/api/bills?client_id=${clients[0].id}`)).items[0];
    expect([b.bill_no, b.is_opening, b.balance_paise, b.gst_paise, b.bill_date]).toEqual(["OB/2025-26/0001", true, 1250000, 0, "2026-03-31"]);
    const s = await ok("get", "/api/bills/summary");
    expect([s.billed_paise, s.reimbursement_paise, s.fees_paise, s.opening_paise, s.outstanding_paise]).toEqual([0, 0, 0, 1250000, 1250000]);
    const fees = await ok("get", "/api/reports/fees?from=2025-04-01&to=2027-03-31");
    expect([fees.rows.length, fees.summary.outstanding_paise]).toEqual([0, 0]);
    expect((await ok("get", `/api/reports/ledger?client_id=${clients[0].id}&from=2026-04-01&to=${today}`)).opening_paise).toBe(1250000);
    // Importing the same sheet again adds nothing twice.
    expect((await send(good)).body.counts).toEqual({ new: 0, opening: 0, fill: 0, same: 1, wrong: 1 });
    // The next real bill still gets the first number of its own series.
    const real = await ok("post", "/api/bills", { client_id: clients[1].id, items: [{ description: "Fees", quantity: 1, unit_price_paise: 100000 }] });
    expect(real.bill_no).toMatch(/^\d{4}-\d{2}\/0001$/);
    // It is settled like any bill: money, TDS, and a discount for what is let go. Not by a credit note or an edit.
    expect((await call("post", `/api/bills/${b.id}/credit-notes`, { reason: "Mistake", items: [{ description: "x", quantity: 1, unit_price_paise: 100 }] })).status).toBe(409);
    expect((await call("put", `/api/bills/${b.id}`, { client_id: clients[0].id, items: [{ description: "x", quantity: 1, unit_price_paise: 100 }] })).status).toBe(409);
    const paid = await ok("post", `/api/bills/${b.id}/payments`, { amount_paise: 1000000, tds_paise: 100000, method: "upi", settle_rest: true, settle_as: "credit_note" });
    expect([paid.balance_paise, paid.credit_notes.length, paid.discounts.length]).toEqual([0, 0, 1]);
    expect((await api.get(`/api/bills/${b.id}/pdf`).set(auth()).buffer(true).parse(binary)).body.subarray(0, 4).toString()).toBe("%PDF");
    const t = await collectTally(db, await loadSettings(db), "2020-04-01", "2098-03-31", true);
    expect(t.vouchers.filter((v) => v.type === "Sales").map((v) => v.number)).toEqual([real.bill_no]);
    expect(t.vouchers.some((v) => v.type === "Receipt")).toBe(true);
  });

  it("adds a balance to a client who is already there, matched by PAN or name", async () => {
    const p = (await send(await sheet([["Client name", "PAN", "Outstanding", "Colour"], ["BINA  PATEL", "", 700, "x"], ["Asha P. Patel", "ABCDE1234F", "", ""]]), true)).body;
    expect([p.rows.map((r: any) => r.state), p.ignored]).toEqual([["opening", "same"], ["Colour"]]);
    expect((await ok("get", "/api/clients")).total).toBe(2);
    expect(p.rows[0].as_on).toBe(`${fyStartOf(today)}-03-31`);
  });
});

describe("work and documents", () => {
  const types = async () => Object.fromEntries((await ok("get", "/api/doc-types")).items.map((d: any) => [d.name, d.id])) as Record<string, number>;
  const work = async (id: number) => (await ok("get", "/api/work?show=all")).items.find((t: any) => t.id === id);

  it("PAN once received is ticked on every task of that client only; a bank statement only on its own", async () => {
    const [a, b] = (await ok("get", "/api/clients")).items;
    const t = await types();
    const docs = [t["PAN card"], t["Aadhaar card"], t["Bank statement"]];
    const itr = (await ok("post", "/api/work", { client_ids: [a.id, b.id], title: "Income tax return", fy_start: 2025, due_on: addDays(today, -1), docs })).items;
    const loan = (await ok("post", "/api/work", { client_ids: [a.id], title: "Loan papers", docs: [t["PAN card"], t["Bank statement"]] })).items[0];
    const done = await ok("put", `/api/work/${itr[0].id}/docs/${t["PAN card"]}`, { received: true });
    expect(done.docs_pending).toBe(2);
    await ok("put", `/api/work/${itr[0].id}/docs/${t["Bank statement"]}`, { received: true });
    const l = await work(loan.id);
    expect(l.docs.map((d: any) => [d.name, !!d.received_on, d.also_on])).toEqual([["PAN card", true, null], ["Bank statement", false, "Income tax return FY 2025-26"]]);
    expect((await work(itr[1].id)).docs_pending).toBe(3);
    // Work added later has the PAN ticked from the start.
    const gst = (await ok("post", "/api/work", { client_ids: [a.id], title: "GST registration", docs: [t["PAN card"]], no_bill: true })).items[0];
    expect(gst.docs_pending).toBe(0);
    // Unticking it, or changing what kind of document it is, keeps the lists right.
    await ok("put", `/api/doc-types/${t["Bank statement"]}`, { name: "Bank statement", shared: true, is_active: true });
    expect((await work(loan.id)).docs_pending).toBe(0);
    await ok("put", `/api/doc-types/${t["Bank statement"]}`, { name: "Bank statement", shared: false, is_active: true });
    expect((await work(loan.id)).docs_pending).toBe(0);
    await ok("put", `/api/work/${gst.id}/docs/${t["PAN card"]}`, { received: false });
    expect((await work(itr[0].id)).docs_pending).toBe(2);
    expect((await call("post", "/api/doc-types", { name: "pan CARD", shared: true })).status).toBe(409);
    expect((await ok("get", "/api/work/kinds")).items.find((k: any) => k.title === "Income tax return").docs.length).toBe(3);
  });

  it("asks for what is still to come, by email or WhatsApp", async () => {
    const t = (await ok("get", "/api/work?q=income")).items[0];
    const ask = await ok("get", `/api/work/${t.id}/ask`);
    expect(ask.message).toMatch(/- Aadhaar card/);
    expect((await call("post", `/api/work/${t.id}/ask`, { channel: "email", message: ask.message, to: "a@example.com" })).status).toBe(409);
    await ok("put", "/api/settings/mail", { smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: "u", smtp_password: "p", smtp_from: "office@example.com", app_url: null });
    const r = await ok("post", `/api/work/${t.id}/ask`, { channel: "email", message: ask.message, to: "a@example.com" });
    expect([r.asked_on, sent.at(-1)!.to, sent.at(-1)!.subject]).toEqual([today, "a@example.com", "Documents needed: Income tax return (FY 2025-26)"]);
  });

  it("finished work waits for a bill until one is made, and again if that bill is cancelled", async () => {
    const t = (await ok("get", "/api/work?q=loan")).items[0];
    expect((await ok("get", "/api/work/alerts")).late).toBe(2);
    await ok("put", `/api/work/${t.id}/status`, { status: "done" });
    expect((await ok("get", "/api/work?show=to_bill")).items.map((x: any) => x.id)).toEqual([t.id]);
    expect((await ok("get", "/api/work/alerts")).to_bill).toBe(1);
    const items = [{ description: "Loan papers", quantity: 1, unit_price_paise: 200000 }];
    const other = (await ok("get", "/api/clients")).items.find((c: any) => c.id !== t.client_id);
    expect((await call("post", "/api/bills", { client_id: other.id, items, task_id: t.id })).status).toBe(400);
    const bill = await ok("post", "/api/bills", { client_id: t.client_id, items, task_id: t.id });
    expect((await work(t.id)).bill_no).toBe(bill.bill_no);
    expect((await ok("get", "/api/work/alerts")).to_bill).toBe(0);
    await ok("post", `/api/bills/${bill.id}/cancel`, { reason: "Wrong amount" });
    expect((await ok("get", "/api/work/alerts")).to_bill).toBe(1);
    expect((await call("delete", `/api/work/${t.id}`)).status).toBe(204);
    expect((await ok("get", "/api/work/alerts")).to_bill).toBe(0);
  });
});

describe("DSC register", () => {
  it("warns 30 days before, follows who has the token, and stops when it is not in use", async () => {
    const c = (await ok("get", "/api/clients")).items[0];
    const d = await ok("post", "/api/dsc", { client_id: c.id, holder: "Asha Patel", expires_on: addDays(today, 30) });
    await ok("post", "/api/dsc", { client_id: c.id, holder: "Later", expires_on: addDays(today, 31) });
    expect((await ok("get", "/api/work/alerts")).dsc.map((x: any) => [x.holder, x.expired])).toEqual([["Asha Patel", false]]);
    expect((await call("post", `/api/dsc/${d.id}/move`, { held_by: "" })).status).toBe(409);
    expect((await ok("post", `/api/dsc/${d.id}/move`, { held_by: "Client's son", note: "for a tender" })).held_by).toBe("Client's son");
    const back = await ok("post", `/api/dsc/${d.id}/move`, { held_by: "" });
    expect([back.held_by, back.moves.length]).toEqual([null, 3]);
    await ok("put", `/api/dsc/${d.id}`, { client_id: c.id, holder: "Asha Patel", expires_on: addDays(today, -1), is_active: true });
    expect((await ok("get", "/api/work/alerts")).dsc[0].expired).toBe(true);
    await ok("put", `/api/dsc/${d.id}`, { client_id: c.id, holder: "Asha Patel", expires_on: addDays(today, -1), is_active: false });
    expect((await ok("get", "/api/work/alerts")).dsc).toEqual([]);
  });
});
