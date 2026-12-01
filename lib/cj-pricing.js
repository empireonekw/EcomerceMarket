// Selling prices for CJ Dropshipping products. Delivery to Pakistan is included in the price (buyers see "free
// delivery"), so `cost` = CJ's price for the variant + the cheapest shipping to Pakistan, in USD cents.
//
// The price is set so that, after paying CJ (product + shipping) and PayFast's cut, the profit is a fixed share of
// what the buyer pays: 40% on cheap items, down to 30% on expensive ones (a high % on a big price looks overpriced).
//   price = cost / (1 − margin − paymentFee)        e.g. cost $6 → $6 / (1 − 0.40 − 0.03) = $10.53 → $10.99

export const SHIP_TO = 'PK'; // buyers pay with PayFast, in Pakistan: prices include delivery there
export const PAYMENT_FEE = 0.03; // PayFast's cut of the selling price (about 2.5–3%)

const MARGINS = [
  { under: 10_00, margin: 0.4 }, // cost under $10 → 40% profit
  { under: 30_00, margin: 0.35 }, // under $30 → 35%
  { under: Infinity, margin: 0.3 }, // $30 and up → 30%
];

export const marginFor = (costCents) => MARGINS.find((m) => costCents < m.under).margin;

/** Selling price in cents for a total cost in cents, rounded up to the next $x.99. */
export function sellingPrice(costCents) {
  const raw = costCents / (1 - marginFor(costCents) - PAYMENT_FEE);
  return Math.ceil(raw / 100) * 100 - 1;
}

/** USD amount as CJ sends it ("12.5", 12.5 or "3.2-5.6" for a range: the highest) → cents. */
export function toCents(usd) {
  const n = Math.max(...String(usd ?? '').split('-').map(Number).filter(Number.isFinite));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}
