import type { Queryable } from "../db/index.js";
import { greeting, isFirm } from "./clientName.js";

export interface Addressee { id: number; name: string; title: string | null; kind: string | null; pan: string | null; phone: string | null; main: { name: string; title: string | null; phone: string | null } | null }

/** Each client with the person messages go to. For a firm without one marked, the first on its list. */
export async function mainContacts(q: Queryable, ids: number[]): Promise<Map<number, Addressee>> {
  const clients = (await q.query<any>("SELECT id, name, title, kind, pan, phone FROM clients WHERE id = ANY($1::int[])", [ids])).rows;
  const people = (await q.query<any>("SELECT DISTINCT ON (client_id) client_id, name, title, phone FROM client_contacts WHERE client_id = ANY($1::int[]) ORDER BY client_id, is_main DESC, id", [ids])).rows;
  return new Map(clients.map((c) => [c.id, { ...c, main: isFirm(c) ? (people.find((p) => p.client_id === c.id) ?? null) : null }]));
}
/** The words after "Namaste", and the mobile number the message goes to. */
export const greet = (a: Addressee): { name: string; phone: string | null } => ({ name: greeting(a, a.main), phone: a.main?.phone || a.phone });
