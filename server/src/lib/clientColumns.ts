/**
 * Finds the clients in any list. The file's name, its headings and the order of its columns do not matter: each column is
 * judged by its heading and by what is written under it. Columns with Aadhaar numbers, passwords or bank details are never read.
 */
const txt = (v: unknown) => String(v ?? "").replace(/[\u00a0\s]+/g, " ").trim();
export const plain = (s: string) => txt(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const findPan = (v: string): string => {
  const u = v.toUpperCase().replace(/[\s.\-]/g, "");
  return /^[A-Z]{5}\d{4}[A-Z]$/.test(u) ? u : (/(?:^|[^A-Z0-9])([A-Z]{5}\d{4}[A-Z])(?:$|[^A-Z0-9])/.exec(v.toUpperCase())?.[1] ?? "");
};
export const findGstin = (v: string): string => /\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[A-Z\d]/.exec(v.toUpperCase().replace(/[\s\-]/g, ""))?.[0] ?? "";
export const findEmail = (v: string): string => /[^\s,;:<>]+@[^\s,;:<>]+\.[a-z]{2,}/i.exec(v)?.[0].toLowerCase() ?? "";
export const findMobile = (v: string): string => {
  for (const part of v.split(/[/,;|&]| or /i)) {
    const d = part.replace(/\.0+$/, "").replace(/\D/g, "").replace(/^(?:0091|91|0)(?=\d{10}$)/, "");
    if (/^[6-9]\d{9}$/.test(d)) return d;
  }
  return "";
};

const PRIVATE = /aadha|adhar|\buid\b|passw|\bpwd\b|\bpass\b|\bpin\b(?! ?code)|user ?(id|name)|login|\bbank\b|account (no|num)|\ba ?c (no|num)|ifsc|\bdsc\b|\botp\b|secret|token/;
const OTHER = /father|mother|husband|wife|spouse|guardian|nominee|\bcare of\b|\b[cswd] o\b|dob|birth|incorporation|\btan\b|\bcin\b|ward|circle|jurisdiction|country|state$|district|created|modified|remark|fees?|amount|year|date|^sr|^sl|^s ?no|serial|designation|occupation|gender|\bsex\b/;
const OWNER = "(?:proprietor|propritor|prop|partner|owner|director|karta|trustee|contact person|authori[sz]ed person|authori[sz]ed signatory|representative|contact name)";

/** What a column can be, with how sure its heading makes us (10: certain). */
const HEAD = {
  pan: [[/\bpan\b|permanent a/, 10]],
  gstin: [[/\bgst(in)?\b/, 10]],
  phone: [[/mob|cell|whats ?app/, 10], [/^(phone|contact|tel|ph)( ?(no|num|number|1))*$/, 8], [/phone|contact no|contact num/, 6]],
  email: [[/e ?mail|mail id/, 10]],
  title: [[/^(title|salutation|prefix|mr mrs.*)$/, 10]],
  kind: [[/^(status|constitution|type|category|entity)$|^(assessee|client|entity|firm|party) (type|status|category)$|^type of .*(assessee|client|entity|firm|party)$|^(legal )?status of .*/, 9]],
  first: [[/^first( name)?$|^given name$/, 10]], middle: [[/^middle( name)?$/, 10]], last: [[/^(last|sur)( ?name)?$/, 10]],
  name: [[/^(client|assessee|assesse|party|customer|tax ?payer|member|account|ledger|legal|full)( s)? ?name( .*)?$|^name of (the )?(client|assessee|party|customer|tax ?payer|firm|member).*$/, 10], [/^name$|^client$|^assessee$|^party$|^clients$|^particulars$|^customer$|^names?\b|^नाम$|^નામ$/, 9], [/name/, 5], [/trade|firm|company|business/, 3]],
  group: [[/group|family/, 9]], file_no: [[/^file ?(no|num|number|code)?$|client ?(code|id|no)$|^code$|^ref( no)?$/, 8]],
  city: [[/^city|^town|^place|^village/, 8]], address: [[/addres|^add$|^res(idence)?$|locality|street/, 8]],
  referred_by: [[/^referred( by)?$|^reference$/, 10]],
  opening: [[/^(opening|closing|outstanding)( balance)?$|^balance( due)?$|^dues?$/, 10]], as_on: [[/^as on( date)?$|^date$/, 10]],
} satisfies Record<string, [RegExp, number][]>;
export type Field = keyof typeof HEAD;
export const FIELDS = Object.keys(HEAD) as Field[];
export const FIELD_WORDS: Record<Field, string> = { name: "Name", title: "Mr. or Mrs.", kind: "Kind of client", phone: "Mobile", pan: "PAN", email: "Email", gstin: "GSTIN", group: "Family or group", file_no: "File number", city: "City", address: "Address", first: "First name", middle: "Middle name", last: "Last name", referred_by: "Referred by", opening: "Opening balance", as_on: "As on date" };
/** These are judged by their heading alone. */
const BY_HEADING = new Set<Field>(["title", "kind", "first", "middle", "last", "group", "file_no", "city", "address", "referred_by", "opening", "as_on"]);

const STATUS = /^(individual|huf|firm|partnership|company|pvt ltd|trust|aop|boi|llp|proprietor(ship)?|resident|non resident|nri|active|inactive|yes|no|male|female|m|f|regular|composition|mr|mrs|ms|smt|shri|m\/s)\.?$/i;
const nameLike = (v: string) => /^\p{L}[\p{L}\p{M}\s.&'()/,\-0-9]{2,}$/u.test(v) && !STATUS.test(v) && !/\d{4,}/.test(v) && !findPan(v) && !findEmail(v);
const isPrivate = (heading: string) => PRIVATE.test(heading) && !/permanent|^pan\b/.test(heading);
const share = (l: string[], f: (v: string) => unknown) => (l.length ? l.filter(f).length / l.length : 0);

function byHeading(h: string, k: Field): number {
  const t = plain(h);
  if (!t || isPrivate(t) || new RegExp(`^(name of )?(the )?${OWNER}s?\\b`).test(t)) return 0;
  const own = ["pan", "gstin", "phone", "email", "group", "as_on", "opening", "kind", "title"].includes(k);
  if (OTHER.test(t) && !own) return 0;
  if (k !== "pan" && k !== "name" && /\bpan\b/.test(t)) return 0;
  if (k === "name" && /\b(group|family|city|file|contact person|user|father|trade)\b/.test(t) && !/client|assessee|party/.test(t)) return /trade/.test(t) ? 3 : 0;
  for (const [re, n] of HEAD[k] as [RegExp, number][]) if (re.test(t)) return n;
  return 0;
}

export interface Column { i: number; title: string; sample: string[]; private: boolean }
export interface OwnerColumn { i: number; role: string; phone: number | null }
export interface Found { sheet: string; at: number; data: { n: number; cells: string[] }[]; cols: Column[]; map: Partial<Record<Field, number>>; owners: OwnerColumn[]; spare: number[] }

/** The heading row: the row near the top where the most cells read like headings and not like data. */
function headRow(rows: string[][]): number {
  let best = -1, top = 0;
  rows.slice(0, 25).forEach((r, i) => {
    const cells = r.filter(Boolean);
    if (!cells.length || cells.some((c) => findPan(c) || findEmail(c) || findMobile(c))) return;
    const hits = FIELDS.filter((k) => r.some((c) => byHeading(c, k) >= 5)).length;
    const s = hits + (cells.length > 2 ? 0.5 : 0) + (r.some((c) => isPrivate(plain(c)) || OTHER.test(plain(c))) ? 0.3 : 0);
    if (hits && s > top && (cells.length > 1 || rows[i + 1])) { top = s; best = i; }
  });
  return best;
}

const ROLE: [RegExp, string][] = [[/^(name of )?(the )?prop/, "Proprietor"], [/partner/, "Partner"], [/director/, "Director"], [/karta/, "Karta"], [/trustee/, "Trustee"], [/owner/, "Owner"]];
function look(sheet: string, raw: string[][]): Found {
  const rows = raw.map((r) => Array.from(r, txt));
  const at = headRow(rows);
  const head = at >= 0 ? rows[at] : [];
  const data = rows.slice(at + 1);
  const wide = Math.max(0, ...rows.map((r) => r.length));
  const under = (i: number) => data.map((r) => r[i] ?? "").filter(Boolean).slice(0, 300);
  const cols: Column[] = [];
  const owners: OwnerColumn[] = [];
  const pairs: [number, Field, number][] = [];
  for (let i = 0; i < wide; i++) {
    const l = under(i);
    const h = head[i] ?? "";
    if (!l.length && !h) continue;
    const hide = isPrivate(plain(h)) || share(l, (v) => /^\d{4}\s?\d{4}\s?\d{4}$/.test(v) && !findMobile(v)) > 0.6;
    cols.push({ i, title: h || `Column ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`, sample: hide ? [] : l.slice(0, 3), private: hide });
    if (hide) continue;
    const t = plain(h);
    if (new RegExp(`^(name of )?(the )?${OWNER}s?\\b`).test(t)) {
      if (/mob|phone|\bno\b|number|whats ?app/.test(t)) { if (owners.length) owners[owners.length - 1].phone ??= i; } else if (!/mail|pan\b|addres|aadha/.test(t)) owners.push({ i, role: ROLE.find(([re]) => re.test(t))?.[1] ?? "Contact person", phone: null });
      continue;
    }
    const body: Partial<Record<Field, number>> = l.length ? {
      pan: share(l, findPan), gstin: share(l, findGstin), phone: share(l, findMobile), email: share(l, findEmail),
      name: share(l, nameLike) * (0.35 + 0.65 * Math.min(1, new Set(l).size / l.length)) * (0.6 + 0.4 * share(l, (v) => / /.test(v))),
    } : {};
    for (const k of FIELDS) {
      const hs = byHeading(h, k);
      const b = body[k] ?? 0;
      let s = hs;
      if (k === "name") s = hs ? hs + b * 4 : (at < 0 || !h) && b > 0.45 ? 3 + b * 4 : 0;
      else if (!BY_HEADING.has(k) && l.length) s = b >= 0.5 ? 10 * b + hs * 0.5 : hs >= 6 && (b > 0 || k !== "phone" || hs === 10) ? hs * 0.6 + b * 4 : 0;
      if (k === "gstin" && !b && l.length > 2) s = 0;
      if (k === "pan" && (body.gstin ?? 0) > 0.5) s = 0;
      if (s > 2) pairs.push([s, k, i]);
    }
  }
  const map: Found["map"] = {};
  const used = new Set<number>();
  for (const [, k, i] of pairs.sort((a, b) => b[0] - a[0] || a[2] - b[2])) if (map[k] === undefined && !used.has(i)) { map[k] = i; used.add(i); }
  if (map.as_on !== undefined && map.opening === undefined) { used.delete(map.as_on); delete map.as_on; }
  // The name's heading may be missing or unknown: then it is the column that reads most like names.
  if (map.name === undefined && map.first === undefined && map.last === undefined) {
    const c = cols.filter((x) => !x.private && !used.has(x.i) && !owners.some((o) => o.i === x.i) && !OTHER.test(plain(x.title)) && x.sample.length).map((x) => [share(under(x.i), nameLike), x.i]).sort((a, b) => b[0] - a[0])[0];
    if (c && c[0] > 0.5) { map.name = c[1]; used.add(c[1]); }
  }
  const spare = cols.filter((c) => !c.private && !used.has(c.i) && !owners.some((o) => o.i === c.i || o.phone === c.i) && share(under(c.i), findMobile) > 0.5).map((c) => c.i);
  return { sheet, at, data: data.map((cells, j) => ({ n: at + 2 + j, cells })).filter((x) => x.cells.some(Boolean)), cols, map, owners, spare };
}

/** The sheet with the most clients in it. */
export function findClients(sheets: { name: string; rows: string[][] }[]): Found {
  const worth = (f: Found) => f.data.length * ((f.map.name ?? f.map.first ?? f.map.last) === undefined ? 0 : 1 + (f.map.pan === undefined ? 0 : 0.6) + (f.map.phone === undefined ? 0 : 0.5));
  return sheets.map((s) => look(s.name, s.rows)).sort((a, b) => worth(b) - worth(a))[0];
}
