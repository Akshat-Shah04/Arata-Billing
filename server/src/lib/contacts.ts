import { z } from "zod";
import type { Queryable } from "../db/index.js";
import { TITLES, readTitle } from "./clientName.js";
import { optionalMobile } from "./mobile.js";
import { optionalText } from "./paging.js";

/** The owners of a firm and whoever else speaks for a client. Messages go to the one marked is_main. */
export const contactSchema = z.object({
  name: z.string().trim().min(1, "Write the name of each contact").max(150), title: z.enum(TITLES).nullish(), is_main: z.boolean().default(false), relation: optionalText(100), phone: optionalMobile(), may_be_told: z.boolean().default(false),
});
export const contactList = z.array(contactSchema).max(30);

export async function saveContacts(q: Queryable, clientId: number, contacts: z.infer<typeof contactList>): Promise<void> {
  await q.query("DELETE FROM client_contacts WHERE client_id = $1", [clientId]);
  const main = contacts.findIndex((k) => k.is_main);
  for (const [n, k] of contacts.entries()) {
    const said = readTitle(k.name);
    await q.query("INSERT INTO client_contacts (client_id, name, title, relation, phone, may_be_told, is_main) VALUES ($1, $2, $3, $4, $5, $6, $7)", [clientId, said.name, k.title ?? said.title, k.relation, k.phone, k.may_be_told, n === main]);
  }
}
