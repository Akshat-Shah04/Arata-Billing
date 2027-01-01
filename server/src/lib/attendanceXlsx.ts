import ExcelJS from "exceljs";
import type { attendanceFor } from "./attendance.js";
import { monthLabel } from "./payroll.js";

const NAVY = "FF1B2F7F";
const column = (n: number): string => (n > 26 ? String.fromCharCode(64 + Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** The month's attendance register. The totals count the marks by formula, so they follow a cell that is corrected. */
export async function attendanceXlsx(firm: string, month: string, a: Awaited<ReturnType<typeof attendanceFor>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Attendance", { views: [{ state: "frozen", xSplit: 1, ySplit: 5 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToHeight: 0, paperSize: 9 } });
  ws.getCell("A1").value = firm || "Attendance";
  ws.getCell("A1").font = { bold: true, size: 14, color: { argb: NAVY } };
  ws.getCell("A2").value = `Attendance register, ${monthLabel(month)}`;
  ws.getCell("A3").value = "P present, A absent, H half day, L paid leave, W weekly off, F holiday, - not marked. Blank: not employed, or a day still to come.";
  const n = a.days.length;
  const totals = ["Present", "Absent", "Half day", "Paid leave", "Off", "Not marked", "Days worked"];
  ws.getRow(4).values = ["", ...a.days.map((d) => ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][new Date(`${d}T00:00:00Z`).getUTCDay()])];
  ws.getRow(5).values = ["Employee", ...a.days.map((d) => Number(d.slice(8))), ...totals];
  for (const r of [4, 5]) ws.getRow(r).eachCell({ includeEmpty: false }, (c) => { c.font = { bold: true, color: { argb: r === 5 ? "FFFFFFFF" : NAVY } }; if (r === 5) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; c.alignment = { horizontal: "center", wrapText: true, vertical: "middle" }; });
  ws.getColumn(1).width = 26;
  for (let i = 2; i <= n + 1; i++) ws.getColumn(i).width = 4;
  for (let i = n + 2; i <= n + 1 + totals.length; i++) ws.getColumn(i).width = 10;
  const closed = new Set(a.holidays.map((h) => h.day));
  a.employees.forEach((e, k) => {
    const r = 6 + k;
    const row = ws.getRow(r);
    row.getCell(1).value = e.name;
    let unmarked = e.counts.unmarked;
    a.days.forEach((d, i) => {
      const c = row.getCell(2 + i);
      c.alignment = { horizontal: "center" };
      if (d < e.from || d > e.to) return;
      if (e.marks[d]) c.value = e.marks[d];
      else if (closed.has(d)) c.value = "F";
      else if (a.off(e.id, d)) c.value = "W";
      else if (unmarked > 0) { c.value = "-"; unmarked--; }
      const tint = { A: "FFFADBD8", H: "FFFDEBD0", L: "FFD6EAF8", W: "FFECECEC", F: "FFECECEC" }[String(c.value ?? "")];
      if (tint) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: tint } };
    });
    const range = `B${r}:${column(n + 1)}${r}`;
    const at = (i: number) => `${column(n + 2 + i)}${r}`;
    const c = e.counts;
    const put = (i: number, formula: string, result: number) => { row.getCell(n + 2 + i).value = { formula, result }; };
    put(0, `COUNTIF(${range},"P")`, c.P);
    put(1, `COUNTIF(${range},"A")`, c.A);
    put(2, `COUNTIF(${range},"H")`, c.H);
    put(3, `COUNTIF(${range},"L")`, c.L);
    put(4, `COUNTIF(${range},"W")+COUNTIF(${range},"F")`, c.off);
    put(5, `COUNTIF(${range},"-")`, c.unmarked);
    put(6, `${at(0)}+${at(2)}/2`, c.P + c.H / 2);
  });
  let r = 7 + a.employees.length;
  if (a.holidays.length) { ws.getCell(`A${r}`).value = "Holidays"; ws.getCell(`A${r++}`).font = { bold: true }; for (const h of a.holidays) ws.getCell(`A${r++}`).value = `${h.day.split("-").reverse().join("/")}  ${h.name}`; }
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
