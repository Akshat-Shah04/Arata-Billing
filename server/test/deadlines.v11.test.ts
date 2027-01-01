import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { allDeadlines, calendarFile, datesBetween, type Deadline } from "../src/lib/deadlines.js";
import { addDays, prettyDateOf, todayISO } from "../src/lib/fy.js";
import { runRegularWork } from "../src/lib/regularWork.js";

/** v1.1: legal due dates, extensions, and the clients' work that hangs on them. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
let list: Deadline[];
const today = todayISO();
type M = "get" | "post" | "put" | "delete";
const call = (m: M, url: string, body?: object) => api[m](url).set({ Authorization: `Bearer ${token}` }).send(body);
const ok = async (m: M, url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${m} ${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const no = async (m: M, url: string, body: object, status: number, words: RegExp) => { const r = await call(m, url, body); expect([r.status, r.body.error]).toEqual([status, expect.stringMatching(words)]); };
const of = (name: string) => list.find((d) => d.name === name)!;
const dates = (name: string, from: string, to: string) => datesBetween([of(name)], [], from, to).map((d) => d.due_on);
let a: any, b: any;

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  api = request(createApp(db, undefined, undefined, { send: async () => {} }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'The Admin', 'admin')", [await bcrypt.hash("first-password", 4)]);
  token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token;
  await ok("put", "/api/settings", { org_name: "Test, Associates LLP", gst_enabled: false, gst_rate_percent: 18 });
  list = await allDeadlines(db);
  a = await ok("post", "/api/clients", { name: "Sample Traders" });
  b = await ok("post", "/api/clients", { name: "Sample Stores" });
});
afterAll(async () => { await db.close(); });

describe("the legal dates", () => {
  it("of a whole year are the published ones, for every kind", () => {
    const year = (name: string) => dates(name, "2027-01-01", "2027-12-31").map((d) => d.slice(5));
    const monthly = (day: string) => Array.from({ length: 12 }, (_, n) => `${String(n + 1).padStart(2, "0")}-${day}`);
    expect(year("GSTR-1 (monthly)")).toEqual(monthly("11"));
    expect(year("GSTR-3B (monthly)")).toEqual(monthly("20"));
    expect(year("PF and ESI payment")).toEqual(monthly("15"));
    // Tax deducted in March has until 30 April; no TDS payment falls on 7 April.
    expect(year("TDS payment")).toEqual(monthly("07").map((d) => (d === "04-07" ? "04-30" : d)));
    expect(year("TDS quarterly statement")).toEqual(["01-31", "05-31", "07-31", "10-31"]);
    expect(year("TDS certificate, other than salary")).toEqual(["02-15", "06-15", "08-15", "11-15"]);
    expect(year("Advance tax")).toEqual(["03-15", "06-15", "09-15", "12-15"]);
    expect(year("GSTR-1 (quarterly)")).toEqual(["01-13", "04-13", "07-13", "10-13"]);
    expect(year("GSTR-3B (quarterly)")).toEqual(["01-22", "04-22", "07-22", "10-22"]);
    expect(year("CMP-08")).toEqual(["01-18", "04-18", "07-18", "10-18"]);
    // Only for the first two months of a quarter: nothing in January, April, July and October.
    expect(year("IFF (optional)")).toEqual(["02-13", "03-13", "05-13", "06-13", "08-13", "09-13", "11-13", "12-13"]);
    expect(year("PMT-06 tax payment").map((d) => d.slice(0, 2))).toEqual(["02", "03", "05", "06", "08", "09", "11", "12"]);
    expect(["GSTR-4 annual return", "GSTR-9 and GSTR-9C", "Income tax return, no business income", "Income tax return, business without audit", "Tax audit report", "Income tax return, audit cases and companies", "Belated return, last day", "Revised return, last day", "LLP Form 11, annual return", "LLP Form 8, accounts and solvency"].map((n) => year(n)))
      .toEqual([["06-30"], ["12-31"], ["07-31"], ["08-31"], ["09-30"], ["10-31"], ["12-31"], ["03-31"], ["05-30"], ["10-30"]]);
  });

  it("name the right period: the January date is for the year or quarter before", () => {
    const at = (name: string, day: string) => datesBetween([of(name)], [], day, day)[0].period_name;
    expect([at("GSTR-3B (monthly)", "2027-01-20"), at("TDS quarterly statement", "2027-01-31"), at("TDS quarterly statement", "2027-05-31"), at("Advance tax", "2027-03-15")]).toEqual(["December 2026", "October to December 2026", "January to March 2027", "January to March 2027"]);
    expect([at("Revised return, last day", "2027-03-31"), at("Income tax return, no business income", "2027-07-31"), at("GSTR-9 and GSTR-9C", "2026-12-31")]).toEqual(["FY 2025-26", "FY 2026-27", "FY 2025-26"]);
  });

  it("an extension moves one date and brings back one that has gone by", () => {
    const moved = [{ deadline_id: of("GSTR-3B (monthly)").id, period: "2026-12-01", due_on: "2027-01-25", note: "Extended" }];
    const seen = (from: string, to: string) => datesBetween([of("GSTR-3B (monthly)")], moved, from, to).map((d) => [d.due_on, d.usual_on, d.note]);
    expect(seen("2027-01-22", "2027-02-28")).toEqual([["2027-01-25", "2027-01-20", "Extended"], ["2027-02-20", "2027-02-20", null]]);
    expect(seen("2027-01-01", "2027-01-24")).toEqual([]);
  });
});

describe("clients' work on a deadline", () => {
  let gstr: any, reg: any;
  const calendar = async () => ok("get", "/api/office/deadlines?days=90");

  it("takes its dates from the deadline, not from what is typed", async () => {
    gstr = of("GSTR-3B (monthly)");
    const before = (await calendar()).deadlines.find((d: any) => d.id === gstr.id).next_period;
    reg = await ok("post", "/api/office/regular", { title: "GSTR-3B", every_months: 12, next_period: before, due_day: 3, due_after: 5, deadline_id: gstr.id, client_ids: [a.id, b.id] });
    expect([reg.every_months, reg.due_day, reg.deadline_name]).toEqual([1, 20, "GSTR-3B (monthly)"]);
    await no("post", "/api/office/regular", { title: "x", every_months: 3, next_period: "2026-11-01", due_day: 1, due_after: 1, deadline_id: of("CMP-08").id, client_ids: [a.id] }, 400, /can't start in that month/);
    await no("post", "/api/office/regular", { title: "x", every_months: 3, next_period: "2026-10-01", due_day: 1, due_after: 1, deadline_id: 9999, client_ids: [a.id] }, 400, /does not exist/);
  });

  it("shows whose return is still open, and an extension moves the date on all of it", async () => {
    // Two months on, so that a period has surely ended.
    const later = addDays(today, 62);
    expect(await runRegularWork(db, later)).toBeGreaterThanOrEqual(2);
    const work = (await ok("get", "/api/work?show=open&q=gstr")).items;
    const first = work.filter((t: any) => t.title === work[0].title);
    expect(first.length).toBe(2);
    const cal = (await calendar()).items.find((x: any) => x.deadline_id === gstr.id && x.total === 2);
    expect([cal.done, cal.open.map((c: any) => c.name)]).toEqual([0, ["Sample Stores", "Sample Traders"]]);
    await ok("put", `/api/work/${first[0].id}/status`, { status: "done" });
    const doneDate = first[0].due_on;
    const to = addDays(cal.due_on, 5);
    expect(await ok("put", `/api/office/deadlines/${gstr.id}/date`, { period: cal.period, due_on: to, note: "Extended by notification" })).toMatchObject({ due_on: to, changed: 1 });
    const after = (await ok("get", "/api/work?show=all&q=gstr")).items;
    expect([after.find((t: any) => t.id === first[0].id).due_on, after.find((t: any) => t.id === first[1].id).due_on]).toEqual([doneDate, to]);
    expect((await ok("get", `/api/work/${first[1].id}/log`)).items[0].what).toBe(`Due date is now ${prettyDateOf(to)}. Extended by notification`);
    expect((await calendar()).items.find((x: any) => x.deadline_id === gstr.id && x.period === cal.period)).toMatchObject({ due_on: to, usual_on: cal.due_on, done: 1, total: 2 });
    // Back to the usual date.
    expect((await ok("put", `/api/office/deadlines/${gstr.id}/date`, { period: cal.period, due_on: null })).due_on).toBe(cal.due_on);
    expect((await calendar()).items.find((x: any) => x.deadline_id === gstr.id && x.period === cal.period).note).toBeNull();
    await no("put", `/api/office/deadlines/${gstr.id}/date`, { period: "2026-12-05", due_on: "2027-01-25" }, 400, /no period that starts/);
  });

  it("work made after an extension was entered has the moved date", async () => {
    const pf = of("PF and ESI payment");
    const start = (await calendar()).deadlines.find((d: any) => d.id === pf.id).next_period;
    const to = addDays((await calendar()).items.find((x: any) => x.deadline_id === pf.id && x.period === start).due_on, 3);
    await ok("put", `/api/office/deadlines/${pf.id}/date`, { period: start, due_on: to });
    await ok("post", "/api/office/regular", { title: "PF", every_months: 1, next_period: start, due_day: 1, due_after: 1, deadline_id: pf.id, client_ids: [a.id] });
    await runRegularWork(db, addDays(today, 40));
    expect((await ok("get", "/api/work?q=PF")).items[0].due_on).toBe(to);
  });

  it("advance tax work comes before its date, and PMT-06 makes nothing for a quarter's last month", async () => {
    await ok("post", "/api/office/regular", { title: "Advance tax", every_months: 3, next_period: "2028-01-01", due_day: 1, due_after: 1, deadline_id: of("Advance tax").id, client_ids: [a.id] });
    expect(await runRegularWork(db, "2028-02-29").then(async () => (await ok("get", "/api/work?q=advance")).items.length)).toBe(0);
    await runRegularWork(db, "2028-03-01");
    expect((await ok("get", "/api/work?q=advance")).items.map((t: any) => t.due_on)).toEqual(["2028-03-15"]);
    await ok("post", "/api/office/regular", { title: "Challan", every_months: 1, next_period: "2028-01-01", due_day: 1, due_after: 1, deadline_id: of("PMT-06 tax payment").id, client_ids: [b.id] });
    await runRegularWork(db, "2028-05-01");
    expect((await ok("get", "/api/work?q=challan")).items.map((t: any) => [t.title, t.due_on])).toEqual([["Challan, January 2028", "2028-02-25"], ["Challan, February 2028", "2028-03-25"], ["Challan, April 2028", "2028-05-25"]]);
  });
});

describe("the list and the phone's calendar", () => {
  it("takes one of your own, switches one off, and remembers the day the dates were checked", async () => {
    const own = await ok("post", "/api/office/deadlines", { area: "Society", name: "Audit of a society", every_months: 12, due_day: 31, due_after: 4 });
    const cmp = of("CMP-08");
    await ok("put", `/api/office/deadlines/${cmp.id}`, { area: cmp.area, name: cmp.name, who: cmp.who, due_day: 18, due_after: 1, is_active: false });
    await ok("post", "/api/office/deadlines/checked");
    const c = await ok("get", "/api/office/deadlines?days=400");
    expect(c.items.some((x: any) => x.deadline_id === cmp.id)).toBe(false);
    expect(c.items.some((x: any) => x.deadline_id === own.id && x.due_on.endsWith("-07-31"))).toBe(true);
    expect(new Set(c.deadlines.map((d: any) => d.checked_on))).toEqual(new Set([today]));
    expect(c.items.map((x: any) => x.due_on)).toEqual(c.items.map((x: any) => x.due_on).sort());
  });

  it("the calendar file is well formed, and an entry keeps its name when it is moved", async () => {
    const r = await call("get", "/api/office/deadlines.ics");
    expect(r.headers["content-type"]).toContain("text/calendar");
    const body = r.text ?? r.body.toString();
    expect(body.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && body.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(body).toContain("Test\\, Associates LLP");
    expect(body.split("\r\n").every((l: string) => Buffer.byteLength(l) <= 75)).toBe(true);
    const one = datesBetween([of("GSTR-3B (monthly)")], [], "2027-01-20", "2027-01-20");
    const uid = (f: string) => /UID:(.*)\r/.exec(f)![1];
    const f = calendarFile(one, "F");
    expect(f).toContain("DTSTART;VALUE=DATE:20270120\r\nDTEND;VALUE=DATE:20270121\r\nSUMMARY:GSTR-3B (monthly)\\, December 2026");
    expect(uid(calendarFile([{ ...one[0], due_on: "2027-01-25" }], "F"))).toBe(uid(f));
  });
});
