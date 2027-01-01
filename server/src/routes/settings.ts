import { GSTIN_SHAPE, gstinCheckOk } from "../lib/clientName.js";
import fs from "node:fs";
import path from "node:path";
import express, { Router } from "express";
import { z } from "zod";
import { DOCUMENT_STYLES, config, type DocumentStyle } from "../config.js";
import type { Db, Queryable } from "../db/index.js";
import type { ClientFiles } from "../lib/clientFiles.js";
import { HttpError } from "../lib/errors.js";
import { optionalMobile } from "../lib/mobile.js";
import { optionalText } from "../lib/paging.js";
import { readShapes, type Picture } from "../lib/picture.js";
import type { Signature } from "../lib/signature.js";
import { SEALED_SETTINGS, seal } from "../lib/vault.js";
import { requireAdmin } from "../middleware/auth.js";

export interface Settings {
  org_name: string;
  /** Printed under the firm name on bills, e.g. "Tax Consultants". */
  org_tagline: string;
  org_address: string;
  /** The firm's 10-digit mobile number, printed in the bill's header. */
  org_mobile: string;
  /** A second mobile number and an email address, printed by the letterhead style. */
  org_mobile2: string;
  org_email: string;
  /** Printed after the firm name at the foot of the letterhead style, e.g. "LLPIN: AAA-0000 | Registered with limited liability". */
  org_registration: string;
  org_gstin: string;
  /** The firm's state with its GST state code, e.g. "GUJARAT(24)", printed at the foot of the bill. */
  org_state: string;
  /** Printed under "For, <firm name>" where the bill is signed. */
  signatory_name: string;
  /** City whose courts have jurisdiction: "Subject to Ahmedabad jurisdiction" at the foot of the bill. */
  jurisdiction: string;
  // Where clients should pay. Printed on every bill.
  bank_account_holder: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
  bank_branch: string;
  upi_id: string;
  payment_instructions: string;
  /** The service code printed on a bill with GST. */
  sac_code: string;
  gst_enabled: boolean;
  gst_rate_percent: number;
  /** Days from the bill date to the default due date. */
  payment_terms_days: number;
  /** Prefixed to 10-digit phone numbers when opening WhatsApp (91 = India). */
  default_country_code: string;
  /** How bills, receipts and statements look. */
  document_style: DocumentStyle;
  /** Only while a signed PDF is being drawn (lib/signature.ts). */
  signature?: Signature;
}

const TEXT_KEYS = [
  "org_name",
  "org_tagline",
  "org_address",
  "org_mobile",
  "org_mobile2",
  "org_email",
  "org_registration",
  "org_gstin",
  "org_state",
  "signatory_name",
  "jurisdiction",
  "bank_account_holder",
  "bank_name",
  "bank_account_number",
  "bank_ifsc",
  "bank_branch",
  "upi_id",
  "payment_instructions",
  "sac_code",
] as const;

const KEPT_WHEN_LEFT_OUT = new Set<string>(["org_tagline", "org_mobile", "org_mobile2", "org_email", "org_registration", "org_state", "signatory_name", "jurisdiction", "sac_code"]);

export async function loadSettings(q: Queryable): Promise<Settings> {
  const { rows } = await q.query<{ key: string; value: string }>("SELECT key, value FROM settings");
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const text = Object.fromEntries(TEXT_KEYS.map((k) => [k, m[k] ?? ""])) as Record<(typeof TEXT_KEYS)[number], string>;
  return {
    ...text,
    sac_code: m.sac_code ?? "9982", // legal and accounting services
    gst_enabled: m.gst_enabled === "true",
    gst_rate_percent: Number(m.gst_rate_percent ?? 18),
    payment_terms_days: Number(m.payment_terms_days ?? 15),
    default_country_code: m.default_country_code || "91",
    document_style: DOCUMENT_STYLES.find((d) => d === m.document_style) ?? config.app.documentStyle,
  };
}

export interface Logo extends Picture {
  contentType: string;
  updatedAt: Date;
  mark?: Picture | null;
  /** Came with this edition's installer, not uploaded in Settings. */
  builtIn?: boolean;
}

/** "logo" is the full logo printed on documents; "mark" is the small square symbol. */
const IMAGE_TABLES = { logo: "org_logo", mark: "org_mark" } as const;
type ImageKind = keyof typeof IMAGE_TABLES;

export async function loadImage(q: Queryable, kind: ImageKind): Promise<Logo | null> {
  const { rows } = await q.query<{ content_type: string; data: Uint8Array; updated_at: Date | string }>(
    `SELECT content_type, data, updated_at FROM ${IMAGE_TABLES[kind]} WHERE id = 1`,
  );
  const r = rows[0];
  return r ? { contentType: r.content_type, data: Buffer.from(r.data), updatedAt: new Date(r.updated_at) } : builtInImage(kind);
}

/** The image that came with this edition, or null. A missing or damaged file only means that there is none. */
function builtInImage(kind: ImageKind): Logo | null {
  if (!config.brandDir) return null;
  try {
    // Shapes, not pixels: sharp at every size.
    const file = path.join(config.brandDir, `${kind}.svg`);
    const data = fs.readFileSync(file);
    const shapes = readShapes(data.toString("utf8"));
    return shapes ? { contentType: "image/svg+xml", data, shapes, updatedAt: fs.statSync(file).mtime, builtIn: true } : null;
  } catch {
    return null;
  }
}

/** The logo for printing, with the mark for the letterhead style's watermark. */
export async function loadLogo(q: Queryable): Promise<Logo | null> {
  const [logo, mark] = await Promise.all([loadImage(q, "logo"), loadImage(q, "mark")]);
  return logo ? { ...logo, mark } : null;
}

/** Works out the image type from the file's first bytes (never trust the label the browser sent). */
export function sniffImageType(b: Buffer): "image/png" | "image/jpeg" | null {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null; // notably SVG is refused: it can contain scripts
}

const MAX_LOGO_BYTES = 1024 * 1024;

const updateSchema = z.object({
  org_name: optionalText(150),
  org_tagline: optionalText(150),
  org_address: optionalText(300),
  org_mobile: optionalMobile(),
  org_mobile2: optionalMobile(),
  org_email: optionalText(150).refine((v) => v === null || /^\S+@\S+\.\S+$/.test(v), "is not valid, for example office@yourfirm.in"),
  org_registration: optionalText(200),
  org_gstin: optionalText(15).transform((v) => v?.toUpperCase() ?? null)
    .refine((v) => v === null || GSTIN_SHAPE.test(v), "must have 15 characters, like 24ABCDE1234F1Z5").refine((v) => v === null || !GSTIN_SHAPE.test(v) || gstinCheckOk(v), "has one wrong character: the last one does not fit the others"),
  org_state: optionalText(60).transform((v) => v?.toUpperCase() ?? null),
  signatory_name: optionalText(100),
  jurisdiction: optionalText(100),
  bank_account_holder: optionalText(150),
  bank_name: optionalText(150),
  bank_account_number: optionalText(30),
  bank_ifsc: optionalText(15).transform((v) => v?.toUpperCase() ?? null),
  bank_branch: optionalText(150),
  upi_id: optionalText(100),
  payment_instructions: optionalText(500),
  sac_code: optionalText(8).refine((v) => v === null || /^\d{4}(\d{2}){0,2}$/.test(v), "has 4, 6 or 8 digits, like 9982"),
  gst_enabled: z.boolean(),
  gst_rate_percent: z.number().min(0).max(100),
  // Optional: when left out, the current value is kept.
  payment_terms_days: z.number().int().min(0).max(365).optional(),
  default_country_code: z.string().trim().regex(/^\d{1,4}$/, "Country code must be digits only, for example 91").optional(),
  document_style: z.enum(DOCUMENT_STYLES).optional(),
});

async function withLogoInfo(db: Db) {
  const [settings, logo, mark] = await Promise.all([loadSettings(db), loadImage(db, "logo"), loadImage(db, "mark")]);
  // logo_version changes whenever the logo does, so browsers never show an old one.
  return {
    ...settings,
    has_logo: logo !== null, logo_built_in: logo?.builtIn ?? false, logo_version: logo ? logo.updatedAt.getTime() : 0,
    has_mark: mark !== null, mark_version: mark ? mark.updatedAt.getTime() : 0,
  };
}

export function settingsRoutes(db: Db, files: ClientFiles): Router {
  const router = Router();

  // Every logged-in user can read (the bill form needs the GST rate, bills need the firm and bank details)...
  router.get("/", async (_req, res) => {
    res.json(await withLogoInfo(db));
  });

  // ...but only an admin can change anything.
  router.put("/", requireAdmin, async (req, res) => {
    const s = updateSchema.parse(req.body);
    // Only a registered firm may collect GST (section 32 of the CGST Act).
    if (s.gst_enabled && !s.org_gstin) throw new HttpError(400, "GST can be charged only by a firm registered under GST. Enter the firm's GSTIN first");
    const values: Record<string, string> = {
      // A field left out is cleared, except the fields added in v0.2.1: those are kept, because a screen from an
      // older version (still open in someone's browser) does not send them and must not wipe them.
      ...Object.fromEntries(
        TEXT_KEYS.filter((k) => !KEPT_WHEN_LEFT_OUT.has(k) || Object.hasOwn(req.body ?? {}, k)).map((k) => [k, s[k] ?? ""]),
      ),
      gst_enabled: String(s.gst_enabled),
      gst_rate_percent: String(s.gst_rate_percent),
      ...(s.payment_terms_days !== undefined ? { payment_terms_days: String(s.payment_terms_days) } : {}),
      ...(s.default_country_code !== undefined ? { default_country_code: s.default_country_code } : {}),
      ...(s.document_style !== undefined ? { document_style: s.document_style } : {}),
    };
    await db.tx(async (q) => {
      for (const [key, value] of Object.entries(values)) {
        await q.query(
          "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
          [key, SEALED_SETTINGS.has(key) ? seal(value) : value],
        );
      }
    });
    void files.syncAll(); // bill copies in the client folders show the firm and bank details
    res.json(await withLogoInfo(db));
  });

  router.get("/logo", async (_req, res) => {
    const logo = await loadImage(db, "logo");
    if (!logo) throw new HttpError(404, "No logo has been uploaded");
    res.set("Content-Type", logo.contentType).set("Cache-Control", "private, max-age=0, must-revalidate").send(logo.data);
  });

  for (const kind of ["logo", "mark"] as const) {
    // The image is sent as the raw request body (Content-Type image/png or image/jpeg), up to 1 MB.
    router.put(`/${kind}`, requireAdmin, express.raw({ type: ["image/png", "image/jpeg"], limit: MAX_LOGO_BYTES }), async (req, res) => {
      const body = req.body as unknown;
      if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(415, `Send the ${kind} as a PNG or JPEG image`);
      const type = sniffImageType(body);
      if (!type) throw new HttpError(400, "That file is not a valid PNG or JPEG image");
      await db.query(
        `INSERT INTO ${IMAGE_TABLES[kind]} (id, content_type, data) VALUES (1, $1, $2)
         ON CONFLICT (id) DO UPDATE SET content_type = EXCLUDED.content_type, data = EXCLUDED.data, updated_at = now()`,
        [type, body],
      );
      void files.syncAll();
      res.json(await withLogoInfo(db));
    });

    router.delete(`/${kind}`, requireAdmin, async (_req, res) => {
      await db.query(`DELETE FROM ${IMAGE_TABLES[kind]} WHERE id = 1`);
      void files.syncAll();
      res.json(await withLogoInfo(db));
    });
  }

  return router;
}
