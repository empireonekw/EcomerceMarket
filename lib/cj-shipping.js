import 'server-only';
import mongoose from 'mongoose';
import { connectDB } from '@/lib/mongodb';
import { cheapestShipping, CjError } from '@/lib/cj';
import { shippingCharge } from '@/lib/cj-pricing';
import { isCountryCode } from '@/lib/countries';
import Product from '@/models/Product';

// Shipping for the dropship products in a cart, to the buyer's country: CJ's cheapest line for all of them together,
// asked live (it depends on the country, the weights and the quantities). The buyer pays it on top of the products
// (lib/cj-pricing.js shippingCharge). Used by the checkout (POST /api/shipping) and again when the order is placed.

const CACHE_MS = 6 * 60 * 60 * 1000; // CJ's prices change rarely; a quote costs 10 API points (product pages ask too)
const cache = new Map(); // "PK|vid:1,vid:2" → { quote, at }

export class ShippingError extends Error {}

/**
 * The CJ variant for each dropship line of a cart: [{ productId, vid, quantity }]. `items`: [{ _id, vid, quantity? }].
 * A product with options needs the one picked (`vid`); without options it's the product's only variant.
 */
export async function dropshipLines(items) {
  const ids = items.map((i) => String(i?._id ?? i?.productId ?? '')).filter((id) => mongoose.isValidObjectId(id));
  await connectDB();
  const products = await Product.find({ _id: { $in: ids }, deliveryType: 'dropship' }).select('variants +cj').lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  return items
    .filter((i) => byId.has(String(i?._id ?? i?.productId)))
    .map((i) => {
      const p = byId.get(String(i._id ?? i.productId));
      const vid = p.variants?.length > 1 ? p.variants.find((v) => v.vid === i.vid)?.vid : p.cj?.costs?.[0]?.vid;
      return { productId: String(p._id), vid, quantity: Math.max(1, Math.min(Number(i.quantity) || 1, 99)) };
    });
}

/**
 * Shipping for `lines` to `country`: { charge (cents, what the buyer pays), cost (cents, what CJ charges),
 * logisticName, days }. Throws ShippingError when CJ can't ship there or can't be reached.
 */
export async function quoteShipping(country, lines) {
  if (!isCountryCode(country)) throw new ShippingError('Choose the country to deliver to.');
  if (!lines.length) return { charge: 0, cost: 0, logisticName: null, days: null };
  if (lines.some((l) => !l.vid)) throw new ShippingError('Please choose an option for each item again.');

  const products = lines.map(({ vid, quantity }) => ({ vid, quantity }));
  const key = `${country}|${products.map((p) => `${p.vid}:${p.quantity}`).sort().join(',')}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.quote;

  let best;
  try {
    best = await cheapestShipping({ products, to: country });
  } catch (err) {
    console.error('[cj-shipping]', country, err.message);
    if (hit) return hit.quote; // CJ can't answer now (no API points left, too busy): an older price beats none
    throw new ShippingError(err instanceof CjError && err.outOfPoints ? 'Shipping prices are unavailable right now. Please try again later.' : 'We couldn’t get a shipping price. Please try again.');
  }
  if (!best) throw new ShippingError('Sorry, these items can’t be shipped to that country.');
  const cost = Math.round(best.price * 100);
  const quote = { charge: shippingCharge(cost), cost, logisticName: best.logisticName, days: best.days };
  cache.set(key, { quote, at: Date.now() });
  return quote;
}
