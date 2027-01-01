import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { config, type AppOptions } from "../config.js";
import type { Db } from "../db/index.js";
import { attendanceRules, hashKey } from "../lib/attendance.js";
import { addresses, askToConnect, placeOf } from "../lib/computers.js";
import { HttpError } from "../lib/errors.js";

const name = z.string().trim().min(1, "Type a name for this computer").max(80);

/** Without a login: a computer on the office network asks to be connected. */
export function askHandler(db: Db, options: AppOptions): RequestHandler {
  return async (req, res) => {
    const i = z.object({ name }).parse(req.body);
    if ((await placeOf(db, req, options)) !== "new") throw new HttpError(409, "This computer is already connected");
    res.status(201).json(await askToConnect(db, i.name, req.get("x-device") ?? ""));
  };
}

/** Mounted at /api/office/computers, for the administrator: which computers are connected, and what each may open. */
export function computerRoutes(db: Db, options: AppOptions): Router {
  const router = Router();
  const WAITING = "SELECT id, name, code, asked_at FROM computer_requests WHERE asked_at > now() - interval '1 day' ORDER BY id";
  const all = async (key: string) => ({
    ...addresses(config.port),
    waiting: (await db.query(WAITING)).rows,
    items: (await db.query("SELECT id, name, may_bill, created_at, seen_at, key_hash = $1 AS this_one FROM attendance_devices ORDER BY lower(name), id", [hashKey(key)])).rows,
    desk_on: options.payroll && (await attendanceRules(db)).desk_on,
  });
  const key = (req: { get(n: string): string | undefined }) => req.get("x-device") ?? "";
  const opens = (billing: boolean) => (billing ? "billing and everything else" : "the staff desk only");

  router.get("/", async (req, res) => { res.json(await all(key(req))); });
  router.get("/waiting", async (_req, res) => { res.json({ items: (await db.query(WAITING)).rows }); });
  /** { billing: false }: the staff desk only. The desk is switched on with the first computer allowed for it. */
  router.post("/waiting/:id/allow", async (req, res) => {
    const { billing } = z.object({ billing: z.boolean() }).parse(req.body);
    const d = await db.tx(async (q) => {
      const r = (await q.query<{ name: string; key_hash: string }>("DELETE FROM computer_requests WHERE id = $1 AND asked_at > now() - interval '1 day' RETURNING name, key_hash", [Number(req.params.id)])).rows[0];
      if (!r) throw new HttpError(404, "That computer is not waiting any more. Ask again on it.");
      await q.query("INSERT INTO attendance_devices (name, key_hash, may_bill) VALUES ($1, $2, $3)", [r.name, r.key_hash, billing]);
      if (!billing && options.payroll) await q.query("INSERT INTO settings (key, value) VALUES ('desk_on', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'");
      return r;
    });
    res.json({ ...(await all(key(req))), log_detail: `${d.name}, ${opens(billing)}` });
  });
  router.delete("/waiting/:id", async (req, res) => {
    const r = await db.query<{ name: string }>("DELETE FROM computer_requests WHERE id = $1 RETURNING name", [Number(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, "That computer is not waiting any more");
    res.json({ ...(await all(key(req))), log_detail: r.rows[0].name });
  });
  router.put("/:id", async (req, res) => {
    const i = z.object({ name, billing: z.boolean() }).parse(req.body);
    const r = await db.query("UPDATE attendance_devices SET name = $2, may_bill = $3 WHERE id = $1", [Number(req.params.id), i.name, i.billing]);
    if (!r.rowCount) throw new HttpError(404, "Computer not found");
    res.json({ ...(await all(key(req))), log_detail: `${i.name}, ${opens(i.billing)}` });
  });
  router.delete("/:id", async (req, res) => {
    const r = await db.query<{ name: string }>("DELETE FROM attendance_devices WHERE id = $1 RETURNING name", [Number(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, "Computer not found");
    res.json({ ...(await all(key(req))), log_detail: r.rows[0].name });
  });
  return router;
}
