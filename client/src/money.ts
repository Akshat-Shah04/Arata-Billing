// Money is always whole paise inside the app (the server uses the same rule).
// Only the screens show rupees.

const rupeeFormat = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export const formatRupees = (paise: number) => rupeeFormat.format(paise / 100);

/** "1234.5" -> 123450. Returns null if the text is not a valid amount. Uses text, not floats. */
export function rupeesToPaise(text: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
}

/** 123450 -> "1234.50" (for putting into an input box). */
export function paiseToInput(paise: number): string {
  const whole = Math.floor(paise / 100);
  const frac = String(paise % 100).padStart(2, "0");
  return `${whole}.${frac}`;
}

/** Same integer maths as the server, used for the live preview on the bill form. */
export function calculateTotals(lines: { quantity: number; unit_price_paise: number; kind?: ItemKind }[], gstRatePercent: number) {
  // GST is charged on fees only; amounts paid on the client's behalf are added after it.
  const subtotal = lines.filter((l) => l.kind !== "reimbursement").reduce((sum, l) => sum + l.quantity * l.unit_price_paise, 0);
  const reimbursement = lines.filter((l) => l.kind === "reimbursement").reduce((sum, l) => sum + l.quantity * l.unit_price_paise, 0);
  const rateBp = Math.round(gstRatePercent * 100);
  const gst = Math.floor((subtotal * rateBp + 5000) / 10000);
  return { subtotal_paise: subtotal, gst_paise: gst, reimbursement_paise: reimbursement, total_paise: subtotal + gst + reimbursement };
}

/** "fee" = the firm's charge; "reimbursement" = money the firm paid on the client's behalf (no GST, not income). */
export type ItemKind = "fee" | "reimbursement";

/** Indian financial year (1 Apr - 31 Mar) that a YYYY-MM-DD date falls in, as its start year. 2026-02-10 -> 2025. */
export function fyStartOf(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso);
  if (!m) return null;
  return Number(m[1]) - (Number(m[2]) < 4 ? 1 : 0);
}

/** 2026 -> "2026-27" */
export const fyLabel = (fyStart: number) => `${fyStart}-${String(fyStart + 1).slice(2)}`;

/** "2025-26", "25-26", "2025-2026", "FY 2025-26" or "2025" -> 2025. Null when it is not a financial year from 1990-91 on. */
export function parseFy(text: string): number | null {
  const m = /^(?:F\.?Y\.?\s*)?(\d{4}|\d{2})(?:\s*[-/–]\s*(\d{4}|\d{2}))?$/i.exec(text.trim());
  if (!m || (m[1].length === 2 && !m[2])) return null;
  const start = m[1].length === 4 ? Number(m[1]) : Number(m[1]) + (Number(m[1]) >= 90 ? 1900 : 2000);
  if (m[2] && Number(m[2]) !== (m[2].length === 4 ? start + 1 : (start + 1) % 100)) return null; // 2025-27 is not one year
  return start >= 1990 && start <= 2200 ? start : null;
}

export const todayISO = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in local time

export const formatDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** ₹15,000 when there are no paise, for lists and large figures. Bills and receipts always show the paise. */
export const rupees = (paise: number) => formatRupees(paise).replace(/\.00$/, "");
/** "6 Jan", with the year only when it is not near. */
export function dayText(iso: string): string {
  const near = Math.abs(Date.parse(iso) - Date.now()) < 300 * 86_400_000;
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC", ...(near ? {} : { year: "numeric" }) });
}
