import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { createClientFiles } from "../src/lib/clientFiles.js";
import { addDays, fyLabel, fyStartOf, todayISO } from "../src/lib/fy.js";
import { addMonths, fillWords, runRepeats } from "../src/lib/repeats.js";
import { collectTally } from "../src/lib/tally.js";
import { loadSettings } from "../src/routes/settings.js";
import { qrShape, upiLink } from "../src/lib/upi.js";

/** v0.6, stage 1: TDS deducted by clients, advances, repeat bills, UPI codes, dues by age. */

let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const today = todayISO();
const FY = fyStartOf(today);
const RANGE = `from=1990-04-01&to=2098-12-31`;
const call = (m: "get" | "post" | "put", url: string, body?: object) => api[m](url).set({ Authorization: `Bearer ${token}` }).send(body);
const ok = async (m: "get" | "post" | "put", url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const refused = async (m: "get" | "post" | "put", url: string, body: object, words: RegExp) => { const r = await call(m, url, body); expect([r.status >= 400 && r.status < 500, r.body.error]).toEqual([true, expect.stringMatching(words)]); };
let n = 0;
const client = (extra: object = {}) => ok("post", "/api/clients", { name: `Client ${++n}`, phone: "9800000000", ...extra });
const bill = (client_id: number, rupees: number, extra: object = {}) => ok("post", "/api/bills", { client_id, bill_date: addDays(today, -40), due_date: addDays(today, -35), items: [{ description: "Fees", quantity: 1, unit_price_paise: rupees * 100 }], ...extra });
/** What the client owes, as every place that shows it says it (rupees). */
async function owed(clientId: number) {
  const l = await ok("get", `/api/reports/ledger?client_id=${clientId}&${RANGE}`);
  const bills = (await ok("get", `/api/bills?client_id=${clientId}&limit=100`)).items.reduce((t: number, b: any) => t + b.balance_paise, 0) / 100;
  const queue = (await ok("get", "/api/reminders")).items.find((c: any) => c.client_id === clientId);
  const csv = (await call("get", `/api/exports/statement.csv?client_id=${clientId}`)).text.trim().split("\n").at(-1)!;
  return { ledger: l.closing_paise / 100, bills, reminders: (queue?.balance_paise ?? 0) / 100, csv: Number(csv.replace(/"/g, "").split(",").at(-1)) };
}
const tally = async () => { const t = await collectTally(db, await loadSettings(db), "1990-04-01", "2098-12-31", true); for (const v of t.vouchers) expect(v.entries.reduce((s, e) => s + e.amount, 0), v.id).toBe(0); expect(new Set(t.vouchers.map((v) => v.id)).size).toBe(t.vouchers.length); return t; };

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, undefined, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  await ok("put", "/api/settings", { org_name: "Arata Associates LLP", upi_id: "arata@bank", gst_enabled: false, gst_rate_percent: 18 });
});
afterAll(async () => { await db.close(); });

describe("TDS deducted by clients", () => {
  it("settles the bill, is not counted as money received, and is listed for 26AS and Tally", async () => {
    const c = await client({ pan: "ABCDE1234F" });
    const b = await bill(c.id, 10000);
    const paid = await ok("post", `/api/bills/${b.id}/payments`, { amount_paise: 900000, tds_paise: 100000, method: "upi", reference: "U1", paid_on: today });
    expect([paid.state, paid.balance_paise]).toEqual(["paid", 0]);
    expect(paid.payments.map((p: any) => [p.method, p.amount_paise, p.receipt_no.slice(0, 3)])).toEqual([["upi", 900000, "RCT"], ["tds", 100000, "TDS"]]);
    expect(await owed(c.id)).toEqual({ ledger: 0, bills: 0, reminders: 0, csv: 0 });
    const fees = await ok("get", `/api/reports/fees?from=${today}&to=${today}`);
    expect([fees.summary.collected_paise, fees.receipts.length]).toEqual([900000, 1]);
    const receipt = await ok("get", `/api/payments/${paid.payments[0].id}/receipt`);
    expect([receipt.kind, receipt.balance_after_paise]).toEqual(["full", 0]);
    expect((await call("get", `/api/payments/${paid.payments[1].id}/receipt`)).status).toBe(404); // tax is not a receipt
    const list = await ok("get", `/api/tds?fy=${FY}`);
    expect([list.total_paise, list.seen_paise, list.items[0].client_pan]).toEqual([100000, 0, "ABCDE1234F"]);
    await ok("put", `/api/tds/${list.items[0].id}/seen`, { seen: true });
    expect((await ok("get", `/api/tds?fy=${FY}`)).seen_paise).toBe(100000);
    const v = (await tally()).vouchers.find((x) => x.number.startsWith("TDS"))!;
    expect([v.type, v.entries.map((e) => e.ledger)]).toEqual(["Journal", ["TDS receivable", c.name]]);
    await ok("post", `/api/payments/${paid.payments[1].id}/void`, { reason: "Not deducted" });
    expect(await owed(c.id)).toEqual({ ledger: 1000, bills: 1000, reminders: 1000, csv: 1000 });
  });

  it("refuses more than the balance or the fees, and allows TDS without money", async () => {
    const c = await client();
    const b = await bill(c.id, 1000, { items: [{ description: "Fees", quantity: 1, unit_price_paise: 100000 }, { description: "Challan", kind: "reimbursement", quantity: 1, unit_price_paise: 500000 }] });
    await refused("post", `/api/bills/${b.id}/payments`, { amount_paise: 599000, tds_paise: 10000, method: "upi" }, /more than the balance/);
    await refused("post", `/api/bills/${b.id}/payments`, { amount_paise: 0, tds_paise: 200000, method: "upi" }, /more than the fees/);
    await refused("post", `/api/bills/${b.id}/payments`, { amount_paise: 0, method: "upi" }, /more than zero/);
    expect((await ok("post", `/api/bills/${b.id}/payments`, { amount_paise: 0, tds_paise: 10000, method: "upi" })).balance_paise).toBe(590000);
  });
});

describe("advances", () => {
  it("wait in the client's account, settle bills oldest first, and never count twice", async () => {
    const c = await client();
    const old = addDays(today, -60);
    const a1 = await ok("post", "/api/advances", { client_id: c.id, amount_paise: 300000, received_on: old, method: "cash" });
    await ok("post", "/api/advances", { client_id: c.id, amount_paise: 200000, received_on: addDays(today, -50), method: "upi", reference: "A2" });
    const b = await bill(c.id, 4000);
    expect((await ok("get", `/api/bills/${b.id}`)).client_advance_paise).toBe(500000);
    // The statement takes the advance off at once; the bill itself is still open until the advance is used on it.
    expect(await owed(c.id)).toEqual({ ledger: -1000, bills: 4000, reminders: 4000, csv: -1000 });
    await refused("post", "/api/advances/use", { bill_id: b.id, amount_paise: 400001 }, /more than the balance/);
    const used = await ok("post", "/api/advances/use", { bill_id: b.id, amount_paise: 400000 });
    expect([used.balance_paise, used.client_advance_paise, used.payments.map((p: any) => p.amount_paise)]).toEqual([0, 100000, [300000, 100000]]);
    expect(await owed(c.id)).toEqual({ ledger: -1000, bills: 0, reminders: 0, csv: -1000 });
    const fees = await ok("get", `/api/reports/fees?from=${old}&to=${today}`);
    expect(fees.receipts.filter((r: any) => r.client_name === c.name).map((r: any) => [r.bill_no, r.amount_paise])).toEqual([["Advance", 300000], ["Advance", 200000]]);
    await refused("post", `/api/advances/${a1.id}/void`, { reason: "Mistake" }, /is used on bill/);
    const b2 = await bill(c.id, 9000);
    await refused("post", "/api/advances/use", { bill_id: b2.id, amount_paise: 200000 }, /Only ₹1,000.00 of advance is unused/);
    // Voiding the entry on the bill gives the advance back.
    await ok("post", `/api/payments/${used.payments[0].id}/void`, { reason: "Wrong bill" });
    expect((await ok("get", `/api/bills/${b2.id}`)).client_advance_paise).toBe(400000);
    await ok("post", `/api/advances/${a1.id}/void`, { reason: "Cheque bounced" });
    expect((await ok("get", `/api/bills/${b2.id}`)).client_advance_paise).toBe(100000);
    await tally();
  });

  it("one client's advance never settles another's bill", async () => {
    const [a, b] = [await client(), await client()];
    await ok("post", "/api/advances", { client_id: a.id, amount_paise: 100000, method: "upi" });
    const x = await bill(b.id, 500);
    await refused("post", "/api/advances/use", { bill_id: x.id, amount_paise: 50000 }, /Only ₹0.00/);
  });
});

describe("repeat bills", () => {
  const items = [{ description: "Accounting for {month}", quantity: 1, unit_price_paise: 500000 }, { description: "Return FY {last fy}", quantity: 1, unit_price_paise: 100000, years_back: 1 }];

  it("come back on the right day, whatever the month's length", () => {
    expect([addMonths("2026-01-31", 1, 31), addMonths("2026-02-28", 1, 31), addMonths("2027-11-30", 3, 31), addMonths("2024-02-29", 12, 29), addMonths("2026-12-15", 1, 15)]).toEqual(["2026-02-28", "2026-03-31", "2028-02-29", "2025-02-28", "2027-01-15"]);
    expect(fillWords("{Month}, {last month}, {fy}, {last fy}", "2027-01-05")).toBe("January 2027, December 2026, 2026-27, 2025-26");
  });

  it("wait for approval, carry their mark in every list, and can be left out or stopped", async () => {
    const c = await client();
    const due = addDays(today, -35);
    const r = await ok("post", "/api/repeat-bills", { client_id: c.id, items, every_months: 1, next_on: due, automatic: false });
    await runRepeats(db, createClientFiles(db, null));
    expect((await ok("get", "/api/repeat-bills")).items.find((x: any) => x.id === r.id)).toMatchObject({ waiting: true, bills: 0, amount_paise: 600000 });
    const b = await ok("post", `/api/repeat-bills/${r.id}/make`);
    expect([b.bill_date, b.repeat_id, b.total_paise, b.items.map((i: any) => i.fy_start)]).toEqual([due, r.id, 600000, [fyStartOf(due), fyStartOf(due) - 1]]);
    expect(b.items[0].description).toBe(fillWords("Accounting for {month}", due));
    expect((await ok("get", `/api/bills?client_id=${c.id}`)).items[0].repeat_id).toBe(r.id);
    expect((await ok("get", `/api/reports/ledger?client_id=${c.id}&${RANGE}`)).entries[0].repeat).toBe(true);
    expect((await ok("get", `/api/reports/fees?${RANGE}`)).rows.find((x: any) => x.bill_no === b.bill_no).repeat).toBe(true);
    expect((await ok("get", "/api/ages")).items.find((x: any) => x.client_id === c.id).repeat).toBe(true);
    const next = await ok("post", `/api/repeat-bills/${r.id}/skip`);
    expect(next.next_on).toBe(addMonths(addMonths(due, 1, Number(due.slice(8))), 1, Number(due.slice(8))));
    await refused("post", `/api/repeat-bills/${r.id}/make`, {}, /The next bill is due on/);
    await ok("put", `/api/repeat-bills/${r.id}`, { client_id: c.id, items, every_months: 1, next_on: today, automatic: true, active: false });
    await runRepeats(db, createClientFiles(db, null));
    await refused("post", `/api/repeat-bills/${r.id}/make`, {}, /has been stopped/);
  });

  it("by itself: makes each one missed while the PC was off, once, and stops on the last date", async () => {
    const c = await client();
    const start = addMonths(today, -3, Number(today.slice(8)));
    const r = await ok("post", "/api/repeat-bills", { client_id: c.id, items, every_months: 1, next_on: start, ends_on: addDays(today, -1), automatic: true });
    await Promise.all([runRepeats(db, createClientFiles(db, null)), runRepeats(db, createClientFiles(db, null))]);
    await runRepeats(db, createClientFiles(db, null));
    const bills = (await ok("get", `/api/bills?client_id=${c.id}`)).items;
    // Usually three. On the 31st there are four: the bill comes on the 30th, so this month's was due yesterday.
    const day = Number(start.slice(8));
    const due = [0, 1, 2, 3].map((n) => addMonths(start, n, day)).filter((d) => d < today);
    expect(bills.map((b: any) => b.bill_date).sort()).toEqual(due);
    expect((await ok("get", "/api/repeat-bills")).items.find((x: any) => x.id === r.id).active).toBe(false);
  });

  it("one that can't be made says why, keeps its place and does not stop the others", async () => {
    const [gone, fine] = [await client(), await client()];
    const a = await ok("post", "/api/repeat-bills", { client_id: gone.id, items, every_months: 12, next_on: today, automatic: true });
    await ok("post", "/api/repeat-bills", { client_id: fine.id, items, every_months: 12, next_on: today, automatic: true });
    await db.query("UPDATE clients SET is_deleted = TRUE WHERE id = $1", [gone.id]);
    expect(await runRepeats(db, createClientFiles(db, null))).toEqual({ made: 1, failed: 1 });
    expect((await ok("get", "/api/repeat-bills")).items.find((x: any) => x.id === a.id)).toMatchObject({ waiting: true, bills: 0, next_on: today, last_error: expect.stringMatching(/deleted/) });
    // No bill number was used up by the failure.
    const nos = (await db.query<any>("SELECT bill_no FROM bills WHERE fy_start = $1 ORDER BY bill_no", [FY])).rows.map((b) => Number(b.bill_no.split("/")[1]));
    expect(nos).toEqual(nos.map((_x: number, i: number) => i + 1));
  });
});

describe("UPI codes and dues by age", () => {
  it("the code pays the firm the exact balance", async () => {
    const org = { ...(await loadSettings(db)), org_name: "Arata & Associates LLP" };
    expect(upiLink(org, 123450, "Bill 2026-27/0001")).toBe("upi://pay?pa=arata@bank&pn=Arata%20Associates%20LLP&am=1234.50&cu=INR&tn=Bill%202026-27%2F0001");
    expect([upiLink(org, 0, "x"), upiLink({ ...org, upi_id: "" }, 100, "x"), upiLink({ ...org, upi_id: "not an id" }, 100, "x")]).toEqual([null, null, null]);
    expect(qrShape("test").size).toBeGreaterThan(20);
  });

  it("puts every due in one age, and the ages add up to what is owed", async () => {
    const c = await client();
    for (const days of [-5, 0, 1, 30, 31, 60, 61, 90, 91]) await bill(c.id, 100, { bill_date: addDays(today, -200), due_date: addDays(today, -days) });
    const a = await ok("get", "/api/ages");
    expect(a.items.find((x: any) => x.client_id === c.id)).toMatchObject({ not_due: 20000, d30: 20000, d60: 20000, d90: 20000, older: 10000, total: 90000, oldest_days: 91 });
    expect(a.totals.total).toBe((await ok("get", "/api/bills/summary")).outstanding_paise);
    for (const [url, cell, total] of [["/api/ages.xlsx", "I", a.totals.total], [`/api/tds.xlsx?fy=${FY}`, "G", (await ok("get", `/api/tds?fy=${FY}`)).total_paise]] as const) {
      const r = await api.get(url).set({ Authorization: `Bearer ${token}` }).buffer(true).parse((res, done) => { const p: Buffer[] = []; res.on("data", (d) => p.push(d)); res.on("end", () => done(null, Buffer.concat(p))); });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(r.body);
      const last = wb.worksheets[0].getCell(`${cell}${wb.worksheets[0].rowCount}`);
      expect([last.formula?.startsWith("SUM("), Math.round(Number(last.result) * 100)], url).toEqual([true, total]);
    }
    expect(fyLabel(FY)).toMatch(/-/);
  });
});
