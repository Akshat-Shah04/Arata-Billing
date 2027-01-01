import { Router } from "express";
import { z } from "zod";
import type { Db, Queryable } from "../db/index.js";
import { HttpError } from "../lib/errors.js";
import { todayISO } from "../lib/fy.js";
import { optionalText } from "../lib/paging.js";

const serviceSchema = z.object({
  name: z.string().trim().min(1, "is required").max(150),
  description: optionalText(500),
  price_paise: z.number().int().min(0).max(100_000_000_000),
  is_active: z.boolean().default(true),
  /** The papers new work of this kind starts with. Left out: as they are. */
  docs: z.array(z.number().int().positive()).max(60).optional(),
  /** Repeat bills that still carry the old fee take the new one from their next bill. Bills already made never change. */
  change_repeats: z.boolean().default(false),
});

const COLUMNS = `s.id, s.name, s.description, s.price_paise, s.is_active, s.created_at, s.updated_at,
  (SELECT COALESCE(json_agg(json_build_object('price_paise', f.price_paise, 'until_on', f.until_on::text) ORDER BY f.id DESC), '[]'::json) FROM service_fees f WHERE f.service_id = s.id) AS was,
  (SELECT COALESCE(json_agg(d.doc_type_id ORDER BY d.doc_type_id), '[]'::json) FROM service_docs d WHERE d.service_id = s.id) AS docs,
  (SELECT count(*) FROM repeat_bills r WHERE r.active AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.items::jsonb) i WHERE (i->>'service_id')::int = s.id AND (i->>'unit_price_paise')::bigint <> s.price_paise))::int AS repeats_other_fee`;

export function serviceRoutes(db: Db): Router {
  const router = Router();
  const one = async (q: Queryable, id: number) => (await q.query(`SELECT ${COLUMNS} FROM services s WHERE s.id = $1`, [id])).rows[0];
  /** Two services with one name can't be told apart on a bill or in a report. */
  const assertNewName = async (q: Queryable, name: string, except: number | null) => {
    const twin = (await q.query<{ name: string; is_active: boolean }>("SELECT name, is_active FROM services WHERE lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) = lower(regexp_replace($1, '\\s+', ' ', 'g')) AND ($2::int IS NULL OR id <> $2)", [name, except])).rows[0];
    if (twin) throw new HttpError(409, twin.is_active ? `${twin.name} is already in the list. Change that one instead.` : `${twin.name} is already in the list, switched off. Switch it on instead.`);
  };
  const setPapers = async (q: Queryable, id: number, docs: number[] | undefined) => {
    if (!docs) return;
    const ids = [...new Set(docs)];
    if ((await q.query("SELECT id FROM doc_types WHERE id = ANY($1::int[])", [ids])).rows.length !== ids.length) throw new HttpError(400, "One of the papers does not exist");
    await q.query("DELETE FROM service_docs WHERE service_id = $1", [id]);
    if (ids.length) await q.query("INSERT INTO service_docs (service_id, doc_type_id) SELECT $1, x FROM unnest($2::int[]) x", [id, ids]);
  };

  router.get("/", async (req, res) => {
    const includeInactive = req.query.include_inactive === "true";
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM services s WHERE ($1::boolean OR s.is_active) ORDER BY s.is_active DESC, lower(s.name)`, [includeInactive]);
    res.json({ items: rows });
  });

  router.post("/", async (req, res) => {
    const s = serviceSchema.parse(req.body);
    const id = await db.tx(async (q) => {
      await q.query("LOCK TABLE services IN SHARE ROW EXCLUSIVE MODE");
      await assertNewName(q, s.name, null);
      const r = await q.query<{ id: number }>("INSERT INTO services (name, description, price_paise, is_active) VALUES ($1, $2, $3, $4) RETURNING id", [s.name, s.description, s.price_paise, s.is_active]);
      await setPapers(q, r.rows[0].id, s.docs);
      return r.rows[0].id;
    });
    res.status(201).json(await one(db, id));
  });

  router.put("/:id", async (req, res) => {
    const s = serviceSchema.parse(req.body);
    const id = Number(req.params.id);
    const changed = await db.tx(async (q) => {
      await q.query("LOCK TABLE services IN SHARE ROW EXCLUSIVE MODE");
      const old = (await q.query<{ name: string; price_paise: number }>("SELECT name, price_paise FROM services WHERE id = $1", [id])).rows[0];
      if (!old) throw new HttpError(404, "Service not found");
      if (old.name !== s.name) await assertNewName(q, s.name, id);
      await q.query("UPDATE services SET name = $2, description = $3, price_paise = $4, is_active = $5, updated_at = now() WHERE id = $1", [id, s.name, s.description, s.price_paise, s.is_active]);
      await setPapers(q, id, s.docs);
      if (old.price_paise !== s.price_paise) await q.query("INSERT INTO service_fees (service_id, price_paise, until_on) VALUES ($1, $2, $3::date)", [id, old.price_paise, todayISO()]);
      if (!s.change_repeats) return 0;
      const rows = (await q.query<{ id: number; items: any[] }>("SELECT id, items FROM repeat_bills WHERE active FOR UPDATE")).rows;
      let n = 0;
      for (const r of rows) {
        if (!r.items.some((i) => i.service_id === id && i.unit_price_paise !== s.price_paise)) continue;
        await q.query("UPDATE repeat_bills SET items = $2 WHERE id = $1", [r.id, JSON.stringify(r.items.map((i) => (i.service_id === id ? { ...i, unit_price_paise: s.price_paise } : i)))]);
        n++;
      }
      return n;
    });
    res.json({ ...(await one(db, id)), repeats_changed: changed });
  });

  return router;
}
