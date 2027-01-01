import { fyLabel } from "./money";
import type { Kind } from "./people";
import type { Contact } from "./types";

/** Work in hand, as the server describes it. Shared by the Work, Status, Client, Office and staff desk pages. */
export type Status = "todo" | "client" | "doing" | "dept" | "done";
export const STATUS_WORDS: Record<Status, string> = { todo: "Not started", client: "Waiting for client", doing: "In progress", dept: "Waiting for tax department", done: "Done" };
export const STATUS_KIND: Record<Status, string> = { todo: "neutral", client: "warn", doing: "info", dept: "info", done: "ok" };
export interface Doc { id: number; name: string; shared: boolean; received_on: string | null; also_on: string | null }
export interface DeskTask {
  id: number;
  /** Goes up with every change. Sent back with one, so that the server notices if somebody else was quicker. */
  rev: number; client_id: number; client_name: string; client_title: string | null; client_phone: string | null; group_name: string | null; title: string; fy_start: number | null; due_on: string | null; status: Status; done_on: string | null; notes: string | null;
  next_step: string | null; next_on: string | null; ack_no: string | null; docs: Doc[]; docs_pending: number; late: boolean; stale: boolean; days_quiet: number;
  /** How it stands, in words that can be read out on the phone. */
  line: string;
}
export interface Task extends DeskTask { client_email: string | null; no_bill: boolean; asked_on: string | null; regular_id: number | null; bill_id: number | null; bill_no: string | null; to_bill: boolean }
export interface Note { id: number; text: string; client_id: number | null; client_name: string | null; client_title: string | null; client_phone: string | null; due_on: string | null; made_by: string; created_at: string; done_at: string | null; done_by: string | null; answer: string | null }
export interface ClientStatus {
  id: number; name: string; formal_title: string | null; title: string | null; kind: Kind | null; is_firm: boolean; phone: string | null; email: string | null; file_no: string | null; group_id: number | null; group_name: string | null; is_deleted: boolean; advance_paise: number;
  work: Task[]; done: Task[]; notes: Note[]; contacts: Contact[]; caller: Contact | null;
  fees: { due_paise: number; overdue_paise: number; bills: number; last_paid_on: string | null; last_paid_paise: number };
}
export const workName = (t: { title: string; fy_start: number | null }) => `${t.title}${t.fy_start !== null ? `, FY ${fyLabel(t.fy_start)}` : ""}`;

/** The steps of a piece of work, from the first to the last. */
export const STEPS: Status[] = ["todo", "client", "doing", "dept", "done"];
export const STEP_TONE: Record<Status, Tone> = { todo: "neutral", client: "warn", doing: "info", dept: "info", done: "ok" };
export type Tone = "ok" | "warn" | "danger" | "info" | "neutral";

/** A client who came in without an appointment. */
export type Want = "give" | "ask" | "pay" | "sign" | "talk" | "new";
export const WANT_WORDS: Record<Want, string> = { give: "Give papers", ask: "Ask how the work stands", pay: "Pay", sign: "Sign", talk: "Talk it over", new: "New work" };
export interface Visit { id: number; client_id: number; client_name: string; client_title: string | null; client_phone: string | null; came_at: string; came_on: string; want: Want; want_text: string; task_id: number | null; task_title: string | null; plan: "now" | "later"; for_on: string; kept: string | null; note: string | null; made_by: string; done_at: string | null; done_by: string | null }
export interface Visits { today: string; hours: { from: number; till: number; check_days: number }; hours_text: string; waiting: Visit[]; today_later: Visit[]; coming: Visit[]; done: Visit[] }
export const clockOf = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
/** "1 day late", "Today", "In 3 days" */
export const dueText = (due: string, today: string) => { const n = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000); return n < 0 ? `${-n} ${n === -1 ? "day" : "days"} late` : n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`; };
