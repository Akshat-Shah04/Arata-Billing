import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { HttpError } from "../lib/errors.js";
import { addVisit, changeVisit, closeVisit, newVisit, replan, visitHours, visitMessage, visitsOn } from "../lib/visits.js";
import { loadSettings } from "./settings.js";

const hour = z.number().int().min(6).max(22);
const hoursSchema = z.object({ from: hour, till: hour, check_days: z.number().int().min(1).max(60) });

/** Mounted at /api/visits: clients who come in without an appointment, and the hours kept for them. */
export function visitRoutes(db: Db): Router {
  const router = Router();
  router.get("/", async (_req, res) => { res.json(await visitsOn(db)); });
  router.post("/", async (req, res) => { res.status(201).json(await addVisit(db, newVisit.parse(req.body), req.user!.full_name)); });
  /** The hours kept for longer work, and how many days ahead the Check list looks. */
  router.get("/hours", async (_req, res) => { res.json(await visitHours(db)); });
  router.put("/hours", async (req, res) => {
    const i = hoursSchema.parse(req.body);
    if (i.till <= i.from) throw new HttpError(400, "The end must be later than the start");
    for (const [k, v] of [["visit_from", i.from], ["visit_till", i.till], ["check_days", i.check_days]]) await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [k, String(v)]);
    res.json(await visitHours(db));
  });
  router.put("/:id", async (req, res) => { res.json(await replan(db, Number(req.params.id), changeVisit.parse(req.body))); });
  router.post("/:id/done", async (req, res) => { res.json(await closeVisit(db, Number(req.params.id), true, req.user!.full_name)); });
  router.post("/:id/reopen", async (req, res) => { res.json(await closeVisit(db, Number(req.params.id), false, req.user!.full_name)); });
  router.get("/:id/message", async (req, res) => { res.json(await visitMessage(db, Number(req.params.id), (await loadSettings(db)).org_name)); });
  return router;
}
