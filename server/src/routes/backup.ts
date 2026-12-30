import express, { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { logActivity } from "../lib/activity.js";
import { HttpError } from "../lib/errors.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { confirmPassword } from "./security.js";
import type { Backups } from "../lib/backups.js";

const locationSchema = z.object({
  /** A full folder path on this computer or network, or an empty string to turn the second copy off. */
  copy_dir: z.string().max(500),
});

/** Mounted at /api/backup behind requireAuth + requireAdmin. */
const fileSchema = z.object({ place: z.enum(["pc", "second"]), name: z.string().max(200), backup_password: z.string().max(200).nullish() });

export function backupRoutes(db: Db, backups: Backups, files: ClientFiles): Router {
  const router = Router();

  router.get("/status", async (_req, res) => {
    res.json(await backups.status());
  });

  router.put("/location", async (req, res) => {
    const { copy_dir } = locationSchema.parse(req.body);
    await backups.setCopyDir(copy_dir);
    res.json(await backups.status());
  });

  // "Back up now": the database, the second copy and the client folders.
  router.post("/run", async (_req, res) => {
    const result = await backups.run();
    res.json({ result, status: await backups.status() });
  });

  // The password that opens backups. It is not kept anywhere (lib/lockbox.ts), so a forgotten one can't be found again.
  router.put("/password", async (req, res) => {
    const i = z.object({ new_password: z.string().min(10, "must be at least 10 characters").max(200), password: z.string() }).parse(req.body);
    await confirmPassword(db, req.user!.id, i.password);
    if (i.new_password === i.password) throw new HttpError(400, "Choose a password different from your login password");
    const locked = await backups.setPassword(i.new_password);
    res.json({ locked_now: locked, status: await backups.status() });
  });
  router.post("/password/off", async (req, res) => {
    await confirmPassword(db, req.user!.id, req.body?.password);
    await backups.setPassword(null);
    res.json({ status: await backups.status() });
  });

  router.get("/files", async (_req, res) => { res.json({ items: await backups.files() }); });
  /** A backup file from another PC or a USB drive, as the request body. */
  router.put("/upload", express.raw({ type: () => true, limit: "1gb" }), async (req, res) => {
    const data = req.body as unknown;
    if (!Buffer.isBuffer(data) || !data.length) throw new HttpError(400, "Choose the backup file");
    res.json(await backups.add(data));
  });
  router.post("/check", async (req, res) => {
    const i = fileSchema.parse(req.body);
    res.json(await backups.check(i, i.backup_password ?? null));
  });
  router.post("/restore", async (req, res) => {
    const i = fileSchema.extend({ password: z.string() }).parse(req.body);
    await confirmPassword(db, req.user!.id, i.password);
    const who = req.user!.full_name;
    const saved = await backups.restore(i, i.backup_password ?? null);
    // Written into the restored data by name: the account may have a different number there.
    await logActivity(db, null, "Backup restored", `${i.name}, by ${who}. The data before it is in ${saved}`);
    void files.syncAll();
    res.json({ ok: true, saved_as: saved });
  });

  return router;
}
