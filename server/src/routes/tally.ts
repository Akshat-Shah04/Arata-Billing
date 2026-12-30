import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { HttpError } from "../lib/errors.js";
import { LEDGERS, LEDGER_KEYS, PAYROLL_LEDGERS, collectTally, loadLedgers, mastersXml, vouchersXml, type LedgerKey } from "../lib/tally.js";
import { loadSettings } from "./settings.js";

const name = z.string().trim().min(1, "Every ledger needs a name").max(100);
const save = (q: { query: Db["query"] }, key: string, value: string) =>
  q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);

/**
 * Mounted at /api/tally for administrators.
 *   GET /preview?from&to        what would be exported, with anything to look at first
 *   GET /masters.xml, /vouchers.xml ?from&to
 *   GET, PUT /ledgers           the ledger names used in Tally
 */
export function tallyRoutes(db: Db, payroll: boolean): Router {
  const router = Router();
  const keys = LEDGER_KEYS.filter((k) => payroll || !PAYROLL_LEDGERS.includes(k));

  function readRange(query: Record<string, unknown>) {
    const r = z.object({ from: z.iso.date(), to: z.iso.date() }).safeParse(query);
    if (!r.success) throw new HttpError(400, "Choose the dates to export");
    if (r.data.from > r.data.to) throw new HttpError(400, "The first date is after the last date");
    return r.data;
  }
  const collect = async (query: Record<string, unknown>) => {
    const { from, to } = readRange(query);
    return { from, to, ...(await collectTally(db, await loadSettings(db), from, to, payroll)) };
  };

  router.get("/preview", async (req, res) => {
    const d = await collect(req.query);
    const types = new Map<string, { type: string; count: number; amount_paise: number }>();
    for (const v of d.vouchers) {
      const t = types.get(v.type) ?? { type: v.type, count: 0, amount_paise: 0 };
      t.count++;
      t.amount_paise += v.entries.reduce((s, e) => s + Math.max(0, e.amount), 0);
      types.set(v.type, t);
    }
    const last = (await db.query<{ value: string }>("SELECT value FROM settings WHERE key = 'tally_last_export'")).rows[0]?.value;
    res.json({ ledgers: d.ledgers.length, types: [...types.values()], vouchers: d.vouchers.length, warnings: d.warnings, last: last ? JSON.parse(last) : null });
  });

  const send = (res: import("express").Response, xml: string, filename: string) =>
    res.set("Content-Type", "application/xml; charset=utf-8").set("Content-Disposition", `attachment; filename="${filename}"`).send(xml);

  router.get("/masters.xml", async (req, res) => {
    const d = await collect(req.query);
    if (!d.ledgers.length) throw new HttpError(409, "There is nothing to export in these dates");
    send(res, mastersXml(d.ledgers), "Tally 1 - Masters.xml");
  });

  router.get("/vouchers.xml", async (req, res) => {
    const d = await collect(req.query);
    if (!d.vouchers.length) throw new HttpError(409, "There is nothing to export in these dates");
    // Made once for this copy and then kept, because the voucher ids are built from it.
    await db.query("INSERT INTO settings (key, value) VALUES ('tally_copy_id', $1) ON CONFLICT (key) DO NOTHING", [randomBytes(8).toString("hex")]);
    const copyId = (await db.query<{ value: string }>("SELECT value FROM settings WHERE key = 'tally_copy_id'")).rows[0].value;
    await save(db, "tally_last_export", JSON.stringify({ from: d.from, to: d.to, at: new Date().toISOString() }));
    send(res, vouchersXml(d.vouchers, copyId), `Tally 2 - Vouchers ${d.from} to ${d.to}.xml`);
  });

  const view = async () => {
    const names = await loadLedgers(db, await loadSettings(db));
    return { items: keys.map((k) => ({ key: k, label: LEDGERS[k].label, group: LEDGERS[k].parent, name: names[k] })) };
  };
  router.get("/ledgers", async (_req, res) => {
    res.json(await view());
  });
  router.put("/ledgers", async (req, res) => {
    const input = z.object(Object.fromEntries(keys.map((k) => [k, name])) as Record<LedgerKey, typeof name>).parse(req.body);
    await db.tx(async (q) => {
      for (const k of keys) await save(q, `tally_${k}`, input[k]);
    });
    res.json(await view());
  });

  return router;
}
