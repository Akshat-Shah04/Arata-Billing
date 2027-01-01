import type { Queryable } from "../db/index.js";
import { addDays, fyLabel, fyStartOf, todayISO } from "./fy.js";
import { addMonths } from "./repeats.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthOf = (iso: string) => Number(iso.slice(5, 7));
/** "December 2026", "October to December 2026", or nothing for a whole financial year, which is written as its own column. */
export function periodName(from: string, months: number): string {
  const name = (iso: string) => `${MONTHS[monthOf(iso) - 1]} ${iso.slice(0, 4)}`;
  if (months === 1) return name(from);
  if (months === 12 && monthOf(from) === 4) return "";
  const last = addMonths(from, months - 1, 1);
  return `${from.slice(0, 4) === last.slice(0, 4) ? MONTHS[monthOf(from) - 1] : name(from)} to ${name(last)}`;
}

/** How a due date follows from its period. Shared by a legal deadline and by regular work with a day of its own. */
export interface Rule { every_months: number; due_day: number; due_after: number; start_month?: number | null; special?: Record<string, [number, number]> | null; skip?: number[] | null }
export interface Deadline extends Required<Rule> { id: number; area: string; name: string; who: string | null; checked_on: string; is_active: boolean }

export function usualDate(r: Rule, period: string): string {
  const [day, after] = r.special?.[monthOf(period)] ?? [r.due_day, r.due_after];
  return addMonths(period, r.every_months - 1 + after, day);
}
export const isSkipped = (r: Rule, period: string) => !!r.skip?.includes(monthOf(period));
/** A period can only start in the right month: a quarter in April, July, October or January. */
export const startsRight = (r: Rule, period: string) => !r.start_month || (monthOf(period) - r.start_month + 12) % r.every_months === 0;
/** Work is made when its period has ended. When it is due before that, as advance tax is, at the start of the period's last month. */
export const madeOn = (r: Rule, period: string) => addMonths(period, r.every_months - (r.due_after === 0 ? 1 : 0), 1);

const COLUMNS = "id, area, name, who, every_months, start_month, due_day, due_after, special, skip, checked_on::text AS checked_on, is_active";
export const allDeadlines = async (q: Queryable) => (await q.query<Deadline>(`SELECT ${COLUMNS} FROM deadlines ORDER BY array_position(ARRAY['GST', 'Income tax', 'TDS', 'PF and ESI', 'LLP'], area) NULLS LAST, lower(area), id`)).rows;
export interface Moved { deadline_id: number; period: string; due_on: string; note: string | null }
export const movedDates = async (q: Queryable) => (await q.query<Moved>("SELECT deadline_id, period::text AS period, due_on::text AS due_on, note FROM deadline_dates")).rows;

export interface Coming { deadline_id: number; area: string; name: string; who: string | null; period: string; period_name: string; due_on: string; usual_on: string; note: string | null }
/** Every due date from one day to another, earliest first, with extensions counted. */
export function datesBetween(list: Deadline[], moved: Moved[], from: string, to: string): Coming[] {
  const out: Coming[] = [];
  for (const d of list) {
    if (!d.is_active) continue;
    // The period of a yearly date can lie two years back, and an extension can bring back one that has gone by.
    for (let p = addMonths(`${from.slice(0, 7)}-01`, -30, 1); p <= to; p = addMonths(p, 1, 1)) {
      if (!startsRight(d, p) || isSkipped(d, p)) continue;
      const usual = usualDate(d, p);
      const m = moved.find((x) => x.deadline_id === d.id && x.period === p);
      const due = m?.due_on ?? usual;
      if (due >= from && due <= to) out.push({ deadline_id: d.id, area: d.area, name: d.name, who: d.who, period: p, period_name: periodName(p, d.every_months) || `FY ${fyLabel(fyStartOf(p))}`, due_on: due, usual_on: usual, note: m?.note ?? null });
    }
  }
  return out.sort((a, b) => a.due_on.localeCompare(b.due_on) || a.deadline_id - b.deadline_id);
}

/** The dates with the clients' work that hangs on each of them. */
export async function deadlineCalendar(q: Queryable, days: number, today = todayISO()) {
  const [list, moved] = [await allDeadlines(q), await movedDates(q)];
  const dates = datesBetween(list, moved, addDays(today, -7), addDays(today, days));
  const linked = (await q.query<{ deadline_id: number; next_period: string; clients: number }>(`SELECT r.deadline_id, r.next_period::text AS next_period,
      (SELECT count(*) FROM regular_work_clients w JOIN clients c ON c.id = w.client_id WHERE w.regular_id = r.id AND NOT c.is_deleted)::int AS clients FROM regular_work r WHERE r.is_active AND r.deadline_id IS NOT NULL`)).rows;
  const work = (await q.query<{ deadline_id: number; period: string; client_id: number; client_name: string; done: boolean }>(`SELECT r.deadline_id, t.period::text AS period, t.client_id, c.name AS client_name, t.status = 'done' AS done
      FROM tasks t JOIN regular_work r ON r.id = t.regular_id JOIN clients c ON c.id = t.client_id WHERE r.deadline_id IS NOT NULL AND t.deleted_at IS NULL ORDER BY lower(c.name)`)).rows;
  return {
    today, deadlines: list.map((d) => ({ ...d, clients: linked.filter((l) => l.deadline_id === d.id).reduce((n, l) => n + l.clients, 0), next_period: nextPeriod(d, moved, today) })),
    items: dates.map((x) => {
      const own = work.filter((w) => w.deadline_id === x.deadline_id && w.period === x.period);
      return { ...x, total: own.length, done: own.filter((w) => w.done).length, open: own.filter((w) => !w.done).map((w) => ({ id: w.client_id, name: w.client_name })),
        /** Not made yet: this many clients will have the work when the period ends. */
        later: linked.filter((l) => l.deadline_id === x.deadline_id && l.next_period <= x.period).reduce((n, l) => n + l.clients, 0) };
    }),
  };
}
/** The period whose due date comes next, offered when clients are added. */
const nextPeriod = (d: Deadline, moved: Moved[], today: string) => datesBetween([{ ...d, is_active: true }], moved, today, addDays(today, 800))[0]?.period ?? null;

/** A calendar file for the phone. Loading it again changes the same entries instead of doubling them. */
export function calendarFile(dates: Coming[], firm: string, now = new Date()): string {
  const text = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
  // Lines longer than 75 bytes have to be folded.
  const fold = (line: string) => { const out: string[] = []; let cur = ""; for (const ch of line) { if (Buffer.byteLength(cur + ch) > 73) { out.push(cur); cur = " "; } cur += ch; } return [...out, cur].join("\r\n"); };
  const day = (iso: string) => iso.replace(/-/g, "");
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, "");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Arata Billing//Deadlines//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${text(`${firm}: due dates`)}`,
    ...dates.flatMap((d) => ["BEGIN:VEVENT", `UID:deadline-${d.deadline_id}-${d.period}@arata-billing`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.floor(now.getTime() / 60_000)}`, `DTSTART;VALUE=DATE:${day(d.due_on)}`, `DTEND;VALUE=DATE:${day(addDays(d.due_on, 1))}`,
      `SUMMARY:${text(`${d.name}, ${d.period_name}`)}`, `DESCRIPTION:${text([d.who, d.note, "Check the portal for an extension."].filter(Boolean).join(". "))}`, "TRANSP:TRANSPARENT",
      // The morning of the second day before.
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${text(d.name)}`, "TRIGGER:-P1DT14H", "END:VALARM", "END:VEVENT"]),
    "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
