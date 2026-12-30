import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { connect, migrate, type Db } from "../src/db/index.js";
import { createBackups } from "../src/lib/backups.js";
import { createClientFiles } from "../src/lib/clientFiles.js";
import { loadMailSettings } from "../src/lib/mailer.js";
import { recoverAdmin } from "../src/lib/recoverAdmin.js";
import { SEALED, forgetKeysForTest, prepareVault, vaultMissing, wipeOldCopies } from "../src/lib/vault.js";

/** v0.6: PAN, bank account numbers and the mail password are stored encrypted, and the key is not in the database. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-"));
const PASS = "first-password", LOCK = "a long backup word";
const PANS = ["ABCDE1234F", "PQRSX6789K", "LMNOP4321Z"], ACCOUNTS = ["998877665544", "112233445566"], MAIL = "abcdefghijklmnop";
const SECRETS = [...PANS, ...ACCOUNTS, MAIL];
const saved = config.dataDir;
const pc = (name: string) => { (config as any).dataDir = path.join(root, name); fs.mkdirSync(path.join(root, name), { recursive: true }); forgetKeysForTest(true); };

type Office = { db: Db; dir: string; call: (m: "get" | "post" | "put", url: string, body?: object) => Promise<any>; ok: (m: "get" | "post" | "put", url: string, body?: object) => Promise<any>; login: (p?: string) => Promise<number> };
async function office(name: string): Promise<Office> {
  const dir = path.join(root, name);
  const db = await connect(`pglite:${path.join(dir, "db")}`);
  await migrate(db);
  await prepareVault(db);
  const files = createClientFiles(db, path.join(dir, "clients"));
  const api = request(createApp(db, files, createBackups(db, { dir: path.join(dir, "backups"), clientFilesDir: null }), { send: async () => {} }, { name: "Arata", singleAdmin: true, payroll: true, documentStyle: "letterhead" }));
  if (!(await db.query("SELECT 1 FROM users")).rowCount) await db.query("INSERT INTO users (username, password_hash, full_name, role) VALUES ('admin', $1, 'Admin', 'admin')", [await bcrypt.hash(PASS, 4)]);
  let token = "";
  const call: Office["call"] = (m, url, body) => (api as any)[m](url).set({ Authorization: `Bearer ${token}` }).send(body);
  return {
    db, dir, call,
    ok: async (m, url, body) => { const r = await call(m, url, body); expect(r.status, `${url} ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; },
    login: async (p = PASS) => { const r = await api.post("/api/auth/login").send({ username: "admin", password: p }); token = r.body.token ?? token; return r.status; },
  };
}
const employee = { name: "Mira", joined_on: "2026-04-01", salary: { basic_paise: 1_000_000, hra_paise: 0, other_paise: 0 }, tax_regime: "new", pan: PANS[1], bank_account_number: ACCOUNTS[1] };
const firm = { org_name: "Arata Associates LLP", gst_enabled: false, gst_rate_percent: 18, bank_account_number: ACCOUNTS[0], bank_ifsc: "HDFC0000001" };
const mail = { smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: "u", smtp_from: "office@example.com" };
async function fill(o: Office) {
  await o.login();
  await o.ok("put", "/api/settings", firm);
  await o.ok("put", "/api/settings/mail", { ...mail, smtp_password: MAIL });
  await o.ok("post", "/api/clients", { name: "Asha Patel", pan: PANS[0] });
  await o.ok("post", "/api/payroll/employees", employee);
  await o.ok("post", "/api/payroll/partners", { name: "Partner One", pan: PANS[2], email: null, is_working: true, is_active: true });
}
/** What the screens show of the six kinds of value. */
const seen = async (o: Office) => {
  const pay = await o.ok("get", "/api/payroll/employees");
  const e = (pay.items ?? pay)[0];
  const p = await o.db.query<any>("SELECT pan FROM partners");
  return [(await o.ok("get", "/api/clients/1")).pan, e.pan, p.rows[0].pan, (await o.ok("get", "/api/settings")).bank_account_number, e.bank_account_number, (await loadMailSettings(o.db)).password];
};
/** The values as they are in the database, without the reading step. */
const raw = async (db: Db) => {
  const out: string[] = [];
  for (const s of SEALED) for (const r of (await db.query<{ v: string }>(`SELECT 'raw ' || ${s.col} AS v FROM ${s.table} WHERE ${s.col} <> ''${s.where ? ` AND ${s.where}` : ""}`)).rows) out.push(r.v);
  return out;
};
const inFolder = (dir: string): string => fs.readdirSync(dir, { withFileTypes: true }).map((f) => (f.isDirectory() ? inFolder(path.join(dir, f.name)) : fs.readFileSync(path.join(dir, f.name), "latin1"))).join("\n");

let first: Office;
beforeAll(async () => { pc("one"); first = await office("one"); await fill(first); });
beforeEach(() => { expect(vaultMissing()).toBe(false); });
afterAll(async () => { await first.db.close(); (config as any).dataDir = saved; fs.rmSync(root, { recursive: true, force: true }); });

describe("encrypted values", () => {
  it("are unreadable in the database, and read as before on every screen", async () => {
    const values = await raw(first.db);
    expect(values).toHaveLength(6);
    for (const v of values) expect(v).toMatch(/^raw enc:v1:[0-9a-f]{16}:/);
    expect(await seen(first)).toEqual([PANS[0], PANS[1], PANS[2], ACCOUNTS[0], ACCOUNTS[1], MAIL]);
    await first.ok("put", "/api/clients/1", { name: "Asha Patel", pan: PANS[0] });
    await first.ok("put", "/api/payroll/employees/1", employee);
    expect(await seen(first)).toEqual([PANS[0], PANS[1], PANS[2], ACCOUNTS[0], ACCOUNTS[1], MAIL]);
    expect((await raw(first.db)).every((v) => v.startsWith("raw enc:v1:"))).toBe(true);
    // The same value twice is stored differently, so nobody can compare them.
    expect(new Set(values).size).toBe(6);
  });

  it("the client's folder carries only the end of the PAN", async () => {
    await first.ok("post", "/api/bills", { client_id: 1, bill_date: "2026-12-01", items: [{ description: "Fees", quantity: 1, unit_price_paise: 100000 }] });
    await first.ok("post", "/api/bills/1/payments", { amount_paise: 50000, paid_on: "2026-12-02", method: "upi" });
    const text = inFolder(path.join(first.dir, "clients"));
    expect(text).toContain("XXXXXX234F");
    for (const s of PANS) expect(text).not.toContain(s);
  });

  it("the payroll that is closed for a month keeps the PAN encrypted too", async () => {
    await first.ok("post", "/api/payroll/months/2026-04/finalise");
    expect((await raw(first.db)).filter((v) => v.startsWith("raw enc:v1:"))).toHaveLength(7);
    expect((await first.db.query<any>("SELECT pan FROM payroll_lines")).rows[0].pan).toBe(PANS[1]);
  });

  it("the key is a file on this PC, not in the database, and a new start finds it", async () => {
    const [name] = fs.readdirSync(path.join(root, "one/keys"));
    const key = fs.readFileSync(path.join(root, "one/keys", name), "utf8");
    const all = JSON.stringify([(await first.db.query("SELECT * FROM settings")).rows, (await first.db.query("SELECT * FROM users")).rows]);
    expect(all).not.toContain(key);
    expect(all).not.toContain(Buffer.from(key, "hex").toString("base64").slice(0, 40));
    forgetKeysForTest(true);
    expect(await prepareVault(first.db)).toBe(0);
    expect((await seen(first))[0]).toBe(PANS[0]);
  });

  it("values of an earlier version are encrypted at the first start", async () => {
    const folder = path.join(root, "old");
    const old = await connect(`pglite:${folder}`);
    await migrate(old);
    await old.query("INSERT INTO clients (name, pan) VALUES ('A', $1), ('B', NULL), ('C', '')", [PANS[0]]);
    await old.query("INSERT INTO settings (key, value) VALUES ('bank_account_number', $1), ('smtp_password', $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [ACCOUNTS[0], MAIL]);
    expect(await prepareVault(old)).toBe(3);
    expect(await prepareVault(old)).toBe(0);
    expect((await old.query<any>("SELECT pan FROM clients ORDER BY id")).rows.map((r) => r.pan)).toEqual([PANS[0], null, ""]);
    expect((await raw(old)).join()).not.toMatch(new RegExp(SECRETS.join("|")));
    // Nor are they left behind in the files on the disk, which is also what a backup holds.
    await old.exec("CHECKPOINT");
    expect(inFolder(folder)).toContain(PANS[0]);
    await wipeOldCopies(old);
    const files = inFolder(folder) + zlib.gunzipSync((await old.backup!())!).toString("latin1");
    for (const s of [PANS[0], ACCOUNTS[0], MAIL]) expect(files).not.toContain(s);
    await old.close();
    forgetKeysForTest(true);
    await prepareVault(first.db);
  });
});

describe("a backup on another PC", () => {
  const upload = (o: Office, b: Buffer) => {
    fs.mkdirSync(path.join(o.dir, "backups"), { recursive: true });
    const name = "billing-20261201-100000.tar.gz";
    fs.writeFileSync(path.join(o.dir, "backups", name), b);
    return { place: "pc", name, password: PASS };
  };
  /** Runs one story on a PC with no keys, then goes back to the first one. */
  const onAnotherPc = async (name: string, backup: Buffer, story: (o: Office) => Promise<void>) => {
    pc(name);
    const o = await office(name);
    try {
      await o.login();
      await o.ok("post", "/api/backup/restore", upload(o, backup));
      await story(o);
    } finally {
      await o.db.close();
      pc("one");
      await prepareVault(first.db);
    }
  };
  const keyAlert = async (o: Office) => ((await o.ok("get", "/api/setup")).items as any[]).some((i) => i.key === "key");

  it("the login password brings the key along; until then nothing can be overwritten", async () => {
    const backup = (await first.db.backup!())!;
    await onAnotherPc("two", backup, async (o) => {
      expect(vaultMissing()).toBe(true);
      expect(await keyAlert(o)).toBe(true);
      const c = await o.ok("get", "/api/clients/1");
      expect([c.name, c.pan]).toEqual(["Asha Patel", null]); // empty, not scrambled
      const blocked = await o.call("put", "/api/clients/1", { name: "Asha Patel", pan: null });
      expect([blocked.status, blocked.body.error]).toEqual([409, expect.stringMatching(/Log out, then log in/)]);
      expect(await o.login()).toBe(200);
      expect(vaultMissing()).toBe(false);
      expect(await keyAlert(o)).toBe(false);
      expect(await seen(o)).toEqual([PANS[0], PANS[1], PANS[2], ACCOUNTS[0], ACCOUNTS[1], MAIL]);
      forgetKeysForTest(true); // the key is now on this PC too
      await prepareVault(o.db);
      expect((await seen(o))[4]).toBe(ACCOUNTS[1]);
    });
  });

  it("a password set with the tool or changed on the account page works the same way", async () => {
    await first.ok("put", "/api/auth/account", { full_name: "Admin", email: null, current_password: PASS, new_password: "second-password" });
    await onAnotherPc("three", (await first.db.backup!())!, async (o) => { expect(await o.login("second-password")).toBe(200); expect((await seen(o))[0]).toBe(PANS[0]); });
    await recoverAdmin(first.db, 1, PASS);
    await onAnotherPc("four", (await first.db.backup!())!, async (o) => { expect(await o.login()).toBe(200); expect((await seen(o))[0]).toBe(PANS[0]); });
    expect(await first.login()).toBe(200);
  });

  it("the backup password brings it at once, even when no login ever did", async () => {
    await first.ok("put", "/api/backup/password", { new_password: LOCK, password: PASS });
    await first.db.query("UPDATE users SET data_key_wrap = NULL");
    await first.ok("post", "/api/backup/run");
    const f = (await first.ok("get", "/api/backup/files")).items.find((x: any) => x.why !== "before-restore");
    const locked = fs.readFileSync(path.join(root, "one/backups", f.name));
    pc("five");
    const o = await office("five");
    await o.login();
    fs.mkdirSync(path.join(o.dir, "backups"), { recursive: true });
    fs.writeFileSync(path.join(o.dir, "backups", f.name), locked);
    await o.ok("post", "/api/backup/restore", { place: "pc", name: f.name, backup_password: LOCK, password: PASS });
    expect(vaultMissing()).toBe(false);
    await o.login();
    expect((await seen(o))[3]).toBe(ACCOUNTS[0]);
    await o.db.close();
    pc("one");
    await prepareVault(first.db);
    await first.login();
  });

  it("with the key lost for good, the values are emptied on request and everything else stays", async () => {
    await first.db.query("UPDATE users SET data_key_wrap = NULL");
    const backup = (await first.db.backup!())!;
    await first.login();
    await onAnotherPc("six", backup, async (o) => {
      await o.login();
      expect(vaultMissing()).toBe(true);
      expect((await o.call("post", "/api/data-key/new", { password: "wrong", confirm: "EMPTY" })).status).toBe(403);
      expect((await o.call("post", "/api/data-key/new", { password: PASS, confirm: "yes" })).status).toBe(400);
      expect(vaultMissing()).toBe(true);
      expect((await o.ok("post", "/api/data-key/new", { password: PASS, confirm: "EMPTY" })).emptied).toBe(7);
      expect((await o.ok("get", "/api/clients/1")).pan).toBeNull();
      await o.ok("put", "/api/clients/1", { name: "Asha Patel", pan: PANS[2] });
      expect((await o.ok("get", "/api/clients/1")).pan).toBe(PANS[2]);
      expect((await o.call("post", "/api/data-key/new", { password: PASS, confirm: "EMPTY" })).status).toBe(409);
    });
  });

  it("a restore that fails leaves the present data and its key in use", async () => {
    const other = await connect("pglite:memory");
    await migrate(other);
    await other.query("INSERT INTO settings (key, value) VALUES ('data_key_id', '0123456789abcdef')");
    await other.exec("ALTER TABLE settings ADD CONSTRAINT stop CHECK (key <> 'backup_copy_dir') NOT VALID");
    const bad = (await other.backup!())!;
    await other.close();
    const r = await first.call("post", "/api/backup/restore", upload(first, bad));
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(vaultMissing()).toBe(false);
    expect((await seen(first))[0]).toBe(PANS[0]);
  });
});
