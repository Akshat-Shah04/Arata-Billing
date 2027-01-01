/**
 * How a client is addressed: Mr., Mrs., Ms. or Dr. for a person, M/s. for a firm. Nothing is guessed from a name; what is not
 * known is left out. The fourth letter of a PAN says what its holder is, so a firm is known even when nobody has said so.
 */
export const TITLES = ["Mr.", "Mrs.", "Ms.", "Dr."] as const;
export const KINDS = ["person", "proprietorship", "partnership", "llp", "company", "huf", "trust", "firm"] as const;
export type Kind = (typeof KINDS)[number];
export interface Named { name: string; title?: string | null; kind?: string | null; pan?: string | null }

const PAN_FIRM = "FCTABLJG";
const fourth = (c: Named) => (c.pan?.length === 10 ? c.pan[3].toUpperCase() : "");
export const isFirm = (c: Named): boolean => (c.kind ? c.kind !== "person" : !!fourth(c) && (PAN_FIRM + "H").includes(fourth(c)));
/** An HUF and a trust are written without M/s. */
const plainFirm = (c: Named) => (c.kind ? c.kind === "huf" || c.kind === "trust" : "HT".includes(fourth(c) || "-"));
export const formalTitle = (c: Named): string => (/^m\s*\/\s*s\b/i.test(c.name) ? "" : isFirm(c) ? (plainFirm(c) ? "" : "M/s.") : (c.title ?? ""));
export const formalName = (c: Named): string => [formalTitle(c), c.name].filter(Boolean).join(" ");
export const personName = (p: { name: string; title?: string | null }): string => [p.title, p.name].filter(Boolean).join(" ");

/** The title in SQL, from what was said about the client (the PAN is stored encrypted, so SQL can't read its letter). */
export const FORMAL_SQL = `CASE WHEN c.name ~* '^m\\s*/\\s*s\\M' THEN NULL WHEN c.kind IN ('huf', 'trust') THEN NULL WHEN c.kind IS NOT NULL AND c.kind <> 'person' THEN 'M/s.' ELSE c.title END`;

const SAID = /^(mr|mrs|ms|miss|dr|shri|smt|m\s*\/\s*s)\b\.?\s*/i;
/** "Smt Asha Shah" in a list: Mrs. and Asha Shah. "M/s. Om Textiles": a firm. */
export function readTitle(text: string): { name: string; title: (typeof TITLES)[number] | null; firm: boolean } {
  const m = SAID.exec(text.trim());
  const rest = m ? text.trim().slice(m[0].length).trim() : "";
  if (!m || !rest) return { name: text.trim(), title: null, firm: false };
  const w = m[1].toLowerCase();
  return { name: rest, firm: w.includes("/"), title: ({ mr: "Mr.", shri: "Mr.", mrs: "Mrs.", smt: "Mrs.", ms: "Ms.", miss: "Ms.", dr: "Dr." } as Record<string, (typeof TITLES)[number]>)[w] ?? null };
}

/** Whom a message greets: the main contact of a firm with the firm's name, otherwise the client. */
export function greeting(c: Named, main?: { name: string; title?: string | null } | null): string {
  return isFirm(c) && main ? `${personName(main)}, ${formalName(c)}` : formalName(c);
}

const PAN_SAYS: Record<string, string> = { P: "a person", F: "a partnership or an LLP", C: "a company", H: "an HUF", T: "a trust", A: "an association of persons", B: "a body of individuals", L: "a local authority", J: "an artificial juridical person", G: "the government" };
const PAN_OF: Partial<Record<Kind, string>> = { person: "P", proprietorship: "P", partnership: "F", llp: "F", company: "C", huf: "H", trust: "TAB" };
/** Why a PAN can't belong to this kind of client, or null. */
export function panDisagrees(kind: string | null | undefined, pan: string | null | undefined): string | null {
  const letter = pan?.length === 10 ? pan[3] : "";
  const want = kind ? PAN_OF[kind as Kind] : undefined;
  if (!letter || !want || want.includes(letter) || !PAN_SAYS[letter]) return null;
  return `The PAN's fourth letter, ${letter}, is for ${PAN_SAYS[letter]}`;
}

export const PAN_SHAPE = /^[A-Z]{5}\d{4}[A-Z]$/;
export const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CODE = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** The last character of a GSTIN is worked out from the other fourteen, so one wrong letter is always found. */
export function gstinCheckOk(gstin: string): boolean {
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = CODE.indexOf(gstin[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  return CODE[(36 - (sum % 36)) % 36] === gstin[14];
}
