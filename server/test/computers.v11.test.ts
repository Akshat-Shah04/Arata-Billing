import http from "node:http";
import type { AddressInfo } from "node:net";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { addresses } from "../src/lib/computers.js";
import { todayISO } from "../src/lib/fy.js";
import { allRoutes } from "./routes.js";

/** v1.1: several computers on the office network. Billing opens on the main one and on those allowed for it, never on a staff computer. */
let db: Db;
let app: ReturnType<typeof createApp>;
let api: ReturnType<typeof request>;
let token = "";
type M = "get" | "post" | "put" | "delete";
const admin = { username: "admin", password: "first-password" };
/** From the main computer, as the administrator. */
const ok = async (m: M, url: string, body?: object) => { const r = await api[m](url).set({ Authorization: `Bearer ${token}` }).send(body); expect(r.status, `${m} ${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
/** From another computer: a request that did not start on the main one. */
const pc = (key = "") => (m: M, url: string, body?: object, h: object = {}) => api[m](url).set({ "X-Forwarded-For": "192.168.1.50", "X-Device": key, ...h }).send(body);
const list = () => ok("get", "/api/office/computers");
const join = async (name: string, billing: boolean) => {
  const { key, code } = (await pc()("post", "/api/computers/ask", { name })).body;
  const w = (await list()).waiting.find((x: any) => x.code === code);
  await ok("post", `/api/office/computers/waiting/${w.id}/allow`, { billing });
  return key as string;
};
let nidhi = 0;

beforeAll(async () => {
  db = await connect("pglite:memory");
  await migrate(db);
  app = createApp(db, undefined, undefined, { send: async () => {} }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" });
  api = request(app);
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'The Admin', 'admin')", [await bcrypt.hash(admin.password, 4)]);
  token = (await api.post("/api/auth/login").send(admin)).body.token;
  nidhi = (await ok("post", "/api/payroll/employees", { name: "Nidhi Test", joined_on: "2026-04-01", tax_regime: "new", salary: { basic_paise: 1000000, hra_paise: 0, other_paise: 0 } })).id;
  await ok("put", `/api/payroll/attendance/pin/${nidhi}`, { pin: "2580" });
});
afterAll(async () => { await db.close(); });

describe("a computer that is not connected", () => {
  it("opens nothing, not even the login page, with the right password or a stolen login", async () => {
    expect((await api.get("/api/app")).body).toMatchObject({ place: "main", asked: null });
    expect((await pc()("get", "/api/app")).body).toMatchObject({ place: "new", asked: null });
    const r = await pc()("post", "/api/auth/login", admin);
    expect([r.status, r.body]).toEqual([403, { error: "This computer is not connected yet", computer: true }]);
    expect((await pc()("get", "/api/bills", undefined, { Authorization: `Bearer ${token}` })).status).toBe(403);
    expect((await pc("made-up")("get", "/api/desk")).status).toBe(401);
  });

  it("is recognised by where the connection comes from, whatever it says about itself", async () => {
    const server = app.listen(0, "0.0.0.0");
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as AddressInfo).port;
    const place = (host: string, localAddress: string, headers = {}) => new Promise((done, fail) => http.get({ host, port, localAddress, path: "/api/app", headers }, (res) => { let t = ""; res.on("data", (d) => (t += d)).on("end", () => done(JSON.parse(t).place)); }).on("error", fail));
    try {
      // 127.0.0.2 reaching 127.0.0.1 stands for another computer: the two ends differ. The same address at both ends is this one.
      expect([await place("127.0.0.1", "127.0.0.1"), await place("127.0.0.2", "127.0.0.2")]).toEqual(["main", "main"]);
      expect(await place("127.0.0.1", "127.0.0.2")).toBe("new");
      expect(await place("127.0.0.1", "127.0.0.2", { Host: "localhost", "X-Real-IP": "127.0.0.1", "X-Forwarded-For": "127.0.0.1" })).toBe("new");
    } finally { server.close(); }
  });

  it("asks with a name, shows a code, and its key opens nothing until it is allowed", async () => {
    expect((await pc()("post", "/api/computers/ask", { name: "  " })).status).toBe(400);
    expect((await api.post("/api/computers/ask").send({ name: "Main" })).status).toBe(409);
    const { key, code } = (await pc()("post", "/api/computers/ask", { name: "Reception" })).body;
    expect(code).toMatch(/^\d{4}$/);
    expect((await pc(key)("get", "/api/app")).body).toMatchObject({ place: "new", asked: { name: "Reception", code } });
    expect([(await pc(key)("get", "/api/desk")).status, (await pc(key)("post", "/api/auth/login", admin)).status]).toEqual([401, 403]);
    expect(JSON.stringify(await list())).not.toContain(key);
    // Asking again under another name takes the place of the first time.
    const second = (await pc(key)("post", "/api/computers/ask", { name: "Front desk" })).body;
    expect((await list()).waiting.map((w: any) => [w.name, w.code])).toEqual([["Front desk", second.code]]);
    await ok("delete", `/api/office/computers/waiting/${(await list()).waiting[0].id}`);
    expect((await pc(second.key)("get", "/api/app")).body).toMatchObject({ place: "new", asked: null });
  });

  it("can't fill the list, and is forgotten after a day", async () => {
    const codes = [];
    for (let n = 0; n < 11; n++) codes.push((await pc()("post", "/api/computers/ask", { name: `PC ${n}` })).status);
    expect(codes).toEqual([...Array(10).fill(201), 429]);
    const old = (await list()).waiting[0];
    await db.query("UPDATE computer_requests SET asked_at = now() - interval '25 hours'");
    expect((await list()).waiting).toEqual([]);
    expect((await api.post(`/api/office/computers/waiting/${old.id}/allow`).set({ Authorization: `Bearer ${token}` }).send({ billing: false })).status).toBe(404);
    expect((await pc()("post", "/api/computers/ask", { name: "Now" })).status).toBe(201);
    await db.query("DELETE FROM computer_requests");
  });
});

describe("a staff computer", () => {
  let key = "";
  it("opens the staff desk with a PIN, which is switched on with the first one", async () => {
    expect((await list()).desk_on).toBe(false);
    key = await join("Reception", false);
    expect(await list()).toMatchObject({ desk_on: true, waiting: [], items: [{ name: "Reception", may_bill: false, this_one: false }] });
    expect((await pc(key)("get", "/api/app")).body).toMatchObject({ place: "staff", desk_on: true });
    expect((await pc(key)("post", "/api/desk/open", { employee_id: nidhi, pin: "2580" })).body.name).toBe("Nidhi Test");
  });

  it("is refused everything else the software can do, even with the administrator's password or login", async () => {
    const login = await pc(key)("post", "/api/auth/login", admin);
    expect([login.status, login.body]).toEqual([403, { error: "This computer opens only the staff desk", computer: true }]);
    const open = /^\/api\/(app|app\/mark|health|desk|attend|computers\/ask)(\/|$)/;
    const rest = allRoutes().filter((r) => !open.test(r.path));
    expect(rest.length).toBeGreaterThan(150);
    const let_in: string[] = [];
    for (const r of rest) {
      const res = await (api as any)[r.method.toLowerCase()](r.path.replace(/:\w+/g, "1")).set({ "X-Forwarded-For": "192.168.1.50", "X-Device": key, Authorization: `Bearer ${token}` }).send({});
      if (res.status !== 403 || res.body.computer !== true) let_in.push(`${r.method} ${r.path} ${res.status}`);
    }
    expect(let_in).toEqual([]);
  });

  it("opens nothing from the moment it is removed", async () => {
    const pass = (await pc(key)("post", "/api/desk/open", { employee_id: nidhi, pin: "2580" })).body.pass;
    expect((await pc(key)("get", "/api/desk/work", undefined, { "X-Desk": pass })).status).toBe(200);
    await ok("delete", `/api/office/computers/${(await list()).items[0].id}`);
    expect((await pc(key)("get", "/api/desk/work", undefined, { "X-Desk": pass })).status).toBe(401);
    expect((await pc(key)("get", "/api/app")).body.place).toBe("new");
  });
});

describe("the administrator's own second computer", () => {
  it("opens billing after the login, until that is taken back", async () => {
    const key = await join("Laptop", true);
    expect((await pc(key)("get", "/api/bills")).status).toBe(401); // allowed, but still needs the password
    const t = (await pc(key)("post", "/api/auth/login", admin)).body.token;
    const at = (url: string) => pc(key)("get", url, undefined, { Authorization: `Bearer ${t}` });
    expect((await at("/api/bills")).status).toBe(200);
    const me = (await at("/api/office/computers")).body.items[0];
    expect(me).toMatchObject({ name: "Laptop", may_bill: true, this_one: true });
    await ok("put", `/api/office/computers/${me.id}`, { name: "Laptop", billing: false });
    expect((await at("/api/bills")).status).toBe(403);
    expect((await ok("get", "/api/activity?q=laptop")).items.map((a: any) => [a.what, a.detail])).toEqual([["Computer changed", "Laptop, the staff desk only"], ["Computer connected", "Laptop, billing and everything else"]]);
  });

  it("is told the address by name and by number", () => {
    const a = addresses(4000);
    expect(a.by_name).toMatch(/^http:\/\/[^/]+:4000$/);
    for (const n of a.by_number) expect(n).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:4000$/);
  });
});

describe("an edition with staff accounts", () => {
  it("is guarded by each person's login, as before", async () => {
    const other = request(createApp(db, undefined, undefined, { send: async () => {} }, { name: "Billing", singleAdmin: false, payroll: false, documentStyle: "classic" }));
    expect((await other.get("/api/app").set("X-Forwarded-For", "192.168.1.50")).body.place).toBe("main");
    expect((await other.post("/api/auth/login").set("X-Forwarded-For", "192.168.1.50").send(admin)).status).toBe(200);
  });
});

describe("two people with the same work open", () => {
  it("the second one is told, and nothing is overwritten", async () => {
    const key = await join("Reception", false);
    const pass = (await pc(key)("post", "/api/desk/open", { employee_id: nidhi, pin: "2580" })).body.pass;
    const desk = (m: M, url: string, body?: object) => pc(key)(m, `/api/desk${url}`, body, { "X-Desk": pass });
    const client = await ok("post", "/api/clients", { name: "Ramesh Mehta", phone: "9825011111" });
    const t = (await ok("post", "/api/work", { client_ids: [client.id], title: "GST return" })).items[0];
    const seen = (await desk("get", "/work")).body.items[0];
    expect(seen.rev).toBe(t.rev);
    await ok("put", `/api/work/${t.id}/progress`, { status: "dept", next_step: "Look at the portal", next_on: todayISO(), rev: t.rev });
    const late = await desk("put", `/work/${t.id}/progress`, { status: "client", next_step: "", rev: seen.rev });
    expect([late.status, late.body.error]).toEqual([409, expect.stringMatching(/changed since you opened it/)]);
    const now = (await desk("get", "/work")).body.items[0];
    expect(now).toMatchObject({ status: "dept", next_step: "Look at the portal" });
    expect((await desk("put", `/work/${t.id}/progress`, { status: "doing", rev: now.rev })).body.status).toBe("doing");
    // The administrator's form for the whole work is held to the same.
    const form = { title: "GST return", status: "done", docs: [], no_bill: false, rev: now.rev };
    expect((await api.put(`/api/work/${t.id}`).set({ Authorization: `Bearer ${token}` }).send(form)).status).toBe(409);
    expect((await ok("get", "/api/work")).items[0]).toMatchObject({ status: "doing", title: "GST return" });
  });

  it("of changes sent at the same moment, one is saved", async () => {
    const t = (await ok("get", "/api/work")).items[0];
    const r = await Promise.all(["client", "dept", "todo"].map((status) => api.put(`/api/work/${t.id}/progress`).set({ Authorization: `Bearer ${token}` }).send({ status, rev: t.rev })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
  });
});
