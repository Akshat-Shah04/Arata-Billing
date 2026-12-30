import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { logActivity } from "../lib/activity.js";
import { attendanceRules, hashKey } from "../lib/attendance.js";
import { HttpError } from "../lib/errors.js";
import { todayISO } from "../lib/fy.js";
import { monthLabel } from "../lib/payroll.js";

const TRIES = 5;
const WAIT_MS = 15 * 60 * 1000;
const WORDS = { P: "present", A: "absent", H: "half day", L: "on paid leave" } as const;

/**
 * Mounted at /api/attend, without a login: the staff page. It works only on a computer the administrator has approved (its key
 * is in the X-Device header) and while it is switched on, and does one thing: marks an employee present today, with their PIN.
 */
export function attendRoutes(db: Db): Router {
  const router = Router();
  const wrong = new Map<number, { count: number; first: number }>();
  router.use(async (req, _res, next) => {
    const key = req.get("x-device") ?? "";
    const known = key && (await db.query("SELECT 1 FROM attendance_devices WHERE key_hash = $1", [hashKey(key)])).rowCount;
    if (!known) throw new HttpError(401, "This computer is not approved for staff attendance. The administrator can approve it under Payroll, Attendance.");
    if (!(await attendanceRules(db)).self_on) throw new HttpError(403, "Marking by staff is switched off");
    next();
  });
  const people = async (today: string) => (await db.query<any>(
    `SELECT e.id, e.name, e.pin_hash IS NOT NULL AS has_pin, a.status FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.day = $1::date
     WHERE e.joined_on <= $1::date AND (e.left_on IS NULL OR e.left_on >= $1::date) ORDER BY lower(e.name), e.id`, [today])).rows;

  router.get("/", async (_req, res) => {
    const today = todayISO();
    // Only whether today is done: the reason for an absence or leave is not for others to read.
    res.json({ today, people: (await people(today)).map((p) => ({ id: p.id, name: p.name, has_pin: p.has_pin, marked: p.status !== null })) });
  });

  router.post("/", async (req, res) => {
    const i = z.object({ employee_id: z.number().int().positive().max(2_000_000_000), pin: z.string().max(10) }).parse(req.body);
    const today = todayISO();
    const p = (await people(today)).find((x) => x.id === i.employee_id);
    if (!p) throw new HttpError(404, "That name is not on today's list");
    const w = wrong.get(p.id);
    if (w && Date.now() - w.first > WAIT_MS) wrong.delete(p.id);
    else if (w && w.count >= TRIES) throw new HttpError(429, "Too many wrong PINs. Try again in 15 minutes, or ask the administrator.");
    const hash = (await db.query<{ pin_hash: string | null }>("SELECT pin_hash FROM employees WHERE id = $1", [p.id])).rows[0].pin_hash;
    if (!hash) throw new HttpError(409, "No PIN is set for you yet. Ask the administrator.");
    // Counted before the check, so that many guesses at the same moment can't get past the limit.
    const c = wrong.get(p.id) ?? { count: 0, first: Date.now() };
    c.count++;
    wrong.set(p.id, c);
    if (!(await bcrypt.compare(i.pin, hash))) throw new HttpError(403, "That PIN is not right");
    wrong.delete(p.id);
    if ((await db.query("SELECT 1 FROM payroll_runs WHERE month = $1::date", [`${today.slice(0, 7)}-01`])).rowCount) throw new HttpError(409, `${monthLabel(today.slice(0, 7))} is already finalised. Ask the administrator.`);
    const r = await db.query("INSERT INTO attendance (employee_id, day, status, by_self) VALUES ($1, $2::date, 'P', TRUE) ON CONFLICT (employee_id, day) DO NOTHING", [p.id, today]);
    if (!r.rowCount) {
      const now = (await db.query<{ status: keyof typeof WORDS }>("SELECT status FROM attendance WHERE employee_id = $1 AND day = $2::date", [p.id, today])).rows[0]?.status ?? "P";
      if (now !== "P") throw new HttpError(409, `The administrator has marked you ${WORDS[now]} today. Ask the administrator to change it.`);
      return void res.json({ ok: true, name: p.name, already: true });
    }
    await logActivity(db, null, "Present, marked on the staff page", p.name);
    res.json({ ok: true, name: p.name, already: false });
  });
  return router;
}
