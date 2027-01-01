import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { createClientFiles, type ClientFiles } from "../src/lib/clientFiles.js";

/** What the administrator types about the firm has to reach every document, in every style. */

let db: Db;
let files: ClientFiles;
let api: ReturnType<typeof request>;
let token = "";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "letterhead-"));
const ok = async (method: "get" | "put" | "post", url: string, body?: object) => {
  const r = await api[method](url).set({ Authorization: `Bearer ${token}` }).send(body);
  expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
};
const firm = { org_name: "Arata Associates LLP", org_address: "101, Example Complex\nAhmedabad - 380001", org_mobile: "9800011111", org_mobile2: "9800022222", org_email: "office@example.com", org_registration: "LLPIN: AAA-0000 | Registered with limited liability | Office: +91 98000 44444", gst_enabled: false, gst_rate_percent: 18 };
const squash = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, "");
/** Everything that is about the firm, as it must be found once the spaces are taken out. */
const expected = ["LLPIN:AAA-0000", "Registeredwithlimitedliability", "9800044444", "9800011111", "9800022222", "101,ExampleComplex", "Ahmedabad-380001", "office@example.com"];

/** The words drawn on a PDF, whichever fonts they are split into. */
async function words(url: string): Promise<string> {
  const drawn: string[] = [];
  const text = vi.spyOn(PDFDocument.prototype, "text").mockImplementation(function (this: any, t: any) { drawn.push(String(t)); return this; });
  try {
    await ok("get", url);
  } finally {
    text.mockRestore();
  }
  return squash(drawn.join(" "));
}

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  files = createClientFiles(db, folder);
  api = request(createApp(db, files, undefined, undefined, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
});
afterAll(async () => { await db.close(); fs.rmSync(folder, { recursive: true, force: true }); });

describe("the firm's phone numbers, address and email", () => {
  it("print on bills, credit notes, receipts, statements and payslips in all three styles, and a change shows at once", async () => {
    await ok("put", "/api/settings", firm);
    const c = await ok("post", "/api/clients", { name: "Some Client" });
    const b = await ok("post", "/api/bills", { client_id: c.id, bill_date: "2026-06-10", items: [{ description: "Return", quantity: 1, unit_price_paise: 500000 }] });
    await ok("post", `/api/bills/${b.id}/credit-notes`, { reason: "Agreed reduction", items: [{ description: "Return", quantity: 1, unit_price_paise: 100000 }] });
    await ok("post", `/api/bills/${b.id}/payments`, { amount_paise: 100000, method: "upi", paid_on: "2026-06-15" });
    const payment = (await db.query<{ id: number }>("SELECT id FROM payments")).rows[0].id;
    await ok("post", "/api/payroll/employees", { name: "Employee One", joined_on: "2026-06-01", tax_regime: "new", salary: { basic_paise: 1000000, hra_paise: 0, other_paise: 0 } });
    const line = (await ok("post", "/api/payroll/months/2026-06/finalise")).lines[0].id;
    const note = (await db.query<{ id: number }>("SELECT id FROM credit_notes")).rows[0].id;
    const pdfs = [`/api/bills/${b.id}/pdf`, `/api/credit-notes/${note}/pdf`, `/api/payments/${payment}/receipt.pdf`, `/api/payroll/lines/${line}/payslip.pdf`, `/api/reports/ledger.pdf?client_id=${c.id}&from=2026-04-01&to=2027-03-31`];
    for (const document_style of ["letterhead", "classic", "royal"]) {
      await ok("put", "/api/settings", { ...firm, document_style });
      for (const url of pdfs) {
        const w = await words(url);
        for (const e of expected) expect(w, `${document_style} ${url} ${e}`).toContain(e);
      }
      await files.syncAll();
      const copies = fs.readdirSync(folder, { recursive: true }).map(String).filter((f) => f.endsWith(".html"));
      expect(copies.length).toBe(3); // the bill, the credit note and the receipt in the client's folder
      for (const f of copies) for (const e of expected) expect(squash(fs.readFileSync(path.join(folder, f), "utf8")), `${document_style} ${f} ${e}`).toContain(e);
    }
    const xlsx = await api.get("/api/payroll/register.xlsx?fy=2026").set({ Authorization: `Bearer ${token}` }).buffer(true).parse((r, done) => { const parts: Buffer[] = []; r.on("data", (d) => parts.push(d)); r.on("end", () => done(null, Buffer.concat(parts))); });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body);
    for (const ws of wb.worksheets) for (const e of expected) expect(squash(String(ws.getCell("A3").value)), `${ws.name} ${e}`).toContain(e);
    await ok("put", "/api/settings", { ...firm, org_mobile: "9800033333", org_email: "new@example.com" });
    for (const url of pdfs) {
      const w = await words(url);
      expect([w.includes("9800033333"), w.includes("new@example.com"), w.includes("9800011111")], url).toEqual([true, true, false]);
    }
  });
});
