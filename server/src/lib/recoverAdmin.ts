import bcrypt from "bcryptjs";
import type { Db } from "../db/index.js";
import { atLogin } from "./vault.js";

/**
 * The way back in when the administrator's password is lost and the emailed link is no help (no email set up, or the
 * mailbox is lost too). Used only by a tool that runs on the computer the software is installed on, with Windows
 * administrator rights: whoever has those can already reach the database, so this opens nothing new. It is not on the web.
 */
export async function administrators(db: Db): Promise<{ id: number; username: string; full_name: string }[]> {
  return (await db.query<{ id: number; username: string; full_name: string }>("SELECT id, username, full_name FROM users WHERE role = 'admin' AND is_active ORDER BY id")).rows;
}

/** Sets a new password. Every open login of that account ends, and reset links already sent stop working. */
export async function recoverAdmin(db: Db, userId: number, password: string): Promise<void> {
  if (password.length < 8 || password.length > 100) throw new Error("The password must be 8 to 100 characters long.");
  await db.tx(async (q) => {
    const r = await q.query("UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1 AND role = 'admin' AND is_active", [userId, await bcrypt.hash(password, 10)]);
    if (!r.rowCount) throw new Error("That administrator account was not found.");
    await atLogin(q, userId, password); // the key for PAN and account numbers inside backups follows the new password
    await q.query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [userId]);
  });
}
