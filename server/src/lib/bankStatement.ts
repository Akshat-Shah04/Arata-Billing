import { createHash } from "node:crypto";
import { HttpError } from "./errors.js";
import { readAmount, readDate, readXlsx } from "./xlsxRead.js";

/** Reads a bank statement saved as CSV or .xlsx. The columns are found by their headings, whatever their order. */
export interface StatementLine { key: string; on: string; narration: string; reference: string | null; credit: number; debit: number; balance: number | null }

export function readCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, "");
  // Tab or semicolon separated files are read too: the separator is the one used most in the first lines.
  const head = t.slice(0, 4000);
  const sep = [",", "\t", ";"].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; } else if (c === sep) { row.push(cell.trim()); cell = ""; } else if (c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

const HEAD = {
  date: /^(txn|tran|transaction|value|post|posting|entry)?\.? ?(date|dt)\b/i,
  narration: /narration|description|particular|remark|details/i,
  debit: /withdraw|debit|paid out|^dr\b/i,
  credit: /deposit|credit|paid in|^cr\b/i,
  amount: /^(transaction |txn )?(amount|amt)\b/i,
  type: /^(dr|cr) ?[/|] ?(dr|cr)$|^(transaction |txn )?type$|^debit ?\/ ?credit$/i,
  balance: /balance/i,
  reference: /ref|chq|cheque|utr|instrument/i,
} as const;
type Col = keyof typeof HEAD;

function columns(r: string[]): Partial<Record<Col, number>> | null {
  const c: Partial<Record<Col, number>> = {};
  r.forEach((h, i) => {
    const text = h.replace(/\s+/g, " ").trim();
    if (!text) return;
    // "Debit/Credit" and "Dr/Cr" say which kind the amount is, so they are looked at first.
    for (const k of ["type", "balance", "date", "narration", "reference", "debit", "credit", "amount"] as Col[]) if (c[k] === undefined && HEAD[k].test(text)) { c[k] = i; return; }
  });
  const money = (c.debit !== undefined && c.credit !== undefined) || c.amount !== undefined;
  return c.date !== undefined && c.narration !== undefined && money ? c : null;
}

export async function readStatement(file: Buffer): Promise<{ lines: StatementLine[]; skipped: number }> {
  const rows = file[0] === 0x50 && file[1] === 0x4b || file[0] === 0xd0 && file[1] === 0xcf ? await readXlsx(file, 20_000) : readCsv(decode(file));
  let at = -1, c: Partial<Record<Col, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 60); i++) { const f = columns(rows[i]); if (f) { at = i; c = f; break; } }
  if (at < 0) throw new HttpError(400, "The columns were not recognised. The file needs headings for the date, the description, and the amounts paid in and out. Download the statement from the bank as Excel or CSV, not PDF.");
  const lines: StatementLine[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;
  for (const r of rows.slice(at + 1)) {
    const cell = (k: Col) => (c[k] === undefined ? "" : (r[c[k]!] ?? "").trim());
    const on = readDate(cell("date"));
    if (!on) {
      // A long description that runs on to the next row belongs to the line above it.
      if (lines.length && !cell("date") && cell("narration") && !cell("debit") && !cell("credit") && !cell("amount")) lines[lines.length - 1].narration += ` ${cell("narration")}`;
      continue;
    }
    let credit = 0, debit = 0;
    if (c.debit !== undefined && c.credit !== undefined) {
      credit = Math.abs(readAmount(cell("credit")) ?? 0);
      debit = Math.abs(readAmount(cell("debit")) ?? 0);
    } else {
      const a = readAmount(cell("amount")) ?? 0;
      const out = a < 0 || /^(d|dr|debit|withdrawal)\b/i.test(cell("type")) || /dr\.?$/i.test(cell("amount"));
      if (out) debit = Math.abs(a); else credit = Math.abs(a);
    }
    if ((credit > 0) === (debit > 0)) { skipped++; continue; }
    const balance = c.balance === undefined ? null : readAmount(cell("balance"));
    lines.push({ key: "", on, narration: cell("narration"), reference: cell("reference") || null, credit, debit, balance });
  }
  for (const l of lines) {
    l.narration = l.narration.replace(/\s+/g, " ").slice(0, 500) || "(no description)";
    if (l.reference && /^[0\-]+$/.test(l.reference)) l.reference = null;
    // Two equal lines on one day (two payments of the same amount) are told apart by their order.
    const base = [l.on, l.narration.toLowerCase(), l.credit, l.debit, l.balance ?? ""].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    l.key = createHash("sha256").update(`${base}|${n}`).digest("hex");
  }
  if (!lines.length) throw new HttpError(400, "No payments were found under the headings");
  return { lines, skipped };
}
export function decode(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString("utf16le");
  if (b.includes(0)) throw new HttpError(400, "That file can't be read. Download the statement from the bank as Excel (.xlsx) or CSV.");
  if (/^\s*<(html|!doctype|table)/i.test(b.toString("latin1", 0, 200))) throw new HttpError(400, "That is a web page saved with an Excel name. Open it in Excel, choose Save As, and pick “Excel Workbook (*.xlsx)”.");
  const s = b.toString("utf8");
  return s.includes("\uFFFD") ? b.toString("latin1") : s;
}
