import ExcelJS from "exceljs";
import type { Settings } from "../routes/settings.js";
import { fyLabel } from "./fy.js";
import type { PayLine } from "./payroll.js";

/**
 * The year's payroll in Excel: Salary register (finalised months only), Month by month (with the tax to deposit),
 * Partners and Checks. Every total is a formula, so it follows any row that is filtered, corrected or added.
 */
const RUPEES = "#,##,##0.00;[Red]-#,##,##0.00";
const r = (paise: number) => paise / 100;
const asDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const NAVY = "FF1B2F7F";

function header(row: ExcelJS.Row) {
  row.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  row.height = 32;
}
function total(row: ExcelJS.Row) {
  row.eachCell({ includeEmpty: true }, (c) => {
    c.font = { bold: true };
    c.border = { top: { style: "thin" }, bottom: { style: "double" } };
  });
}
function title(ws: ExcelJS.Worksheet, org: Settings, text: string) {
  ws.getCell("A1").value = org.org_name || "Payroll";
  ws.getCell("A1").font = { bold: true, size: 14, color: { argb: NAVY } };
  ws.getCell("A2").value = text;
  ws.getCell("A2").font = { color: { argb: "FF51649F" } };
  ws.getCell("A3").value = [org.org_address.replace(/\s*\n\s*/g, " "), [org.org_mobile, org.org_mobile2].filter(Boolean).join(", "), org.org_email, org.org_registration].filter(Boolean).join("  |  ");
  ws.getCell("A3").font = { size: 9, color: { argb: "FF51649F" } };
}

type Partners = { entries: any[] };

export async function payrollXlsx(fy: number, lines: (PayLine & { month: string })[], partners: Partners, org: Settings): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = org.org_name || "Billing Software";
  const period = `FY ${fyLabel(fy)}`;

  // ---- Salary register. Column letters are used by the formulas on the other sheets.
  const reg = wb.addWorksheet("Salary register", { views: [{ state: "frozen", xSplit: 2, ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToHeight: 0, paperSize: 9 } });
  title(reg, org, `Salary register, ${period} (finalised months)`);
  const cols = ["Month", "Employee", "PAN", "Days in month", "Paid days", "Basic", "HRA", "Other allowances", "Bonus / overtime", "Salary cut", "Gross", "Profession tax", "TDS", "Advance taken back", "Other deductions", "Net", "Paid on", "How paid", "Reference"];
  reg.getRow(4).values = cols;
  header(reg.getRow(4));
  [12, 26, 13, 9, 8, 13, 13, 13, 13, 13, 14, 11, 11, 13, 13, 14, 12, 13, 22].forEach((w, i) => (reg.getColumn(i + 1).width = w));
  const F = 5;
  lines.forEach((l, i) => {
    const n = F + i;
    const row = reg.getRow(n);
    row.values = [asDate(`${l.month}-01`), l.employee_name, l.pan ?? "", l.days_in_month, l.paid_days, r(l.basic_paise), r(l.hra_paise), r(l.other_paise), r(l.bonus_paise), r(l.cut_paise),
      { formula: `SUM(F${n}:I${n})-J${n}`, result: r(l.gross_paise) }, r(l.pt_paise), r(l.tds_paise), r(l.recovery_paise), r(l.deduction_paise),
      { formula: `K${n}-SUM(L${n}:O${n})`, result: r(l.net_paise) }, l.paid_on ? asDate(l.paid_on) : "", l.paid_method?.replace("_", " ") ?? "", l.paid_reference ?? ""];
    row.getCell(1).numFmt = "mmm yyyy";
    row.getCell(17).numFmt = "dd/mm/yyyy";
    for (let c = 6; c <= 16; c++) row.getCell(c).numFmt = RUPEES;
  });
  const L = Math.max(F, F + lines.length - 1);
  const T = L + 1;
  const key = ["basic_paise", "hra_paise", "other_paise", "bonus_paise", "cut_paise", "gross_paise", "pt_paise", "tds_paise", "recovery_paise", "deduction_paise", "net_paise"] as const;
  const sumOf = (k: (typeof key)[number], xs = lines) => r(xs.reduce((t, l) => t + l[k], 0));
  reg.getRow(T).getCell(1).value = "Total";
  key.forEach((k, i) => {
    const c = reg.getRow(T).getCell(6 + i);
    const col = String.fromCharCode(70 + i);
    c.value = { formula: `SUM(${col}${F}:${col}${L})`, result: sumOf(k) };
    c.numFmt = RUPEES;
  });
  for (let c = 1; c <= cols.length; c++) reg.getRow(T).getCell(c).font = { bold: true };
  total(reg.getRow(T));
  if (lines.length) reg.autoFilter = { from: { row: 4, column: 1 }, to: { row: L, column: cols.length } };

  // ---- Partners
  const par = wb.addWorksheet("Partners", { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToHeight: 0, paperSize: 9 } });
  title(par, org, `Partners' remuneration and interest, ${period}`);
  const pcols = ["Month", "Date credited", "Partner", "PAN", "Kind", "Narration", "Amount", "TDS", "Net", "Paid on", "How paid", "Reference"];
  par.getRow(4).values = pcols;
  header(par.getRow(4));
  [12, 13, 30, 13, 15, 32, 14, 12, 14, 12, 13, 22].forEach((w, i) => (par.getColumn(i + 1).width = w));
  const entries = partners.entries.filter((e) => !e.voided_at);
  entries.forEach((e, i) => {
    const n = F + i;
    const row = par.getRow(n);
    row.values = [asDate(`${e.entry_date.slice(0, 7)}-01`), asDate(e.entry_date), e.partner_name, e.pan, e.kind[0].toUpperCase() + e.kind.slice(1), e.narration ?? "", r(e.amount_paise), r(e.tds_paise),
      { formula: `G${n}-H${n}`, result: r(e.amount_paise - e.tds_paise) }, e.paid_on ? asDate(e.paid_on) : "", e.paid_method?.replace("_", " ") ?? "", e.paid_reference ?? ""];
    row.getCell(1).numFmt = "mmm yyyy";
    for (const c of [2, 10]) row.getCell(c).numFmt = "dd/mm/yyyy";
    for (const c of [7, 8, 9]) row.getCell(c).numFmt = RUPEES;
  });
  const PL = Math.max(F, F + entries.length - 1);
  const PT = PL + 1;
  par.getRow(PT).getCell(1).value = "Total";
  const psum = (k: string, xs = entries) => r(xs.reduce((t, e) => t + e[k], 0));
  ([["G", psum("amount_paise")], ["H", psum("tds_paise")], ["I", psum("amount_paise") - psum("tds_paise")]] as const).forEach(([c, v]) => {
    par.getCell(`${c}${PT}`).value = { formula: `SUM(${c}${F}:${c}${PL})`, result: v };
    par.getCell(`${c}${PT}`).numFmt = RUPEES;
  });
  par.getCell(`L${PT}`).value = "";
  total(par.getRow(PT));

  // ---- Month by month
  const mon = wb.addWorksheet("Month by month", { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, paperSize: 9 } });
  title(mon, org, `Month by month, ${period}`);
  const mcols = ["Month", "Gross salary", "Net salary", "Partners credited", "Profession tax deducted", "TDS on salary", "TDS on partners", "Total TDS to deposit"];
  mon.getRow(4).values = mcols;
  header(mon.getRow(4));
  [18, 16, 16, 18, 18, 16, 16, 18].forEach((w, i) => (mon.getColumn(i + 1).width = w));
  const months = Array.from({ length: 12 }, (_x, i) => { const m = ((3 + i) % 12) + 1; return `${fy + (i > 8 ? 1 : 0)}-${String(m).padStart(2, "0")}`; });
  months.forEach((m, i) => {
    const n = F + i;
    const own = lines.filter((l) => l.month === m), pe = entries.filter((e) => e.entry_date.startsWith(m));
    const s = (col: string, v: number) => ({ formula: `SUMIFS('Salary register'!$${col}$${F}:$${col}$${L},'Salary register'!$A$${F}:$A$${L},$A${n})`, result: v });
    const p = (col: string, v: number) => ({ formula: `SUMIFS(Partners!$${col}$${F}:$${col}$${PL},Partners!$A$${F}:$A$${PL},$A${n})`, result: v });
    mon.getRow(n).values = [asDate(`${m}-01`), s("K", sumOf("gross_paise", own)), s("P", sumOf("net_paise", own)), p("G", psum("amount_paise", pe)), s("L", sumOf("pt_paise", own)), s("M", sumOf("tds_paise", own)), p("H", psum("tds_paise", pe)),
      { formula: `F${n}+G${n}`, result: sumOf("tds_paise", own) + psum("tds_paise", pe) }];
    mon.getRow(n).getCell(1).numFmt = "mmmm yyyy";
    mon.getRow(n).getCell(1).alignment = { horizontal: "left" };
    for (let c = 2; c <= 8; c++) mon.getRow(n).getCell(c).numFmt = RUPEES;
  });
  const MT = F + 12;
  mon.getRow(MT).getCell(1).value = "Total";
  [sumOf("gross_paise"), sumOf("net_paise"), psum("amount_paise"), sumOf("pt_paise"), sumOf("tds_paise"), psum("tds_paise"), sumOf("tds_paise") + psum("tds_paise")].forEach((v, i) => {
    const col = String.fromCharCode(66 + i);
    mon.getCell(`${col}${MT}`).value = { formula: `SUM(${col}${F}:${col}${MT - 1})`, result: v };
    mon.getCell(`${col}${MT}`).numFmt = RUPEES;
  });
  total(mon.getRow(MT));

  // ---- Checks
  const chk = wb.addWorksheet("Checks");
  title(chk, org, `Checks, ${period}`);
  chk.getRow(4).values = ["Check", "This", "Against", "Result"];
  header(chk.getRow(4));
  [52, 18, 18, 10].forEach((w, i) => (chk.getColumn(i + 1).width = w));
  const checks: [string, string, string, number, number][] = [
    ["Net salary = gross less all deductions", `'Salary register'!P${T}`, `'Salary register'!K${T}-SUM('Salary register'!L${T}:O${T})`, sumOf("net_paise"), sumOf("net_paise")],
    ["Gross salary: months add up to the register", `'Month by month'!B${MT}`, `'Salary register'!K${T}`, sumOf("gross_paise"), sumOf("gross_paise")],
    ["TDS on salary: months add up to the register", `'Month by month'!F${MT}`, `'Salary register'!M${T}`, sumOf("tds_paise"), sumOf("tds_paise")],
    ["Partners: months add up to the entries", `'Month by month'!D${MT}`, `Partners!G${PT}`, psum("amount_paise"), psum("amount_paise")],
    ["TDS on partners: months add up to the entries", `'Month by month'!G${MT}`, `Partners!H${PT}`, psum("tds_paise"), psum("tds_paise")],
  ];
  checks.forEach(([label, a, b, va, vb], i) => {
    const n = F + i;
    chk.getRow(n).values = [label, { formula: a, result: va }, { formula: b, result: vb }, { formula: `IF(ROUND(B${n}-C${n},2)=0,"PASS","FAIL")`, result: "PASS" }];
    chk.getCell(`B${n}`).numFmt = RUPEES;
    chk.getCell(`C${n}`).numFmt = RUPEES;
    chk.getCell(`D${n}`).font = { bold: true };
  });
  wb.worksheets.forEach((ws) => (ws.properties.defaultRowHeight = 16));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
