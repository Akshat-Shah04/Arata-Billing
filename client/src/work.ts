import { fyLabel } from "./money";

/** Work in hand, as the server describes it. Shared by the Work, Status, Client, Office and staff desk pages. */
export type Status = "todo" | "client" | "doing" | "dept" | "done";
export const STATUS_WORDS: Record<Status, string> = { todo: "Not started", client: "Waiting for client", doing: "In progress", dept: "Waiting for department", done: "Done" };
export const STATUS_KIND: Record<Status, string> = { todo: "neutral", client: "warn", doing: "info", dept: "info", done: "ok" };
export interface Doc { id: number; name: string; shared: boolean; received_on: string | null; also_on: string | null }
export interface DeskTask {
  id: number; client_id: number; client_name: string; client_phone: string | null; group_name: string | null; title: string; fy_start: number | null; due_on: string | null; status: Status; done_on: string | null; notes: string | null;
  person_id: number | null; doer_id: number | null; doer_name: string | null; next_step: string | null; next_on: string | null; ack_no: string | null; docs: Doc[]; docs_pending: number; late: boolean; stale: boolean; days_quiet: number;
  /** How it stands, in words that can be read out on the phone. */
  line: string;
}
export interface Task extends DeskTask { client_email: string | null; no_bill: boolean; asked_on: string | null; checked_on: string | null; regular_id: number | null; bill_id: number | null; bill_no: string | null; to_bill: boolean }
export interface Person { id: number; name: string; employee_id: number | null; cover_id: number | null; cover_name: string | null; active: boolean; has_pin: boolean; away: boolean }
export interface Note { id: number; text: string; client_id: number | null; client_name: string | null; client_phone: string | null; person_id: number | null; person_name: string | null; due_on: string | null; made_by: string; created_at: string; done_at: string | null; done_by: string | null; answer: string | null }
export interface Contact { id: number; name: string; relation: string | null; phone: string | null; may_be_told: boolean }
export interface ClientStatus {
  id: number; name: string; phone: string | null; email: string | null; file_no: string | null; group_id: number | null; group_name: string | null; person_id: number | null; is_deleted: boolean; advance_paise: number;
  person: { name: string; away: boolean; cover_name: string | null } | null; work: Task[]; done: Task[]; notes: Note[]; contacts: Contact[]; caller: Contact | null;
  fees: { due_paise: number; overdue_paise: number; bills: number; last_paid_on: string | null; last_paid_paise: number };
}
export const workName = (t: { title: string; fy_start: number | null }) => `${t.title}${t.fy_start !== null ? `, FY ${fyLabel(t.fy_start)}` : ""}`;
