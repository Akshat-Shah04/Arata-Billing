/** How a client is addressed on the screen. The server decides the title (server/src/lib/clientName.ts); this only joins the words. */
export const TITLES = ["Mr.", "Mrs.", "Ms.", "Dr."] as const;
export const KIND_WORDS = { person: "Person", proprietorship: "Proprietorship", partnership: "Partnership firm", llp: "LLP", company: "Company", huf: "HUF", trust: "Trust or society", firm: "Firm, kind not known" } as const;
export type Kind = keyof typeof KIND_WORDS;
export const named = (c: { client_name: string; client_title?: string | null }) => [c.client_title, c.client_name].filter(Boolean).join(" ");
export const formal = (c: { name: string; formal_title?: string | null }) => [c.formal_title, c.name].filter(Boolean).join(" ");
export const person = (p: { name: string; title?: string | null }) => [p.title, p.name].filter(Boolean).join(" ");
export const isFirm = (c: { kind?: string | null }) => !!c.kind && c.kind !== "person";
export const letters = (name = "") => name.replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
/** 9825012345 as 98250 12345, easier to read out. */
export const phoneText = (p: string | null | undefined) => (p && /^\d{10}$/.test(p) ? `${p.slice(0, 5)} ${p.slice(5)}` : (p ?? ""));
/** "him" or "her" where the title says it. */
export const themOf = (title: string | null | undefined) => (title === "Mr." ? "him" : title === "Mrs." || title === "Ms." ? "her" : "them");

/** The fourth letter of a PAN says what its holder is. Said while it is typed; the server checks again. */
const PAN_KINDS: Record<string, [string, Kind[]]> = { P: ["a person", ["person", "proprietorship"]], F: ["a partnership or an LLP", ["partnership", "llp", "firm"]], C: ["a company", ["company", "firm"]], H: ["an HUF", ["huf"]], T: ["a trust", ["trust"]] };
export function panNote(pan: string, kind: Kind | ""): { text: string; bad: boolean } | null {
  const p = pan.trim().toUpperCase();
  if (!p) return null;
  if (p.length < 10) return { text: "5 letters, 4 digits and a letter, like ABCPS1234A", bad: false };
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(p)) return { text: "Not a PAN: it has 5 letters, 4 digits and a letter, like ABCPS1234A", bad: true };
  const says = PAN_KINDS[p[3]];
  if (says && kind && !says[1].includes(kind)) return { text: `The fourth letter, ${p[3]}, is for ${says[0]}. Look at the PAN card again, or change the kind of client`, bad: true };
  return { text: says ? `This is the PAN of ${says[0]}` : "The format is right", bad: false };
}
const CODE = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function gstinNote(gstin: string, pan: string): { text: string; bad: boolean } | null {
  const g = gstin.trim().toUpperCase();
  if (!g) return null;
  if (g.length < 15) return { text: `${g.length} of 15 characters`, bad: false };
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { text: "Not a GSTIN: 2 digits, the PAN, a number, Z and a last character", bad: true };
  let sum = 0;
  for (let i = 0; i < 14; i++) { const n = CODE.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(n / 36) + (n % 36); }
  if (CODE[(36 - (sum % 36)) % 36] !== g[14]) return { text: "One character is wrong: the last one does not fit the others", bad: true };
  if (pan.trim().length === 10 && g.slice(2, 12) !== pan.trim().toUpperCase()) return { text: `This GSTIN belongs to the PAN ${g.slice(2, 12)}`, bad: true };
  return { text: "The format is right", bad: false };
}
