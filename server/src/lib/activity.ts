import type { RequestHandler } from "express";
import type { Db, Queryable } from "../db/index.js";

/**
 * What each changing function is called in the activity log. A test makes sure that none is missing: a new one has to be
 * given its words here, or be put in NOT_LOGGED because it changes nothing.
 */
export const LABELS: Record<string, string> = {
  "PUT /api/auth/account": "Own account changed",
  "PUT /api/backup/location": "Second backup place changed", "POST /api/backup/run": "Backup made", "PUT /api/backup/password": "Backup password set or changed", "POST /api/backup/password/off": "Backup password turned off",
  "PUT /api/backup/upload": "Backup file added",
  "POST /api/bills": "Bill made", "PUT /api/bills/:id": "Bill changed", "POST /api/bills/:id/cancel": "Bill cancelled",
  "POST /api/bills/:id/credit-notes": "Credit note issued", "POST /api/bills/:id/payments": "Payment recorded", "POST /api/bills/:id/discounts": "Discount given", "POST /api/bills/:id/settle": "Rest of a bill settled",
  "POST /api/discounts/:id/void": "Discount voided", "POST /api/payments/:id/void": "Payment voided", "POST /api/payments/:id/receipt/email": "Receipt emailed",
  "POST /api/advances": "Advance received", "POST /api/advances/use": "Advance used on a bill", "POST /api/advances/:id/void": "Advance voided",
  "POST /api/repeat-bills": "Repeat bill set up", "PUT /api/repeat-bills/:id": "Repeat bill changed", "POST /api/repeat-bills/:id/make": "Repeat bill approved", "POST /api/repeat-bills/:id/skip": "Repeat bill left out",
  "PUT /api/tds/:id/seen": "TDS entry marked against 26AS",
  "POST /api/expenses": "Expense entered", "POST /api/expenses/:id/void": "Expense voided",
  "PUT /api/bank/import": "Bank statement imported", "POST /api/bank/lines/:id/settle": "Bank line recorded on bills", "POST /api/bank/lines/:id/link": "Bank line matched with an entry",
  "POST /api/bank/lines/:id/expense": "Bank line recorded as an expense", "POST /api/bank/lines/:id/ignore": "Bank line set aside", "POST /api/bank/lines/:id/reopen": "Bank line opened again",
  "POST /api/client-files/rebuild": "Client folders written again",
  "POST /api/client-groups": "Group added", "PUT /api/client-groups/:id": "Group changed", "DELETE /api/client-groups/:id": "Group removed",
  "PUT /api/clients/titles": "Mr., Mrs. and kinds of clients set", "POST /api/bills/:id/client-details": "Client details on a bill brought up to date",
  "POST /api/work/:id/docs": "Paper added to work", "DELETE /api/work/:id/docs/:doc": "Paper taken off work", "POST /api/visits": "Client came in", "PUT /api/visits/hours": "Hours for visitors changed", "PUT /api/visits/:id": "Visit changed", "POST /api/visits/:id/done": "Visit done", "POST /api/visits/:id/reopen": "Visit opened again",
  "PUT /api/payroll/attendance/range": "Attendance marked for several days",
  "PUT /api/clients/import": "Clients imported from Excel", "POST /api/clients": "Client added", "PUT /api/clients/:id": "Client changed", "DELETE /api/clients/:id": "Client deleted", "POST /api/clients/:id/restore": "Client restored",
  "PUT /api/settings": "Settings changed", "PUT /api/settings/mail": "Email settings changed", "POST /api/settings/mail/test": "Test email sent", "PUT /api/settings/logo": "Logo changed", "PUT /api/settings/mark": "Symbol changed", "DELETE /api/settings/logo": "Logo removed", "DELETE /api/settings/mark": "Symbol removed",
  "PUT /api/signature": "Signature uploaded", "POST /api/data-key/new": "Unreadable PAN and account numbers emptied", "POST /api/signature/remove": "Signature removed", "PUT /api/signature/where": "Documents to sign changed",
  "POST /api/payroll/employees": "Employee added", "PUT /api/payroll/employees/:id": "Employee changed", "POST /api/payroll/employees/:id/salary": "Salary changed", "POST /api/payroll/advances": "Salary advance given", "POST /api/payroll/advances/:id/void": "Salary advance removed",
  "PUT /api/payroll/attendance": "Attendance marked", "POST /api/payroll/attendance/fill": "Everyone marked present", "PUT /api/payroll/attendance/rules": "Attendance rules changed", "PUT /api/payroll/attendance/pin/:employeeId": "Attendance PIN changed", "POST /api/payroll/attendance/devices": "Computer approved for staff attendance", "DELETE /api/payroll/attendance/devices/:id": "Computer removed from staff attendance", "POST /api/payroll/holidays": "Holiday added", "DELETE /api/payroll/holidays/:day": "Holiday removed", "PUT /api/payroll/leave/:employeeId": "Leave allowance changed", "PUT /api/payroll/months/:month/lines/:employeeId": "Salary inputs changed", "POST /api/payroll/months/:month/bonus": "Bonus entered",
  "POST /api/payroll/months/:month/finalise": "Payroll finalised", "POST /api/payroll/months/:month/reopen": "Payroll reopened", "POST /api/payroll/lines/:id/pay": "Salary marked as paid", "POST /api/payroll/lines/:id/unpay": "Salary payment undone", "POST /api/payroll/lines/:id/email": "Payslip emailed",
  "PUT /api/payroll/settings": "Payroll settings changed", "POST /api/payroll/partners": "Partner added", "PUT /api/payroll/partners/:id": "Partner changed", "POST /api/payroll/partner-entries": "Partner credited", "POST /api/payroll/partner-entries/:id/pay": "Partner paid", "POST /api/payroll/partner-entries/:id/void": "Partner entry removed",
  "POST /api/reminders/email": "Reminder emailed", "POST /api/reminders/whatsapp": "Reminder opened in WhatsApp", "PUT /api/reminders/clients/:id": "Reminders switched for a client", "PUT /api/reminders/bills/:id": "Reminders switched for a bill", "PUT /api/reminders/settings": "Reminder settings changed",
  "POST /api/services": "Service added", "PUT /api/services/:id": "Service changed", "PUT /api/setup/skip": "Setup step left for later", "PUT /api/tally/ledgers": "Tally ledger names changed",
  "POST /api/users": "Staff account added", "PATCH /api/users/:id": "Staff account changed",
  "POST /api/work": "Work added", "PUT /api/work/:id": "Work changed", "PUT /api/work/:id/status": "Work status changed", "PUT /api/work/:id/progress": "Work updated", "PUT /api/work/:id/docs/:doc": "Document ticked", "DELETE /api/work/:id": "Work removed", "POST /api/work/:id/ask": "Documents asked for",
  "POST /api/doc-types": "Document added to the list", "PUT /api/doc-types/:id": "Document on the list changed", "POST /api/dsc": "DSC added", "PUT /api/dsc/:id": "DSC changed", "POST /api/dsc/:id/move": "DSC given out or returned",
  "PUT /api/status/:id/client": "Client's services and contacts changed",
  "POST /api/office/notes": "Note written", "PUT /api/office/notes/:id": "Note changed", "POST /api/office/notes/:id/done": "Note done", "POST /api/office/checks/ok": "Same details looked at and right",
  "POST /api/office/computers/waiting/:id/allow": "Computer connected", "DELETE /api/office/computers/waiting/:id": "Computer refused", "PUT /api/office/computers/:id": "Computer changed", "DELETE /api/office/computers/:id": "Computer removed",
  "POST /api/office/regular": "Regular work set up", "PUT /api/office/regular/:id": "Regular work changed",
  "POST /api/office/deadlines": "Deadline added", "PUT /api/office/deadlines/:id": "Deadline changed", "PUT /api/office/deadlines/:id/date": "Due date moved", "POST /api/office/deadlines/checked": "Legal due dates checked",
};
/** Functions that change nothing, or are logged where they happen (log in, forgotten password). */
export const NOT_LOGGED = ["POST /api/auth/login", "POST /api/auth/forgot", "POST /api/auth/reset", "POST /api/settings/mail/detect", "POST /api/payroll/partner-entries/preview", "POST /api/reminders/draft", "POST /api/setup/check", "POST /api/backup/check", "POST /api/backup/restore", "POST /api/signature/view", "POST /api/attend", "POST /api/computers/ask",
  "POST /api/desk/open", "POST /api/desk/work", "PUT /api/desk/work/:id/progress", "PUT /api/desk/work/:id/docs/:doc", "POST /api/desk/notes", "POST /api/desk/notes/:id/done"];

const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
/** Whose or which: the numbers and names in the answer. Never what was typed, which may hold a password. */
function detailOf(b: any): string | null {
  if (!b || typeof b !== "object") return null;
  const one = Array.isArray(b.items) && b.items.length === 1 && !b.bill_no && !b.log_detail ? b.items[0] : b;
  const parts = [one.bill_no && `Bill ${one.bill_no}`, one.cn_no, one.adv_no, one.client_name, one.holder && `DSC of ${one.holder}`, one.title, !one.client_name && one.name, one.category, one.label, !one.title && one.text, one.sent_to && `to ${one.sent_to}`, one.log_detail,
    Number.isInteger(one.total_paise) && one.bill_no ? rupees(one.total_paise) : Number.isInteger(one.amount_paise) ? rupees(one.amount_paise) : null];
  const text = parts.filter((p) => typeof p === "string" && p).join(", ");
  return text ? text.slice(0, 400) : null;
}

export async function logActivity(q: Queryable, user: { id: number | null; full_name: string } | null, what: string, detail: string | null = null): Promise<void> {
  await q.query("INSERT INTO activity (user_id, who, what, detail) VALUES ($1, $2, $3, $4)", [user?.id ?? null, user?.full_name ?? "The software", what, detail]);
}

/** Notes every change that succeeded. Placed after the login check. */
export function recordActivity(db: Db): RequestHandler {
  return (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") return next();
    let body: any = null;
    const json = res.json.bind(res);
    res.json = (b: any) => {
      body = b;
      // The note is saved before the answer goes out, so that a change is never seen without it.
      const path = `${req.baseUrl}${req.route?.path === "/" ? "" : (req.route?.path ?? "")}`;
      const what = LABELS[`${req.method} ${path}`];
      if (res.statusCode >= 400 || !what || b?.saved === false) return json(b);
      void logActivity(db, req.user ?? null, what, detailOf(body)).catch((e) => console.error("activity log:", (e as Error).message)).then(() => json(b));
      return res;
    };
    const end = res.end.bind(res) as (...a: any[]) => any;
    // Deletions answer without a body.
    (res as any).end = (...a: any[]) => {
      const what = LABELS[`${req.method} ${req.baseUrl}${req.route?.path ?? ""}`];
      if (res.statusCode === 204 && what) { void logActivity(db, req.user ?? null, what, req.logDetail ?? null).catch(() => {}).then(() => end(...a)); return res; }
      return end(...a);
    };
    next();
  };
}
declare module "express-serve-static-core" {
  interface Request { /** For the activity log, when the answer has no body to read it from. */ logDetail?: string }
}
