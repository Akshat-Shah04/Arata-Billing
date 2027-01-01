import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { atLogin } from "../lib/vault.js";
import { logActivity } from "../lib/activity.js";
import { HttpError } from "../lib/errors.js";
import type { Mailer } from "../lib/mailer.js";
import { optionalText } from "../lib/paging.js";
import { completeReset, requestReset } from "../lib/passwordReset.js";
import { requireAuth, signToken, soleAdminId, type AuthUser } from "../middleware/auth.js";

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

// Compared against when the username does not exist, so a wrong username takes
// as long to reject as a wrong password (prevents guessing which users exist).
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

// Very small in-memory brute-force guard: 10 failed attempts per username+IP
// per 15 minutes. Good enough for one server; use a shared store if you scale out.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; first: number }>();

function tooManyFailures(key: string): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

function recordFailure(key: string) {
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) failures.set(key, { count: 1, first: Date.now() });
  else entry.count++;
}

const forgotSchema = z.object({ login: z.string().trim().min(1, "Enter your username or email address").max(200) });
const resetSchema = z.object({
  token: z.string().trim().min(20, "This reset link is not valid. Ask for a new one.").max(200),
  password: z.string().min(8, "must be at least 8 characters").max(100),
});

const accountSchema = z.object({
  full_name: z.string().trim().min(1).max(100),
  email: optionalText(150).refine((v) => v === null || /^\S+@\S+\.\S+$/.test(v), "is not valid, for example name@example.com"),
  current_password: z.string().min(1, "Type your current password to save changes"),
  new_password: z.string().max(100).optional().refine((v) => !v || v.length >= 8, "must be at least 8 characters"),
});

// At most 5 reset requests per computer per 15 minutes, so the form can't be used to flood an inbox.
const forgotRequests = new Map<string, { count: number; first: number }>();
function tooManyRequests(ip: string): boolean {
  const e = forgotRequests.get(ip);
  if (!e || Date.now() - e.first > WINDOW_MS) {
    forgotRequests.set(ip, { count: 1, first: Date.now() });
    return false;
  }
  e.count++;
  return e.count > 5;
}

export function authRoutes(db: Db, mailer: Mailer, singleAdmin = false): Router {
  const router = Router();

  // Forgot password (administrators): always the same reply, sent straight away; the email goes out in the
  // background, so neither the words nor the timing reveal whether an account exists.
  router.post("/forgot", async (req, res) => {
    const { login } = forgotSchema.parse(req.body);
    if (tooManyRequests(req.ip ?? "?")) throw new HttpError(429, "Too many requests. Try again in a few minutes.");
    void requestReset(db, mailer, login).catch((e) => console.error("password reset email failed:", (e as Error).message));
    res.json({ ok: true });
  });

  router.post("/reset", async (req, res) => {
    const { token, password } = resetSchema.parse(req.body);
    const { username } = await completeReset(db, token, password);
    failures.forEach((_v, k) => k.endsWith(`|${username}`) && failures.delete(k)); // a fresh start after a reset
    await logActivity(db, null, "Password changed by the reset link", `User name ${username}`);
    res.json({ ok: true, username });
  });

  router.post("/login", async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    const name = username.toLowerCase();
    const key = `${req.ip}|${name}`;
    if (tooManyFailures(key)) throw new HttpError(429, "Too many failed attempts. Try again in a few minutes.");

    const { rows } = await db.query<AuthUser & { password_hash: string; is_active: boolean }>(
      "SELECT id, username, full_name, role, password_hash, is_active FROM users WHERE username = $1",
      [name],
    );
    const user = rows[0];
    const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok || !user.is_active) {
      recordFailure(key);
      await logActivity(db, null, "Wrong password at login", `User name ${name.slice(0, 60)}`);
      throw new HttpError(401, "Incorrect username or password");
    }
    if (singleAdmin && user.id !== (await soleAdminId(db))) throw new HttpError(403, "Only the administrator can log in to this software");
    failures.delete(key);
    const authUser: AuthUser = { id: user.id, username: user.username, full_name: user.full_name, role: user.role };
    if (user.role === "admin") await atLogin(db, user.id, password);
    await logActivity(db, authUser, "Logged in");
    res.json({ token: signToken(authUser), user: authUser });
  });

  router.get("/me", requireAuth(db, singleAdmin), (req, res) => {
    res.json({ user: req.user });
  });

  // Your own account: name, email and password. Any change needs the current password.
  router.get("/account", requireAuth(db, singleAdmin), async (req, res) => {
    res.json((await db.query("SELECT id, username, full_name, email, role FROM users WHERE id = $1", [req.user!.id])).rows[0]);
  });

  router.put("/account", requireAuth(db, singleAdmin), async (req, res) => {
    const input = accountSchema.parse(req.body);
    const key = `${req.ip}|${req.user!.username}`;
    if (tooManyFailures(key)) throw new HttpError(429, "Too many failed attempts. Try again in a few minutes.");
    const { rows } = await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [req.user!.id]);
    if (!(await bcrypt.compare(input.current_password, rows[0].password_hash))) {
      recordFailure(key);
      throw new HttpError(400, "The current password is not correct");
    }
    failures.delete(key);
    const hash = input.new_password ? await bcrypt.hash(input.new_password, 10) : null;
    const user = (
      await db.query<AuthUser & { email: string | null }>(
        `UPDATE users SET full_name = $2, email = $3, password_hash = COALESCE($4, password_hash),
                password_changed_at = CASE WHEN $4::text IS NULL THEN password_changed_at ELSE now() END
         WHERE id = $1 RETURNING id, username, full_name, email, role`,
        [req.user!.id, input.full_name, input.email ? input.email.toLowerCase() : null, hash],
      )
    ).rows[0];
    if (input.new_password && user.role === "admin") await atLogin(db, user.id, input.new_password);
    // A new password ends every other session; this one carries on with a new token.
    res.json({ user, token: signToken(user) });
  });

  return router;
}
