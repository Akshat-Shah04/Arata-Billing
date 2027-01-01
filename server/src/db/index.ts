import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import pg from "pg";
import { openRows } from "../lib/vault.js";

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  /** Run SQL that contains several statements (used by migrations). No parameters. */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Run several queries as one all-or-nothing unit. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** A compressed snapshot of the whole database. Only the embedded database supports it. */
  backup?(): Promise<Buffer>;
  /**
   * Puts the database of a backup in the place of this one while the program keeps running. Everything else waits. `carry`
   * finishes the job on the restored data; if it fails, the database is as it was before.
   */
  restore?(data: Buffer, carry: (q: Db) => Promise<void>): Promise<void>;
}

// Postgres returns BIGINT / NUMERIC / DATE as strings by default.
// We want JavaScript numbers (paise fit safely) and plain "YYYY-MM-DD" dates.
const INT8 = 20;
const NUMERIC = 1700;
const DATE = 1082;

function postgres(url: string): Db {
  pg.types.setTypeParser(INT8, (v) => parseInt(v, 10));
  pg.types.setTypeParser(NUMERIC, (v) => parseFloat(v));
  pg.types.setTypeParser(DATE, (v) => v);
  const pool = new pg.Pool({ connectionString: url });
  return {
    query: async (sql, params) => {
      const r = await pool.query(sql, params as any[]);
      return { rows: openRows(r.rows), rowCount: r.rowCount ?? 0 };
    },
    exec: async (sql) => {
      await pool.query(sql);
    },
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({
          query: async (sql, params) => {
            const r = await client.query(sql, params as any[]);
            return { rows: openRows(r.rows), rowCount: r.rowCount ?? 0 };
          },
          exec: async (sql) => {
            await client.query(sql);
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

// PGlite is Postgres compiled to WebAssembly: real Postgres behaviour with zero
// install, which suits automated tests and quick local runs.
async function pglite(location: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = location === "memory" ? undefined : path.resolve(location);
  const open = (load?: Buffer) => PGlite.create({
    dataDir,
    ...(load ? { loadDataDir: asTar(load) } : {}),
    parsers: {
      [INT8]: (v: string) => parseInt(v, 10),
      [NUMERIC]: (v: string) => parseFloat(v),
      [DATE]: (v: string) => v,
    },
  });
  let lite = await open();
  // Closed only while a backup is being put in place; every request waits for it.
  let gate: Promise<void> | null = null;
  const ready = async () => { while (gate) await gate; };
  const wrap = (q: {
    query: (s: string, p?: any[]) => Promise<any>;
    exec: (s: string) => Promise<any>;
  }): Queryable => ({
    query: async (sql, params) => {
      const r = await q.query(sql, params as any[]);
      // PGlite reports affectedRows = 0 for SELECT, so prefer the row count when there are rows.
      return { rows: openRows(r.rows), rowCount: r.rows.length || r.affectedRows || 0 };
    },
    exec: async (sql) => {
      await q.exec(sql);
    },
  });
  /** On Windows a folder can stay busy for a moment after its files are closed. */
  const move = async (from: string, to: string) => {
    for (let i = 0; ; i++) {
      try { return await fs.promises.rename(from, to); } catch (e) { if (i === 20) throw e; await new Promise((r) => setTimeout(r, 250)); }
    }
  };
  const direct = (): Db => ({ ...wrap(lite), tx: (fn) => lite.transaction((t) => fn(wrap(t))), close: () => lite.close() });
  return {
    query: async (sql, params) => { await ready(); return wrap(lite).query(sql, params); },
    exec: async (sql) => { await ready(); return wrap(lite).exec(sql); },
    tx: async (fn) => { await ready(); return lite.transaction((t) => fn(wrap(t))); },
    close: () => lite.close(),
    backup: async () => { await ready(); return Buffer.from(await (await lite.dumpDataDir("gzip")).arrayBuffer()); },
    restore: async (data, carry) => {
      await ready();
      let opened = () => {};
      gate = new Promise((r) => (opened = r));
      const old = lite;
      const aside = dataDir ? `${dataDir}.before-restore-${Date.now()}` : null;
      try {
        const tar = await unzip(data);
        await old.transaction(async () => {}); // whatever had already begun is finished first
        if (dataDir) { await old.close(); await move(dataDir, aside!); }
        try {
          lite = await open(tar);
          await carry(direct());
        } catch (e) {
          // Back to the database as it was.
          if (lite !== old) await lite.close().catch(() => {});
          if (dataDir) { await fs.promises.rm(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); await move(aside!, dataDir); lite = await open(); } else lite = old;
          throw e;
        }
        if (!dataDir) await old.close(); else await fs.promises.rm(aside!, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {});
      } finally {
        gate = null;
        opened();
      }
    },
  };
}

export async function connect(url: string): Promise<Db> {
  if (url.startsWith("pglite:")) return pglite(url.slice("pglite:".length) || "memory");
  return postgres(url);
}

const gunzip = promisify(zlib.gunzip);
/**
 * Unpacks a backup here and looks that it is an archive of a database. PGlite would do it by itself, but a damaged file then
 * stops the whole program instead of giving an error.
 */
async function unzip(data: Buffer): Promise<Buffer> {
  const tar = await gunzip(data).catch(() => { throw new Error("The file is damaged or is not a backup"); });
  if (tar.length < 1024 || tar.subarray(257, 262).toString("latin1") !== "ustar" || !tar.includes("PG_VERSION")) throw new Error("The file is not a backup of a database");
  return tar;
}
const asTar = (tar: Buffer) => new File([new Uint8Array(tar)], "backup.tar", { type: "application/x-tar" });

/** What is in a backup, read without touching anything. Throws when it can't be opened or is from a newer version. */
export async function inspectBackup(data: Buffer): Promise<{ clients: number; bills: number; payments: number; last_bill_no: string | null; last_bill_on: string | null; last_entry_at: string | null }> {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = await PGlite.create({ loadDataDir: asTar(await unzip(data)), parsers: { [INT8]: (v: string) => parseInt(v, 10), [DATE]: (v: string) => v } });
  try {
    const names = (await lite.query<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name);
    const here = new Set(fs.readdirSync(migrationsDir));
    if (names.some((n) => !here.has(n))) throw new Error("This backup was made by a newer version of the software. Install that version first.");
    const n = (await lite.query<any>("SELECT (SELECT count(*)::int FROM clients WHERE NOT is_deleted) AS clients, (SELECT count(*)::int FROM bills) AS bills, (SELECT count(*)::int FROM payments) AS payments, (SELECT max(created_at) FROM bills) AS last_entry_at")).rows[0];
    const last = (await lite.query<any>("SELECT bill_no, bill_date::text AS on FROM bills ORDER BY id DESC LIMIT 1")).rows[0];
    return { ...n, last_entry_at: n.last_entry_at ? new Date(n.last_entry_at).toISOString() : null, last_bill_no: last?.bill_no ?? null, last_bill_on: last?.on ?? null };
  } finally {
    await lite.close();
  }
}

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");
/**
 * Applies any migrations/*.sql files that have not been run yet, in order. When a database already in use is about to be
 * changed (the program was updated), beforeUpdate runs first; if it fails, nothing is changed.
 */
export async function migrate(db: Db, beforeUpdate?: () => Promise<void>): Promise<void> {
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  const dir = migrationsDir;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
  // A newer version may have changed the tables in ways this one does not know: stop rather than work on them wrongly.
  const unknown = [...done].filter((name) => !files.includes(name));
  if (unknown.length) throw new Error(`This database was last used by a newer version of the software (it has ${unknown.sort().at(-1)}). Install that version or a later one.`);
  if (beforeUpdate && done.size && files.some((f) => !done.has(f))) await beforeUpdate();
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await db.tx(async (q) => {
      await q.exec(sql);
      await q.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
    });
    console.log(`migration applied: ${file}`);
  }
}
