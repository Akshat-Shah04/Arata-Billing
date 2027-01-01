import crypto from "node:crypto";
import PDFDocument from "pdfkit";
import { config } from "../config.js";
import type { Queryable } from "../db/index.js";
import type { Settings } from "../routes/settings.js";
import { HttpError } from "./errors.js";

/**
 * The signature printed on bills, credit notes, receipts, statements and payslips.
 *
 * The image is kept encrypted, is never sent to a list or a folder copy, and is only drawn into a PDF. Each signed bill,
 * credit note and receipt carries a check code worked out from its number, name, date and amount with a secret of this firm. Someone who pastes the
 * signature on another paper, or changes an amount, cannot make the right code; typing the code in the software shows it.
 */
export const SIGNED_KINDS = ["bill", "credit_note", "receipt", "statement", "payslip"] as const;
export type SignedKind = (typeof SIGNED_KINDS)[number];
export interface SignedDoc { kind: SignedKind; no: string; name: string; on: string; paise: number }
/** The code is only on papers that can be looked up by their number: bills, credit notes and receipts. */
export interface Signature { data: Buffer; code: string | null }
type CodedKind = Exclude<SignedKind, "statement" | "payslip">;
const CODED: readonly SignedKind[] = ["bill", "credit_note", "receipt"];

const imageKey = () => Buffer.from(crypto.hkdfSync("sha256", config.jwtSecret, "signature", "arata-signature-image-v1", 32));
const setSetting = (q: Queryable, key: string, value: string) => q.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);
const getSetting = async (q: Queryable, key: string) => (await q.query<{ value: string }>("SELECT value FROM settings WHERE key = $1", [key])).rows[0]?.value ?? null;

export async function saveSignature(q: Queryable, image: Buffer): Promise<void> {
  try {
    // The same reader that draws it later: a picture it can't draw is refused now.
    (new PDFDocument({ autoFirstPage: false }) as any).openImage(image);
  } catch {
    throw new HttpError(400, "That picture could not be read. Save it again as a PNG or JPEG and try once more.");
  }
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", imageKey(), nonce);
  const body = Buffer.concat([c.update(image), c.final()]);
  await q.query("INSERT INTO org_signature (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()", [Buffer.concat([nonce, c.getAuthTag(), body])]);
}
export async function loadSignature(q: Queryable): Promise<Buffer | null> {
  const r = (await q.query<{ data: Uint8Array }>("SELECT data FROM org_signature WHERE id = 1")).rows[0];
  if (!r) return null;
  const b = Buffer.from(r.data);
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", imageKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]);
  } catch {
    return null; // a backup restored on another PC: the signature has to be uploaded there again
  }
}

export async function signedKinds(q: Queryable): Promise<SignedKind[]> {
  const v = await getSetting(q, "signature_on");
  return v === null ? [...SIGNED_KINDS] : SIGNED_KINDS.filter((k) => v.split(",").includes(k));
}
export const setSignedKinds = (q: Queryable, kinds: SignedKind[]) => setSetting(q, "signature_on", kinds.join(","));

async function secret(q: Queryable): Promise<string> {
  // Kept with the data, so that codes on papers already sent can still be checked after moving to another PC.
  await q.query("INSERT INTO settings (key, value) VALUES ('document_secret', $1) ON CONFLICT (key) DO NOTHING", [crypto.randomBytes(32).toString("hex")]);
  return (await getSetting(q, "document_secret"))!;
}
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0 or 1, which are easily misread
export async function checkCode(q: Queryable, d: SignedDoc): Promise<string> {
  const h = crypto.createHmac("sha256", await secret(q)).update(JSON.stringify([d.kind, d.no, d.name, d.on, d.paise])).digest();
  const s = Array.from({ length: 10 }, (_x, i) => ALPHABET[h[i] % 32]).join("");
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** The firm's settings, with the signature when this kind of document is to carry it. Pass null for one that must stay unsigned. */
export async function signed(q: Queryable, org: Settings, doc: SignedDoc | null): Promise<Settings> {
  if (!doc) return org;
  const data = await loadSignature(q);
  if (!data || !(await signedKinds(q)).includes(doc.kind)) return org;
  return { ...org, signature: { data, code: CODED.includes(doc.kind) ? await checkCode(q, doc) : null } };
}

/** The document with this number as it stands now, for checking a code. */
async function find(q: Queryable, kind: CodedKind, no: string): Promise<{ doc: SignedDoc; gone: string | null } | null> {
  const SQL: Record<CodedKind, string> = {
    bill: "SELECT b.bill_no AS no, c.name, b.bill_date::text AS on, b.total_paise AS paise, CASE WHEN b.status = 'cancelled' THEN 'cancelled' END AS gone FROM bills b JOIN clients c ON c.id = b.client_id WHERE lower(b.bill_no) = lower($1)",
    credit_note: "SELECT n.cn_no AS no, c.name, n.cn_date::text AS on, n.total_paise AS paise, NULL AS gone FROM credit_notes n JOIN bills b ON b.id = n.bill_id JOIN clients c ON c.id = b.client_id WHERE lower(n.cn_no) = lower($1)",
    receipt: "SELECT p.receipt_no AS no, c.name, p.paid_on::text AS on, p.amount_paise AS paise, CASE WHEN p.voided_at IS NOT NULL THEN 'voided' END AS gone FROM payments p JOIN bills b ON b.id = p.bill_id JOIN clients c ON c.id = b.client_id WHERE lower(p.receipt_no) = lower($1)",
  };
  const r = (await q.query<any>(SQL[kind], [no.trim()])).rows[0];
  return r ? { doc: { kind, no: r.no, name: r.name, on: r.on, paise: r.paise }, gone: r.gone } : null;
}

export async function checkDocument(q: Queryable, no: string, code: string) {
  const given = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const kind of ["bill", "credit_note", "receipt"] as const) {
    const f = await find(q, kind, no);
    if (!f) continue;
    const right = (await checkCode(q, f.doc)).replace("-", "");
    const genuine = given.length === right.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(right));
    return { found: true, genuine, ...(genuine ? { ...f.doc, gone: f.gone } : {}) };
  }
  return { found: false, genuine: false };
}
