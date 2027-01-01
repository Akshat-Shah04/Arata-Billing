import { Router, type Response } from "express";
import type { Db } from "../db/index.js";
import { getBill, getCreditNote } from "../lib/billData.js";
import { renderBillPdf, renderCreditNotePdf } from "../lib/documentPdf.js";
import { HttpError } from "../lib/errors.js";
import { safeFileName } from "../lib/format.js";
import { signed } from "../lib/signature.js";
import { loadLogo, loadSettings } from "./settings.js";

function sendPdf(res: Response, pdf: Buffer, filename: string, inline: boolean) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_");
  res
    .set("Content-Type", "application/pdf")
    .set("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`)
    .set("Content-Length", String(pdf.length))
    .send(pdf);
}

/** Mounted at /api. PDF copies of bills and credit notes, to download or send. */
export function documentRoutes(db: Db): Router {
  const router = Router();

  async function firm() {
    const [org, logo] = await Promise.all([loadSettings(db), loadLogo(db)]);
    return { org, logo: logo };
  }

  router.get("/bills/:id/pdf", async (req, res) => {
    const bill = await getBill(db, Number(req.params.id));
    if (!bill) throw new HttpError(404, "Bill not found");
    const { org, logo } = await firm();
    const pdf = await renderBillPdf(bill, await signed(db, org, bill.status === "cancelled" ? null : { kind: "bill", no: bill.bill_no, name: bill.client_name, on: bill.bill_date, paise: bill.total_paise }), logo);
    sendPdf(res, pdf, `Bill ${safeFileName(bill.bill_no)} - ${safeFileName(bill.client_name)}.pdf`, req.query.inline === "1");
  });

  router.get("/credit-notes/:id/pdf", async (req, res) => {
    const cn = await getCreditNote(db, Number(req.params.id));
    if (!cn) throw new HttpError(404, "Credit note not found");
    const { org, logo } = await firm();
    const pdf = await renderCreditNotePdf(cn, await signed(db, org, { kind: "credit_note", no: cn.cn_no, name: cn.client_name, on: cn.cn_date, paise: cn.total_paise }), logo);
    sendPdf(res, pdf, `Credit note ${safeFileName(cn.cn_no)} - ${safeFileName(cn.client_name)}.pdf`, req.query.inline === "1");
  });

  return router;
}
