import ExcelJS from "exceljs";
import { z } from "zod";
import type { Db, Queryable } from "../db/index.js";
import { createBill } from "./createBill.js";
import { HttpError } from "./errors.js";
import { fyStartOf, prettyDateOf, todayISO } from "./fy.js";
import { rupeesText } from "./history.js";
import { seal } from "./vault.js";
import { readAmount, readDate, readXlsx } from "./xlsxRead.js";

/**
 * Clients and their opening balances from an Excel sheet. The sheet is read twice: once to show what each row will do,
 * and again when the user presses Import, inside one transaction. Nothing is saved while a row still has a mistake.
 */
const COLUMNS = [
  ["name", "Name", 34, "Needed. The name to print on the bill."],
  ["phone", "Mobile", 15, "10 digits"],
  ["email", "Email", 28, ""],
  ["pan", "PAN", 14, ""],
  ["gstin", "GSTIN", 19, ""],
  ["file_no", "File No.", 14, "Your own file number"],
  ["group", "Group", 20, "Family or business group. A new one is added by itself."],
  ["address", "Address", 40, ""],
  ["city", "City", 16, ""],
  ["referred_by", "Referred by", 18, ""],
  ["opening", "Opening balance", 18, "What the client still owes you, in rupees. Leave blank if nothing."],
  ["as_on", "As on date", 14, "DD/MM/YYYY. Blank means the 31st of March just gone."],
] as const;
type Key = (typeof COLUMNS)[number][0];
const HEADINGS: Record<Key, RegExp> = {
  name: /^(client )?name( of client)?$|^client$|^party( name)?$|^particulars$/, phone: /^(mobile|phone|contact)( ?(no|number))?$/, email: /^e ?mail( id)?$/, pan: /^pan( ?(no|number))?$/, gstin: /^gst(in)?( ?(no|number))?$/,
  file_no: /^file( ?(no|number))?$/, group: /^(group|family)( name)?$/, address: /^address$/, city: /^city$/, referred_by: /^referred( by)?$|^reference$/,
  opening: /^(opening|closing|outstanding)( balance)?$|^balance( due)?$|^dues?$/, as_on: /^as on( date)?$|^date$/,
};

export async function importTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Clients", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.addRow(COLUMNS.map((c) => c[1]));
  COLUMNS.forEach(([key, , width, note], i) => {
    const col = ws.getColumn(i + 1);
    col.width = width;
    col.numFmt = key === "opening" ? "#,##,##0.00" : key === "as_on" ? "dd/mm/yyyy" : "@";
    const head = ws.getCell(1, i + 1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B2F7F" } };
    if (note) head.note = note;
  });
  const help = wb.addWorksheet("How to fill");
  help.getColumn(1).width = 20;
  help.getColumn(2).width = 80;
  help.addRow(["Column", "What to write"]).font = { bold: true };
  for (const [, label, , note] of COLUMNS) help.addRow([label, note || "If you have it"]);
  help.addRow([]);
  help.addRow(["One client a row, from row 2. Don't change the headings. Nothing is saved until you have seen the list on the screen and pressed Import."]);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

const optional = (max: number, what: string) => z.string().max(max, `${what} is too long (at most ${max} letters)`).transform((v) => v || null);
const rowSchema = z.object({
  name: z.string().min(1, "The name is missing").max(150, "The name is too long"),
  phone: z.string().transform((v) => v.replace(/[\s\-()]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, "")).refine((v) => !v || /^\d{10}$/.test(v), "The mobile number needs 10 digits").transform((v) => v || null),
  email: optional(150, "The email").refine((v) => !v || /^\S+@\S+\.\S+$/.test(v), "The email address is not valid"),
  pan: z.string().transform((v) => v.toUpperCase().replace(/\s/g, "")).refine((v) => !v || /^[A-Z]{5}\d{4}[A-Z]$/.test(v), "The PAN is not valid (it looks like ABCDE1234F)").transform((v) => v || null),
  gstin: z.string().transform((v) => v.toUpperCase().replace(/\s/g, "")).refine((v) => !v || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]{3}$/.test(v), "The GSTIN is not valid (15 characters)").transform((v) => v || null),
  file_no: optional(50, "The file number"), group: optional(100, "The group"), address: optional(300, "The address"), city: optional(100, "The city"), referred_by: optional(150, "Referred by"),
});
type Row = z.infer<typeof rowSchema>;
export interface ImportRow {
  row: number; name: string; phone: string | null; group: string | null; opening_paise: number; as_on: string | null;
  /** new: added. opening: the client is there already and only the balance is added. same: nothing to do. wrong: must be corrected. */
  state: "new" | "opening" | "same" | "wrong"; message: string; client_id: number | null; data: Row | null;
}
export interface ImportPlan { rows: ImportRow[]; ignored: string[]; counts: Record<ImportRow["state"], number>; opening_paise: number }

export async function planImport(q: Queryable, file: Buffer): Promise<ImportPlan> {
  const cells = await readXlsx(file, 5001);
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // The heading row is the first one with a name column in it; anything above is the firm's own title.
  const at = cells.slice(0, 15).findIndex((r) => r.some((c) => HEADINGS.name.test(clean(c))));
  if (at < 0) throw new HttpError(400, "No “Name” heading was found in the first sheet. Use the sheet from “Get the Excel sheet”.");
  const where = new Map<Key, number>();
  const ignored: string[] = [];
  cells[at].forEach((h, i) => {
    const key = (Object.keys(HEADINGS) as Key[]).find((k) => HEADINGS[k].test(clean(h)) && !where.has(k));
    if (key) where.set(key, i);
    else if (h) ignored.push(h);
  });
  const today = todayISO();
  const lastMarch = `${fyStartOf(today)}-03-31`;
  const existing = (await q.query<any>("SELECT c.id, c.name, c.phone, c.pan, c.file_no, EXISTS (SELECT 1 FROM bills b WHERE b.client_id = c.id AND b.is_opening AND b.status = 'active') AS has_opening FROM clients c WHERE NOT c.is_deleted ORDER BY c.id")).rows;
  const seen = new Map<string, number>();
  const rows: ImportRow[] = [];
  cells.slice(at + 1).forEach((r, i) => {
    if (!r.some((c) => c)) return;
    const n = at + i + 2;
    const raw = Object.fromEntries((Object.keys(HEADINGS) as Key[]).map((k) => [k, (r[where.get(k) ?? -1] ?? "").trim()])) as Record<Key, string>;
    // The total at the foot of a sheet is not a client.
    if (/^(grand )?total$/i.test(raw.name)) return;
    const out: ImportRow = { row: n, name: raw.name, phone: raw.phone || null, group: raw.group || null, opening_paise: 0, as_on: null, state: "wrong", message: "", client_id: null, data: null };
    rows.push(out);
    const p = rowSchema.safeParse(raw);
    const wrong: string[] = p.success ? [] : [...new Set(p.error.issues.map((x) => x.message))];
    if (raw.opening && !/^(nil|-|–)$/i.test(raw.opening)) {
      const v = readAmount(raw.opening);
      if (v === null) wrong.push(`“${raw.opening}” is not an amount`);
      else if (v < 0 || /cr\.?$/i.test(raw.opening)) wrong.push("The balance is the client's credit. Leave it blank here and record it under Advances");
      else if (v > 100_000_000_000) wrong.push("The opening balance is too large");
      else out.opening_paise = v;
    }
    if (out.opening_paise > 0) {
      out.as_on = raw.as_on ? readDate(raw.as_on) : lastMarch;
      if (!out.as_on) wrong.push(`“${raw.as_on}” is not a date like 31/03/2026`);
      else if (out.as_on > today) wrong.push("The date of the opening balance is in the future");
    }
    if (wrong.length || !p.success) { out.message = wrong.join(". "); return; }
    const d = (out.data = p.data);
    out.phone = d.phone;
    // The same person: the same PAN, or the same name unless both have a PAN or file number and they differ.
    const key = (x: { name: string; pan: string | null; file_no: string | null }) => [x.name.toLowerCase().replace(/\s+/g, " ").trim(), x.pan ?? "", (x.file_no ?? "").toLowerCase()];
    const [name, pan, file] = key(d);
    const same = existing.find((c) => {
      const [n2, p2, f2] = key(c);
      return (pan && p2 && pan === p2.toUpperCase()) || (n2 === name && !(pan && p2 && pan !== p2) && !(file && f2 && file !== f2));
    });
    const id = same ? `c${same.id}` : `${name}|${pan}|${file}`;
    if (seen.has(id)) { out.message = `The same client is in row ${seen.get(id)}`; return; }
    seen.set(id, n);
    const balance = out.opening_paise ? `opening balance ${rupeesText(out.opening_paise)} as on ${prettyDateOf(out.as_on!)}` : "";
    if (!same) { out.state = "new"; out.message = balance ? `New client, ${balance}` : "New client"; return; }
    out.client_id = same.id;
    if (out.opening_paise && same.has_opening) { out.message = `${same.name} already has an opening balance. To change it, cancel the old one on the Bills page first`; return; }
    out.state = out.opening_paise ? "opening" : "same";
    out.message = out.opening_paise ? `Already a client, ${balance} added` : "Already a client, left as it is";
  });
  if (!rows.length) throw new HttpError(400, "There are no clients under the headings");
  const counts = { new: 0, opening: 0, same: 0, wrong: 0 };
  for (const r of rows) counts[r.state]++;
  return { rows, ignored, counts, opening_paise: rows.filter((r) => r.state === "new" || r.state === "opening").reduce((t, r) => t + r.opening_paise, 0) };
}

/** Saves what the plan shows. Everything or nothing. Returns the clients touched. */
export async function runImport(db: Db, file: Buffer, userId: number): Promise<{ plan: ImportPlan; clientIds: number[] }> {
  return db.tx(async (q) => {
    // Two imports at the same moment must not both add the same clients.
    await q.query("LOCK TABLE clients IN SHARE ROW EXCLUSIVE MODE");
    const plan = await planImport(q, file);
    if (plan.counts.wrong) throw new HttpError(400, `${plan.counts.wrong} ${plan.counts.wrong === 1 ? "row needs" : "rows need"} correcting first. Nothing was saved.`);
    const groups = new Map((await q.query<{ id: number; name: string }>("SELECT id, name FROM client_groups")).rows.map((g) => [g.name.toLowerCase(), g.id]));
    const clientIds: number[] = [];
    for (const r of plan.rows) {
      let id = r.client_id;
      const d = r.data!;
      if (r.state === "new") {
        let group: number | null = null;
        if (d.group) {
          group = groups.get(d.group.toLowerCase()) ?? null;
          if (group === null) {
            group = (await q.query<{ id: number }>("INSERT INTO client_groups (name) VALUES ($1) RETURNING id", [d.group])).rows[0].id;
            groups.set(d.group.toLowerCase(), group);
          }
        }
        id = (await q.query<{ id: number }>("INSERT INTO clients (name, phone, email, address, city, pan, gstin, referred_by, file_no, group_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
          [d.name, d.phone, d.email, d.address, d.city, seal(d.pan), d.gstin, d.referred_by, d.file_no, group])).rows[0].id;
      }
      if (r.state === "same" || id === null) continue;
      if (r.opening_paise) {
        await createBill(q, { clientId: id, billDate: r.as_on!, fyStart: fyStartOf(r.as_on!), dueDate: r.as_on!, opening: true, userId,
          items: [{ description: `Balance as on ${prettyDateOf(r.as_on!)}`, details: null, quantity: 1, unit_price_paise: r.opening_paise, kind: "reimbursement" }] });
      }
      clientIds.push(id);
    }
    return { plan, clientIds };
  });
}
