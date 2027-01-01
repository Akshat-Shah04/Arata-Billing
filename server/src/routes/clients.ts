import express, { Router } from "express";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { requireAdmin } from "../middleware/auth.js";
import { type ImportChoice, clientsSheet, importTemplate, kindOfPan, planImport, runImport } from "../lib/clientImport.js";
import { FORMAL_SQL, GSTIN_SHAPE, KINDS, PAN_SHAPE, TITLES, gstinCheckOk, panDisagrees, readTitle } from "../lib/clientName.js";
import { type Field, FIELDS } from "../lib/clientColumns.js";
import { HttpError } from "../lib/errors.js";
import { optionalMobile } from "../lib/mobile.js";
import { seal } from "../lib/vault.js";
import { contactList, saveContacts } from "../lib/contacts.js";
import { likePattern, optionalText, parsePaging } from "../lib/paging.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const COLUMNS =
  "id, name, title, kind, (" + FORMAL_SQL.replaceAll("c.", "clients.") + ") AS formal_title, phone, email, address, city, pan, gstin, referred_by, file_no, group_id, (SELECT g.name FROM client_groups g WHERE g.id = clients.group_id) AS group_name, folder_name, is_deleted, created_at, updated_at, (SELECT concat_ws(' ', k.title, k.name) || COALESCE(', ' || lower(k.relation), '') FROM client_contacts k WHERE k.client_id = clients.id ORDER BY k.is_main DESC, k.id LIMIT 1) AS main_contact, (pan IS NULL) AS no_pan";
/** What the office should still ask for. A firm needs somebody to speak to; a person needs Mr., Mrs. or Ms. */
const MISSING = `(pan IS NULL OR phone IS NULL OR (kind IS NULL AND title IS NULL) OR (kind = 'person' AND title IS NULL) OR (kind IS NOT NULL AND kind <> 'person' AND NOT EXISTS (SELECT 1 FROM client_contacts k WHERE k.client_id = clients.id)))`;

const clientSchema = z.object({
  name: z.string().trim().min(1, "is required").max(150),
  /** Mr., Mrs., Ms. or Dr., for a person. */
  title: z.enum(TITLES).nullish(),
  /** A person, or what kind of firm. Left empty, the PAN says it. */
  kind: z.enum(KINDS).nullish(),
  /** The client's mobile number: 10 digits (a leading +91 or 0 is removed). Stored in the "phone" column. */
  phone: optionalMobile(),
  email: optionalText(150).refine((v) => v === null || /^\S+@\S+\.\S+$/.test(v), "is not valid, for example name@example.com"),
  address: optionalText(300),
  city: optionalText(100),
  pan: optionalText(10).transform((v) => v?.toUpperCase() ?? null),
  gstin: optionalText(15).transform((v) => v?.toUpperCase() ?? null),
  referred_by: optionalText(150),
  /** The firm's file reference for this client, printed on bills as "File No.". */
  file_no: optionalText(50),
  /** The group (e.g. family) this client belongs to, or null for none. Left out: no group. */
  group_id: z.number().int().positive().nullish(),
  /** The owners of a firm and other people to speak to. Left out: as they are. */
  contacts: contactList.optional(),
  /** Looked at: another client with the same PAN, GSTIN or name and mobile is right (a proprietor and the firm). */
  same_ok: z.boolean().default(false),
});

type ClientInput = z.infer<typeof clientSchema>;
/** "Mr." typed before the name goes in its own place. A firm has no Mr. or Mrs. */
function tidy(c: ClientInput): ClientInput {
  const said = readTitle(c.name);
  const kind = c.kind ?? kindOfPan(c.pan) ?? (said.firm ? "firm" : null);
  const title = c.title ?? said.title;
  return { ...c, name: said.name, kind: kind ?? (title ? "person" : null), title: kind && kind !== "person" ? null : title };
}

/** A client is entered once. Says who already has these details, and why the PAN and GSTIN can't both be right. */
async function assertRight(db: Db, c: ClientInput, exceptId: number | null) {
  const others = (await db.query<any>("SELECT id, name, phone, pan, gstin FROM clients WHERE NOT is_deleted AND ($1::int IS NULL OR id <> $1)", [exceptId])).rows;
  // Only what is new is questioned, so a client saved before can still be edited.
  const old = exceptId === null ? null : (await db.query<any>("SELECT name, kind, phone, pan, gstin FROM clients WHERE id = $1", [exceptId])).rows[0];
  const changed = (k: "name" | "phone" | "pan" | "gstin" | "kind") => !old || (old[k] ?? null) !== (c[k] ?? null);
  if (c.pan && changed("pan") && !PAN_SHAPE.test(c.pan)) throw new HttpError(400, "The PAN is not right. It has 5 letters, 4 digits and a letter, like ABCDE1234F.");
  if (c.gstin && changed("gstin")) {
    if (!GSTIN_SHAPE.test(c.gstin)) throw new HttpError(400, "The GSTIN is not right. It has 15 characters: the state's 2 digits, the PAN, a number, Z and a last check character.");
    if (!gstinCheckOk(c.gstin)) throw new HttpError(400, "The GSTIN has a mistake in it: its last character does not fit the others. Compare it with the certificate.");
  }
  const says = changed("pan") || changed("kind") ? panDisagrees(c.kind, c.pan) : null;
  if (says) throw new HttpError(400, `${says}. Correct the PAN, or the kind of client.`);
  if (c.same_ok) return;
  const twin = (c.gstin && changed("gstin") && others.find((o) => o.gstin === c.gstin && (o.what = "GSTIN"))) || (c.pan && changed("pan") && others.find((o) => o.pan?.toUpperCase() === c.pan && (o.what = "PAN")))
    || (c.phone && (changed("name") || changed("phone")) && others.find((o) => o.phone === c.phone && o.name.trim().toLowerCase() === c.name.toLowerCase() && (o.what = "name and mobile number")));
  if (twin) throw new HttpError(409, `${twin.name} already has this ${twin.what}. Use that client, unless this is someone else, such as the proprietor of a firm.`);
  if (c.pan && c.gstin?.length === 15 && (changed("pan") || changed("gstin")) && c.gstin.slice(2, 12) !== c.pan) throw new HttpError(409, `The GSTIN contains the PAN ${c.gstin.slice(2, 12)}, but the PAN here is ${c.pan}. One of them is wrong.`);
}

async function assertGroupExists(db: Db, groupId: number | null | undefined) {
  if (groupId == null) return;
  if (!(await db.query("SELECT 1 FROM client_groups WHERE id = $1", [groupId])).rowCount) throw new HttpError(400, "That group does not exist");
}

/** ?map={"name":2,"phone":-1} says which column is which; ?yes=14,20 the rows to add although the name is there already. */
function readChoice(q: Record<string, unknown>): ImportChoice {
  let map: ImportChoice["map"];
  if (typeof q.map === "string" && q.map) {
    let m: unknown;
    try { m = JSON.parse(q.map); } catch { throw new HttpError(400, "map is not right"); }
    map = z.partialRecord(z.enum(FIELDS as [Field, ...Field[]]), z.number().int().min(-1).max(16_384)).parse(m);
  }
  return { map, yes: typeof q.yes === "string" ? q.yes.split(",").map(Number).filter(Number.isInteger) : [] };
}

export function clientRoutes(db: Db, files: ClientFiles): Router {
  const router = Router();

  // Updates the client's folder on disk, then returns the client as stored (including the folder name).
  const refreshed = async (id: number) => {
    await files.syncClient(id);
    return (await db.query(`SELECT ${COLUMNS} FROM clients WHERE id = $1`, [id])).rows[0];
  };

  router.get("/", async (req, res) => {
    const { page, limit, offset } = parsePaging(req.query);
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const includeDeleted = req.query.include_deleted === "true";
    const groupId = req.query.group_id ? Number(req.query.group_id) : null;
    if (groupId !== null && !Number.isInteger(groupId)) throw new HttpError(400, "group_id must be a number");
    const serviceId = req.query.service_id ? Number(req.query.service_id) : null;
    if (serviceId !== null && !Number.isInteger(serviceId)) throw new HttpError(400, "service_id must be a number");
    const onlyDeleted = req.query.only_deleted === "true";
    const params = [q ? likePattern(q) : null, includeDeleted || onlyDeleted, groupId, serviceId];
    const where =
      "($1::text IS NULL OR name ILIKE $1 OR phone ILIKE $1 OR referred_by ILIKE $1 OR file_no ILIKE $1 OR EXISTS (SELECT 1 FROM client_contacts k WHERE k.client_id = clients.id AND (k.name ILIKE $1 OR k.phone ILIKE $1))) AND ($2::boolean OR NOT is_deleted) AND ($3::int IS NULL OR group_id = $3::int) AND ($4::int IS NULL OR EXISTS (SELECT 1 FROM client_services x WHERE x.client_id = clients.id AND x.service_id = $4::int))";
    const only = `${onlyDeleted ? " AND is_deleted" : ""}${req.query.missing === "true" ? ` AND ${MISSING}` : ""}`;
    const total = await db.query<{ n: number; missing: number }>(`SELECT count(*) AS n, count(*) FILTER (WHERE ${MISSING} AND NOT is_deleted)::int AS missing FROM clients WHERE ${where}${only}`, params);
    const { rows } = await db.query(
      `SELECT ${COLUMNS} FROM clients WHERE ${where}${only} ORDER BY lower(name), id LIMIT $5 OFFSET $6`,
      [...params, limit, offset],
    );
    res.json({ items: rows, total: total.rows[0].n, missing: total.rows[0].missing, page, limit });
  });

  /** Everyone in one sheet, with the same headings the import reads. */
  router.get("/export.xlsx", requireAdmin, async (_req, res) => {
    const rows = (await db.query<any>(`SELECT c.*, (${FORMAL_SQL}) AS formal_title, g.name AS group_name, k.name AS owner, k.title AS owner_title, k.phone AS owner_phone FROM clients c LEFT JOIN client_groups g ON g.id = c.group_id
      LEFT JOIN LATERAL (SELECT name, title, phone FROM client_contacts WHERE client_id = c.id ORDER BY is_main DESC, id LIMIT 1) k ON TRUE WHERE NOT c.is_deleted ORDER BY lower(c.name), c.id`)).rows;
    res.set("Content-Type", XLSX).set("Content-Disposition", 'attachment; filename="Clients.xlsx"').send(await clientsSheet(rows));
  });

  /** Mr., Mrs., Ms. and the kind of client for many at once. What is left out stays as it is. */
  router.put("/titles", async (req, res) => {
    const { items } = z.object({ items: z.array(z.object({ id: z.number().int().positive(), title: z.enum(TITLES).nullable(), kind: z.enum(KINDS).nullable() })).min(1, "Choose at least one client").max(5000) }).parse(req.body);
    const changed = await db.tx(async (q) => {
      const rows = new Map((await q.query<any>("SELECT id, name, pan FROM clients WHERE id = ANY($1::int[]) FOR UPDATE", [items.map((i) => i.id)])).rows.map((c) => [c.id, c]));
      let n = 0;
      for (const i of items) {
        const c = rows.get(i.id);
        if (!c) throw new HttpError(404, "One of the clients was not found");
        const kind = i.kind ?? (i.title ? "person" : null);
        const says = panDisagrees(kind, c.pan);
        if (says) throw new HttpError(400, `${c.name}: ${says}.`);
        n += (await q.query("UPDATE clients SET title = $2, kind = $3, updated_at = now() WHERE id = $1", [i.id, kind && kind !== "person" ? null : i.title, kind])).rowCount;
      }
      return n;
    });
    res.json({ changed, log_detail: `${changed} ${changed === 1 ? "client" : "clients"}` });
  });

  // Clients and opening balances from Excel. The file is the raw request body. Without ?save=true nothing is saved: the
  // answer says what each row would do.
  router.get("/import/sheet.xlsx", async (_req, res) => {
    res.set("Content-Type", XLSX).set("Content-Disposition", 'attachment; filename="Clients to import.xlsx"').send(await importTemplate());
  });
  router.put("/import", express.raw({ type: () => true, limit: "5mb" }), async (req, res) => {
    const file = req.body as unknown;
    if (!Buffer.isBuffer(file) || !file.length) throw new HttpError(400, "Choose the Excel file");
    const choice = readChoice(req.query);
    if (req.query.save !== "true") {
      const plan = await planImport(db, file, choice);
      return void res.json({ ...plan, saved: false });
    }
    const { plan, clientIds } = await runImport(db, file, req.user!.id, choice);
    for (const id of clientIds) await files.syncClient(id);
    res.json({ ...plan, saved: true });
  });

  router.get("/:id", async (req, res) => {
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM clients WHERE id = $1`, [Number(req.params.id)]);
    if (!rows[0]) throw new HttpError(404, "Client not found");
    res.json({ ...rows[0], contacts: (await db.query("SELECT id, name, title, relation, phone, may_be_told, is_main FROM client_contacts WHERE client_id = $1 ORDER BY is_main DESC, id", [rows[0].id])).rows });
  });

  router.post("/", async (req, res) => {
    const c = tidy(clientSchema.parse(req.body));
    await assertGroupExists(db, c.group_id);
    await assertRight(db, c, null);
    const { rows } = await db.tx(async (q) => {
      const r = await q.query<{ id: number }>(
      `INSERT INTO clients (name, phone, email, address, city, pan, gstin, referred_by, file_no, group_id, title, kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING ${COLUMNS}`,
      [c.name, c.phone, c.email, c.address, c.city, seal(c.pan), c.gstin, c.referred_by, c.file_no, c.group_id ?? null, c.title ?? null, c.kind ?? null],
      );
      if (c.contacts) await saveContacts(q, r.rows[0].id, c.contacts);
      return r;
    });
    res.status(201).json(await refreshed(rows[0].id));
  });

  router.put("/:id", async (req, res) => {
    const c = tidy(clientSchema.parse(req.body));
    await assertGroupExists(db, c.group_id);
    await assertRight(db, c, Number(req.params.id));
    const { rows } = await db.tx(async (q) => {
      const r = await q.query<{ id: number }>(
      `UPDATE clients SET name = $2, phone = $3, email = $4, address = $5, city = $6,
              pan = $7, gstin = $8, referred_by = $9, file_no = $10, group_id = $11, title = $12, kind = $13, updated_at = now()
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [Number(req.params.id), c.name, c.phone, c.email, c.address, c.city, seal(c.pan), c.gstin, c.referred_by, c.file_no, c.group_id ?? null, c.title ?? null, c.kind ?? null],
      );
      if (c.contacts && r.rows[0]) await saveContacts(q, r.rows[0].id, c.contacts);
      return r;
    });
    if (!rows[0]) throw new HttpError(404, "Client not found");
    res.json(await refreshed(rows[0].id));
  });

  // Soft delete: the row stays so old bills still point at a real client.
  router.delete("/:id", async (req, res) => {
    const { rowCount, rows } = await db.query<{ name: string }>("UPDATE clients SET is_deleted = TRUE, updated_at = now() WHERE id = $1 RETURNING name", [
      Number(req.params.id),
    ]);
    req.logDetail = rows[0]?.name;
    if (!rowCount) throw new HttpError(404, "Client not found");
    await files.syncClient(Number(req.params.id)); // the folder stays; its details file now says "DELETED"
    res.status(204).end();
  });

  router.post("/:id/restore", async (req, res) => {
    const { rows } = await db.query(
      `UPDATE clients SET is_deleted = FALSE, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [Number(req.params.id)],
    );
    if (!rows[0]) throw new HttpError(404, "Client not found");
    res.json(await refreshed(rows[0].id));
  });

  return router;
}
