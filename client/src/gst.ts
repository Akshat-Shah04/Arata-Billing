import type { Settings } from "./types";

// The same as server/src/lib/gst.ts, so that the screen and the PDF say the same.
/**
 * What the law asks of a bill with GST on it (rule 46 of the CGST Rules): the words "Tax Invoice", the place of supply, the
 * service code, whether tax is payable on reverse charge, and the tax as CGST and SGST, or as IGST for another state.
 */
const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
  "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};
type Firm = Pick<Settings, "org_state" | "org_gstin"> & { sac_code?: string };
const homeOf = (org: Firm) => /\((\d{2})\)/.exec(org.org_state ?? "")?.[1] ?? org.org_gstin?.slice(0, 2) ?? "";
/** A client registered in another state. One without a GSTIN is taken as being in the firm's own. */
export const otherState = (org: Firm, clientGstin: string | null | undefined): boolean => { const home = homeOf(org), there = clientGstin?.slice(0, 2); return !!there && !!home && there !== home; };
export const splitGst = (paise: number) => { const cgst = Math.floor(paise / 2); return { cgst, sgst: paise - cgst }; };

/** The tax lines under the fees. */
export function gstLines(d: { gst_rate_percent: number; gst_paise: number; client_gstin?: string | null }, org: Firm): { label: string; paise: number }[] {
  if (!(d.gst_rate_percent > 0)) return [];
  if (otherState(org, d.client_gstin)) return [{ label: `IGST @ ${d.gst_rate_percent}%`, paise: d.gst_paise }];
  const half = Number((d.gst_rate_percent / 2).toFixed(3)), { cgst, sgst } = splitGst(d.gst_paise);
  return [{ label: `CGST @ ${half}%`, paise: cgst }, { label: `SGST @ ${half}%`, paise: sgst }];
}
export const billTitle = (b: { is_opening?: boolean; gst_rate_percent: number }) => (b.is_opening ? "OPENING BALANCE" : b.gst_rate_percent > 0 ? "TAX INVOICE" : "PROFESSIONAL INVOICE");
/** Printed beside the number and the date of a bill with GST. */
export function gstFacts(d: { gst_rate_percent: number; client_gstin?: string | null }, org: Firm): [string, string][] {
  if (!(d.gst_rate_percent > 0)) return [];
  const code = otherState(org, d.client_gstin) ? d.client_gstin!.slice(0, 2) : homeOf(org);
  return [...(org.sac_code ? [["SAC", org.sac_code] as [string, string]] : []), ...(code ? [["Place of supply", `${STATES[code] ?? "State"} (${code})`] as [string, string]] : []), ["Reverse charge", "No"]];
}
