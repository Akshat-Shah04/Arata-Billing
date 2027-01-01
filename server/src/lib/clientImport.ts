import ExcelJS from "exceljs";
import type { Db, Queryable } from "../db/index.js";
import { decode, readCsv } from "./bankStatement.js";
import { type Column, FIELDS, FIELD_WORDS, type Field, type Found, findClients, findEmail, findGstin, findMobile, findPan, plain } from "./clientColumns.js";
import { gstinCheckOk, type Kind, readTitle } from "./clientName.js";
import { createBill } from "./createBill.js";
import { HttpError } from "./errors.js";
import { fyStartOf, prettyDateOf, todayISO } from "./fy.js";
import { rupeesText } from "./history.js";
import { seal } from "./vault.js";
import { readAmount, readDate, readSheets } from "./xlsxRead.js";

/**
 * Clients and their opening balances from any list, Excel or CSV. It is read twice: once to show what each row will do, and
 * again when the user presses Import, inside one transaction. A row that is not clear is left out until someone looks at it.
 */
const COLUMNS = [
  ["name", "Name", 34, "Needed. The name to print on the bill. Mr., Mrs. or M/s. before it is read too."],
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
  ["owner", "Owner or contact person", 26, "For a firm: whom to speak to. Several are separated by a comma; the first gets the messages."],
  ["owner_phone", "Mobile of contact person", 20, "10 digits"],
] as const;
/** All clients, in the same columns that are read back. */
export const clientsSheet = (rows: any[]): Promise<Buffer> => {
  const wb = new ExcelJS.Workbook();
  const ws = sheetWithHeadings(wb, COLUMNS.filter(([k]) => k !== "opening" && k !== "as_on"));
  for (const c of rows) ws.addRow([[c.formal_title, c.name].filter(Boolean).join(" "), c.phone, c.email, c.pan, c.gstin, c.file_no, c.group_name, c.address, c.city, c.referred_by, [c.owner_title, c.owner].filter(Boolean).join(" "), c.owner_phone]);
  return wb.xlsx.writeBuffer().then((b) => Buffer.from(b as ArrayBuffer));
};

function sheetWithHeadings(wb: ExcelJS.Workbook, columns: readonly (readonly [string, string, number, string])[]): ExcelJS.Worksheet {
  const ws = wb.addWorksheet("Clients", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.addRow(columns.map((c) => c[1]));
  columns.forEach(([key, , width, note], i) => {
    const col = ws.getColumn(i + 1);
    col.width = width;
    col.numFmt = key === "opening" ? "#,##,##0.00" : key === "as_on" ? "dd/mm/yyyy" : "@";
    const head = ws.getCell(1, i + 1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B2F7F" } };
    if (note) head.note = note;
  });
  return ws;
}

export async function importTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  sheetWithHeadings(wb, COLUMNS);
  const help = wb.addWorksheet("How to fill");
  help.getColumn(1).width = 20;
  help.getColumn(2).width = 80;
  help.addRow(["Column", "What to write"]).font = { bold: true };
  for (const [, label, , note] of COLUMNS) help.addRow([label, note || "If you have it"]);
  help.addRow([]);
  help.addRow(["One client a row, from row 2. Don't change the headings. Nothing is saved until you have seen the list on the screen and pressed Import."]);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

interface Owner { name: string; title: string | null; role: string; phone: string | null }
interface Row {
  name: string; title: string | null; kind: Kind | null; phone: string | null; email: string | null; pan: string | null; gstin: string | null; file_no: string | null;
  group: string | null; address: string | null; city: string | null; referred_by: string | null; owners: Owner[];
}
export type ImportState = "new" | "opening" | "fill" | "same" | "wrong";
export interface ImportRow {
  row: number; name: string; phone: string | null; group: string | null; opening_paise: number; as_on: string | null;
  /** new: added. opening: there already, and the balance is added. fill: there already, and what is missing is added. same: nothing to do. wrong: left out until someone looks at it. */
  state: ImportState; message: string; client_id: number | null;
  /** Another client has the same name: it is added only when ticked. */
  can_tick: boolean; data: Row | null;
}
export interface ImportPlan {
  sheet: string; rows: ImportRow[]; ignored: string[]; counts: Record<ImportState, number>; opening_paise: number;
  /** What was found in which column, so that it can be put right. Nothing is shown of a private column. */
  columns: Column[]; map: Found["map"]; never_read: string[]; fields: typeof FIELD_WORDS;
}
export interface ImportChoice { map?: Partial<Record<Field, number>>; yes?: number[] }

const SAME_NAME = (s: string) => plain(readTitle(s).name);
const alike = (a: string, b: string) => a === b || a.split(" ").some((w) => w.length > 2 && b.split(" ").includes(w));
const NOTHING = /^(na|n a|nil|no|none|applied|not applicable|0|)$/;
const KIND_OF: [RegExp, Kind][] = [[/\bllp\b|limited liability/, "llp"], [/huf|hindu/, "huf"], [/company|pvt|private limited|\bltd\b/, "company"], [/propri/, "proprietorship"], [/partner|^firm$/, "partnership"], [/trust|society/, "trust"], [/individual|person/, "person"]];
const PAN_KIND: Record<string, Kind> = { F: "firm", C: "company", H: "huf", T: "trust", A: "firm", B: "firm", L: "firm", J: "firm", G: "firm" };
/** What a PAN says its holder is. A person's PAN is also a proprietor's, so that one is left open. */
export const kindOfPan = (pan: string | null): Kind | null => (pan?.length === 10 ? (PAN_KIND[pan[3].toUpperCase()] ?? null) : null);

/** Adds the kind to clients saved without one, where the PAN says it. Lists and searches can't read a PAN, which is stored encrypted. */
export async function fillKinds(q: Queryable): Promise<number> {
  let n = 0;
  for (const c of (await q.query<{ id: number; pan: string | null }>("SELECT id, pan FROM clients WHERE kind IS NULL AND pan IS NOT NULL")).rows) {
    const k = kindOfPan(c.pan);
    if (k) { await q.query("UPDATE clients SET kind = $2 WHERE id = $1", [c.id, k]); n++; }
  }
  return n;
}

export async function planImport(q: Queryable, file: Buffer, choice: ImportChoice = {}): Promise<ImportPlan> {
  const isBook = (file[0] === 0x50 && file[1] === 0x4b) || (file[0] === 0xd0 && file[1] === 0xcf);
  // A file with no line breaks or separators in it is not a list: a picture, a PDF, a program.
  if (!isBook && (file.subarray(0, 4).toString("latin1") === "%PDF" || (file.subarray(0, 2000).includes(0) && file[0] !== 0xff && file[0] !== 0xfe))) throw new HttpError(400, "That is not an Excel or CSV file. Save the list as an Excel Workbook (.xlsx) or as CSV and choose it again.");
  const sheets = isBook ? await readSheets(file, 20_001) : [{ name: "", rows: readCsv(decode(file)) }];
  if (sheets[0].rows.length > 20_001) throw new HttpError(400, "The file has more than 20,000 rows. Split it into smaller files.");
  const f = findClients(sheets);
  const map = { ...f.map };
  for (const [k, i] of Object.entries(choice.map ?? {}) as [Field, number][]) {
    if (i < 0) { delete map[k]; continue; }
    const c = f.cols.find((x) => x.i === i);
    if (!c || c.private) throw new HttpError(400, "That column can't be used");
    for (const o of FIELDS) if (map[o] === i) delete map[o];
    map[k] = i;
  }
  const nameless = (map.name ?? map.first ?? map.last) === undefined;
  if (nameless && !f.cols.length) throw new HttpError(400, "The file is empty");
  if (nameless) throw new HttpError(400, "No column with the clients' names was found in this file. Check that the file has the names in a column of their own.");
  const today = todayISO();
  const lastMarch = `${fyStartOf(today)}-03-31`;
  const existing = (await q.query<any>(`SELECT c.id, c.name, c.title, c.kind, c.phone, c.email, c.pan, c.gstin, c.file_no, c.group_id, c.address, c.city, c.referred_by, EXISTS (SELECT 1 FROM client_contacts k WHERE k.client_id = c.id) AS has_contact,
    EXISTS (SELECT 1 FROM bills b WHERE b.client_id = c.id AND b.is_opening AND b.status = 'active') AS has_opening FROM clients c WHERE NOT c.is_deleted ORDER BY c.id`)).rows;
  const savedPan = new Map<string, any>(existing.filter((c) => c.pan).map((c) => [c.pan.toUpperCase(), c]));
  const savedName = new Map<string, any[]>();
  for (const c of existing) { const k = SAME_NAME(c.name); savedName.set(k, [...(savedName.get(k) ?? []), c]); }
  const seenPan = new Map<string, ImportRow>();
  const seenName = new Map<string, ImportRow[]>();
  const rows: ImportRow[] = [];

  for (const { n, cells } of f.data) {
    const at = (k: Field) => (map[k] === undefined ? "" : (cells[map[k]!] ?? ""));
    const full = at("name") || [at("first"), at("middle"), at("last")].filter(Boolean).join(" ");
    const filled = cells.filter(Boolean);
    // The total at the foot of a list is not a client.
    if (/^(grand |sub )?total\b/i.test(full) || (!full && (filled.length < 2 || filled.some((c) => /^(grand |sub )?total\b/i.test(c))) && !findPan(at("pan")) && !findMobile(at("phone")) && !at("phone"))) continue;
    const said = readTitle(full);
    const out: ImportRow = { row: n, name: said.name, phone: at("phone") || null, group: at("group") || null, opening_paise: 0, as_on: null, state: "wrong", message: "", client_id: null, can_tick: false, data: null };
    rows.push(out);
    const wrong: string[] = [];
    const blank: string[] = [];
    const soft = (k: Field, found: string, what: string) => { const v = at(k); if (v && !found && !NOTHING.test(plain(v))) blank.push(`${what} “${v.slice(0, 25)}” is not right, so it is left blank`); return found || null; };
    if (!said.name) wrong.push("The name is missing");
    if (said.name.length > 150) wrong.push("The name is too long");
    const rawOpening = at("opening");
    if (rawOpening && !/^(nil|-|–)$/i.test(rawOpening)) {
      const v = readAmount(rawOpening);
      if (v === null) wrong.push(`“${rawOpening.slice(0, 40)}” is not an amount`);
      else if (v < 0 || /cr\.?$/i.test(rawOpening)) wrong.push("The balance is the client's credit. Leave it blank here and record it under Advances");
      else if (v > 100_000_000_000) wrong.push("The opening balance is too large");
      else out.opening_paise = v;
    }
    if (out.opening_paise > 0) {
      out.as_on = at("as_on") ? readDate(at("as_on")) : lastMarch;
      if (!out.as_on) wrong.push(`“${at("as_on").slice(0, 40)}” is not a date like 31/03/2026`);
      else if (out.as_on > today) wrong.push("The date of the opening balance is in the future");
    }
    const gstin = soft("gstin", gstinOf(at("gstin")), "GSTIN");
    const pan = soft("pan", findPan(at("pan")), "PAN") ?? (gstin ? gstin.slice(2, 12) : null);
    const phone = findMobile(at("phone")) || f.spare.map((i) => findMobile(cells[i] ?? "")).find(Boolean) || "";
    if (!phone) soft("phone", "", "Mobile");
    const word = plain(at("kind"));
    const kind = kindOfPan(pan) && kindOfPan(pan) !== "firm" ? kindOfPan(pan) : (KIND_OF.find(([re]) => re.test(word) && !/non|resident$/.test(word))?.[1] ?? kindOfPan(pan) ?? (said.firm ? "firm" : null));
    const title = readTitle(`${at("title")} x`).title ?? said.title;
    const owners = f.owners.flatMap((o) => {
      const people = (cells[o.i] ?? "").split(/[,;&/\n]| and /i).map((p) => readTitle(p.trim())).filter((p) => p.name.length > 1 && /\p{L}/u.test(p.name) && SAME_NAME(p.name) !== SAME_NAME(said.name));
      return people.map((p, j) => ({ name: p.name.slice(0, 150), title: p.title, role: o.role, phone: (j === 0 && o.phone !== null && findMobile(cells[o.phone] ?? "")) || null }));
    }).slice(0, 20);
    const d: Row = {
      name: said.name, title: kind && kind !== "person" ? null : title, kind: kind ?? (title ? "person" : null), phone: phone || null, email: soft("email", findEmail(at("email")), "Email"), pan, gstin, owners,
      file_no: at("file_no").slice(0, 50) || null, group: at("group").slice(0, 100) || null, address: at("address").slice(0, 300) || null, city: at("city").slice(0, 100) || null, referred_by: at("referred_by").slice(0, 150) || null,
    };
    if (pan && gstin && gstin.slice(2, 12) !== pan) { blank.push(`The GSTIN belongs to the PAN ${gstin.slice(2, 12)}, so it is left blank`); d.gstin = null; }
    out.phone = d.phone;
    if (wrong.length) { out.message = wrong.join(". "); continue; }
    out.data = d;
    const note = blank.length ? `. ${blank.join(". ")}` : "";
    const name = SAME_NAME(d.name);
    const differs = (x: { pan: string | null; file_no: string | null }) => !!(d.pan && x.pan && d.pan !== x.pan.toUpperCase()) || !!(d.file_no && x.file_no && d.file_no.toLowerCase() !== x.file_no.toLowerCase());
    const otherPhone = (x: { phone: string | null }) => !!(d.phone && x.phone && d.phone !== x.phone);

    // The same client twice in the file.
    const before = (d.pan && seenPan.get(d.pan)) || (seenName.get(name) ?? []).find((x) => !differs(x.data!) && !otherPhone(x.data!));
    if (before) {
      if (!alike(SAME_NAME(before.name), name)) { out.message = `Row ${before.row} has the same PAN with another name, ${before.name}`; continue; }
      if (out.opening_paise) { out.message = `The same client is in row ${before.row}`; continue; }
      const b = before.data!;
      for (const k of ["phone", "email", "pan", "gstin", "file_no", "group", "address", "city", "referred_by", "title", "kind"] as const) if (!b[k] && d[k]) (b as any)[k] = d[k];
      if (!b.owners.length) b.owners = d.owners;
      out.state = "same";
      out.message = `The same client as row ${before.row}`;
      continue;
    }
    const remember = () => { if (d.pan) seenPan.set(d.pan, out); seenName.set(name, [...(seenName.get(name) ?? []), out]); };
    const ticked = choice.yes?.includes(n) ?? false;
    const namesake = (seenName.get(name) ?? []).find((x) => !differs(x.data!));
    if (namesake && !ticked) { out.can_tick = true; out.message = `Row ${namesake.row} has the same name with another mobile. Tick it if this is someone else`; continue; }

    // A client who is saved already.
    const byPan = d.pan ? savedPan.get(d.pan) : undefined;
    const named = (savedName.get(name) ?? []).filter((c) => !differs(c));
    const hit = byPan ?? named.find((c) => !otherPhone(c));
    if (byPan && !alike(SAME_NAME(byPan.name), name)) { out.message = `This PAN is already saved for ${byPan.name}`; continue; }
    if (!hit && named.length && !ticked) { out.can_tick = true; out.message = `${named[0].name} is already saved with another mobile, ${named[0].phone}. Tick it if this is someone else`; continue; }
    remember();
    const balance = out.opening_paise ? `opening balance ${rupeesText(out.opening_paise)} as on ${prettyDateOf(out.as_on!)}` : "";
    if (!hit) { out.state = "new"; out.message = (balance ? `New client, ${balance}` : "New client") + note; continue; }
    out.client_id = hit.id;
    if (out.opening_paise && hit.has_opening) { out.message = `${hit.name} already has an opening balance. To change it, cancel the old one on the Bills page first`; continue; }
    if (hit.pan && d.gstin && d.gstin.slice(2, 12) !== hit.pan) d.gstin = null;
    const adds = missing(hit, d);
    const added = adds.length ? `${adds.map((k) => ADD_WORDS[k]).join(", ")} added` : "";
    out.state = out.opening_paise ? "opening" : adds.length ? "fill" : "same";
    out.message = out.state === "same" ? "Already a client, left as it is" : `Already a client, ${[balance && `${balance} added`, added].filter(Boolean).join("; ")}`;
  }
  if (!rows.length) throw new HttpError(400, "There are no clients under the headings");
  const counts = { new: 0, opening: 0, fill: 0, same: 0, wrong: 0 };
  for (const r of rows) counts[r.state]++;
  const taken = new Set([...Object.values(map), ...f.owners.flatMap((o) => [o.i, o.phone]), ...f.spare]);
  return {
    sheet: f.sheet, rows, counts, columns: f.cols, map, fields: FIELD_WORDS, never_read: f.cols.filter((c) => c.private).map((c) => c.title), ignored: f.cols.filter((c) => !c.private && !taken.has(c.i)).map((c) => c.title),
    opening_paise: rows.filter((r) => r.state === "new" || r.state === "opening").reduce((t, r) => t + r.opening_paise, 0),
  };
}
const gstinOf = (v: string) => { const g = findGstin(v); return g && gstinCheckOk(g) ? g : ""; };
const ADD_WORDS = { phone: "Mobile", email: "email", pan: "PAN", gstin: "GSTIN", file_no: "file number", group: "group", address: "address", city: "city", referred_by: "referred by", title: "Mr. or Mrs.", kind: "kind of client", owners: "owners" };
/** What the file knows and the saved client does not. What is saved is never changed. */
function missing(c: any, d: Row): (keyof typeof ADD_WORDS)[] {
  const has = { ...c, group: c.group_id, owners: c.has_contact };
  return (Object.keys(ADD_WORDS) as (keyof typeof ADD_WORDS)[]).filter((k) => !has[k] && (k === "owners" ? d.owners.length : d[k]) && !(k === "title" && c.kind && c.kind !== "person"));
}

/** Saves what the plan shows, except the rows someone still has to look at. Everything or nothing. Returns the clients touched. */
export async function runImport(db: Db, file: Buffer, userId: number, choice: ImportChoice = {}): Promise<{ plan: ImportPlan; clientIds: number[] }> {
  return db.tx(async (q) => {
    // Two imports at the same moment must not both add the same clients.
    await q.query("LOCK TABLE clients IN SHARE ROW EXCLUSIVE MODE");
    const plan = await planImport(q, file, choice);
    if (!(plan.counts.new + plan.counts.opening + plan.counts.fill)) throw new HttpError(400, "There is nothing to add from this file. Nothing was saved.");
    const groups = new Map((await q.query<{ id: number; name: string }>("SELECT id, name FROM client_groups")).rows.map((g) => [g.name.toLowerCase(), g.id]));
    const groupId = async (name: string | null) => {
      if (!name) return null;
      const known = groups.get(name.toLowerCase());
      if (known) return known;
      const id = (await q.query<{ id: number }>("INSERT INTO client_groups (name) VALUES ($1) RETURNING id", [name])).rows[0].id;
      groups.set(name.toLowerCase(), id);
      return id;
    };
    const addOwners = async (id: number, owners: Owner[]) => {
      for (const [n, o] of owners.entries()) await q.query("INSERT INTO client_contacts (client_id, name, title, relation, phone, may_be_told, is_main) VALUES ($1, $2, $3, $4, $5, TRUE, $6)", [id, o.name, o.title, o.role, o.phone, n === 0]);
    };
    const clientIds: number[] = [];
    for (const r of plan.rows) {
      if (r.state === "same" || r.state === "wrong") continue;
      let id = r.client_id;
      const d = r.data!;
      if (id === null) {
        id = (await q.query<{ id: number }>("INSERT INTO clients (name, phone, email, address, city, pan, gstin, referred_by, file_no, group_id, title, kind) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id",
          [d.name, d.phone, d.email, d.address, d.city, seal(d.pan), d.gstin, d.referred_by, d.file_no, await groupId(d.group), d.title, d.kind])).rows[0].id;
        await addOwners(id, d.owners);
      } else {
        const c = (await q.query<any>("SELECT *, EXISTS (SELECT 1 FROM client_contacts k WHERE k.client_id = clients.id) AS has_contact FROM clients WHERE id = $1", [id])).rows[0];
        const adds = missing(c, d);
        for (const k of adds) {
          if (k === "owners") await addOwners(id, d.owners);
          else if (k === "group") await q.query("UPDATE clients SET group_id = $2 WHERE id = $1", [id, await groupId(d.group)]);
          else await q.query(`UPDATE clients SET ${k} = $2, updated_at = now() WHERE id = $1`, [id, k === "pan" ? seal(d.pan) : d[k]]);
        }
      }
      if (r.opening_paise) {
        await createBill(q, { clientId: id, billDate: r.as_on!, fyStart: fyStartOf(r.as_on!), dueDate: r.as_on!, opening: true, userId,
          items: [{ description: `Balance as on ${prettyDateOf(r.as_on!)}`, details: null, quantity: 1, unit_price_paise: r.opening_paise, kind: "reimbursement" }] });
      }
      clientIds.push(id);
    }
    return { plan, clientIds };
  });
}
