import type { Queryable } from "../db/index.js";
import { BALANCE_SQL, CREDITED_JOIN, DISCOUNT_JOIN, PAID_JOIN, UNUSED_ADVANCE_SQL } from "./billData.js";
import { addDays, prettyDateOf, todayISO } from "./fy.js";
import { likePattern } from "./paging.js";
import { weekday } from "./attendance.js";
import { STALE_DAYS, TASKS, withDocs, workName } from "./workData.js";

export interface Person { id: number; name: string; employee_id: number | null; cover_id: number | null; cover_name: string | null; active: boolean; has_pin: boolean; away: boolean }
/** Everyone in the office. `away`: marked absent or on leave today. The reason is not given. */
export async function officePeople(q: Queryable, today = todayISO()): Promise<Person[]> {
  return (await q.query<Person>(
    `SELECT p.id, COALESCE(e.name, p.name) AS name, p.employee_id, p.cover_id, COALESCE(ce.name, cp.name) AS cover_name, p.is_active AND (e.id IS NULL OR e.left_on IS NULL OR e.left_on >= $1::date) AS active,
            e.pin_hash IS NOT NULL AS has_pin, EXISTS (SELECT 1 FROM attendance a WHERE a.employee_id = e.id AND a.day = $1::date AND a.status IN ('A', 'L')) AS away
     FROM office_people p LEFT JOIN employees e ON e.id = p.employee_id LEFT JOIN office_people cp ON cp.id = p.cover_id LEFT JOIN employees ce ON ce.id = cp.employee_id
     ORDER BY lower(COALESCE(e.name, p.name)), p.id`, [today])).rows;
}

export const NOTES = `SELECT n.id, n.text, n.client_id, c.name AS client_name, c.phone AS client_phone, n.person_id, COALESCE(e.name, p.name) AS person_name, n.due_on::text AS due_on, n.made_by, n.created_at, n.done_at, n.done_by, n.answer
  FROM office_notes n LEFT JOIN clients c ON c.id = n.client_id LEFT JOIN office_people p ON p.id = n.person_id LEFT JOIN employees e ON e.id = p.employee_id`;

/** The digits of a phone number as it is typed or pasted ("+91 98250 12345", "2345"), or null when the text is something else. */
export function phoneDigits(text: string): string | null {
  if (!/^[\d\s+()-]+$/.test(text)) return null;
  const d = text.replace(/\D/g, "");
  return d.length < 3 ? null : d.length > 10 ? d.slice(-10) : d;
}

const LIMIT = 10;
/**
 * The quick status check: everything a caller may ask about, from a name, a family's name, a file number, or the last digits of a
 * phone number (the client's own or that of someone who calls for them).
 */
export async function quickStatus(q: Queryable, find: { text?: string; clientId?: number }, today = todayISO()) {
  const text = (find.text ?? "").trim();
  const digits = phoneDigits(text);
  let ids: number[];
  let more = false;
  if (find.clientId !== undefined) ids = [find.clientId];
  else {
    if (text.length < 2) return { today, items: [], more: false };
    const words = digits ? [] : text.split(/\s+/).slice(0, 6).map(likePattern);
    const { rows } = await q.query<{ id: number }>(
      `SELECT h.id FROM (
         SELECT c.id, c.name, concat_ws(' ', c.name, c.file_no, g.name, c.gstin, (SELECT string_agg(k.name, ' ') FROM client_contacts k WHERE k.client_id = c.id)) AS words,
                c.phone, ARRAY(SELECT k.phone FROM client_contacts k WHERE k.client_id = c.id AND k.phone IS NOT NULL) AS others
         FROM clients c LEFT JOIN client_groups g ON g.id = c.group_id WHERE NOT c.is_deleted) h
       WHERE CASE WHEN $1::text IS NOT NULL THEN h.phone LIKE '%' || $1 || '%' OR EXISTS (SELECT 1 FROM unnest(h.others) o WHERE o LIKE '%' || $1 || '%') OR h.words ILIKE '%' || $1 || '%'
                  ELSE NOT EXISTS (SELECT 1 FROM unnest($2::text[]) w WHERE NOT h.words ILIKE w) END
       ORDER BY CASE WHEN h.phone LIKE '%' || $1 THEN 0 WHEN EXISTS (SELECT 1 FROM unnest(h.others) o WHERE o LIKE '%' || $1) THEN 1 WHEN h.name ILIKE $3 THEN 2 ELSE 3 END, lower(h.name), h.id LIMIT ${LIMIT + 1}`,
      [digits, words, likePattern(text).slice(1)]);
    more = rows.length > LIMIT;
    ids = rows.slice(0, LIMIT).map((r) => r.id);
  }
  if (!ids.length) return { today, items: [], more };
  const [clients, tasks, money, last, notes, contacts, people] = [
    (await q.query<any>(`SELECT c.id, c.name, c.phone, c.email, c.file_no, c.group_id, g.name AS group_name, c.person_id, c.is_deleted, (${UNUSED_ADVANCE_SQL}) AS advance_paise FROM clients c LEFT JOIN client_groups g ON g.id = c.group_id WHERE c.id = ANY($1::int[])`, [ids])).rows,
    await withDocs(q, (await q.query(`${TASKS} AND t.client_id = ANY($1::int[]) AND (t.status <> 'done' OR t.done_on >= $2::date) ORDER BY t.status = 'done', t.due_on NULLS LAST, t.done_on DESC, t.id`, [ids, addDays(today, -120)])).rows),
    (await q.query<any>(`SELECT b.client_id, SUM(${BALANCE_SQL})::bigint AS due_paise, SUM(CASE WHEN b.due_date < $2::date THEN ${BALANCE_SQL} ELSE 0 END)::bigint AS overdue_paise, COUNT(*)::int AS bills
      FROM bills b ${PAID_JOIN} ${CREDITED_JOIN} ${DISCOUNT_JOIN} WHERE b.client_id = ANY($1::int[]) AND b.status = 'active' AND ${BALANCE_SQL} > 0 GROUP BY b.client_id`, [ids, today])).rows,
    (await q.query<any>("SELECT DISTINCT ON (b.client_id) b.client_id, p.paid_on::text AS paid_on, p.amount_paise FROM payments p JOIN bills b ON b.id = p.bill_id WHERE b.client_id = ANY($1::int[]) AND p.voided_at IS NULL AND p.method <> 'tds' ORDER BY b.client_id, p.paid_on DESC, p.id DESC", [ids])).rows,
    (await q.query<any>(`${NOTES} WHERE n.done_at IS NULL AND n.client_id = ANY($1::int[]) ORDER BY n.id DESC`, [ids])).rows,
    (await q.query<any>("SELECT id, client_id, name, relation, phone, may_be_told FROM client_contacts WHERE client_id = ANY($1::int[]) ORDER BY id", [ids])).rows,
    await officePeople(q, today),
  ];
  const items = ids.map((id) => clients.find((c) => c.id === id)).filter(Boolean).map((c) => {
    const m = money.find((x) => x.client_id === c.id);
    const l = last.find((x) => x.client_id === c.id);
    const p = people.find((x) => x.id === c.person_id);
    const own = tasks.filter((t) => t.client_id === c.id);
    return {
      ...c, person: p ? { name: p.name, away: p.away, cover_name: p.cover_name } : null, work: own.filter((t) => t.status !== "done"), done: own.filter((t) => t.status === "done"),
      fees: { due_paise: m?.due_paise ?? 0, overdue_paise: m?.overdue_paise ?? 0, bills: m?.bills ?? 0, last_paid_on: l?.paid_on ?? null, last_paid_paise: l?.amount_paise ?? 0 },
      notes: notes.filter((n) => n.client_id === c.id), contacts: contacts.filter((k) => k.client_id === c.id),
      /** The number that was typed belongs to this person, not to the client. */
      caller: digits && !(c.phone ?? "").includes(digits) ? (contacts.find((k) => k.client_id === c.id && k.phone?.includes(digits)) ?? null) : null,
    };
  });
  return { today, items, more };
}

/** What a client is told about their work. Never fees, and nothing about the office's own arrangements. */
export function clientMessage(name: string, work: any[], firm: string, today = todayISO()): string {
  const line = (t: any) => {
    const left = t.docs.filter((d: any) => !d.received_on).map((d: any) => d.name);
    if (t.status === "done") return `Completed on ${prettyDateOf(t.done_on)}.${t.ack_no ? ` Acknowledgement no. ${t.ack_no}.` : ""}`;
    if (left.length) return `We are waiting for: ${left.join(", ")}.`;
    return { todo: "To be taken up.", client: "We are waiting for your reply.", doing: "In progress.", dept: "Waiting for the department." }[t.status as "todo"];
  };
  return `Dear ${name},\n\nStatus of your work as on ${prettyDateOf(today)}:\n\n${work.map((t) => `${workName(t)}: ${line(t)}`).join("\n")}\n\nRegards,\n${firm}`;
}

/** The Monday of the week a day is in. */
export const weekStart = (iso: string) => addDays(iso, -((weekday(iso) + 6) % 7));
/** Five pieces of finished work whose proof is looked at this week. The same five all week, whoever opens the page. */
export async function proofSample(q: Queryable, today = todayISO()) {
  const monday = weekStart(today);
  const { rows } = await q.query(`${TASKS} AND t.status = 'done' AND t.done_on >= $1::date AND (t.checked_on IS NULL OR t.checked_on >= $2::date) ORDER BY md5(t.id::text || $2::text) LIMIT 5`, [addDays(today, -30), monday]);
  return withDocs(q, rows);
}

const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
/** The letters of a name in alphabetical order, so "Sun Rise Traders", "M/s Sunrise Traders" and "Traders, Sunrise" are the same. */
const plain = (name: string) => name.toLowerCase().replace(/\b(m\/s|mr|mrs|ms|dr|shri|smt|prop)\b\.?/g, " ").replace(/[^\p{L}\p{N}]+/gu, "").split("").sort().join("");
export interface Finding { key: string | null; client_ids: number[]; text: string }
export interface Check { id: string; title: string; why: string; serious: boolean; count: number; items: Finding[] }

/** Looks for double, wrong and missing data. It changes nothing: a person decides. */
export async function dataChecks(q: Queryable, today = todayISO()): Promise<Check[]> {
  const clients = (await q.query<any>("SELECT id, name, phone, pan, gstin, group_id, person_id FROM clients WHERE NOT is_deleted ORDER BY lower(name), id")).rows;
  const ok = new Set((await q.query<{ key: string }>("SELECT key FROM checks_ok")).rows.map((r) => r.key));
  const work = await withDocs(q, (await q.query(`${TASKS} AND t.status <> 'done' ORDER BY lower(c.name), t.id`)).rows);
  const same = (id: string, of: (c: any) => string | null, skip: (l: any[]) => boolean = () => false): Finding[] => {
    const by = new Map<string, any[]>();
    for (const c of clients) { const v = of(c); if (v) by.set(v, [...(by.get(v) ?? []), c]); }
    return [...by.values()].filter((l) => l.length > 1 && !skip(l)).map((l) => ({ key: `${id}:${l.map((c) => c.id).sort((a, b) => a - b).join(",")}`, client_ids: l.map((c) => c.id), text: l.map((c) => c.name).join(" and ") })).filter((f) => !ok.has(f.key));
  };
  const each = (list: any[], text = (c: any) => c.name): Finding[] => list.map((c) => ({ key: null, client_ids: [c.client_id ?? c.id], text: text(c) }));
  const job = (t: any) => `${t.client_name}: ${workName(t)}`;
  const checks: Omit<Check, "count">[] = [
    { id: "gstin", serious: true, title: "The same GSTIN on two clients", why: "A GSTIN belongs to one business, so one of these is a second entry of the same client.", items: same("gstin", (c) => c.gstin?.toUpperCase() ?? null) },
    { id: "pan", serious: true, title: "The same PAN on two clients", why: "Right for a proprietor and the firm. Otherwise it is one client entered twice, or a PAN typed on the wrong client.", items: same("pan", (c) => c.pan?.toUpperCase() ?? null) },
    { id: "name", serious: true, title: "Names that are nearly the same", why: "Often one client entered twice.", items: same("name", (c) => plain(c.name)) },
    { id: "pan_gstin", serious: true, title: "PAN and GSTIN do not agree", why: "Characters 3 to 12 of a GSTIN are the PAN. One of the two is wrong.", items: each(clients.filter((c) => c.pan && c.gstin?.length === 15 && c.gstin.slice(2, 12).toUpperCase() !== c.pan.toUpperCase())) },
    { id: "bad_pan", serious: true, title: "PAN that can't be right", why: "A PAN is five letters, four digits and a letter.", items: each(clients.filter((c) => c.pan && !PAN.test(c.pan.toUpperCase()))) },
    { id: "phone", serious: false, title: "One mobile number on clients of different families", why: "Put them in one group if they belong together. Otherwise the number may be wrong.", items: same("phone", (c) => c.phone, (l) => l[0].group_id !== null && l.every((c) => c.group_id === l[0].group_id)) },
    { id: "no_person", serious: false, title: "Clients nobody handles", why: "Without a name, a caller can't be told whom to ask. Choose under People.", items: each(clients.filter((c) => c.person_id === null)) },
    { id: "stale", serious: true, title: `Work not touched for ${STALE_DAYS} days`, why: "Its status may no longer be true. Update it, even if nothing has changed.", items: each(work.filter((t) => t.stale), (t) => `${job(t)}, ${t.days_quiet} days`) },
    { id: "no_next", serious: false, title: "Work without a next step", why: "Write what happens next, and on which day.", items: each(work.filter((t) => !t.next_step && !t.next_on), job) },
    { id: "no_phone", serious: false, title: "Clients without a mobile number", why: "They can't be found from a call, or sent a message.", items: each(clients.filter((c) => !c.phone)) },
    { id: "no_pan", serious: false, title: "Clients without a PAN", why: "Double entries can only be found by PAN when it is filled in.", items: each(clients.filter((c) => !c.pan)) },
  ];
  return checks.map((c) => ({ ...c, count: c.items.length, items: c.items.slice(0, 100) }));
}
export const officeCounts = async (q: Queryable, today = todayISO()) => (await q.query<{ stale: number; notes_open: number; notes_late: number }>(
  `SELECT (SELECT count(*) FROM tasks WHERE deleted_at IS NULL AND status <> 'done' AND touched_on <= $1::date)::int AS stale, (SELECT count(*) FROM office_notes WHERE done_at IS NULL)::int AS notes_open,
          (SELECT count(*) FROM office_notes WHERE done_at IS NULL AND due_on < $2::date)::int AS notes_late`, [addDays(today, -STALE_DAYS), today])).rows[0];
