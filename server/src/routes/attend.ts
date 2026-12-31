import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { logActivity } from "../lib/activity.js";
import { attendanceRules, hashKey } from "../lib/attendance.js";
import { HttpError } from "../lib/errors.js";
import { todayISO } from "../lib/fy.js";
import { monthLabel } from "../lib/payroll.js";
import { createPinCheck, type PinCheck } from "../lib/pin.js";

const WORDS = { P: "present", A: "absent", H: "half day", L: "on paid leave" } as const;

/**
 * Mounted at /api/attend, without a login: the staff page. It works only on a computer the administrator has approved (its key
 * is in the X-Device header) and while it is switched on, and does one thing: marks an employee present today, with their PIN.
 */
export function attendRoutes(db: Db, checkPin: PinCheck = createPinCheck(db)): Router {
  const router = Router();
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
    res.json({ today, desk: (await attendanceRules(db)).desk_on, people: (await people(today)).map((p) => ({ id: p.id, name: p.name, has_pin: p.has_pin, marked: p.status !== null })) });
  });

  router.post("/", async (req, res) => {
    const i = z.object({ employee_id: z.number().int().positive().max(2_000_000_000), pin: z.string().max(10) }).parse(req.body);
    const today = todayISO();
    const p = (await people(today)).find((x) => x.id === i.employee_id);
    if (!p) throw new HttpError(404, "That name is not on today's list");
    await checkPin(p.id, i.pin);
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
