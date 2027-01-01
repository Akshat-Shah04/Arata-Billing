import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "../config.js";
import type { Db, Queryable } from "../db/index.js";
import { HttpError } from "./errors.js";
import { lockFile, openLocked, isLocked, type LockKey } from "./lockbox.js";

/**
 * Values that are stored encrypted: PAN, bank account numbers and the mail password.
 *
 * They have to be printed or used, so they can't be hashed; they are encrypted with a random key (AES-256-GCM). The key is a
 * file in this PC's data folder, not in the database, so a copy of the database or a backup alone does not show them.
 * Writing: seal(). Reading: the database layer opens them by itself (db/index.ts), so the rest of the program sees plain text.
 *
 * A backup must still work on a new PC. For that the database holds the key twice, each copy closed with something only the
 * administrator knows: the login password (renewed at every login when it changed) and, when set, the backup password.
 *
 * What this does not do: whoever can use this PC as a Windows administrator can reach both the database and the key.
 */
export const SEALED: { table: string; key: string; col: string; where?: string }[] = [
  { table: "clients", key: "id", col: "pan" },
  { table: "bills", key: "id", col: "to_pan" },
  { table: "employees", key: "id", col: "pan" },
  { table: "employees", key: "id", col: "bank_account_number" },
  { table: "payroll_lines", key: "id", col: "pan" },
  { table: "payroll_lines", key: "id", col: "uan" },
  { table: "employees", key: "id", col: "uan" },
  { table: "partners", key: "id", col: "pan" },
  { table: "settings", key: "key", col: "value", where: "key IN ('bank_account_number', 'smtp_password')" },
];
export const SEALED_SETTINGS = new Set(["bank_account_number", "smtp_password"]);

const SHAPE = /^enc:v1:([0-9a-f]{16}):([A-Za-z0-9_-]{38,})$/;
const idOf = (key: Buffer) => crypto.createHash("sha256").update("data-key-id").update(key).digest("hex").slice(0, 16);
const known = new Map<string, Buffer>();
let current: { id: string; key: Buffer } | null = null;
/** The database was made with a key that is not on this PC (a backup from elsewhere). */
let missing: string | null = null;
let loaded = false;

const folder = () => (config.dataDir ? path.join(config.dataDir, "keys") : null);
/** Only Windows itself and administrators may read it. Done once, when the folder is made by the installed service. */
function onlyForAdministrators(p: string) {
  if (process.platform !== "win32" || process.env.NODE_ENV !== "production") return;
  try {
    execFileSync("icacls", [p, "/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"], { stdio: "ignore", windowsHide: true, timeout: 20_000 });
  } catch (e) {
    console.error(`Could not limit who can read ${p}: ${(e as Error).message}`);
  }
}
function load() {
  if (loaded) return;
  loaded = true;
  const dir = folder();
  if (!dir) {
    // From the source code, without a data folder: a fixed key made from the login secret.
    const key = Buffer.from(crypto.hkdfSync("sha256", config.jwtSecret, "data", "billing-data-key-v1", 32));
    known.set(idOf(key), key);
    current = { id: idOf(key), key };
    return;
  }
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const id = /^([0-9a-f]{16})\.key$/.exec(f)?.[1];
    const key = id ? Buffer.from(fs.readFileSync(path.join(dir, f), "utf8").trim(), "hex") : null;
    if (key?.length === 32 && idOf(key) === id) known.set(id!, key);
  }
}
/** Keeps a key on this PC. Written completely before it gets its name, and read back, because losing it loses the values. */
function keep(key: Buffer): string {
  const id = idOf(key);
  const dir = folder();
  if (dir && !known.has(id)) {
    if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); onlyForAdministrators(dir); }
    const file = path.join(dir, `${id}.key`);
    const fd = fs.openSync(`${file}.part`, "w", 0o600);
    fs.writeSync(fd, key.toString("hex"));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(`${file}.part`, file);
    if (fs.readFileSync(file, "utf8") !== key.toString("hex")) throw new Error("The data key could not be saved on this PC");
  }
  known.set(id, key);
  return id;
}

export function seal<T extends string | null | undefined>(value: T): T {
  load();
  if (missing) throw new HttpError(409, "The key for PAN and account numbers is not on this PC yet, so they can't be saved. Log out, then log in with the password that was in use when the backup was made.");
  if (value === null || value === undefined || value === "") return value;
  if (!current) throw new Error("The data key is not ready");
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", current.key, nonce);
  const body = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return `enc:v1:${current.id}:${Buffer.concat([nonce, c.getAuthTag(), body]).toString("base64url")}` as T;
}
function openValue(v: string): string | null {
  const m = SHAPE.exec(v);
  if (!m) return v;
  load();
  const key = known.get(m[1]);
  if (!key) return null;
  try {
    const b = Buffer.from(m[2], "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
/** Opens every sealed value in rows from the database. One that can't be opened becomes empty, never its scrambled form. */
export function openRows<T>(rows: T[]): T[] {
  for (const r of rows as Record<string, unknown>[]) for (const k in r) { const v = r[k]; if (typeof v === "string" && v.startsWith("enc:v1:")) r[k] = openValue(v); }
  return rows;
}

const get = async (q: Queryable, key: string) => (await q.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [key])).rows[0]?.value || null;
const set = (q: Queryable, key: string, value: string) => q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);
const ID = "data_key_id";
/** The key, closed with the backup password. */
const BOX = "data_key_box";
const LOCK = "backup_lock";

/** Seals everything that is still plain text. Returns how many values that was. */
async function sealAll(q: Queryable): Promise<number> {
  let n = 0;
  for (const s of SEALED) {
    const rows = (await q.query<{ k: unknown; v: string }>(`SELECT ${s.key} AS k, ${s.col} AS v FROM ${s.table} WHERE ${s.col} <> '' AND ${s.col} NOT LIKE 'enc:v1:%'${s.where ? ` AND ${s.where}` : ""}`)).rows;
    for (const r of rows) n += (await q.query(`UPDATE ${s.table} SET ${s.col} = $2 WHERE ${s.key} = $1`, [r.k, seal(r.v)])).rowCount;
  }
  return n;
}
async function renewBox(q: Queryable) {
  const lock = await get(q, LOCK);
  await set(q, BOX, lock && current ? lockFile(current.key, JSON.parse(lock) as LockKey).toString("base64") : "");
}

/** Called when the software starts and after a backup was put back. Returns how many values were sealed for the first time. */
export async function prepareVault(q: Queryable): Promise<number> {
  load();
  const want = await get(q, ID);
  if (want && !known.has(want)) { missing = want; current = null; return 0; }
  missing = null;
  if (want) current = { id: want, key: known.get(want)! };
  else {
    const key = current?.key ?? crypto.randomBytes(32);
    current = { id: keep(key), key };
    await set(q, ID, current.id);
  }
  const n = await sealAll(q);
  if (!(await get(q, BOX))) await renewBox(q);
  return n;
}
/**
 * After values were sealed for the first time: PostgreSQL leaves the old rows in its table files and in its change log
 * (pg_wal), and a backup carries both. The tables are written anew and the used parts of the log are deleted, not reused.
 */
export async function wipeOldCopies(db: Db): Promise<void> {
  const steps = [...new Set(SEALED.map((s) => s.table))].map((t) => `VACUUM FULL ${t}`);
  steps.push("SET wal_recycle = off", "CHECKPOINT", "SELECT pg_switch_wal()", "CHECKPOINT", "SELECT pg_switch_wal()", "CHECKPOINT", "RESET wal_recycle");
  for (const s of steps) await db.exec(s).catch((e: Error) => console.error(`clean-up after encrypting (${s}): ${e.message}`));
}
export const vaultMissing = () => missing !== null;
/** After the backup password was set, changed or turned off. */
export async function backupPasswordChanged(q: Queryable): Promise<void> { if (!missing) await renewBox(q); }

async function adopt(q: Queryable, key: Buffer): Promise<boolean> {
  if (!missing || key.length !== 32 || idOf(key) !== missing) return false;
  keep(key);
  await prepareVault(q);
  await renewBox(q);
  return true;
}
/** Tries the backup password on the copy of the key inside a restored backup. */
export async function unlockWithBackupPassword(q: Queryable, password: string | null): Promise<boolean> {
  const box = missing && password ? Buffer.from((await get(q, BOX)) ?? "", "base64") : null;
  if (!box || !isLocked(box)) return false;
  return adopt(q, await openLocked(box, password!).catch(() => Buffer.alloc(0)));
}

const scrypt = promisify(crypto.scrypt) as (p: string, salt: Buffer, len: number, o: crypto.ScryptOptions) => Promise<Buffer>;
const passwordKey = (password: string, salt: Buffer) => scrypt(password.normalize("NFKC"), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
/**
 * At an administrator's login, with the password just found to be right: takes the key out of a restored backup if this PC
 * lacks it, and renews the copy closed with this password when the password or the key has changed.
 */
export async function atLogin(q: Queryable, userId: number, password: string): Promise<void> {
  load();
  const u = (await q.query<{ password_hash: string; data_key_wrap: string | null }>("SELECT password_hash, data_key_wrap FROM users WHERE id = $1", [userId])).rows[0];
  const w = u.data_key_wrap ? (JSON.parse(u.data_key_wrap) as { for: string; id: string; box: string }) : null;
  if (missing && w) {
    const b = Buffer.from(w.box, "base64");
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", await passwordKey(password, b.subarray(0, 16)), b.subarray(16, 28));
      d.setAuthTag(b.subarray(28, 44));
      await adopt(q, Buffer.concat([d.update(b.subarray(44)), d.final()]));
    } catch { /* the password was changed since that copy was made */ }
  }
  if (missing || !current) return;
  // Which password the copy belongs to, without telling anything about it: a hash of the stored hash.
  const mark = crypto.createHash("sha256").update(u.password_hash).digest("hex").slice(0, 16);
  if (w && w.for === mark && w.id === current.id) return;
  const [salt, nonce] = [crypto.randomBytes(16), crypto.randomBytes(12)];
  const c = crypto.createCipheriv("aes-256-gcm", await passwordKey(password, salt), nonce);
  const body = Buffer.concat([c.update(current.key), c.final()]);
  await q.query("UPDATE users SET data_key_wrap = $2 WHERE id = $1", [userId, JSON.stringify({ for: mark, id: current.id, box: Buffer.concat([salt, nonce, c.getAuthTag(), body]).toString("base64") })]);
}

/** The key is lost for good: empties what can't be read and goes on with a new one. */
export async function startAfresh(q: Queryable): Promise<number> {
  if (!missing) throw new HttpError(409, "Nothing is lost: the key is on this PC");
  let n = 0;
  for (const s of SEALED) n += (await q.query(`UPDATE ${s.table} SET ${s.col} = ${s.table === "partners" || s.table === "settings" ? "''" : "NULL"} WHERE ${s.col} LIKE 'enc:v1:${missing}:%'${s.where ? ` AND ${s.where}` : ""}`)).rowCount;
  await q.query("UPDATE users SET data_key_wrap = NULL");
  await set(q, ID, "");
  await set(q, BOX, "");
  missing = null;
  current = null;
  if (!folder()) { loaded = false; load(); }
  await prepareVault(q);
  return n;
}

/** For tests only: this process as another PC, which has none of the keys, or as a new start on the same PC. */
export function forgetKeysForTest(readFolderAgain = false): void { known.clear(); current = null; missing = null; loaded = !readFolderAgain; }
