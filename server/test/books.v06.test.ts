import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { readCsv, readStatement } from "../src/lib/bankStatement.js";
import { fyStartOf, todayISO } from "../src/lib/fy.js";
import type { Mail } from "../src/lib/mailer.js";

/** v0.6, stage 3: expenses, bank statement matching, profit summary, leave, bonus, payslip password. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const sent: Mail[] = [];
const today = todayISO();
const FY = fyStartOf(today);
const auth = () => ({ Authorization: `Bearer ${token}` });
const call = (m: "get" | "post" | "put", url: string, body?: object) => api[m](url).set(auth()).send(body);
const ok = async (m: "get" | "post" | "put", url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const no = async (m: "get" | "post" | "put", url: string, body: object, words: RegExp) => { const r = await call(m, url, body); expect([r.status >= 400 && r.status < 500, r.body.error]).toEqual([true, expect.stringMatching(words)]); };
const put = (csv: string | Buffer, save = false) => api.put(`/api/bank/import${save ? "?save=true" : ""}`).set(auth()).set("Content-Type", "application/octet-stream").send(Buffer.from(csv));
const binary = (res: any, done: any) => { const p: Buffer[] = []; res.on("data", (d: Buffer) => p.push(d)); res.on("end", () => done(null, Buffer.concat(p))); };
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const D = `${FY}-04-10`; // early in the year, always in the past except in the first days of April
const day = D <= today ? D : today;

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, { send: async (m) => { sent.push(m); } }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  await ok("put", "/api/settings", { org_name: "Arata Associates LLP", gst_enabled: false, gst_rate_percent: 18 });
});
afterAll(async () => { await db.close(); });

describe("reading a bank statement", () => {
  it("finds the columns whatever the bank calls them", async () => {
    const read = async (s: string) => (await readStatement(Buffer.from(s))).lines.map((l) => [l.on, l.narration, l.reference, l.credit, l.debit, l.balance]);
    expect(await read(`Account Statement,,\nName:,X Y,\nDate,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance\n01/04/26,"UPI-ASHA, PATEL",000123,01/04/26,,"1,500.00","10,000.50"\n,CONTINUED TEXT,,,,,\n02/04/26,RENT,0000,02/04/26,900.00,,9100.50\n********,,,,,,\nOpening Balance,,,,,,\n`))
      .toEqual([["2026-04-01", "UPI-ASHA, PATEL CONTINUED TEXT", "000123", 150000, 0, 1000050], ["2026-04-02", "RENT", null, 0, 90000, 910050]]);
    expect(await read("Txn Date\tDescription\tAmount\tDr / Cr\tBalance\n01-Apr-2026\tNEFT\t100\tCR\t200\n02-Apr-2026\tATM\t50\tDR\t150\n")).toEqual([["2026-04-01", "NEFT", null, 10000, 0, 20000], ["2026-04-02", "ATM", null, 0, 5000, 15000]]);
    expect(await read("Transaction Date,Transaction Remarks,Withdrawal Amount (INR ),Deposit Amount (INR ),Balance (INR )\n01/04/2026,X,0.0,75.00,75.00\n")).toEqual([["2026-04-01", "X", null, 7500, 0, 7500]]);
    await expect(readStatement(Buffer.from("a,b\n1,2"))).rejects.toThrow(/columns were not recognised/);
    await expect(readStatement(Buffer.from("<html><table>"))).rejects.toThrow(/web page/);
    expect(readCsv('a,"b ""c"" d",\r\n1,2,3')).toEqual([["a", 'b "c" d', ""], ["1", "2", "3"]]);
  });
});

describe("bank statement matching", () => {
  let asha: any, bina: any, bills: any[];
  const HEAD = "Date,Narration,Ref,Debit,Credit,Balance\n";
  const lines = async (show = "open") => (await ok("get", `/api/bank/lines?show=${show}`));
  const line = async (text: string) => (await lines()).items.find((l: any) => l.narration.includes(text));

  it("imports a line once, even when two are alike or the periods overlap", async () => {
    asha = await ok("post", "/api/clients", { name: "Asha Patel" });
    bina = await ok("post", "/api/clients", { name: "Bina Traders" });
    const bill = (c: any, rupees: number) => ok("post", "/api/bills", { client_id: c.id, bill_date: day, items: [{ description: "Fees", quantity: 1, unit_price_paise: rupees * 100 }] });
    bills = [await bill(asha, 10000), await bill(asha, 2500), await bill(bina, 5000), await bill(bina, 700)];
    const d = dmy(day);
    const one = `${HEAD}${d},NEFT ASHA PATEL,R1,,9000,9000\n${d},UPI/BINA TRADERS,R2,,5700,14700\n${d},TEA,,20,,14680\n${d},TEA,,20,,14660\n`;
    expect((await put(one)).body).toMatchObject({ saved: false, lines: 4, fresh: 4, already: 0 });
    expect((await lines()).counts.open).toBe(0);
    await put(one, true);
    const two = await put(`${one}${d},CASH DEPOSIT SELF,,,50,14710\n${d},UPI ASHA,R9,,4000,18710\n${d},NEFT BINA TRADERS EXTRA,R10,,1000,19710\n`, true);
    expect(two.body).toMatchObject({ lines: 7, fresh: 3, already: 4 });
    expect((await lines()).counts).toEqual({ open: 7, done: 0, ignored: 0 });
  });

  it("suggests the right bill: balance less TDS, all bills together, name", async () => {
    const a = (await line("NEFT ASHA")).suggestions[0];
    expect([a.client_name, a.bills]).toEqual(["Asha Patel", [{ bill_id: bills[0].id, bill_no: bills[0].bill_no, balance_paise: 1000000, amount_paise: 900000, tds_paise: 100000 }]]);
    const b = (await line("UPI/BINA")).suggestions[0];
    expect([b.why, b.bills.map((x: any) => x.amount_paise)]).toEqual(["all 2 bills together, the name matches", [500000, 70000]]);
  });

  it("records only what is confirmed, never more than the line, and never twice", async () => {
    const l = await line("NEFT ASHA");
    await no("post", `/api/bank/lines/${l.id}/settle`, { bills: [{ bill_id: bills[0].id, amount_paise: 950000 }] }, /more than the/);
    await no("post", `/api/bank/lines/${l.id}/settle`, { bills: [{ bill_id: bills[0].id, amount_paise: 800000 }] }, /left over/);
    await no("post", `/api/bank/lines/${l.id}/settle`, { bills: [{ bill_id: bills[2].id, amount_paise: 900000 }] }, /more than the balance/);
    await ok("post", `/api/bank/lines/${l.id}/settle`, { bills: [{ bill_id: bills[0].id, amount_paise: 900000, tds_paise: 100000 }] });
    const b = await ok("get", `/api/bills/${bills[0].id}`);
    expect([b.balance_paise, b.payments.map((p: any) => [p.method, p.amount_paise, p.reference, p.paid_on])]).toEqual([0, [["bank_transfer", 900000, "R1", day], ["tds", 100000, null, day]]]);
    await no("post", `/api/bank/lines/${l.id}/settle`, { bills: [{ bill_id: bills[1].id, amount_paise: 250000 }] }, /already been dealt with/);
    // The payment is voided: the line is open again by itself.
    await ok("post", `/api/payments/${b.payments[0].id}/void`, { reason: "Wrong bill" });
    expect(await line("NEFT ASHA")).toBeTruthy();
    await ok("post", `/api/bank/lines/${l.id}/settle`, { bills: [{ bill_id: bills[0].id, amount_paise: 900000 }] });
    // More than one bill, and the rest kept as an advance.
    const x = await line("UPI ASHA");
    await ok("post", `/api/bank/lines/${x.id}/settle`, { bills: [{ bill_id: bills[1].id, amount_paise: 250000 }], advance_client_id: asha.id });
    expect((await ok("get", `/api/advances?client_id=${asha.id}`)).items.map((a: any) => a.left_paise)).toEqual([150000]);
    expect((await ok("get", `/api/bills/${bills[1].id}`)).payments[0].method).toBe("upi");
  });

  it("an entry already made by hand is tied to its line, not recorded again", async () => {
    await ok("post", "/api/advances", { client_id: bina.id, amount_paise: 100000, received_on: day, method: "bank_transfer" });
    const l = await line("BINA TRADERS EXTRA");
    expect(l.recorded.map((r: any) => r.kind)).toEqual(["advance"]);
    await no("post", `/api/bank/lines/${l.id}/link`, { kind: "expense", id: 1 }, /not found/);
    await ok("post", `/api/bank/lines/${l.id}/link`, { kind: "advance", id: l.recorded[0].id });
    expect((await ok("get", `/api/advances?client_id=${bina.id}`)).items.length).toBe(1);
  });

  it("money paid out becomes an expense, and own transfers are set aside", async () => {
    const tea = await line("TEA");
    await ok("post", `/api/bank/lines/${tea.id}/expense`, { category: "Staff welfare", paid_to: "Tea stall" });
    await no("post", `/api/bank/lines/${tea.id}/expense`, { category: "Other" }, /already been dealt with/);
    const own = await line("CASH DEPOSIT");
    await ok("post", `/api/bank/lines/${own.id}/ignore`, { reason: "Own cash" });
    expect((await lines()).counts).toEqual({ open: 2, done: 4, ignored: 1 });
    await ok("post", `/api/bank/lines/${own.id}/reopen`);
    expect((await lines("ignored")).items).toEqual([]);
    const e = (await ok("get", `/api/expenses?fy=${FY}`));
    expect([e.total_paise, e.items[0].paid_to]).toEqual([2000, "Tea stall"]);
    await ok("post", `/api/expenses/${e.items[0].id}/void`, { reason: "Entered twice" });
    expect((await ok("get", `/api/expenses?fy=${FY}`)).total_paise).toBe(0);
    expect((await lines()).items.filter((l: any) => l.narration === "TEA").length).toBe(2);
  });
});

describe("payroll additions", () => {
  const M = today.slice(0, 7);
  let ids: number[];
  it("the same bonus for chosen people, fixed or a percentage, in an open month only", async () => {
    const person = (name: string, extra: object = {}) => ok("post", "/api/payroll/employees", { name, joined_on: `${FY - 1}-04-01`, tax_regime: "new", email: "x@example.com", salary: { basic_paise: 1000000, hra_paise: 400000, other_paise: 100000 }, ...extra });
    ids = [(await person("One", { born_on: "1990-08-05" })).id, (await person("Two")).id];
    const bonus = async (body: object) => (await ok("post", `/api/payroll/months/${M}/bonus`, body)).lines.map((l: any) => [l.bonus_paise, l.note]);
    expect(await bonus({ employee_ids: ids, how: "fixed", amount_paise: 500000, note: "Diwali bonus" })).toEqual([[500000, "Diwali bonus"], [500000, "Diwali bonus"]]);
    expect(await bonus({ employee_ids: [ids[0]], how: "month", percent: 50 })).toEqual([[750000, "Diwali bonus"], [500000, "Diwali bonus"]]); // replaces, never adds up
    expect((await bonus({ employee_ids: [ids[0]], how: "year_basic", percent: 8.33 }))[0][0]).toBe(999600);
    await ok("post", `/api/payroll/months/${M}/finalise`);
    await no("post", `/api/payroll/months/${M}/bonus`, { employee_ids: ids, how: "fixed", amount_paise: 1 }, /is finalised/);
  });

  it("an emailed payslip opens only with the date of birth; one without it is not sent", async () => {
    await ok("put", "/api/settings/mail", { smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: "u", smtp_password: "p", smtp_from: "office@example.com", app_url: null });
    const lines = (await ok("get", `/api/payroll/months/${M}`)).lines;
    await ok("post", `/api/payroll/lines/${lines[0].id}/email`);
    const pdf = sent.at(-1)!.attachments![0].content;
    expect(pdf.includes("/Encrypt")).toBe(true);
    expect([sent.at(-1)!.text.includes("DDMMYYYY"), sent.at(-1)!.text.includes("05081990")]).toEqual([true, true]); // the example is the form, said for everyone
    await no("post", `/api/payroll/lines/${lines[1].id}/email`, {}, /date of birth/);
    const own = await api.get(`/api/payroll/lines/${lines[0].id}/payslip.pdf`).set(auth()).buffer(true).parse(binary);
    expect(own.body.includes("/Encrypt")).toBe(false);
  });

  it("leave: allowed, used, left, and carried forward up to the most allowed", async () => {
    const leave = async (fy: number) => (await ok("get", `/api/payroll/leave?fy=${fy}`)).items[0].balance;
    expect(await leave(FY - 1)).toBe(null);
    await ok("put", `/api/payroll/leave/${ids[0]}`, { fy: FY - 1, quota_days: 12, carry_days: 5 });
    for (const d of ["06-01", "06-02"]) await ok("put", "/api/payroll/attendance", { employee_id: ids[0], day: `${FY - 1}-${d}`, status: "L" });
    expect(await leave(FY - 1)).toMatchObject({ allowed_days: 12, used_days: 2, left_days: 10 });
    expect(await leave(FY)).toMatchObject({ brought_days: 5, quota_days: 12, left_days: 17 });
    await ok("put", `/api/payroll/leave/${ids[0]}`, { fy: FY, quota_days: 6, carry_days: 5, brought_days: 1.5 });
    expect(await leave(FY)).toMatchObject({ brought_days: 1.5, brought_typed: true, left_days: 7.5 });
    await no("put", `/api/payroll/leave/${ids[0]}`, { fy: FY, quota_days: 6.3 }, /half days/);
    const late = await ok("post", "/api/payroll/employees", { name: "Zed", joined_on: `${FY}-07-15`, tax_regime: "new", salary: { basic_paise: 1000000, hra_paise: 0, other_paise: 0 } });
    await ok("put", `/api/payroll/leave/${late.id}`, { fy: FY, quota_days: 12 });
    expect((await ok("get", `/api/payroll/leave?fy=${FY}`)).items.find((i: any) => i.employee_id === late.id).balance.allowed_days).toBe(9);
  });
});

describe("profit summary", () => {
  it("fees less costs, the months add up to the year, and the Excel file agrees", async () => {
    await ok("post", "/api/expenses", { spent_on: day, category: "Rent", amount_paise: 300000, method: "bank_transfer" });
    const p = await ok("get", `/api/profit?fy=${FY}`);
    const gross = (await ok("get", `/api/payroll/months/${today.slice(0, 7)}`)).totals.gross_paise;
    expect([p.totals.income, p.totals.costs]).toEqual([1820000, 300000 + gross]);
    expect(p.totals.profit).toBe(p.totals.income - p.totals.costs);
    expect(p.profit_months.reduce((a: number, b: number) => a + b, 0)).toBe(p.totals.profit);
    expect(p.costs.map((c: any) => c.name)).toEqual(["Salaries", "Rent"]);
    const r = await api.get(`/api/profit.xlsx?fy=${FY}`).set(auth()).buffer(true).parse(binary);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    let last: any;
    wb.worksheets[0].eachRow((row) => { if (/^Profit/.test(String(row.getCell(1).value))) last = row.getCell(14); });
    expect([!!last.formula, Math.round(Number(last.result) * 100)]).toEqual([true, p.totals.profit]);
  });
});
