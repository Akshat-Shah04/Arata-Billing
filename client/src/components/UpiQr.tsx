import QRCode from "qrcode";
import { useMemo } from "react";
import type { Settings } from "../types";

/** The same code as on the PDF (server/src/lib/upi.ts): pays the firm this amount. Shows nothing without a usable UPI ID. */
export default function UpiQr({ org, paise, note }: { org: Settings; paise: number; note: string }) {
  const id = org.upi_id.trim();
  const shape = useMemo(() => {
    if (!/^[\w.-]{2,}@[a-zA-Z][\w.-]+$/.test(id) || paise <= 0) return null;
    const name = (org.bank_account_holder || org.org_name).replace(/[^\p{L}\p{N} .-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 50);
    const text = `upi://pay?pa=${id}&pn=${encodeURIComponent(name)}&am=${(paise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note.replace(/[^\w /-]/g, " ").slice(0, 50))}`;
    const { size, data } = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
    let d = "";
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y * size + x]) d += `M${x} ${y}h1v1h-1z`;
    return { size, d };
  }, [id, org.bank_account_holder, org.org_name, paise, note]);
  if (!shape) return null;
  return (
    <figure className="upi-qr">
      <svg viewBox={`-2 -2 ${shape.size + 4} ${shape.size + 4}`} shapeRendering="crispEdges" role="img" aria-label="UPI payment code">
        <rect x="-2" y="-2" width={shape.size + 4} height={shape.size + 4} fill="#fff" />
        <path d={shape.d} fill="#000" />
      </svg>
      <figcaption>Scan to pay by UPI</figcaption>
    </figure>
  );
}
