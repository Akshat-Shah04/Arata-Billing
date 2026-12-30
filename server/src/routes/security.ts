import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { sendCsv, text } from "../lib/csv.js";
import { HttpError } from "../lib/errors.js";
import { likePattern, parsePaging } from "../lib/paging.js";
import { SIGNED_KINDS, checkDocument, loadSignature, saveSignature, setSignedKinds, signedKinds } from "../lib/signature.js";
import { prepareVault, startAfresh } from "../lib/vault.js";
import { checkForUpdate, updateState } from "../lib/updates.js";
import { sniffImageType } from "./settings.js";

/** The administrator types the login password again before something that matters. */
export async function confirmPassword(db: Db, userId: number, password: unknown): Promise<void> {
  if (typeof password !== "string" || !password) throw new HttpError(400, "Type your login password");
  const u = (await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId])).rows[0];
  // 403, not 401: the login itself is fine, so the person is not sent back to the login page.
  if (!u || !(await bcrypt.compare(password, u.password_hash))) throw new HttpError(403, "That is not your login password");
}
const passwordOnly = z.object({ password: z.string() });

/** Mounted at /api, administrators only: the signature, the activity log and the check for a new version. */
export function securityRoutes(db: Db, updateUrl: string | null): Router {
  const router = Router();
  const state = async () => {
    const r = (await db.query<{ updated_at: string }>("SELECT updated_at FROM org_signature WHERE id = 1")).rows[0];
    return { stored: !!r, readable: r ? (await loadSignature(db)) !== null : false, updated_at: r?.updated_at ?? null, where: await signedKinds(db) };
  };
  router.get("/signature", async (_req, res) => { res.json(await state()); });
  /** { image: base64, password } */
  router.put("/signature", async (req, res) => {
    const i = z.object({ image: z.string().min(1, "Choose the picture"), password: z.string() }).parse(req.body);
    await confirmPassword(db, req.user!.id, i.password);
    const image = Buffer.from(i.image, "base64");
    if (!sniffImageType(image)) throw new HttpError(400, "That file is not a PNG or JPEG picture");
    if (image.length > 1024 * 1024) throw new HttpError(400, "The picture is larger than 1 MB");
    await saveSignature(db, image);
    res.json(await state());
  });
  /** Shows it on the screen, only with the password. */
  router.post("/signature/view", async (req, res) => {
    await confirmPassword(db, req.user!.id, passwordOnly.parse(req.body).password);
    const image = await loadSignature(db);
    if (!image) throw new HttpError(404, "No signature is saved on this PC");
    res.set("Cache-Control", "no-store").json({ type: sniffImageType(image), image: image.toString("base64") });
  });
  router.post("/signature/remove", async (req, res) => {
    await confirmPassword(db, req.user!.id, passwordOnly.parse(req.body).password);
    await db.query("DELETE FROM org_signature");
    res.json(await state());
  });
  router.put("/signature/where", async (req, res) => {
    const i = z.object({ where: z.array(z.enum(SIGNED_KINDS)) }).parse(req.body);
    await setSignedKinds(db, i.where);
    res.json(await state());
  });
  /** ?no=2026-27/0001&code=ABCDE-FGHJK */
  router.get("/signature/check", async (req, res) => {
    const [no, code] = [String(req.query.no ?? ""), String(req.query.code ?? "")];
    if (!no.trim() || !code.trim()) throw new HttpError(400, "Type the number of the document and its check code");
    res.json(await checkDocument(db, no, code));
  });

  /** The key for PAN and account numbers is lost for good: they are emptied and a new key is made. */
  router.post("/data-key/new", async (req, res) => {
    const { password, confirm } = z.object({ password: z.string(), confirm: z.literal("EMPTY", "Type EMPTY to confirm") }).parse(req.body);
    void confirm;
    await confirmPassword(db, req.user!.id, password);
    try {
      res.json({ emptied: await db.tx((q) => startAfresh(q)) });
    } catch (e) {
      await prepareVault(db); // nothing was emptied: back to the state the database is in
      throw e;
    }
  });

  const filter = (query: Record<string, unknown>) => {
    const s = (k: string) => (typeof query[k] === "string" && query[k] ? String(query[k]) : null);
    for (const k of ["from", "to"]) if (s(k) && !/^\d{4}-\d{2}-\d{2}$/.test(s(k)!)) throw new HttpError(400, "Dates must be like 2026-04-01");
    return [s("q") ? likePattern(s("q")!.trim()) : null, s("from"), s("to")];
  };
  const WHERE = "($1::text IS NULL OR what ILIKE $1 OR detail ILIKE $1 OR who ILIKE $1) AND ($2::date IS NULL OR at >= $2::date) AND ($3::date IS NULL OR at < $3::date + 1)";
  router.get("/activity", async (req, res) => {
    const { page, limit, offset } = parsePaging(req.query);
    const f = filter(req.query);
    const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM activity WHERE ${WHERE}`, f)).rows[0].n;
    res.json({ items: (await db.query(`SELECT id, at, who, what, detail FROM activity WHERE ${WHERE} ORDER BY id DESC LIMIT $4 OFFSET $5`, [...f, limit, offset])).rows, total, page, limit });
  });
  router.get("/activity.csv", async (req, res) => {
    const rows = (await db.query<any>(`SELECT at, who, what, detail FROM activity WHERE ${WHERE} ORDER BY id`, filter(req.query))).rows;
    const p = (n: number) => String(n).padStart(2, "0");
    const when = (d: Date) => `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
    sendCsv(res, "activity.csv", [["When", "Who", "What", "Details"], ...rows.map((r) => [when(new Date(r.at)), text(r.who), text(r.what), text(r.detail ?? "")])]);
  });

  router.get("/update", async (req, res) => { res.json(req.query.now === "1" ? await checkForUpdate(db, updateUrl) : await updateState(db, updateUrl)); });
  return router;
}
