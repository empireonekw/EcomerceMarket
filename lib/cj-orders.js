import 'server-only';
import mongoose from 'mongoose';
import { connectDB } from '@/lib/mongodb';
import { createOrder as createCjOrder } from '@/lib/cj';
import { toCents } from '@/lib/cj-pricing';
import { InputError } from '@/lib/data/product-writes';
import Order from '@/models/Order';
import Product from '@/models/Product';

// Sends a paid order's dropship products to CJ Dropshipping, which ships them to the buyer's address.
// CJ_AUTO_PAY=true pays CJ from your CJ wallet straight away; otherwise the order waits in the CJ dashboard
// (My CJ → Orders) for you to pay it. Real PayFast payments are sent automatically after they're booked
// (lib/data/orders.js); demo orders and failed ones are sent from Admin → Orders with "Send to CJ".

const COUNTRY_NAMES = { PK: 'Pakistan' };

/** Sends order `orderId` to CJ once. @returns {{ status: 'sent' | 'failed', cjOrderId?, error? }} */
export async function sendOrderToCj(orderId) {
  if (!mongoose.isValidObjectId(orderId)) throw new InputError('Unknown order.', {}, 404);
  await connectDB();

  // Claim it first, so a double click or a repeated payment notice can't create two CJ orders.
  const order = await Order.findOneAndUpdate(
    { _id: orderId, paymentStatus: 'paid', 'cj.status': { $in: ['waiting', 'failed'] } },
    { $set: { 'cj.status': 'sending' } },
    { new: true },
  ).lean();
  if (!order) throw new InputError('This order isn’t waiting to be sent to CJ (not paid, or already sent).', {}, 409);

  try {
    const products = await Product.find({ _id: { $in: order.items.map((i) => i.product) }, deliveryType: 'dropship' })
      .select('+cj')
      .lean();
    const byId = new Map(products.map((p) => [String(p._id), p]));
    const lines = order.items
      .filter((i) => byId.has(String(i.product)))
      .map((i) => ({ vid: i.variant?.vid ?? byId.get(String(i.product)).cj.costs[0].vid, quantity: i.quantity ?? 1 }));
    if (!lines.length) throw new Error('None of this order’s products are CJ products any more.');

    const a = order.shippingAddress ?? {};
    const autoPay = process.env.CJ_AUTO_PAY === 'true';
    const result = await createCjOrder({
      orderNumber: String(order._id),
      shippingCountryCode: a.country,
      shippingCountry: COUNTRY_NAMES[a.country] ?? a.country,
      shippingProvince: a.province,
      shippingCity: a.city,
      shippingCustomerName: a.name,
      shippingAddress: a.address,
      shippingZip: a.zip,
      shippingPhone: a.phone,
      logisticName: byId.get(String(order.items.find((i) => byId.has(String(i.product))).product)).cj.logisticName,
      fromCountryCode: 'CN',
      payType: autoPay ? 2 : 3, // 2 = pay from the CJ wallet now, 3 = create only (pay in the CJ dashboard)
      products: lines,
    });
    const blocked = (result?.interceptOrderReasons ?? []).map((r) => r.message).filter(Boolean);
    const cj = {
      status: 'sent',
      orderId: result?.orderId,
      amount: toCents(result?.orderAmount ?? result?.actualPayment) ?? undefined,
      paid: autoPay && !blocked.length,
      error: blocked.length ? `CJ is holding it: ${blocked.join('; ')}`.slice(0, 500) : undefined,
      sentAt: new Date(),
    };
    await Order.updateOne({ _id: order._id }, { $set: { cj } });
    return { status: 'sent', cjOrderId: cj.orderId, error: cj.error };
  } catch (err) {
    const error = String(err.message || err).slice(0, 500);
    await Order.updateOne({ _id: order._id }, { $set: { 'cj.status': 'failed', 'cj.error': error } });
    console.error('[cj-orders] order', String(order._id), error);
    return { status: 'failed', error };
  }
}

/** Paid orders with CJ products, newest first (Admin → Dropshipping). UNGUARDED: the page checks for an admin. */
export async function listCjOrders(limit = 30) {
  await connectDB();
  const orders = await Order.find({ cj: { $exists: true }, paymentStatus: 'paid' })
    .select('buyerEmail totalAmount currency paidAt shippingAddress.city cj items.title')
    .sort({ paidAt: -1 })
    .limit(limit)
    .lean();
  return orders.map((o) => ({ ...o, _id: String(o._id) }));
}
