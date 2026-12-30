/**
 * Income tax on salary under the new regime, for working out the monthly TDS (section 392, Income-tax Act 2025;
 * section 192 of the 1961 Act up to FY 2025-26).
 *
 * Rates are kept per financial year and are never carried forward: for a year that is not listed here the software
 * asks for the TDS to be typed in, instead of using an old year's slabs. Add the new year's row after each Budget.
 * Amounts are whole paise.
 */
interface TaxYear {
  /** [income up to (rupees), rate %]. The last band has no upper limit. */
  slabs: [number, number][];
  standardDeduction: number;
  /** No tax when taxable income is up to this (rebate), with marginal relief just above it. */
  rebateUpTo: number;
}

const NEW_REGIME: Record<number, TaxYear> = {
  2025: { slabs: [[400_000, 0], [800_000, 5], [1_200_000, 10], [1_600_000, 15], [2_000_000, 20], [2_400_000, 25], [Infinity, 30]], standardDeduction: 75_000, rebateUpTo: 1_200_000 },
  // Budget 2026 left the slabs unchanged for FY 2026-27.
  2026: { slabs: [[400_000, 0], [800_000, 5], [1_200_000, 10], [1_600_000, 15], [2_000_000, 20], [2_400_000, 25], [Infinity, 30]], standardDeduction: 75_000, rebateUpTo: 1_200_000 },
};
const CESS_PERCENT = 4;
/** Surcharge starts above this, and is not worked out here: the TDS must then be typed in. */
const SURCHARGE_ABOVE = 5_000_000;

/**
 * The year's tax on this gross salary, in paise, or null when it can't be worked out (no slabs for the year, or an
 * income on which surcharge applies).
 */
export function annualTaxNewRegime(fyStart: number, grossPaise: number): number | null {
  const y = NEW_REGIME[fyStart];
  if (!y) return null;
  // Taxable income is rounded to the nearest ten rupees.
  const taxable = Math.max(0, Math.round((grossPaise / 100 - y.standardDeduction) / 10) * 10);
  if (taxable > SURCHARGE_ABOVE) return null;
  let tax = 0;
  let from = 0;
  for (const [to, rate] of y.slabs) {
    if (taxable > from) tax += ((Math.min(taxable, to) - from) * rate) / 100;
    from = to;
  }
  if (taxable <= y.rebateUpTo) tax = 0;
  else tax = Math.min(tax, taxable - y.rebateUpTo); // marginal relief: never more tax than income above the limit
  return Math.round(tax * (1 + CESS_PERCENT / 100)) * 100;
}

/** Tax on payments to partners: section 393(3) Table Sl. No. 7 (earlier 194T). */
export const PARTNER_TDS = { percent: 10, abovePaise: 20_000_00 };

/**
 * TDS on one credit to a partner. Once the year's total goes over Rs 20,000 the tax is on the whole total, so the entry
 * that crosses the limit also makes up for earlier ones. `expected` = the total is likely to cross the limit this year,
 * so tax is deducted from the first entry. Never more than the entry itself.
 */
export function partnerTds(amountPaise: number, creditedBefore: number, tdsBefore: number, expected: boolean): number {
  const total = creditedBefore + amountPaise;
  if (!expected && total <= PARTNER_TDS.abovePaise) return 0;
  const due = Math.round((total * PARTNER_TDS.percent) / 100 / 100) * 100 - tdsBefore;
  return Math.max(0, Math.min(amountPaise, due));
}

/**
 * The most a firm can deduct for remuneration to all its working partners together, from the year's book profit before
 * that remuneration: section 35(e) of the Income-tax Act 2025 (earlier 40(b)). On the first Rs 6,00,000 of book profit,
 * or a loss: Rs 3,00,000 or 90%, whichever is more; on the rest: 60%.
 */
export function partnerRemunerationLimit(bookProfitPaise: number): number {
  const first = Math.max(0, Math.min(bookProfitPaise, 6_00_000_00));
  const rest = Math.max(0, bookProfitPaise - 6_00_000_00);
  return Math.max(3_00_000_00, Math.round(first * 0.9)) + Math.round(rest * 0.6);
}
