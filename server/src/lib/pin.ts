import bcrypt from "bcryptjs";
import type { Db } from "../db/index.js";
import { HttpError } from "./errors.js";

const TRIES = 5;
const WAIT_MS = 15 * 60 * 1000;

/** Checks an employee's PIN. One counter for every page that asks for a PIN, so a second page gives no extra guesses. */
export type PinCheck = (employeeId: number, pin: string) => Promise<string>;
export function createPinCheck(db: Db): PinCheck {
  const wrong = new Map<number, { count: number; first: number }>();
  /** Returns the stored hash, so that a session can end when the PIN is changed. */
  return async (id, pin) => {
    const w = wrong.get(id);
    if (w && Date.now() - w.first > WAIT_MS) wrong.delete(id);
    else if (w && w.count >= TRIES) throw new HttpError(429, "Too many wrong PINs. Try again in 15 minutes, or ask the administrator.");
    const hash = (await db.query<{ pin_hash: string | null }>("SELECT pin_hash FROM employees WHERE id = $1", [id])).rows[0]?.pin_hash;
    if (!hash) throw new HttpError(409, "No PIN is set for you yet. Ask the administrator.");
    // Counted before the check, so that many guesses at the same moment can't get past the limit.
    const c = wrong.get(id) ?? { count: 0, first: Date.now() };
    c.count++;
    wrong.set(id, c);
    if (!(await bcrypt.compare(pin, hash))) throw new HttpError(403, "That PIN is not right");
    wrong.delete(id);
    return hash;
  };
}
