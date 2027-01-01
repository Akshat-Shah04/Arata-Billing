import fs from "node:fs/promises";
import path from "node:path";
import { backupPasswordChanged, prepareVault, unlockWithBackupPassword, wipeOldCopies } from "./vault.js";
import { inspectBackup, migrate, type Db } from "../db/index.js";
import { isLocked, lockFile, makeLock, openLocked, type LockKey } from "./lockbox.js";
import { HttpError } from "./errors.js";

/**
 * Backups that survive the PC failing.
 *
 * Every 24 hours (and when an admin presses "Back up now") the server:
 *   1. writes a database backup into the local backup folder (embedded database only; a PostgreSQL server is
 *      backed up with pg_dump instead),
 *   2. copies that file to a SECOND LOCATION the admin chose (a USB drive, a network share, a cloud-synced
 *      folder such as OneDrive or Google Drive), and
 *   3. mirrors the client folders there too.
 * With a backup password (Settings) every backup file is locked, and 3 is left out because those folders can be read by anyone.
 * The last 14 database backups are kept in each place. Nothing in the second location is ever deleted except
 * old database backups beyond those 14.
 */

const KEEP = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const BACKUP_FILE = /^billing-.*\.tar\.gz(\.locked)?$/;
/** Everything that can be restored: daily ones, those made before an update or a restore, and files brought from elsewhere. */
const ANY_BACKUP = /^(billing|before-update|before-restore|added)-[\w-]+\.tar\.gz(\.locked)?$/;
const CLIENT_COPY_NAME = "Client Files";

export interface BackupStatus {
  /** False when no backup folder is set up on this server. */
  enabled: boolean;
  backupDir: string | null;
  /** True for the embedded database; a PostgreSQL server needs pg_dump. */
  canBackUpDatabase: boolean;
  copyDir: string | null;
  lastRunAt: string | null;
  lastDatabaseBackup: string | null;
  lastCopyAt: string | null;
  lastError: string | null;
  running: boolean;
  /** Backups are locked with a password. */
  locked: boolean;
}

export interface BackupFile { place: "pc" | "second"; name: string; at: string; size: number; locked: boolean; why: "daily" | "before-update" | "before-restore" | "added" }
export type BackupContents = Awaited<ReturnType<typeof inspectBackup>>;

export interface BackupResult {
  database: "done" | "skipped" | "failed";
  copy: "done" | "not set" | "failed";
  clientFolders: "done" | "not set" | "skipped" | "failed";
  errors: string[];
}

export interface Backups {
  run(): Promise<BackupResult>;
  status(): Promise<BackupStatus>;
  /** Sets (or with an empty string, clears) the second backup location. */
  setCopyDir(dir: string): Promise<void>;
  /** Locks backups with this password from now on, and those already made that are not locked. null: no more locking. Returns how many were locked now. */
  setPassword(password: string | null): Promise<number>;
  files(): Promise<BackupFile[]>;
  /** Keeps a backup file brought from elsewhere, so that it can be checked and restored. */
  add(data: Buffer): Promise<BackupFile>;
  /** What a backup holds. */
  check(file: { place: "pc" | "second"; name: string }, password: string | null): Promise<BackupContents>;
  /** Puts a backup in place of the present data, after saving the present data. Returns the name of that copy. */
  restore(file: { place: "pc" | "second"; name: string }, password: string | null): Promise<string>;
  /** Backs up when the server starts (if the last one is over about a day old), then every 24 hours. */
  startSchedule(): void;
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function prune(dir: string): Promise<void> {
  const old = (await fs.readdir(dir)).filter((f) => BACKUP_FILE.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) await fs.rm(path.join(dir, f), { force: true });
}

const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const LOCK = "backup_lock";
async function loadLock(db: Db): Promise<LockKey | null> {
  const v = (await db.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [LOCK])).rows[0]?.value;
  return v ? (JSON.parse(v) as LockKey) : null;
}
/** Writes the database to a file, locked when a password is set. The name is only given once the file is complete. */
async function writeBackup(db: Db, dir: string, why: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const lock = await loadLock(db);
  const data = await db.backup!();
  const file = path.join(dir, `${why}-${stamp()}.tar.gz${lock ? ".locked" : ""}`);
  await fs.writeFile(`${file}.part`, lock ? lockFile(data, lock) : data);
  await fs.rename(`${file}.part`, file);
  return file;
}

/**
 * A copy of the database as the earlier version left it, made just before an update changes it. It has its own name, so the
 * daily backups never push it out; the last three are kept.
 */
export async function backupBeforeUpdate(db: Db, dir: string | null): Promise<string | null> {
  if (!db.backup || !dir) return null;
  const file = await writeBackup(db, dir, "before-update");
  const old = (await fs.readdir(dir)).filter((f) => /^before-update-.*\.tar\.gz(\.locked)?$/.test(f)).sort().reverse().slice(3);
  for (const f of old) await fs.rm(path.join(dir, f), { force: true });
  return file;
}

export function createBackups(db: Db, o: { dir: string | null; clientFilesDir: string | null; protectedDirs?: (string | null)[] }): Backups {
  let running = false;

  async function getSetting(key: string): Promise<string> {
    return (await db.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [key])).rows[0]?.value ?? "";
  }
  async function setSetting(key: string, value: string) {
    await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);
  }

  async function run(): Promise<BackupResult> {
    if (!o.dir) throw new HttpError(409, "Backups are not set up on this server");
    if (running) throw new HttpError(409, "A backup is already running");
    running = true;
    const result: BackupResult = { database: "skipped", copy: "not set", clientFolders: "not set", errors: [] };
    let file: string | null = null;
    try {
      // 1. The database, into the local backup folder.
      if (db.backup) {
        try {
          file = await writeBackup(db, o.dir, "billing");
          await prune(o.dir);
          result.database = "done";
        } catch (e) {
          result.database = "failed";
          result.errors.push(`Database backup failed: ${(e as Error).message}`);
          file = null;
        }
      }

      // 2 and 3. The second location.
      const copyDir = await getSetting("backup_copy_dir");
      if (copyDir) {
        try {
          await fs.mkdir(copyDir, { recursive: true });
          if (file) {
            await fs.copyFile(file, path.join(copyDir, path.basename(file)));
            await prune(copyDir);
          }
          result.copy = "done";
        } catch (e) {
          result.copy = "failed";
          result.errors.push(`Could not copy the backup to ${copyDir}: ${(e as Error).message}`);
        }
        // Bills in the client folders can be read by anyone. With a password set they stay on this PC, and a restore makes them again.
        if (o.clientFilesDir && !(await loadLock(db))) {
          try {
            await fs.cp(o.clientFilesDir, path.join(copyDir, CLIENT_COPY_NAME), { recursive: true, force: true });
            result.clientFolders = "done";
          } catch (e) {
            // "no such folder" simply means there are no client folders yet
            const missing = (e as NodeJS.ErrnoException).code === "ENOENT" && result.copy !== "failed";
            result.clientFolders = missing ? "skipped" : "failed";
            if (!missing) result.errors.push(`Could not copy the client folders to ${copyDir}: ${(e as Error).message}`);
          }
        } else {
          result.clientFolders = "skipped";
        }
      }

      await setSetting("backup_last_run_at", new Date().toISOString());
      if (file) await setSetting("backup_last_file", path.basename(file));
      if (result.copy === "done") await setSetting("backup_last_copy_at", new Date().toISOString());
      await setSetting("backup_last_error", result.errors.join("; "));
      return result;
    } finally {
      running = false;
    }
  }

  const placeDir = async (place: "pc" | "second") => {
    const dir = place === "pc" ? o.dir : (await getSetting("backup_copy_dir")) || null;
    if (!dir) throw new HttpError(404, "That backup place is not set up");
    return dir;
  };
  const describe = async (place: "pc" | "second", dir: string, name: string): Promise<BackupFile> => {
    const s = await fs.stat(path.join(dir, name));
    const why = /^(billing|before-update|before-restore|added)/.exec(name)![1];
    return { place, name, at: s.mtime.toISOString(), size: s.size, locked: name.endsWith(".locked"), why: (why === "billing" ? "daily" : why) as BackupFile["why"] };
  };
  /** Reads a backup of the list, unlocked. Only names of the list are accepted, so nothing else on the PC can be read. */
  async function read(f: { place: "pc" | "second"; name: string }, password: string | null): Promise<Buffer> {
    if (!ANY_BACKUP.test(f.name)) throw new HttpError(400, "That is not a backup file");
    const data = await fs.readFile(path.join(await placeDir(f.place), f.name)).catch(() => { throw new HttpError(404, "That backup file is no longer there"); });
    if (!isLocked(data)) return data;
    if (!password) throw new HttpError(400, "This backup is locked. Type the backup password that was set when it was made.");
    return openLocked(data, password);
  }
  async function contents(data: Buffer): Promise<BackupContents> {
    try {
      return await inspectBackup(data);
    } catch (e) {
      throw new HttpError(400, /newer version/.test((e as Error).message) ? (e as Error).message : "This file could not be opened as a backup of this software. It may be damaged.");
    }
  }
  const only = () => {
    if (!o.dir) throw new HttpError(409, "Backups are not set up on this server");
    if (!db.backup || !db.restore) throw new HttpError(409, "This copy uses a PostgreSQL server. Restore it with that server's own tools.");
  };

  return {
    run,

    async setPassword(password) {
      only();
      if (password === null) { await setSetting(LOCK, ""); await backupPasswordChanged(db); return 0; }
      const lock = await makeLock(password);
      await setSetting(LOCK, JSON.stringify(lock));
      await backupPasswordChanged(db); // the data key goes along, closed with the same password
      // Backups already made without a password would give everything away, so they are locked too.
      let n = 0;
      for (const place of ["pc", "second"] as const) {
        const dir = await placeDir(place).catch(() => null);
        for (const f of dir ? await fs.readdir(dir).catch(() => []) : []) {
          if (!ANY_BACKUP.test(f) || f.endsWith(".locked")) continue;
          const from = path.join(dir!, f);
          const data = await fs.readFile(from);
          const when = (await fs.stat(from)).mtime;
          await fs.writeFile(`${from}.locked`, isLocked(data) ? data : lockFile(data, lock));
          await fs.utimes(`${from}.locked`, when, when);
          await fs.rm(from);
          n++;
        }
      }
      return n;
    },

    async files() {
      const out: BackupFile[] = [];
      for (const place of ["pc", "second"] as const) {
        const dir = await placeDir(place).catch(() => null);
        for (const f of dir ? await fs.readdir(dir).catch(() => []) : []) if (ANY_BACKUP.test(f)) out.push(await describe(place, dir!, f));
      }
      return out.sort((a, b) => b.at.localeCompare(a.at) || a.place.localeCompare(b.place));
    },

    async add(data) {
      only();
      if (!isLocked(data)) await contents(data); // a locked one is checked when its password is typed
      await fs.mkdir(o.dir!, { recursive: true });
      const name = `added-${stamp()}.tar.gz${isLocked(data) ? ".locked" : ""}`;
      await fs.writeFile(path.join(o.dir!, name), data);
      return describe("pc", o.dir!, name);
    },

    async check(file, password) {
      only();
      return contents(await read(file, password));
    },

    async restore(file, password) {
      only();
      if (running) throw new HttpError(409, "A backup is being made. Try again in a minute.");
      const data = await read(file, password);
      await contents(data);
      running = true;
      try {
        const safe = await writeBackup(db, o.dir!, "before-restore");
        const lock = await getSetting(LOCK);
        const copy = await getSetting("backup_copy_dir");
        const before = (await fs.readdir(o.dir!)).filter((f) => /^before-restore-/.test(f)).sort().reverse().slice(3);
        let sealed = 0;
        await db.restore!(data, async (q) => {
          await migrate(q); // a backup of an earlier version is brought up to date
          // How backups are kept on this PC stays as it is now, or a restore could quietly turn the password off.
          for (const [k, v] of [[LOCK, lock], ["backup_copy_dir", copy]]) await q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [k, v]);
          sealed = await prepareVault(q);
          await unlockWithBackupPassword(q, password); // otherwise the login password opens it, at the next login
          await backupPasswordChanged(q); // the copy of the key follows this PC's backup password, not the backup's
        });
        if (sealed) await wipeOldCopies(db); // a backup from before values were encrypted
        for (const f of before) await fs.rm(path.join(o.dir!, f), { force: true });
        return path.basename(safe);
      } catch (e) {
        await prepareVault(db); // the old database is still in use, with its own key
        throw e;
      } finally {
        running = false;
      }
    },

    async status() {
      return {
        enabled: o.dir !== null,
        backupDir: o.dir,
        canBackUpDatabase: !!db.backup,
        copyDir: (await getSetting("backup_copy_dir")) || null,
        lastRunAt: (await getSetting("backup_last_run_at")) || null,
        lastDatabaseBackup: (await getSetting("backup_last_file")) || null,
        lastCopyAt: (await getSetting("backup_last_copy_at")) || null,
        lastError: (await getSetting("backup_last_error")) || null,
        running,
        locked: !!(await loadLock(db)),
      };
    },

    async setCopyDir(dir: string) {
      const wanted = dir.trim();
      if (!wanted) {
        await setSetting("backup_copy_dir", "");
        return;
      }
      if (!path.isAbsolute(wanted)) {
        throw new HttpError(400, "Enter the full folder path, for example E:\\Billing Backups or \\\\office-server\\backups");
      }
      const target = path.resolve(wanted);
      // Copying a folder into itself would never end, so the second location must be somewhere else entirely.
      for (const own of [o.dir, o.clientFilesDir, ...(o.protectedDirs ?? [])]) {
        if (own && (inside(target, path.resolve(own)) || inside(path.resolve(own), target))) {
          throw new HttpError(400, "Choose a folder somewhere else (not inside, or a parent of, this program's own data or client folders)");
        }
      }
      try {
        await fs.mkdir(target, { recursive: true });
        const probe = path.join(target, `.write-test-${process.pid}`);
        await fs.writeFile(probe, "ok");
        await fs.rm(probe, { force: true });
      } catch (e) {
        throw new HttpError(400, `The billing software can't write to that folder (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}). Check the drive is connected and the path is right.`);
      }
      await setSetting("backup_copy_dir", target);
    },

    startSchedule() {
      if (!o.dir) return;
      const go = () => run().then((r) => console.log(`backup: database ${r.database}, copy ${r.copy}, client folders ${r.clientFolders}${r.errors.length ? ` (${r.errors.join("; ")})` : ""}`)).catch((e) => console.error("backup failed:", e));
      void (async () => {
        const last = await getSetting("backup_last_run_at");
        if (!last || Date.now() - new Date(last).getTime() > DAY_MS - 60 * 60 * 1000) go();
      })();
      setInterval(go, DAY_MS).unref();
    },
  };
}
