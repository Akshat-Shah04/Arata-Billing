import { Router } from "express";
import { z } from "zod";
import type { AppOptions } from "../config.js";
import type { Db } from "../db/index.js";
import type { Backups } from "../lib/backups.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { HttpError } from "../lib/errors.js";
import { loadMailSettings, mailConfigured, type Mailer } from "../lib/mailer.js";
import { SETUP_KEYS, SKIPPABLE, backupPlaces, setupStatus } from "../lib/setup.js";

/**
 * Mounted at /api/setup for administrators: is anything the software needs still empty, or has something stopped working?
 *   GET  /          every item with its state
 *   POST /check     the same after trying things out: logs in to the mail server and makes a backup
 *   PUT  /skip      { key, skipped } "not needed" for a step that can be left out
 *   GET  /places    folders that would do for the second backup copy
 */
export function setupRoutes(db: Db, app: AppOptions, files: ClientFiles, backups: Backups, mailer: Mailer): Router {
  const router = Router();
  const status = () => setupStatus(db, app, files, backups);

  router.get("/", async (_req, res) => {
    res.json(await status());
  });

  router.post("/check", async (_req, res) => {
    // Each one records its own result, which the status then shows.
    if (mailConfigured(await loadMailSettings(db)) && mailer.check) await mailer.check().catch(() => {});
    if ((await backups.status()).enabled) await backups.run().catch(() => {});
    res.json(await status());
  });

  router.put("/skip", async (req, res) => {
    const { key, skipped } = z.object({ key: z.enum(SETUP_KEYS), skipped: z.boolean() }).parse(req.body);
    if (!SKIPPABLE.includes(key)) throw new HttpError(400, "This step is needed and can't be skipped");
    await db.tx(async (q) => {
      const now = new Set(((await q.query<{ value: string }>("SELECT value FROM settings WHERE key = 'setup_skipped'")).rows[0]?.value ?? "").split(",").filter(Boolean));
      if (skipped) now.add(key);
      else now.delete(key);
      await q.query("INSERT INTO settings (key, value) VALUES ('setup_skipped', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [[...now].join(",")]);
    });
    res.json(await status());
  });

  router.get("/places", async (_req, res) => {
    res.json({ items: await backupPlaces() });
  });

  return router;
}
