import crypto from "node:crypto";
import os from "node:os";
import type { Request, RequestHandler } from "express";
import type { AppOptions } from "../config.js";
import type { Db } from "../db/index.js";
import { attendanceRules, hashKey } from "./attendance.js";
import { HttpError } from "./errors.js";

/**
 * Which computer is asking, and what it may open. This is decided here and not in the screens, so that knowing the
 * administrator's password is not enough to open billing from a staff member's computer.
 *
 * main: the computer the software runs on. billing: another one the administrator allowed for everything (his own laptop).
 * staff: the staff desk and attendance only. new: nothing yet, it can only ask to be connected.
 */
export type Place = "main" | "billing" | "staff" | "new";

const bare = (a: string | undefined) => (a ?? "").replace(/^::ffff:/, "");
/** A connection that never left this computer: by "localhost", or by its own name or address. A network can't imitate either. */
export function isMainComputer(req: Request): boolean {
  if (req.get("x-forwarded-for") || req.get("forwarded")) return false; // passed on by something else for an unknown computer
  const from = bare(req.socket.remoteAddress);
  return from === "127.0.0.1" || from === "::1" || (from !== "" && from === bare(req.socket.localAddress));
}

export async function placeOf(db: Db, req: Request, options: AppOptions): Promise<Place> {
  // An edition with staff accounts is guarded by each person's own login instead.
  if (!options.singleAdmin || isMainComputer(req)) return "main";
  const key = req.get("x-device");
  if (!key) return "new";
  const d = (await db.query<{ may_bill: boolean }>("SELECT may_bill FROM attendance_devices WHERE key_hash = $1", [hashKey(key)])).rows[0];
  return !d ? "new" : d.may_bill ? "billing" : "staff";
}

/** Before everything that belongs to billing, the login included. */
export function billingComputersOnly(db: Db, options: AppOptions): RequestHandler {
  return async (req, res, next) => {
    const place = await placeOf(db, req, options);
    if (place === "main" || place === "billing") return next();
    res.status(403).json({ error: place === "staff" ? "This computer opens only the staff desk" : "This computer is not connected yet", computer: true });
  };
}

/** For the screens, before anyone has logged in: what this computer may open, and whether it is waiting to be allowed. */
export async function thisComputer(db: Db, req: Request, options: AppOptions) {
  const place = await placeOf(db, req, options);
  const key = req.get("x-device") ?? "";
  const rules = options.payroll ? await attendanceRules(db) : { desk_on: false, self_on: false };
  if (key && place !== "new") await seen(db, key);
  const asked = place === "new" && key ? ((await db.query<{ name: string; code: string }>("SELECT name, code FROM computer_requests WHERE key_hash = $1 AND asked_at > now() - interval '1 day'", [hashKey(key)])).rows[0] ?? null) : null;
  return { place, asked, desk_on: rules.desk_on, attend_on: rules.self_on };
}
/** When a computer was last used. Written at most every ten minutes. */
export async function seen(db: Db, key: string) {
  await db.query("UPDATE attendance_devices SET seen_at = now() WHERE key_hash = $1 AND (seen_at IS NULL OR seen_at < now() - interval '10 minutes')", [hashKey(key)]);
}

const WAITING_MOST = 10;
/** A computer asks to be connected. It gets its key at once, which opens nothing until the administrator has allowed it. */
export async function askToConnect(db: Db, name: string, oldKey: string): Promise<{ key: string; code: string }> {
  return db.tx(async (q) => {
    await q.query("LOCK TABLE computer_requests IN EXCLUSIVE MODE");
    await q.query("DELETE FROM computer_requests WHERE asked_at < now() - interval '1 day' OR key_hash = $1", [hashKey(oldKey)]);
    const codes = (await q.query<{ code: string }>("SELECT code FROM computer_requests")).rows.map((r) => r.code);
    if (codes.length >= WAITING_MOST) throw new HttpError(429, "Too many computers are waiting. Ask the administrator to look at them first.");
    let code: string;
    do code = String(crypto.randomInt(1000, 10_000)); while (codes.includes(code));
    const key = crypto.randomBytes(32).toString("base64url");
    await q.query("INSERT INTO computer_requests (name, key_hash, code) VALUES ($1, $2, $3)", [name, hashKey(key), code]);
    return { key, code };
  });
}

/** Names of network cards that lead to other programs on this computer and not to the office. */
const INNER = /vEthernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|bluetooth|^br-|^veth/i;
/** What to type in the browser of another computer: by this computer's name, and by its number if the name does not work. */
export function addresses(port: number): { by_name: string; by_number: string[] } {
  const numbers = Object.entries(os.networkInterfaces()).filter(([n]) => !INNER.test(n)).flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => a.address);
  return { by_name: `http://${os.hostname()}:${port}`, by_number: [...new Set(numbers)].map((n) => `http://${n}:${port}`) };
}
