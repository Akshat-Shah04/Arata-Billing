import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { LABELS, NOT_LOGGED } from "../src/lib/activity.js";
import { createBackups } from "../src/lib/backups.js";
import { isLocked, lockFile, makeLock, openLocked, opensLock } from "../src/lib/lockbox.js";
import { checkForUpdate, isNewer } from "../src/lib/updates.js";
import { VERSION } from "../src/lib/version.js";
import { allRoutes } from "./routes.js";

/** v0.6, stage 4: signature, locked backups, restoring from the screen, activity log, new version. */
let db: Db;
let api: ReturnType<typeof request>;
let token = "";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sec-"));
const backups = path.join(dir, "backups"), second = path.join(dir, "second");
const auth = () => ({ Authorization: `Bearer ${token}` });
const call = (m: "get" | "post" | "put" | "delete", url: string, body?: object) => api[m](url).set(auth()).send(body);
const ok = async (m: "get" | "post" | "put" | "delete", url: string, body?: object) => { const r = await call(m, url, body); expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const no = async (m: "get" | "post" | "put", url: string, body: object, words: RegExp) => { const r = await call(m, url, body); expect([r.status >= 400 && r.status < 500, r.body.error]).toEqual([true, expect.stringMatching(words)]); };
const binary = (res: any, done: any) => { const p: Buffer[] = []; res.on("data", (d: Buffer) => p.push(d)); res.on("end", () => done(null, Buffer.concat(p))); };
const pdf = async (url: string) => (await api.get(url).set(auth()).buffer(true).parse(binary)).body as Buffer;
const login = async () => { token = (await api.post("/api/auth/login").send({ username: "admin", password: "first-password" })).body.token; };
const PASS = "first-password", LOCK = "a long backup word";

beforeAll(async () => {
  db = await connect(`pglite:${path.join(dir, "db")}`); // on disk, as in an installation
  await migrate(db);
  api = request(createApp(db, undefined, createBackups(db, { dir: backups, clientFilesDir: null }), { send: async () => {} }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'The Admin', 'admin')", [await bcrypt.hash(PASS, 4)]);
  await login();
  await ok("put", "/api/settings", { org_name: "Arata Associates LLP", gst_enabled: false, gst_rate_percent: 18 });
});
afterAll(async () => { await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("the lock on backups", () => {
  it("locks without the password, opens only with it, and notices any change", async () => {
    const lock = await makeLock(LOCK);
    const data = Buffer.from("the whole database");
    const box = lockFile(data, lock);
    expect([isLocked(box), isLocked(data), box.includes("whole")]).toEqual([true, false, false]);
    expect((await openLocked(box, LOCK)).equals(data)).toBe(true);
    await expect(openLocked(box, "a long backup wore")).rejects.toThrow(/does not open/);
    const bent = Buffer.from(box);
    bent[bent.length - 1] ^= 1;
    await expect(openLocked(bent, LOCK)).rejects.toThrow(/does not open/);
    expect([await opensLock(LOCK, lock), await opensLock("other password", lock)]).toEqual([true, false]);
    // What is stored gives neither the password nor a key that opens anything.
    expect(Object.keys(lock)).toEqual(["salt", "pub"]);
    expect(lockFile(data, lock).equals(box)).toBe(false);
  });
});

describe("the signature", () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  let bill: any;
  it("needs the login password, is stored encrypted, and is never handed out without it", async () => {
    const c = await ok("post", "/api/clients", { name: "Asha Patel" });
    bill = await ok("post", "/api/bills", { client_id: c.id, items: [{ description: "Fees", quantity: 1, unit_price_paise: 100000 }] });
    expect((await pdf(`/api/bills/${bill.id}/pdf`)).includes("/Encrypt")).toBe(false);
    await no("put", "/api/signature", { image: png, password: "wrong" }, /not your login password/);
    await no("put", "/api/signature", { image: Buffer.from("<svg>").toString("base64"), password: PASS }, /not a PNG or JPEG/);
    await no("put", "/api/signature", { image: Buffer.from(png, "base64").subarray(0, 30).toString("base64"), password: PASS }, /could not be read/);
    const s = await ok("put", "/api/signature", { image: png, password: PASS });
    expect([s.stored, s.readable, JSON.stringify(s).includes("iVBOR")]).toEqual([true, true, false]);
    const kept = Buffer.from((await db.query<any>("SELECT data FROM org_signature")).rows[0].data);
    expect(kept.includes(Buffer.from("PNG"))).toBe(false);
    await no("post", "/api/signature/view", { password: "wrong" }, /not your login password/);
    expect((await ok("post", "/api/signature/view", { password: PASS })).image).toBe(png);
  });

  it("goes on the kinds of documents chosen, never on a cancelled one, and the check code tells a genuine paper", async () => {
    const { checkCode } = await import("../src/lib/signature.js");
    expect((await pdf(`/api/bills/${bill.id}/pdf`)).includes("/Encrypt")).toBe(true); // closed to editing
    const code = await checkCode(db, { kind: "bill", no: bill.bill_no, name: "Asha Patel", on: bill.bill_date, paise: 100000 });
    const check = (c: string, n = bill.bill_no) => ok("get", `/api/signature/check?no=${encodeURIComponent(n)}&code=${c}`);
    expect(await check(code.toLowerCase())).toMatchObject({ found: true, genuine: true, name: "Asha Patel", paise: 100000, gone: null });
    expect(await check("AAAAA-AAAAA")).toEqual({ found: true, genuine: false });
    expect(await check(code, "2026-27/9999")).toEqual({ found: false, genuine: false });
    await ok("put", "/api/signature/where", { where: ["payslip"] });
    expect((await pdf(`/api/bills/${bill.id}/pdf`)).includes("/Encrypt")).toBe(false);
    await ok("put", "/api/signature/where", { where: ["bill", "receipt"] });
    await ok("post", `/api/bills/${bill.id}/cancel`, { reason: "Test only" });
    expect((await pdf(`/api/bills/${bill.id}/pdf`)).includes("/Encrypt")).toBe(false);
    expect(await check(code)).toMatchObject({ genuine: true, gone: "cancelled" });
  });
});

describe("backups with a password, and restoring from the screen", () => {
  const files = async () => (await ok("get", "/api/backup/files")).items as any[];
  it("locks the ones already made and every new one, in both places", async () => {
    await ok("put", "/api/backup/location", { copy_dir: second });
    await ok("post", "/api/backup/run");
    expect((await files()).map((f) => [f.place, f.locked]).sort()).toEqual([["pc", false], ["second", false]]);
    await no("put", "/api/backup/password", { new_password: LOCK, password: "wrong" }, /not your login password/);
    await no("put", "/api/backup/password", { new_password: "short", password: PASS }, /at least 10/);
    await no("put", "/api/backup/password", { new_password: PASS, password: PASS }, /different from your login password/);
    const r = await ok("put", "/api/backup/password", { new_password: LOCK, password: PASS });
    expect([r.locked_now, r.status.locked]).toEqual([2, true]);
    for (const d of [backups, second]) for (const f of fs.readdirSync(d)) expect([f, isLocked(fs.readFileSync(path.join(d, f)))]).toEqual([expect.stringMatching(/\.locked$/), true]);
    expect(JSON.stringify((await db.query("SELECT * FROM settings")).rows)).not.toContain(LOCK);
  });

  it("shows what a backup holds, puts it back, keeps the present data first, and stays locked", async () => {
    const f = (await files()).find((x) => x.place === "second");
    await no("post", "/api/backup/check", { place: f.place, name: f.name }, /Type the backup password/);
    await no("post", "/api/backup/check", { place: f.place, name: f.name, backup_password: "nope nope nope" }, /does not open/);
    await no("post", "/api/backup/check", { place: "pc", name: "../db/PG_VERSION" }, /not a backup file/);
    expect(await ok("post", "/api/backup/check", { place: f.place, name: f.name, backup_password: LOCK })).toMatchObject({ clients: 1, bills: 1 });
    await ok("post", "/api/clients", { name: "Added after the backup" });
    await no("post", "/api/backup/restore", { place: f.place, name: f.name, backup_password: LOCK, password: "wrong" }, /not your login password/);
    const [done, during] = await Promise.all([ok("post", "/api/backup/restore", { place: f.place, name: f.name, backup_password: LOCK, password: PASS }), new Promise((r) => setTimeout(r, 300)).then(() => call("get", "/api/clients"))]);
    expect(during.status).toBe(200); // a request during the change waits, it does not fail
    expect((await ok("get", "/api/clients")).items.map((c: any) => c.name)).toEqual(["Asha Patel"]);
    expect((await ok("get", "/api/backup/status")).locked).toBe(true);
    // Back again, from the copy made just before.
    const before = (await files()).find((x) => x.name === done.saved_as);
    expect([before.why, before.locked]).toEqual(["before-restore", true]);
    await ok("post", "/api/backup/restore", { place: "pc", name: before.name, backup_password: LOCK, password: PASS });
    expect((await ok("get", "/api/clients")).total).toBe(2);
    expect(fs.readdirSync(dir).filter((x) => x.startsWith("db"))).toEqual(["db"]);
  });

  it("takes a file from another place, refuses a damaged one, and leaves the data alone when it can't be used", async () => {
    const up = (b: Buffer) => api.put("/api/backup/upload").set(auth()).set("Content-Type", "application/octet-stream").send(b);
    expect((await up(Buffer.from("not a backup"))).status).toBe(400);
    const plain = await db.backup!();
    const added = (await up(plain)).body;
    expect([added.why, added.locked]).toEqual(["added", false]);
    // A backup from a version that does not exist yet.
    const later = await connect("pglite:memory");
    await migrate(later);
    await later.query("INSERT INTO schema_migrations (name) VALUES ('999_future.sql')");
    expect((await up((await later.backup!())!)).body.error).toMatch(/newer version/);
    await later.close();
    await expect(db.restore!(plain, async () => { throw new Error("stopped half way"); })).rejects.toThrow("stopped half way");
    expect((await ok("get", "/api/clients")).total).toBe(2);
    await ok("post", "/api/backup/password/off", { password: PASS });
    expect((await ok("get", "/api/backup/status")).locked).toBe(false);
  });
});

describe("activity log", () => {
  it("has words for every function that changes something", () => {
    const writes = allRoutes().filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`);
    expect(writes.filter((w) => !LABELS[w] && !NOT_LOGGED.includes(w))).toEqual([]);
    expect([...Object.keys(LABELS), ...NOT_LOGGED].filter((w) => !writes.includes(w))).toEqual([]);
  });

  it("notes who did what, not what was looked at or refused, and never a password", async () => {
    const c = await ok("post", "/api/clients", { name: "Logged Client" });
    await call("post", "/api/clients", { name: "" });
    await call("delete", `/api/clients/${c.id}`);
    await api.post("/api/auth/login").send({ username: "admin", password: "guess-guess" });
    const a = (await ok("get", "/api/activity")).items;
    expect(a.slice(0, 3).map((x: any) => [x.who, x.what, x.detail])).toEqual([["The software", "Wrong password at login", "User name admin"], ["The Admin", "Client deleted", "Logged Client"], ["The Admin", "Client added", "Logged Client"]]);
    const all = JSON.stringify((await db.query("SELECT * FROM activity")).rows);
    for (const p of [PASS, LOCK, "guess-guess"]) expect(all).not.toContain(p);
    expect(all).toContain("Backup restored");
    expect((await ok("get", "/api/activity?q=logged%20client")).total).toBe(2);
    expect((await call("get", "/api/activity.csv")).text).toContain("Client deleted");
  });
});

describe("new version", () => {
  it("is noticed from one small file, and nothing else in it is trusted", async () => {
    expect([isNewer("0.10.0", "0.9.9"), isNewer("0.6.0", "0.6.0"), isNewer("0.5.9", "0.6.0")]).toEqual([true, false, false]);
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
    expect(await checkForUpdate(db, null, answer({ version: "9.0.0" }))).toMatchObject({ on: false, newer: false });
    expect(await checkForUpdate(db, "https://example.com/v.json", answer({ version: "9.0.0", note: "Better", url: "javascript:alert(1)" }))).toMatchObject({ newer: true, latest: "9.0.0", note: "Better", url: null });
    expect(await checkForUpdate(db, "https://example.com/v.json", (async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toMatchObject({ newer: true });
    expect(await checkForUpdate(db, "https://example.com/v.json", answer({ version: VERSION }))).toMatchObject({ newer: false });
    // GitHub's own answer about the latest release; none published yet gives a 404, which changes nothing.
    expect(await checkForUpdate(db, "https://example.com/latest", answer({ tag_name: "v9.1.0", html_url: "https://github.com/x/y/releases/tag/v9.1.0", body: "ignored" }))).toMatchObject({ newer: true, latest: "9.1.0", url: "https://github.com/x/y/releases/tag/v9.1.0", note: null });
    expect(await checkForUpdate(db, "https://example.com/latest", (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch)).toMatchObject({ latest: "9.1.0" });
  });
});
