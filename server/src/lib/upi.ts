import QRCode from "qrcode";
import type { Settings } from "../routes/settings.js";

/** The address a UPI app opens: pays the firm this amount, with the bill number as the note. Null without a usable UPI ID. */
export function upiLink(org: Settings, paise: number, note: string): string | null {
  const id = org.upi_id.trim();
  if (!/^[\w.-]{2,}@[a-zA-Z][\w.-]+$/.test(id) || paise <= 0) return null;
  const name = (org.bank_account_holder || org.org_name).replace(/[^\p{L}\p{N} .-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 50);
  // UPI apps read %20 but not "+", so the parts are encoded one by one.
  const part = (k: string, v: string) => `${k}=${encodeURIComponent(v)}`;
  return `upi://pay?${[`pa=${id}`, part("pn", name), `am=${(paise / 100).toFixed(2)}`, "cu=INR", part("tn", note.replace(/[^\w /-]/g, " ").slice(0, 50))].join("&")}`;
}

/** The QR code as one path of 1x1 squares, to be drawn at any size. */
export function qrShape(text: string): { size: number; d: string } {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
  let d = "";
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!data[y * size + x]) continue;
      let w = 1;
      while (x + w < size && data[y * size + x + w]) w++;
      d += `M${x} ${y}h${w}v1h-${w}z`;
      x += w;
    }
  return { size, d };
}

export const qrPng = (text: string): Promise<Buffer> => QRCode.toBuffer(text, { errorCorrectionLevel: "M", margin: 3, width: 600 });
