import type { Queryable } from "../db/index.js";
import type { Settings } from "../routes/settings.js";
import { METHOD_LABELS, money, type PaymentMethod } from "./format.js";
import { HttpError } from "./errors.js";
import { monthEnd, monthLabel } from "./payroll.js";

/**
 * Export to TallyPrime as two XML files: masters (ledgers) and vouchers. In Tally: Alt+O (Import) > Masters, then
 * Alt+O (Import) > Transactions.
 *
 *   Bill         Sales        client Dr; fees, GST, amounts paid on the client's behalf Cr
 *   Payment      Receipt      cash or bank Dr; client Cr (against the bill)
 *   Credit note  Credit Note  fees, GST Dr; client Cr
 *   Discount     Journal      discount Dr; client Cr
 *   Salaries     Journal      one for each finalised month; paying one is a Payment
 *   Advance      Payment
 *   Partners     Journal      remuneration or interest Dr; TDS and the partner's current account Cr; paying it is a Payment
 *
 * Cancelled bills and voided payments, discounts, advances and partner entries are left out.
 *
 * Every voucher has a REMOTEID that never changes, so Tally recognises one it already has instead of adding it twice.
 * Amounts inside are paise with debit positive; Tally's own sign (debit negative) is applied when the XML is written.
 */

export const LEDGERS = {
  fees: { label: "Professional fees", parent: "Sales Accounts" },
  cash: { label: "Cash", parent: "Cash-in-Hand" },
  bank: { label: "Bank (UPI, transfer, cheque, card)", parent: "Bank Accounts" },
  other: { label: "Payments marked “Other”", parent: "Suspense A/c" },
  discount: { label: "Discount given", parent: "Indirect Expenses" },
  reimbursement: { label: "Paid on clients’ behalf", parent: "Loans & Advances (Asset)" },
  cgst: { label: "CGST", parent: "Duties & Taxes" },
  sgst: { label: "SGST", parent: "Duties & Taxes" },
  igst: { label: "IGST", parent: "Duties & Taxes" },
  tds_receivable: { label: "TDS receivable", parent: "Loans & Advances (Asset)" },
  salary: { label: "Salary expense", parent: "Indirect Expenses" },
  salary_payable: { label: "Salary payable", parent: "Current Liabilities" },
  advance: { label: "Advance to employees", parent: "Loans & Advances (Asset)" },
  pt: { label: "Professional tax payable", parent: "Duties & Taxes" },
  tds_salary: { label: "TDS on salary payable", parent: "Duties & Taxes" },
  deductions: { label: "Other salary deductions", parent: "Current Liabilities" },
  remuneration: { label: "Partners’ remuneration, bonus, commission", parent: "Indirect Expenses" },
  partner_interest: { label: "Partners’ interest", parent: "Indirect Expenses" },
  tds_partner: { label: "TDS on partners payable", parent: "Duties & Taxes" },
} as const;
export type LedgerKey = keyof typeof LEDGERS;
export const LEDGER_KEYS = Object.keys(LEDGERS) as LedgerKey[];
/** Used only by payroll, so left out of a copy without it. */
export const PAYROLL_LEDGERS: LedgerKey[] = ["salary", "salary_payable", "advance", "pt", "tds_salary", "deductions", "remuneration", "partner_interest", "tds_partner"];
/** Ledgers every Tally company already has. */
const BUILT_IN = new Set(["cash", "profit & loss a/c"]);

export async function loadLedgers(q: Queryable, org: Settings): Promise<Record<LedgerKey, string>> {
  const { rows } = await q.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'tally\\_%'");
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(LEDGER_KEYS.map((k) => [k, m[`tally_${k}`] || (k === "bank" ? org.bank_name || "Bank Account" : LEDGERS[k].label)])) as Record<LedgerKey, string>;
}

interface Entry { ledger: string; /** Paise, debit positive. */ amount: number; bill?: { name: string; type: "New Ref" | "Agst Ref" | "Advance" } }
export interface TallyVoucher { id: string; type: "Sales" | "Receipt" | "Credit Note" | "Journal" | "Payment"; date: string; number: string; party: string | null; narration: string; entries: Entry[] }
export interface TallyLedger { name: string; parent: string; client?: { address: string | null; city: string | null; phone: string | null; email: string | null; pan: string | null; gstin: string | null }; pan?: string | null }
export interface TallyExport { ledgers: TallyLedger[]; vouchers: TallyVoucher[]; warnings: string[] }

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const same = (s: string) => clean(s).toLowerCase();

/** Everything dated from `from` to `to` (inclusive), as ledgers and balanced vouchers. */
export async function collectTally(q: Queryable, org: Settings, from: string, to: string, payroll: boolean): Promise<TallyExport> {
  const L = await loadLedgers(q, org);
  const warnings: string[] = [];
  const vouchers: TallyVoucher[] = [];
  const used = new Map<string, TallyLedger>();
  const own = (k: LedgerKey) => {
    used.set(same(L[k]), { name: clean(L[k]), parent: LEDGERS[k].parent });
    return clean(L[k]);
  };
  const moneyLedger = (method: string) => own(method === "cash" ? "cash" : method === "other" ? "other" : "bank");

  // Tally needs one name per ledger. The first client (or partner) with a name keeps it; a later one gets its file
  // number or id added. Worked out over everyone, so a name does not depend on the period being exported.
  const taken = new Set(LEDGER_KEYS.map((k) => same(L[k])));
  const unique = (name: string, tag: string) => {
    let n = clean(name);
    if (taken.has(same(n))) n = `${n} (${tag})`;
    taken.add(same(n));
    return n;
  };
  const partners = payroll ? (await q.query<any>("SELECT id, name, pan FROM partners ORDER BY id")).rows : [];
  const partnerName = new Map<number, string>(partners.map((p: any) => [p.id, unique(`${p.name} - Current A/c`, `partner ${p.id}`)]));
  const clients = (await q.query<any>("SELECT id, name, file_no, address, city, phone, email, pan, gstin FROM clients ORDER BY id")).rows;
  const clientName = new Map<number, string>();
  for (const c of clients) clientName.set(c.id, unique(c.name, taken.has(same(`${c.name} (${c.file_no})`)) || !c.file_no ? `client ${c.id}` : c.file_no));
  const clientById = new Map<number, any>(clients.map((c: any) => [c.id, c]));
  const client = (id: number) => {
    const c = clientById.get(id);
    const name = clientName.get(id)!;
    used.set(same(name), { name, parent: "Sundry Debtors", client: c });
    return name;
  };

  const homeState = /\((\d{2})\)/.exec(org.org_state ?? "")?.[1] ?? org.org_gstin?.slice(0, 2);
  /** GST as CGST and SGST, or as IGST for a client registered in another state. */
  const gst = (paise: number, clientId: number): Entry[] => {
    if (!paise) return [];
    const state = clientById.get(clientId).gstin?.slice(0, 2);
    if (state && homeState && state !== homeState) return [{ ledger: own("igst"), amount: paise }];
    const half = Math.floor(paise / 2);
    return [{ ledger: own("cgst"), amount: half }, { ledger: own("sgst"), amount: paise - half }];
  };
  const negative = (es: Entry[]) => es.map((e) => ({ ...e, amount: -e.amount }));
  const add = (v: TallyVoucher) => {
    v.entries = v.entries.filter((e) => e.amount !== 0);
    const off = v.entries.reduce((t, e) => t + e.amount, 0);
    if (off !== 0) throw new HttpError(500, `${v.type} ${v.number} does not balance (difference ${money(off)}), so nothing was exported`);
    if (v.entries.length) vouchers.push(v);
  };
  const range = [from, to];

  // ---- Bills
  const bills = (
    await q.query<any>(
      `SELECT b.id, b.bill_no, b.bill_date::text AS date, b.client_id, b.subtotal_paise, b.gst_paise, b.reimbursement_paise, b.total_paise,
              (SELECT string_agg(i.description || COALESCE(' (FY ' || i.fy_start || '-' || lpad(((i.fy_start + 1) % 100)::text, 2, '0') || ')', ''), '; ' ORDER BY i.id)
               FROM bill_items i WHERE i.bill_id = b.id) AS items
       FROM bills b WHERE b.status = 'active' AND NOT b.is_opening AND b.total_paise > 0 AND b.bill_date BETWEEN $1::date AND $2::date ORDER BY b.bill_date, b.id`,
      range,
    )
  ).rows;
  for (const b of bills) {
    const party = client(b.client_id);
    add({
      id: `bill-${b.id}`, type: "Sales", date: b.date, number: b.bill_no, party, narration: `Bill ${b.bill_no}: ${b.items ?? ""}`,
      entries: [
        { ledger: party, amount: b.total_paise, bill: { name: b.bill_no, type: "New Ref" } },
        ...(b.subtotal_paise ? [{ ledger: own("fees"), amount: -b.subtotal_paise }] : []),
        ...negative(gst(b.gst_paise, b.client_id)),
        ...(b.reimbursement_paise ? [{ ledger: own("reimbursement"), amount: -b.reimbursement_paise }] : []),
      ],
    });
  }

  // ---- Receipts, discounts, credit notes. Those of a cancelled bill are left out with it.
  const pays = (
    await q.query<any>(
      `SELECT p.id, p.receipt_no, p.paid_on::text AS date, p.amount_paise, p.method, p.reference, b.bill_no, b.bill_date::text AS bill_date, b.client_id, a.adv_no
       FROM payments p JOIN bills b ON b.id = p.bill_id LEFT JOIN advances a ON a.id = p.advance_id
       WHERE p.voided_at IS NULL AND b.status = 'active' AND p.paid_on BETWEEN $1::date AND $2::date ORDER BY p.paid_on, p.id`,
      range,
    )
  ).rows;
  for (const p of pays) {
    const party = client(p.client_id);
    if (p.method === "tds" || p.method === "advance") {
      // No money moves: the tax becomes receivable, or the advance already in the client's account is set off against the bill.
      add({
        id: `receipt-${p.id}`, type: "Journal", date: p.date, number: p.receipt_no, party,
        narration: p.method === "tds" ? `TDS deducted by the client on bill ${p.bill_no}` : `Advance ${p.adv_no} set off against bill ${p.bill_no}`,
        entries: [
          p.method === "tds" ? { ledger: own("tds_receivable"), amount: p.amount_paise } : { ledger: party, amount: p.amount_paise, bill: { name: p.adv_no, type: "Agst Ref" } },
          { ledger: party, amount: -p.amount_paise, bill: { name: p.bill_no, type: "Agst Ref" } },
        ],
      });
      continue;
    }
    add({
      id: `receipt-${p.id}`, type: "Receipt", date: p.date, number: p.receipt_no, party,
      narration: `Received by ${METHOD_LABELS[p.method as PaymentMethod] ?? p.method}${p.reference ? `, ref. ${p.reference}` : ""} against bill ${p.bill_no}`,
      entries: [
        { ledger: party, amount: -p.amount_paise, bill: { name: p.bill_no, type: "Agst Ref" } },
        { ledger: moneyLedger(p.method), amount: p.amount_paise },
      ],
    });
  }
  const advances = (
    await q.query<any>("SELECT id, adv_no, received_on::text AS date, amount_paise, method, reference, client_id FROM advances WHERE voided_at IS NULL AND received_on BETWEEN $1::date AND $2::date ORDER BY received_on, id", range)
  ).rows;
  for (const a of advances) {
    add({
      id: `clientadvance-${a.id}`, type: "Receipt", date: a.date, number: a.adv_no, party: client(a.client_id),
      narration: `Advance received by ${METHOD_LABELS[a.method as PaymentMethod]}${a.reference ? `, ref. ${a.reference}` : ""}`,
      entries: [{ ledger: client(a.client_id), amount: -a.amount_paise, bill: { name: a.adv_no, type: "Advance" } }, { ledger: moneyLedger(a.method), amount: a.amount_paise }],
    });
  }
  const discounts = (
    await q.query<any>(
      `SELECT d.id, d.given_on::text AS date, d.amount_paise, d.reason, b.bill_no, b.client_id FROM discounts d JOIN bills b ON b.id = d.bill_id
       WHERE d.voided_at IS NULL AND b.status = 'active' AND d.given_on BETWEEN $1::date AND $2::date ORDER BY d.given_on, d.id`,
      range,
    )
  ).rows;
  for (const d of discounts) {
    const party = client(d.client_id);
    add({
      id: `discount-${d.id}`, type: "Journal", date: d.date, number: `DISC/${d.id}`, party, narration: `Discount on bill ${d.bill_no}: ${d.reason}`,
      entries: [{ ledger: own("discount"), amount: d.amount_paise }, { ledger: party, amount: -d.amount_paise, bill: { name: d.bill_no, type: "Agst Ref" } }],
    });
  }
  const notes = (
    await q.query<any>(
      `SELECT n.id, n.cn_no, n.cn_date::text AS date, n.reason, n.subtotal_paise, n.gst_paise, n.total_paise, b.bill_no, b.client_id
       FROM credit_notes n JOIN bills b ON b.id = n.bill_id WHERE b.status = 'active' AND n.cn_date BETWEEN $1::date AND $2::date ORDER BY n.cn_date, n.id`,
      range,
    )
  ).rows;
  for (const n of notes) {
    const party = client(n.client_id);
    add({
      id: `creditnote-${n.id}`, type: "Credit Note", date: n.date, number: n.cn_no, party, narration: `Credit note against bill ${n.bill_no}: ${n.reason}`,
      entries: [
        { ledger: party, amount: -n.total_paise, bill: { name: n.bill_no, type: "Agst Ref" } },
        ...(n.total_paise - n.gst_paise ? [{ ledger: own("fees"), amount: n.total_paise - n.gst_paise }] : []),
        ...gst(n.gst_paise, n.client_id),
      ],
    });
  }

  const gone = (
    await q.query<{ bills: string | null; receipts: string | null }>(
      `SELECT (SELECT string_agg(bill_no, ', ' ORDER BY id) FROM bills WHERE status = 'cancelled' AND bill_date BETWEEN $1::date AND $2::date) AS bills,
              (SELECT string_agg(p.receipt_no, ', ' ORDER BY p.id) FROM payments p WHERE p.voided_at IS NOT NULL AND p.paid_on BETWEEN $1::date AND $2::date) AS receipts`,
      range,
    )
  ).rows[0];
  if (gone.bills) warnings.push(`Cancelled, so left out: bill ${gone.bills}. If Tally already has one of these, cancel it there too.`);
  if (gone.receipts) warnings.push(`Voided, so left out: receipt ${gone.receipts}. If Tally already has one of these, delete it there too.`);
  if (pays.some((p: any) => p.method === "other")) warnings.push(`Payments marked “Other” go to ${L.other}. Move them to the right ledger in Tally.`);

  // ---- Payroll: finalised months only
  if (payroll) {
    const lines = (
      await q.query<any>(
        `SELECT l.*, to_char(l.month, 'YYYY-MM') AS m, l.paid_on::text AS paid FROM payroll_lines l ORDER BY l.month, lower(l.employee_name), l.employee_id`,
      )
    ).rows;
    const inRange = (d: string | null) => d !== null && d >= from && d <= to;
    for (const m of [...new Set<string>(lines.map((l: any) => l.m))].filter((x) => inRange(monthEnd(x)))) {
      const of = lines.filter((l: any) => l.m === m);
      const sum = (k: string) => of.reduce((t: number, l: any) => t + l[k], 0);
      const credit = (key: LedgerKey, col: string): Entry[] => (sum(col) ? [{ ledger: own(key), amount: -sum(col) }] : []);
      add({
        id: `salary-${m}`, type: "Journal", date: monthEnd(m), number: `SAL/${m}`, party: null,
        narration: `Salary for ${monthLabel(m)}: ${of.map((l: any) => `${l.employee_name} ${money(l.net_paise)}`).join(", ")} (net)`,
        entries: [
          ...(sum("gross_paise") ? [{ ledger: own("salary"), amount: sum("gross_paise") }] : []),
          ...credit("pt", "pt_paise"), ...credit("tds_salary", "tds_paise"), ...credit("advance", "recovery_paise"), ...credit("deductions", "deduction_paise"), ...credit("salary_payable", "net_paise"),
        ],
      });
    }
    for (const l of lines.filter((x: any) => inRange(x.paid) && x.net_paise > 0)) {
      add({
        id: `salarypaid-${l.m}-${l.employee_id}`, type: "Payment", date: l.paid, number: `SALPAY/${l.m}/${l.employee_id}`, party: null,
        narration: `Salary of ${l.employee_name} for ${monthLabel(l.m)} paid by ${METHOD_LABELS[l.paid_method as PaymentMethod] ?? l.paid_method}${l.paid_reference ? `, ref. ${l.paid_reference}` : ""}`,
        entries: [{ ledger: own("salary_payable"), amount: l.net_paise }, { ledger: moneyLedger(l.paid_method), amount: -l.net_paise }],
      });
    }
    const advances = (
      await q.query<any>(
        `SELECT a.id, a.given_on::text AS date, a.amount_paise, a.method, a.reference, e.name FROM salary_advances a JOIN employees e ON e.id = a.employee_id
         WHERE a.voided_at IS NULL AND a.given_on BETWEEN $1::date AND $2::date ORDER BY a.given_on, a.id`,
        range,
      )
    ).rows;
    for (const a of advances) {
      add({
        id: `advance-${a.id}`, type: "Payment", date: a.date, number: `ADV/${a.id}`, party: null, narration: `Advance to ${a.name}${a.reference ? `, ref. ${a.reference}` : ""}`,
        entries: [{ ledger: own("advance"), amount: a.amount_paise }, { ledger: moneyLedger(a.method), amount: -a.amount_paise }],
      });
    }
    const entries = (await q.query<any>("SELECT e.*, e.entry_date::text AS date, e.paid_on::text AS paid FROM partner_entries e WHERE e.voided_at IS NULL ORDER BY e.entry_date, e.id")).rows;
    for (const e of entries) {
      const name = partnerName.get(e.partner_id)!;
      const partner = () => {
        used.set(same(name), { name, parent: "Capital Account", pan: partners.find((p: any) => p.id === e.partner_id)?.pan });
        return name;
      };
      const net = e.amount_paise - e.tds_paise;
      if (inRange(e.date))
        add({
          id: `partner-${e.id}`, type: "Journal", date: e.date, number: `PTR/${e.id}`, party: null, narration: `${e.kind[0].toUpperCase()}${e.kind.slice(1)}${e.narration ? `: ${e.narration}` : ""}`,
          entries: [
            { ledger: own(e.kind === "interest" ? "partner_interest" : "remuneration"), amount: e.amount_paise },
            ...(e.tds_paise ? [{ ledger: own("tds_partner"), amount: -e.tds_paise }] : []),
            ...(net ? [{ ledger: partner(), amount: -net }] : []),
          ],
        });
      if (inRange(e.paid) && net)
        add({
          id: `partnerpaid-${e.id}`, type: "Payment", date: e.paid, number: `PTRPAY/${e.id}`, party: null, narration: `Paid to partner${e.paid_reference ? `, ref. ${e.paid_reference}` : ""}`,
          entries: [{ ledger: partner(), amount: net }, { ledger: moneyLedger(e.paid_method), amount: -net }],
        });
    }
    const last = (await q.query<{ m: string | null }>("SELECT to_char(MAX(month), 'YYYY-MM') AS m FROM payroll_runs")).rows[0].m;
    const staff = (await q.query("SELECT 1 FROM employees WHERE joined_on <= $1::date", [to])).rowCount;
    if (staff && (!last || monthEnd(last) < to)) warnings.push(last ? `Salaries are included up to ${monthLabel(last)}. Later months are not finalised yet.` : "No month's salaries are finalised yet, so none are included.");
  }

  vouchers.sort((a, b) => a.date.localeCompare(b.date));
  const ledgers = [...used.values()].filter((l) => !BUILT_IN.has(same(l.name))).sort((a, b) => a.parent.localeCompare(b.parent) || a.name.localeCompare(b.name));
  return { ledgers, vouchers, warnings };
}

/* ---- XML ------------------------------------------------------------- */

/** XML text in plain ASCII (other characters as numbers), so the file reads the same whatever encoding Tally assumes. */
const x = (s: string) =>
  clean(s).replace(/₹\s?/g, "Rs. ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
    .replace(/[^\x20-\x7e]/gu, (c) => `&#${c.codePointAt(0)};`);
const tag = (name: string, value: string | null | undefined) => (value ? `<${name}>${x(value)}</${name}>` : "");
const envelope = (report: string, messages: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\r\n<ENVELOPE>\r\n<HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>\r\n<BODY><IMPORTDATA>\r\n<REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC>\r\n<REQUESTDATA>\r\n${messages
    .map((m) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">\r\n${m}\r\n</TALLYMESSAGE>`)
    .join("\r\n")}\r\n</REQUESTDATA>\r\n</IMPORTDATA></BODY>\r\n</ENVELOPE>\r\n`;

export function mastersXml(ledgers: TallyLedger[]): string {
  return envelope(
    "All Masters",
    ledgers.map((l) => {
      const c = l.client;
      const address = [...(c?.address?.split(/\r?\n/) ?? []), c?.city ?? ""].map(clean).filter(Boolean);
      return [
        `<LEDGER NAME="${x(l.name)}" ACTION="Create">`,
        `<NAME.LIST TYPE="String"><NAME>${x(l.name)}</NAME></NAME.LIST>`,
        `<PARENT>${x(l.parent)}</PARENT>`,
        address.length ? `<ADDRESS.LIST TYPE="String">${address.map((a) => tag("ADDRESS", a)).join("")}</ADDRESS.LIST>` : "",
        c ? "<COUNTRYNAME>India</COUNTRYNAME><ISBILLWISEON>Yes</ISBILLWISEON>" : "",
        tag("LEDGERMOBILE", c?.phone), tag("EMAIL", c?.email), tag("INCOMETAXNUMBER", c?.pan ?? l.pan),
        c?.gstin ? `<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>${tag("PARTYGSTIN", c.gstin)}` : "",
        "</LEDGER>",
      ].filter(Boolean).join("\r\n");
    }),
  );
}

/** `copyId` makes the voucher ids different for each installed copy of this software. */
export function vouchersXml(vouchers: TallyVoucher[], copyId: string): string {
  const amount = (paise: number) => (paise / 100).toFixed(2);
  return envelope(
    "Vouchers",
    vouchers.map((v) => {
      const date = v.date.replaceAll("-", "");
      return [
        `<VOUCHER REMOTEID="${x(`${copyId}-${v.id}`)}" VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
        `<DATE>${date}</DATE><EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
        `<VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME><VOUCHERNUMBER>${x(v.number)}</VOUCHERNUMBER><REFERENCE>${x(v.number)}</REFERENCE>`,
        tag("PARTYLEDGERNAME", v.party), `<NARRATION>${x(v.narration)}</NARRATION>`,
        "<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE>",
        // Tally writes a debit as a negative amount with ISDEEMEDPOSITIVE = Yes.
        ...v.entries.map(
          (e) =>
            `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${x(e.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${e.amount > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${amount(-e.amount)}</AMOUNT>${
              e.bill ? `<BILLALLOCATIONS.LIST><NAME>${x(e.bill.name)}</NAME><BILLTYPE>${e.bill.type}</BILLTYPE><AMOUNT>${amount(-e.amount)}</AMOUNT></BILLALLOCATIONS.LIST>` : ""
            }</ALLLEDGERENTRIES.LIST>`,
        ),
        "</VOUCHER>",
      ].filter(Boolean).join("\r\n");
    }),
  );
}
