import ExcelJS from "exceljs";
import { HttpError } from "./errors.js";

/** One cell as plain text. Dates come out as YYYY-MM-DD; a formula gives its result. */
export function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("").trim();
    if ("result" in v || "formula" in v || "sharedFormula" in v) return cellText((v as { result?: ExcelJS.CellValue }).result ?? "");
    if ("text" in v) return cellText(v.text as ExcelJS.CellValue);
    return "";
  }
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  return String(v).replace(/\s+/g, " ").trim();
}

/** Every sheet of an .xlsx file as rows of text. */
export async function readSheets(data: Buffer, maxRows: number): Promise<{ name: string; rows: string[][] }[]> {
  // .xls (the format before 2007) starts with D0 CF; .xlsx is a zip file and starts with PK.
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new HttpError(400, "That is an old .xls file, or one with a password. Open it in Excel, choose Save As, and pick “Excel Workbook (*.xlsx)”.");
  if (data[0] !== 0x50 || data[1] !== 0x4b) throw new HttpError(400, "That is not an Excel file (.xlsx)");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new HttpError(400, "Excel file could not be read. Open it, save it again as .xlsx and try once more.");
  }
  if (!wb.worksheets.length) throw new HttpError(400, "The Excel file has no sheet");
  return wb.worksheets.map((ws) => {
    if (ws.rowCount > maxRows) throw new HttpError(400, `The sheet has more than ${maxRows} rows. Split it into smaller files.`);
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: true }, (r, n) => {
      const cells: string[] = [];
      r.eachCell({ includeEmpty: true }, (c, i) => { cells[i - 1] = cellText(c.value); });
      rows[n - 1] = Array.from(cells, (c) => c ?? "");
    });
    return { name: ws.name, rows: Array.from(rows, (r) => r ?? []) };
  });
}
/** The first sheet of an .xlsx file as rows of text. */
export const readXlsx = async (data: Buffer, maxRows: number): Promise<string[][]> => (await readSheets(data, maxRows))[0].rows;

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** 31/03/2026, 31-3-26, 31-Mar-2026, 31 March 2026 or 2026-03-31 as YYYY-MM-DD. Day before month, as in India. null: not a date. */
export function readDate(s: string): string | null {
  const t = s.trim().replace(/[T ]\d{1,2}:\d{2}.*$/, "");
  let y: number, m: number, d: number;
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (x) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /^(\d{1,2})[./\- ](\d{1,2})[./\- ](\d{4}|\d{2})$/.exec(t))) [d, m, y] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /^(\d{1,2})[./\- ]?([A-Za-z]{3,9})[./\-, ]*(\d{4}|\d{2})$/.exec(t))) [d, m, y] = [Number(x[1]), MONTHS[x[2].slice(0, 3).toLowerCase()] ?? 0, Number(x[3])];
  else return null;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  return m >= 1 && m <= 12 && date.getUTCDate() === d && date.getUTCMonth() === m - 1 && y >= 1990 && y <= 2200 ? date.toISOString().slice(0, 10) : null;
}

/** "₹1,23,456.50", "1234.5 Cr" or "(500)" in paise. null: not an amount. */
export function readAmount(s: string): number | null {
  const t = s.replace(/₹|rs\.?|inr|,|\s/gi, "").replace(/\/-$/, "");
  const m = /^(-|\()?(\d+)(?:\.(\d{1,6}))?\)?(cr|dr)?\.?$/i.exec(t);
  if (!m) return null;
  const paise = Math.round(Number(`${m[2]}.${m[3] ?? "0"}`) * 100);
  return Number.isSafeInteger(paise) ? (m[1] ? -paise : paise) : null;
}
