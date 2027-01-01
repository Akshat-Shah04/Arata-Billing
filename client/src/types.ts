import type { Kind } from "./people";

export interface User {
  id: number;
  username: string;
  full_name: string;
  role: "admin" | "staff";
  is_active?: boolean;
  /** Where an administrator's "forgot password" link is sent. */
  email?: string | null;
}

/** A set of related clients handled together, e.g. a family. */
export interface ClientGroup {
  id: number;
  name: string;
  notes: string | null;
  member_count: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface Contact { id: number; name: string; title: string | null; relation: string | null; phone: string | null; may_be_told: boolean; is_main: boolean }

export interface Client {
  id: number;
  name: string;
  /** Mr., Mrs., Ms. or Dr., for a person. */
  title: string | null;
  kind: Kind | null;
  /** What is written before the name: "Mr.", "M/s." or nothing. */
  formal_title: string | null;
  /** "Mr. Nilesh Parikh, partner" */
  main_contact: string | null;
  no_pan: boolean;
  /** Only when one client is read. */
  contacts?: Contact[];
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  pan: string | null;
  gstin: string | null;
  referred_by: string | null;
  /** The firm's file reference for this client, printed on bills as "File No.". */
  file_no: string | null;
  group_id: number | null;
  group_name: string | null;
  folder_name: string | null;
  is_deleted: boolean;
}

export interface Service {
  id: number;
  name: string;
  description: string | null;
  price_paise: number;
  is_active: boolean;
  /** Earlier fees, the newest first. */
  was: { price_paise: number; until_on: string }[];
  /** The papers new work of this kind starts with. */
  docs: number[];
  /** Running repeat bills that still carry another fee. */
  repeats_other_fee: number;
}

export interface Settings {
  org_name: string;
  /** Printed under the firm name, e.g. "Tax Consultants". */
  org_tagline: string;
  org_address: string;
  /** The firm's 10-digit mobile number. */
  org_mobile: string;
  org_mobile2: string;
  org_email: string;
  /** Printed after the firm name at the foot of the letterhead style. */
  org_registration: string;
  org_gstin: string;
  /** e.g. "GUJARAT(24)", printed at the foot of the bill. */
  org_state: string;
  /** Printed under "For, <firm name>". */
  signatory_name: string;
  /** "Subject to <city> jurisdiction." at the foot of the bill. */
  jurisdiction: string;
  // Where clients should pay (printed on every bill)
  bank_account_holder: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
  bank_branch: string;
  upi_id: string;
  payment_instructions: string;
  /** Service code printed on a bill with GST. */
  sac_code: string;
  gst_enabled: boolean;
  gst_rate_percent: number;
  /** Days from the bill date to the default due date. */
  payment_terms_days: number;
  /** Put in front of a 10-digit phone number for WhatsApp (91 = India). */
  default_country_code: string;
  /** How bills, receipts and statements look. */
  document_style: "classic" | "royal" | "letterhead";
  has_logo: boolean;
  /** The logo that came with this edition; there is nothing to remove. */
  logo_built_in: boolean;
  logo_version: number; // changes whenever the logo does
  has_mark: boolean;
  mark_version: number;
}

/** open = still owes money; paid = settled by payments; credited = settled by credit notes. */
export type BillState = "open" | "paid" | "credited" | "written_off" | "cancelled";

export interface Settlement {
  paid_paise: number;
  /** Date of the latest payment that counts (bills list only). */
  last_paid_on?: string | null;
  credited_paise: number;
  /** Let go when the client paid less by agreement. Only ever recorded at payment time, never on the bill itself. */
  discount_paise: number;
  balance_paise: number;
  state: BillState;
  part_paid: boolean;
  overdue: boolean;
}

export interface BillSummary extends Settlement {
  id: number;
  bill_no: string;
  bill_date: string;
  due_date: string | null;
  fy_start: number;
  status: "active" | "cancelled";
  total_paise: number;
  client_id: number;
  client_name: string;
  client_title: string | null;
  client_phone: string | null;
  client_city: string | null;
  client_deleted: boolean;
  /** The bill's lines, in order, for the Items column. */
  items: { description: string; fy_start: number | null }[];
  reimbursement_paise: number;
  group_id: number | null;
  group_name: string | null;
  /** Made by a repeat bill. */
  repeat_id: number | null;
  /** What the client owed before this software was used. */
  is_opening: boolean;
}

export interface FinancialYear {
  fy_start: number;
  label: string;
}

export interface BillItem {
  id: number;
  service_id: number | null;
  description: string;
  details: string | null;
  quantity: number;
  unit_price_paise: number;
  line_total_paise: number;
  /** The financial year this line is for (2024 = FY 2024-25), shown on the bill. Null only on an amount paid on behalf. */
  fy_start: number | null;
  /** "fee" or "reimbursement" (paid on the client's behalf: no GST, not income). */
  kind: "fee" | "reimbursement";
}

/** TDS kept back by the client and an advance set off also settle a bill; they are not ways of paying to pick from. */
export type SettledBy = PaymentMethod | "tds" | "advance";
export type PaymentMethod = "cash" | "upi" | "bank_transfer" | "cheque" | "card" | "other";

export interface Payment {
  id: number;
  /** The acknowledgement receipt's number, e.g. RCT/2026-27/0001. */
  receipt_no: string;
  amount_paise: number;
  paid_on: string;
  method: SettledBy;
  reference: string | null;
  notes: string | null;
  created_at: string;
  created_by_name: string;
  voided_at: string | null;
  voided_by_name: string | null;
  void_reason: string | null;
}

export interface Discount {
  id: number;
  amount_paise: number;
  given_on: string;
  reason: string;
  created_at: string;
  created_by_name: string;
  voided_at: string | null;
  voided_by_name: string | null;
  void_reason: string | null;
}

export interface CreditNoteSummary {
  id: number;
  cn_no: string;
  cn_date: string;
  reason: string;
  total_paise: number;
}

export interface HistoryEntry {
  id: number;
  action: "created" | "edited" | "cancelled" | "payment_added" | "payment_voided" | "credit_note_issued" | "discount_given" | "discount_voided" | "receipt_emailed" | "reminder_sent";
  summary: string;
  before_data: unknown;
  changed_at: string;
  changed_by_name: string;
}

export interface BillsTotals {
  billed_paise: number;
  /** Fees only (the firm's income), before GST. */
  fees_paise: number;
  gst_paise: number;
  /** Paid on clients' behalf (not income). */
  reimbursement_paise: number;
  /** Part of what was received that paid back amounts paid on clients' behalf. */
  reimbursed_paise: number;
  credited_paise: number;
  discount_paise: number;
  collected_paise: number;
  outstanding_paise: number;
  outstanding_count: number;
  overdue_paise: number;
  overdue_count: number;
}

export interface BackupStatus {
  enabled: boolean;
  backupDir: string | null;
  canBackUpDatabase: boolean;
  copyDir: string | null;
  lastRunAt: string | null;
  lastDatabaseBackup: string | null;
  lastCopyAt: string | null;
  lastError: string | null;
  running: boolean;
  /** Backup files are locked with a password. */
  locked: boolean;
}

export interface Bill extends Settlement {
  id: number;
  bill_no: string;
  bill_date: string;
  due_date: string | null;
  fy_start: number;
  status: "active" | "cancelled";
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancelled_by_name: string | null;
  /** Once a payment or credit note is attached, the client, date and items can no longer be edited. */
  amounts_locked: boolean;
  /** Paid on the client's behalf (no GST, not income); total = subtotal (fees) + GST + this. */
  reimbursement_paise: number;
  group_name: string | null;
  repeat_id: number | null;
  is_opening: boolean;
  /** The client's advances not used yet. */
  client_advance_paise: number;
  payments: Payment[];
  credit_notes: CreditNoteSummary[];
  discounts: Discount[];
  notes: string | null;
  subtotal_paise: number;
  gst_rate_percent: number;
  gst_paise: number;
  total_paise: number;
  client_id: number;
  client_name: string;
  client_title: string | null;
  /** The name the bill was made with. */
  bill_to: string;
  /** The client's details are different now from those on the bill. */
  client_changed: boolean;
  client_phone: string | null;
  client_email: string | null;
  client_city: string | null;
  client_address: string | null;
  client_gstin: string | null;
  client_pan: string | null;
  client_file_no: string | null;
  created_at: string;
  updated_at: string;
  created_by_name: string;
  updated_by_name: string | null;
  items: BillItem[];
}

/** The acknowledgement receipt for one payment. */
export interface Receipt {
  id: number;
  receipt_no: string;
  paid_on: string;
  amount_paise: number;
  method: PaymentMethod;
  reference: string | null;
  voided_at: string | null;
  bill_id: number;
  bill_no: string;
  bill_date: string;
  client_name: string;
  client_phone: string | null;
  client_email: string | null;
  bill_total_paise: number;
  reduced_paise: number;
  received_before_paise: number;
  balance_after_paise: number;
  kind: "full" | "part";
}
