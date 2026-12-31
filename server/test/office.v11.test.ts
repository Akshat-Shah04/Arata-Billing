import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { addDays, fyStartOf, prettyDateOf, todayISO } from "../src/lib/fy.js";
import { clientMessage, phoneDigits, weekStart } from "../src/lib/office.js";
import { dueFor, periodName, runRegularWork } from "../src/lib/regularWork.js";
import { addMonths } from "../src/lib/repeats.js";

/** v1.1: the quick status check, client management, office management and the staff desk. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const today = todayISO();
type M = "get" | "post" | "put" | "delete";
const call = (m: M, url: string, body?: object) => api[m](url).set({ Authorization: `Bearer ${token}` }).send(body);
const ok = async (m: M, url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${m} ${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const no = async (m: M, url: string, body: object, status: number, words: RegExp) => { const r = await call(m, url, body); expect([r.status, r.body.error]).toEqual([status, expect.stringMatching(words)]); };
const docs = async () => Object.fromEntries((await ok("get", "/api/doc-types")).items.map((d: any) => [d.name, d.id])) as Record<string, number>;
const add = async (client: any, title: string, extra: object = {}) => (await ok("post", "/api/work", { client_ids: [client.id], title, ...extra })).items[0];
const find = async (q: string) => (await ok("get", `/api/status?q=${encodeURIComponent(q)}`)).items;
const check = async (id: string) => (await ok("get", "/api/office/checks")).items.find((c: any) => c.id === id);
let nidhi: any, hiren: any, mehta: any, son: any, firm: any;

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, { send: async () => {} }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'The Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  await ok("put", "/api/settings", { org_name: "Test Associates LLP", gst_enabled: false, gst_rate_percent: 18 });
  const person = (name: string) => ok("post", "/api/payroll/employees", { name, joined_on: "2026-04-01", tax_regime: "new", salary: { basic_paise: 1000000, hra_paise: 0, other_paise: 0 } });
  await person("Nidhi Test");
  await person("Hiren Test");
  [hiren, nidhi] = (await ok("get", "/api/office/people")).items;
  const group = await ok("post", "/api/client-groups", { name: "Mehta family" });
  mehta = await ok("post", "/api/clients", { name: "Ramesh Mehta", phone: "9825011111", pan: "ABCDE1234F", group_id: group.id, file_no: "RM1" });
  son = await ok("post", "/api/clients", { name: "Jay Mehta", phone: "9825022222", pan: "ABCDE1234G", group_id: group.id });
  firm = await ok("post", "/api/clients", { name: "Sample Traders", phone: "9825033333" });
});
afterAll(async () => { await db.close(); });

describe("people", () => {
  it("lists employees by itself with their present name, and others added by name", async () => {
    expect([hiren.name, nidhi.name, nidhi.active, nidhi.has_pin]).toEqual(["Hiren Test", "Nidhi Test", true, false]);
    await ok("post", "/api/office/people", { name: "The Partner" });
    await no("post", "/api/office/people", { name: "the partner" }, 409, /already on the list/);
    await no("put", `/api/office/people/${nidhi.id}`, { cover_id: nidhi.id }, 400, /Someone else/);
    expect((await ok("put", `/api/office/people/${nidhi.id}`, { cover_id: hiren.id })).cover_name).toBe("Hiren Test");
    expect((await ok("put", `/api/office/people/${nidhi.id}/clients`, { client_ids: [mehta.id, son.id] })).given).toBe(2);
    expect((await ok("get", `/api/clients?person_id=${nidhi.id}`)).items.map((c: any) => c.person_name)).toEqual(["Nidhi Test", "Nidhi Test"]);
  });
});

describe("the quick status check", () => {
  it("knows a phone number from a name", () => {
    expect(["1111", "+91 98250 11111", "098250-11111", "98"].map(phoneDigits)).toEqual(["1111", "9825011111", "9825011111", null]);
    expect(["Mehta", "RM1", "J.P. 2345 Infotech"].map(phoneDigits)).toEqual([null, null, null]);
  });

  it("finds a client by name, family, file number, the last digits of the mobile, or who is calling for them", async () => {
    await ok("put", `/api/status/${mehta.id}/client`, { person_id: nidhi.id, service_ids: [], contacts: [{ name: "Kiran Dave", relation: "Accountant", phone: "9898044444", may_be_told: false }] });
    expect((await find("ramesh")).map((c: any) => c.name)).toEqual(["Ramesh Mehta"]);
    expect((await find("mehta family")).map((c: any) => c.name)).toEqual(["Jay Mehta", "Ramesh Mehta"]);
    expect((await find("rm1")).length).toBe(1);
    expect((await find("mehta jay")).map((c: any) => c.name)).toEqual(["Jay Mehta"]);
    expect((await find("1111"))[0]).toMatchObject({ name: "Ramesh Mehta", caller: null });
    expect((await find("+91 98980 44444"))[0]).toMatchObject({ name: "Ramesh Mehta", caller: { name: "Kiran Dave", may_be_told: false } });
    expect([(await find("%%")).length, (await find("m")).length, (await find("nobody at all")).length]).toEqual([0, 0, 0]);
  });

  it("says in one line how each piece of work stands, and says who to ask", async () => {
    const d = await docs();
    const itr = await add(mehta, "Income tax return", { fy_start: 2025, due_on: addDays(today, 10), docs: [d["Bank statement"], d["PAN card"]] });
    await ok("put", `/api/work/${itr.id}/progress`, { status: "client", next_step: "Reminder", next_on: addDays(today, 2) });
    const c = (await find("ramesh"))[0];
    expect(c.work[0].line).toBe(`Waiting for client. Still to come: PAN card, Bank statement. Next: Reminder, ${prettyDateOf(addDays(today, 2))}. Due ${prettyDateOf(addDays(today, 10))}.`);
    expect(c.person).toEqual({ name: "Nidhi Test", away: false, cover_name: "Hiren Test" });
    await ok("put", "/api/payroll/attendance", { employee_id: nidhi.employee_id, day: today, status: "L" });
    expect((await find("ramesh"))[0].person.away).toBe(true);
    await ok("put", "/api/payroll/attendance", { employee_id: nidhi.employee_id, day: today, status: null });
  });

  it("the money it shows is the money on the bills", async () => {
    const items = [{ description: "Fees", quantity: 1, unit_price_paise: 500000 }];
    const b = await ok("post", "/api/bills", { client_id: mehta.id, items, bill_date: addDays(today, -40), due_date: addDays(today, -10) });
    await ok("post", "/api/bills", { client_id: mehta.id, items });
    await ok("post", `/api/bills/${b.id}/payments`, { amount_paise: 200000, method: "upi", paid_on: addDays(today, -5) });
    const fees = (await find("ramesh"))[0].fees;
    const dues = (await ok("get", "/api/reminders")).items.find((x: any) => x.client_id === mehta.id);
    expect(fees).toEqual({ due_paise: 800000, overdue_paise: 300000, bills: 2, last_paid_on: addDays(today, -5), last_paid_paise: 200000 });
    expect([dues.balance_paise, dues.overdue_paise]).toEqual([800000, 300000]);
  });

  it("the message for the client has the work and nothing about fees or the office", async () => {
    const m = (await ok("get", `/api/status/${mehta.id}/message`)).message;
    expect(m).toMatch(/^Dear Ramesh Mehta,[\s\S]*Income tax return \(FY 2025-26\): We are waiting for: PAN card, Bank statement\.[\s\S]*Test Associates LLP$/);
    expect(m).not.toMatch(/₹|fee|Nidhi|Reminder/i);
    await no("get", `/api/status/${firm.id}/message`, {}, 409, /no work in hand/);
    expect(clientMessage("A", [{ title: "GST", fy_start: null, status: "done", done_on: "2026-12-28", ack_no: "AB1", docs: [] }], "F", "2026-12-31")).toContain("GST: Completed on 28 Dec 2026. Acknowledgement no. AB1.");
  });
});

describe("a piece of work", () => {
  it("keeps every step with who made it, and moves on by itself when the last document comes", async () => {
    const d = await docs();
    const t = (await ok("get", `/api/work?client_id=${mehta.id}`)).items[0];
    await ok("put", `/api/work/${t.id}/docs/${d["PAN card"]}`, { received: true });
    expect((await ok("get", `/api/work?client_id=${mehta.id}`)).items[0].status).toBe("client");
    const r = await ok("put", `/api/work/${t.id}/docs/${d["Bank statement"]}`, { received: true });
    expect([r.status, r.next_step, r.docs_pending]).toEqual(["doing", null, 0]);
    const done = await ok("put", `/api/work/${t.id}/progress`, { status: "done", ack_no: "123456789012345" });
    expect(done.line).toBe(`Done on ${prettyDateOf(today)}. Acknowledgement no. 123456789012345.`);
    const log = (await ok("get", `/api/work/${t.id}/log`)).items;
    expect(log.map((l: any) => l.what)).toEqual([expect.stringMatching(/^In progress → Done. Acknowledgement/), expect.stringMatching(/→ In progress. Next step removed. All documents have come/), "Bank statement received", "PAN card received", expect.stringMatching(/^Not started → Waiting for client. Next: Reminder/), "Added"]);
    expect(new Set(log.map((l: any) => l.who))).toEqual(new Set(["The Admin"]));
    // Opened again: the day it was finished goes, the acknowledgement number stays.
    const back = await ok("put", `/api/work/${t.id}/status`, { status: "dept" });
    expect([back.done_on, back.ack_no]).toEqual([null, "123456789012345"]);
    await no("put", `/api/work/${t.id}/progress`, { status: "finished" }, 400, /not valid/);
    await no("put", `/api/work/${t.id}/progress`, { person_id: 9999 }, 400, /not on the office list/);
  });

  it("goes to whoever handles the client, unless it is given to someone else", async () => {
    const t = await add(son, "GST return");
    expect(t.doer_name).toBe("Nidhi Test");
    expect((await ok("put", `/api/work/${t.id}/progress`, { person_id: hiren.id })).doer_name).toBe("Hiren Test");
    expect((await ok("get", `/api/work?person_id=${hiren.id}`)).items.map((x: any) => x.id)).toEqual([t.id]);
    // Saving the details without a person leaves the person as it was.
    const saved = await ok("put", `/api/work/${t.id}`, { title: "GST return", docs: [], status: "todo" });
    expect(saved.doer_name).toBe("Hiren Test");
  });

  it("turns red after seven quiet days, not after six", async () => {
    const t = await add(firm, "Accounts");
    const quiet = async (days: number) => { await db.query("UPDATE tasks SET touched_on = $2::date WHERE id = $1", [t.id, addDays(today, -days)]); return [(await ok("get", `/api/work?client_id=${firm.id}`)).items[0].stale, (await ok("get", "/api/work/alerts")).stale]; };
    expect([await quiet(6), await quiet(7)]).toEqual([[false, 0], [true, 1]]);
    expect((await check("stale")).items[0].text).toBe("Sample Traders: Accounts, 7 days");
    await ok("put", `/api/work/${t.id}/progress`, { note: "Client is travelling" });
    expect((await ok("get", "/api/work/alerts")).stale).toBe(0);
  });
});

describe("a client is entered once", () => {
  it("asks before a PAN, GSTIN or name and mobile is used again, and lets a firm and its proprietor through", async () => {
    await no("post", "/api/clients", { name: "Mehta Stores", pan: "abcde1234f" }, 409, /Ramesh Mehta already has this PAN/);
    await no("post", "/api/clients", { name: "ramesh mehta", phone: "98250 11111" }, 409, /name and mobile/);
    await no("post", "/api/clients", { name: "Wrong PAN", pan: "ABCDE1234K", gstin: "24ABCDE1234F1Z5" }, 409, /GSTIN contains the PAN ABCDE1234F/);
    const shop = await ok("post", "/api/clients", { name: "Mehta Stores", pan: "ABCDE1234F", gstin: "24ABCDE1234F1Z5", same_ok: true });
    await no("post", "/api/clients", { name: "Copy", gstin: "24abcde1234f1z5" }, 409, /this GSTIN/);
    // It can be edited later without being asked again.
    expect((await ok("put", `/api/clients/${shop.id}`, { name: "Mehta General Stores", pan: "ABCDE1234F", gstin: "24ABCDE1234F1Z5" })).name).toBe("Mehta General Stores");
  });

  it("the checks page finds what is double or missing, and forgets what was found right", async () => {
    const pan = await check("pan");
    expect([pan.count, pan.items[0].text]).toEqual([1, "Mehta General Stores and Ramesh Mehta"]);
    await ok("post", "/api/office/checks/ok", { key: pan.items[0].key });
    expect((await check("pan")).count).toBe(0);
    await no("post", "/api/office/checks/ok", { key: "drop table" }, 400, /not valid/);
    const twin = await ok("post", "/api/clients", { name: "Mr. MEHTA, Ramesh" });
    expect((await check("name")).items.map((i: any) => i.client_ids.sort())).toEqual([[mehta.id, twin.id].sort()]);
    const split = await ok("post", "/api/clients", { name: "M/s Sam Ple Traders" });
    expect((await check("name")).items.map((i: any) => i.text)).toContain("M/s Sam Ple Traders and Sample Traders");
    await call("delete", `/api/clients/${split.id}`);
    expect((await check("no_phone")).items.map((i: any) => i.client_ids[0])).toContain(twin.id);
    await db.query("UPDATE clients SET gstin = '24ZZZZZ1234F1Z5' WHERE id = $1", [son.id]);
    expect((await check("pan_gstin")).items.map((i: any) => i.text)).toEqual(["Jay Mehta"]);
    await call("delete", `/api/clients/${twin.id}`);
    expect((await check("name")).count).toBe(0);
  });
});

describe("notes to staff", () => {
  it("go to whoever handles the client and stay until they are done", async () => {
    const n = await ok("post", "/api/office/notes", { text: "Notice came, reply by Friday", client_id: mehta.id, due_on: addDays(today, -1) });
    expect([n.person_name, n.client_name, n.made_by]).toEqual(["Nidhi Test", "Ramesh Mehta", "The Admin"]);
    expect((await find("ramesh"))[0].notes.map((x: any) => x.text)).toEqual(["Notice came, reply by Friday"]);
    expect(await ok("get", "/api/work/alerts")).toMatchObject({ notes_open: 1, notes_late: 1 });
    expect((await ok("post", `/api/office/notes/${n.id}/done`, { answer: "Reply filed" })).done_by).toBe("The Admin");
    await no("post", `/api/office/notes/${n.id}/done`, {}, 404, /already done/);
    expect((await ok("get", `/api/status/${mehta.id}`)).log.slice(0, 2).map((l: any) => l.what)).toEqual(["Note done: Reply filed", "Note: Notice came, reply by Friday"]);
  });
});

describe("regular work", () => {
  it("names its period and works out the due date", () => {
    expect([periodName("2026-12-01", 1), periodName("2026-10-01", 3), periodName("2026-11-01", 3), periodName("2026-04-01", 12)]).toEqual(["December 2026", "October to December 2026", "November 2026 to January 2027", ""]);
    expect(dueFor({ every_months: 1, due_day: 20, due_after: 1 }, "2026-12-01")).toBe("2027-01-20");
    expect(dueFor({ every_months: 3, due_day: 31, due_after: 2 }, "2026-10-01")).toBe("2027-02-28");
  });

  it("makes each ended period once for each client, also what was missed, and never the present one", async () => {
    const month = `${today.slice(0, 7)}-01`;
    const start = addMonths(month, -2, 1);
    const r = await ok("post", "/api/office/regular", { title: "Monthly return", every_months: 1, next_period: start, due_day: 20, due_after: 1, client_ids: [son.id, firm.id] });
    expect([r.added, r.next_period, r.clients.length]).toEqual([4, month, 2]);
    expect(await Promise.all([runRegularWork(db), runRegularWork(db)])).toEqual([0, 0]);
    const w = (await ok("get", `/api/work?client_id=${firm.id}&q=monthly`)).items;
    expect(w.map((t: any) => [t.title, t.due_on, t.fy_start])).toEqual([start, addMonths(start, 1, 1)].map((p) => [`Monthly return, ${periodName(p, 1)}`, addMonths(p, 1, 20), fyStartOf(p)]));
    // Put back by mistake: the periods already made are not made twice.
    expect((await ok("put", `/api/office/regular/${r.id}`, { title: "Monthly return", every_months: 1, next_period: start, due_day: 20, due_after: 1, client_ids: [son.id, firm.id] })).added).toBe(0);
    await no("post", "/api/office/regular", { title: "x", every_months: 2, next_period: month, due_day: 20, due_after: 1, client_ids: [firm.id] }, 400, /not valid/);
    await no("post", "/api/office/regular", { title: "x", every_months: 1, next_period: month, due_day: 20, due_after: 1, client_ids: [] }, 400, /at least one client/);
    expect((await ok("put", `/api/office/regular/${r.id}`, { title: "Monthly return", every_months: 1, next_period: start, due_day: 20, due_after: 1, is_active: false })).is_active).toBe(false);
  });
});

describe("the weekly check of proof", () => {
  it("shows the same five all week, and opens again what has no proof", async () => {
    expect([weekStart("2026-12-31"), weekStart("2026-12-28"), weekStart("2027-01-03")]).toEqual(["2026-12-28", "2026-12-28", "2026-12-28"]);
    for (let n = 0; n < 7; n++) await ok("put", `/api/work/${(await add(firm, `Job ${n}`)).id}/status`, { status: "done" });
    const five = (await ok("get", "/api/office/proof")).items.map((t: any) => t.id);
    expect(five.length).toBe(5);
    await ok("post", `/api/office/proof/${five[0]}`, { right: true });
    expect((await ok("get", "/api/office/proof")).items.map((t: any) => t.id)).toEqual(five);
    const bad = await ok("post", `/api/office/proof/${five[1]}`, { right: false });
    expect([bad.status, bad.next_step, bad.done_on]).toEqual(["doing", "Show the proof", null]);
    await no("post", `/api/office/proof/${five[1]}`, { right: true }, 409, /not finished/);
  });
});

describe("the staff desk", () => {
  let key = "", pass = "";
  const at = (m: M, url = "", body?: object, h: object = {}) => api[m](`/api/desk${url}`).set({ "X-Device": key, "X-Desk": pass, ...h }).send(body);
  const rules = (desk_on: boolean) => ok("put", "/api/payroll/attendance/rules", { week_off: [0], self_on: false, desk_on });

  it("opens only on an approved computer, while switched on, with the right PIN", async () => {
    expect((await at("get")).status).toBe(401);
    key = (await ok("post", "/api/payroll/attendance/devices", { name: "Front desk" })).key;
    expect((await at("get")).status).toBe(403);
    expect((await rules(true)).desk_on).toBe(true);
    await ok("put", `/api/payroll/attendance/pin/${nidhi.employee_id}`, { pin: "2580" });
    // The partner added by name is not an employee and has no PIN, so is not offered.
    expect((await at("get")).body.people).toEqual([{ id: hiren.employee_id, name: "Hiren Test", has_pin: false }, { id: nidhi.employee_id, name: "Nidhi Test", has_pin: true }]);
    expect((await at("post", "/open", { employee_id: nidhi.employee_id, pin: "1111" })).status).toBe(403);
    expect((await at("get", "/work")).status).toBe(401);
    pass = (await at("post", "/open", { employee_id: nidhi.employee_id, pin: "2580" })).body.pass;
    expect((await at("get", "/work")).body.me.name).toBe("Nidhi Test");
  });

  it("its pass opens nothing else, and an administrator's login does not open it", async () => {
    for (const url of ["/api/bills", "/api/clients", "/api/settings", "/api/payroll/employees", "/api/status?q=mehta"]) expect((await api.get(url).set({ Authorization: `Bearer ${pass}`, "X-Desk": pass, "X-Device": key })).status, url).toBe(401);
    expect((await at("get", "/work", undefined, { "X-Desk": token })).status).toBe(401);
    expect((await at("get", "/work", undefined, { "X-Desk": jwt.sign({ sub: String(nidhi.employee_id) }, config.jwtSecret) })).status).toBe(401);
  });

  it("shows work without fees, bills or PAN, and keeps it up to date under the person's own name", async () => {
    const list = (await at("get", "/work")).body.items;
    expect(list.length).toBeGreaterThan(3);
    expect(JSON.stringify(list)).not.toMatch(/paise|bill|"pan"|gstin|email|ABCDE1234/i);
    const mine = (await at("get", "/work?mine=true")).body.items;
    expect(new Set(mine.map((t: any) => t.doer_name))).toEqual(new Set(["Nidhi Test"]));
    const made = (await at("post", "/work", { client_ids: [mehta.id], title: "PAN correction" })).body.items[0];
    const r = await at("put", `/work/${made.id}/progress`, { status: "dept", next_step: "Look at the portal", next_on: addDays(today, 3) });
    expect([r.status, r.body.status]).toEqual([200, "dept"]);
    expect((await ok("get", `/api/work/${made.id}/log`)).items.map((l: any) => l.who)).toEqual(["Nidhi Test", "Nidhi Test"]);
    expect((await ok("get", "/api/activity?q=staff%20desk")).items[0]).toMatchObject({ who: "Nidhi Test (staff desk)", what: "Work updated", detail: "Ramesh Mehta, PAN correction, Waiting for department" });
    const n = (await at("post", "/notes", { text: "Client will come on Monday", client_id: mehta.id })).body;
    expect((await at("post", `/notes/${n.id}/done`, {})).body.done_by).toBe("Nidhi Test");
  });

  it("five wrong PINs are five in all, on the desk and the attendance page together", async () => {
    await ok("put", `/api/payroll/attendance/pin/${hiren.employee_id}`, { pin: "7413" });
    await ok("put", "/api/payroll/attendance/rules", { week_off: [0], self_on: true });
    const guess = (url: string, pin: string) => api.post(url).set("X-Device", key).send({ employee_id: hiren.employee_id, pin });
    const codes: number[] = [];
    for (let n = 0; n < 6; n++) codes.push((await guess(n % 2 ? "/api/attend" : "/api/desk/open", `90${n}1`)).status);
    expect(codes).toEqual([403, 403, 403, 403, 403, 429]);
    expect((await guess("/api/attend", "7413")).status).toBe(429);
  });

  it("closes at once when the PIN changes, the desk is switched off or the computer is removed", async () => {
    await ok("put", `/api/payroll/attendance/pin/${nidhi.employee_id}`, { pin: "8520" });
    expect((await at("get", "/work")).status).toBe(401);
    pass = (await at("post", "/open", { employee_id: nidhi.employee_id, pin: "8520" })).body.pass;
    expect((await at("get", "/work")).status).toBe(200);
    await rules(false);
    expect((await at("get", "/work")).status).toBe(403);
    await rules(true);
    const d = (await ok("get", "/api/payroll/attendance/rules")).devices[0];
    await ok("delete", `/api/payroll/attendance/devices/${d.id}`);
    expect((await at("get", "/work")).status).toBe(401);
  });
});
