import { json, readJson, tooMany } from '@/lib/api';
import { clientIp } from '@/lib/rate-limit';
import { dropshipLines, quoteShipping, ShippingError } from '@/lib/cj-shipping';

/**
 * POST /api/shipping { country: 'PK', items: [{ _id, vid }] } → { charge, days, method } — the shipping price the checkout
 * shows for the cart's delivered products. The order API asks CJ again itself; this is only for showing it.
 */
export async function POST(request) {
  const slow = tooMany(`shipping:${clientIp(request)}`, 60, 10 * 60 * 1000);
  if (slow) return slow;
  try {
    const body = await readJson(request, 8 * 1024);
    const items = Array.isArray(body.items) ? body.items.slice(0, 25) : [];
    const lines = await dropshipLines(items);
    if (lines.length < items.length) throw new ShippingError('Some items in your cart are no longer available.');
    const quote = await quoteShipping(String(body.country ?? ''), lines);
    return json({ charge: quote.charge, days: quote.days, method: quote.logisticName });
  } catch (err) {
    if (err instanceof ShippingError) return json({ error: err.message }, 422);
    if (err.status) return json({ error: err.message }, err.status); // bad request body (lib/api.js readJson)
    console.error('[POST /api/shipping]', err);
    return json({ error: 'We couldn’t get a shipping price. Please try again.' }, 500);
  }
}
