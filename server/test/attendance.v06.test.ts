import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { addDays, todayISO } from "../src/lib/fy.js";

/** v0.6: attendance. Days without a mark, weekly offs and holidays, the Excel register, and staff marking themselves. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const today = todayISO();
const call = (m: "get" | "post" | "put" | "delete", url: string, body?: object) => api[m](url).set({ Authorization: `Bearer ${token}` }).send(body);
const ok = async (m: "get" | "post" | "put" | "delete", url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const no = async (m: "get" | "post" | "put", url: string, body: object, words: RegExp) => { const r = await call(m, url, body); expect([r.status >= 400 && r.status < 500, r.body.error]).toEqual([true, expect.stringMatching(words)]); };
const month = async (m = "2026-06") => ok("get", `/api/payroll/attendance?month=${m}`);
let asha: any, bina: any;

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, { send: async () => {} }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  const person = (name: string, joined_on: string) => ok("post", "/api/payroll/employees", { name, joined_on, tax_regime: "new", salary: { basic_paise: 1000000, hra_paise: 0, other_paise: 0 } });
  asha = await person("Asha", "2026-04-01");
  bina = await person("Bina", "2026-06-15");
});
afterAll(async () => { await db.close(); });

describe("the register", () => {
  it("counts each kind of day once, leaves offs and holidays out, and never takes a missing mark as an absence", async () => {
    // June 2026 starts on a Monday and has four Sundays: 7, 14, 21, 28.
    await ok("post", "/api/payroll/holidays", { day: "2026-06-26", name: "Holiday" });
    for (const [d, s] of [["01", "P"], ["02", "A"], ["03", "H"], ["04", "L"]]) await ok("put", "/api/payroll/attendance", { employee_id: asha.id, day: `2026-06-${d}`, status: s });
    const m = await month();
    expect([m.week_off, m.holidays]).toEqual([[0], [{ day: "2026-06-26", name: "Holiday" }]]);
    expect(m.employees.map((e: any) => [e.name, e.counts])).toEqual([["Asha", { P: 1, A: 1, H: 1, L: 1, off: 5, unmarked: 21 }], ["Bina", { P: 0, A: 0, H: 0, L: 0, off: 3, unmarked: 13 }]]);
    const pay = (await ok("get", "/api/payroll/months/2026-06")).lines[0];
    expect([pay.gross_paise, pay.unpaid_days, pay.leave_days]).toEqual([1000000, 1.5, 1]);
  });

  it("fills only working days without a mark, and only days that have come", async () => {
    expect((await ok("post", "/api/payroll/attendance/fill", { from: "2026-06-01", to: "2026-06-30" })).marked).toBe(34);
    expect((await month()).employees.map((e: any) => e.counts)).toEqual([{ P: 22, A: 1, H: 1, L: 1, off: 5, unmarked: 0 }, { P: 13, A: 0, H: 0, L: 0, off: 3, unmarked: 0 }]);
    expect((await ok("post", "/api/payroll/attendance/fill", { from: "2026-06-01", to: "2026-06-30" })).marked).toBe(0);
    // One Sunday chosen by hand: the office was open.
    expect((await ok("post", "/api/payroll/attendance/fill", { from: "2026-06-28", to: "2026-06-28" })).marked).toBe(2);
    await no("post", "/api/payroll/attendance/fill", { from: today, to: addDays(today, 1) }, /not come yet|one month/);
    await no("put", "/api/payroll/attendance", { employee_id: asha.id, day: addDays(today, 1), status: "P" }, /not come yet/);
    await ok("put", "/api/payroll/attendance", { employee_id: asha.id, day: addDays(today, 1), status: "L" }); // leave can be planned
    await no("put", "/api/payroll/attendance", { employee_id: bina.id, day: "2026-06-10", status: "P" }, /not employed/);
  });

  it("the Excel register counts by formula and agrees with the screen; a finalised month is locked", async () => {
    const r = await api.get("/api/payroll/attendance.xlsx?month=2026-06").set({ Authorization: `Bearer ${token}` }).buffer(true).parse((res: any, done: any) => { const p: Buffer[] = []; res.on("data", (d: Buffer) => p.push(d)); res.on("end", () => done(null, Buffer.concat(p))); });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    const row = wb.worksheets[0].getRow(6);
    const cells = Array.from({ length: 30 }, (_x, i) => String(row.getCell(2 + i).value ?? ""));
    const count = (s: string) => cells.filter((c) => c === s).length;
    expect([row.getCell(1).value, count("P"), count("A"), count("H"), count("L"), count("W"), count("F")]).toEqual(["Asha", 23, 1, 1, 1, 3, 1]);
    expect(row.getCell(32).value).toEqual({ formula: 'COUNTIF(B6:AE6,"P")', result: 23 });
    expect(row.getCell(38).result).toBe(23.5);
    for (const m of ["2026-04", "2026-05", "2026-06"]) await ok("post", `/api/payroll/months/${m}/finalise`);
    await no("post", "/api/payroll/attendance/fill", { from: "2026-06-01", to: "2026-06-02" }, /is finalised/);
  });

  it("weekly offs can be changed, but not to the whole week", async () => {
    expect((await ok("put", "/api/payroll/attendance/rules", { week_off: [6, 0, 6], self_on: false })).week_off).toEqual([0, 6]);
    await no("put", "/api/payroll/attendance/rules", { week_off: [0, 1, 2, 3, 4, 5, 6], self_on: false }, /working day/);
    await ok("delete", "/api/payroll/holidays/2026-06-26");
    expect((await call("delete", "/api/payroll/holidays/2026-06-26")).status).toBe(404);
  });
});

describe("staff marking themselves", () => {
  let key = "";
  const at = (m: "get" | "post", body?: object, k = key) => api[m]("/api/attend").set("X-Device", k).send(body);
  it("works only on an approved computer, while it is switched on", async () => {
    expect((await at("get", undefined, "made-up")).status).toBe(401);
    expect((await api.get("/api/attend").set({ Authorization: `Bearer ${token}` })).status).toBe(401);
    const d = await ok("post", "/api/payroll/attendance/devices", { name: "Reception" });
    key = d.key;
    expect((await db.query<any>("SELECT key_hash FROM attendance_devices")).rows[0].key_hash).not.toContain(key);
    expect((await ok("get", "/api/payroll/attendance/rules")).key).toBeUndefined();
    expect((await at("get")).status).toBe(403);
    await ok("put", "/api/payroll/attendance/rules", { week_off: [0], self_on: true });
    // Names only: nothing about pay, contact details or why someone is away.
    expect((await at("get")).body.people).toEqual([{ id: asha.id, name: "Asha", has_pin: false, marked: false }, { id: bina.id, name: "Bina", has_pin: false, marked: false }]);
    // The computer's key opens nothing else.
    expect((await api.get("/api/payroll/employees").set("X-Device", key)).status).toBe(401);
  });

  it("needs the right PIN, once a day, and does not undo what the administrator marked", async () => {
    expect((await at("post", { employee_id: asha.id, pin: "2580" })).status).toBe(409); // no PIN yet
    for (const pin of ["1234", "0000", "12", "abcd", "98765"]) expect((await call("put", `/api/payroll/attendance/pin/${asha.id}`, { pin })).status, pin).toBe(400);
    for (const e of [asha, bina]) await ok("put", `/api/payroll/attendance/pin/${e.id}`, { pin: "2580" });
    expect(JSON.stringify(await ok("get", "/api/payroll/employees"))).not.toMatch(/pin_hash|2580/);
    expect((await at("post", { employee_id: asha.id, pin: "2581" })).status).toBe(403);
    expect((await at("post", { employee_id: asha.id, pin: "2580" })).body).toEqual({ ok: true, name: "Asha", already: false });
    expect((await at("post", { employee_id: asha.id, pin: "2580" })).body.already).toBe(true);
    const m = await month(today.slice(0, 7));
    expect([m.employees[0].marks[today], m.employees[0].by_self]).toEqual(["P", [today]]);
    await ok("put", "/api/payroll/attendance", { employee_id: bina.id, day: today, status: "L" });
    expect((await at("post", { employee_id: bina.id, pin: "2580" })).body.error).toMatch(/on paid leave/);
    expect((await ok("get", "/api/activity?q=staff%20page")).items[0]).toMatchObject({ what: "Present, marked on the staff page", detail: "Asha" });
  });

  it("stops guessing after five wrong PINs, even when sent together", async () => {
    await ok("put", "/api/payroll/attendance", { employee_id: bina.id, day: today, status: null });
    const tries = await Promise.all(Array.from({ length: 12 }, (_x, i) => at("post", { employee_id: bina.id, pin: String(4000 + i) })));
    expect(tries.map((t) => t.status).sort()).toEqual([...Array(5).fill(403), ...Array(7).fill(429)]);
    expect((await at("post", { employee_id: bina.id, pin: "2580" })).status).toBe(429);
    expect((await month(today.slice(0, 7))).employees[1].marks[today]).toBeUndefined();
  });

  it("ends when the computer is removed", async () => {
    const d = (await ok("get", "/api/payroll/attendance/rules")).devices[0];
    await ok("delete", `/api/payroll/attendance/devices/${d.id}`);
    expect((await at("get")).status).toBe(401);
  });
});
