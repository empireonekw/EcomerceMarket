import mongoose from 'mongoose';
import { autoOrderStatus } from '../lib/order-status.js';

const { Schema } = mongoose;

export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];
export const ORDER_STATUSES = ['pending', 'completed', 'cancelled']; // fulfillment state

// Snapshot of the product at purchase time, so later price/title edits never alter past orders.
const orderItemSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: Schema.Types.ObjectId, ref: 'User' }, // absent for platform-owned products
    title: { type: String, required: true },
    slug: { type: String, required: true },
    coverImage: { type: String },
    price: { type: Number, required: true, min: 0 }, // cents
    quantity: { type: Number, default: 1, min: 1 },
    dropship: { type: Boolean }, // a product CJ Dropshipping ships to the buyer (no download)
    // Dropship products (CJ): the option the buyer picked, if the product has options.
    variant: { type: new Schema({ vid: String, name: String }, { _id: false }), default: undefined },
    downloadCount: { type: Number, default: 0, min: 0 },
    lastDownloadedAt: { type: Date },
    // Copied from the product when it is deleted, so buyers keep their lifetime downloads (lib/data/product-writes.js).
    // Private: never sent to the browser (getOrderReceipt strips it).
    delivery: {
      type: new Schema(
        { deliveryType: String, downloadUrl: String, sourceFileName: String, files: [{ _id: false, url: String, name: String, size: Number }] },
        { _id: false },
      ),
      default: undefined,
    },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    buyerEmail: {
      type: String,
      required: [true, 'Buyer email is required'],
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email address'],
    },
    user: { type: Schema.Types.ObjectId, ref: 'User' }, // optional: guest checkout supported
    items: {
      type: [orderItemSchema],
      validate: { validator: (v) => Array.isArray(v) && v.length > 0, message: 'Order must contain at least one item' },
    },

    // Amounts in cents. subtotal + totalAmount are derived in pre('validate'); tax/fee are set by the service.
    subtotal: { type: Number, min: 0, default: 0 },
    taxAmount: { type: Number, min: 0, default: 0 },
    feeAmount: { type: Number, min: 0, default: 0 },
    shippingAmount: { type: Number, min: 0, default: 0 }, // delivered (dropship) products: what the buyer pays for shipping
    totalAmount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'USD', uppercase: true },

    status: { type: String, enum: ORDER_STATUSES, default: 'pending' },
    // 'auto': status follows the payment (lib/order-status.js). 'admin': set by hand in Admin → Orders; kept as is.
    statusSetBy: { type: String, enum: ['auto', 'admin'], default: 'auto' },
    statusUpdatedAt: { type: Date },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'pending' },
    paymentProvider: { type: String, trim: true }, // "payfast", "free", "demo"…
    paymentReference: { type: String, trim: true }, // provider session/intent ID — webhook idempotency
    paidAt: { type: Date },
    buyerPhone: { type: String, trim: true, maxlength: 20 }, // PayFast requires a mobile number

    // What the buyer was actually charged when it differs from the order currency (PayFast charges PKR):
    // amount in minor units (paisa), its currency and the rate used. Seller earnings stay in `currency`.
    charge: {
      type: new Schema(
        {
          amount: { type: Number, min: 0 },
          currency: { type: String, uppercase: true },
          rate: { type: Number, min: 0 },
          method: { type: String, trim: true }, // as PayFast reports it, e.g. "JazzCash", "Visa"
          transactionId: { type: String, trim: true },
          code: { type: String, trim: true }, // last PayFast result code
          message: { type: String, trim: true, maxlength: 300 },
        },
        { _id: false },
      ),
      default: undefined,
    },

    // Orders with dropship products: where CJ delivers them, and how sending the order to CJ went (lib/cj-orders.js).
    shippingAddress: {
      type: new Schema(
        {
          name: { type: String, trim: true, maxlength: 100 },
          phone: { type: String, trim: true, maxlength: 20 },
          address: { type: String, trim: true, maxlength: 300 },
          city: { type: String, trim: true, maxlength: 80 },
          province: { type: String, trim: true, maxlength: 80 },
          zip: { type: String, trim: true, maxlength: 12 },
          country: { type: String, trim: true, uppercase: true, maxlength: 2 }, // ISO code, e.g. PK, US
        },
        { _id: false },
      ),
      default: undefined,
    },
    cj: {
      type: new Schema(
        {
          status: { type: String, enum: ['waiting', 'sending', 'sent', 'failed'], default: 'waiting' }, // waiting = not sent to CJ yet
          logisticName: String, // CJ shipping line quoted at checkout, used when ordering
          shippingCost: Number, // what CJ charges for shipping, cents (the buyer paid shippingAmount)
          orderId: String, // CJ's order id
          amount: Number, // what CJ charges for it, cents
          paid: Boolean, // paid from the CJ wallet (CJ_AUTO_PAY) — otherwise pay it in the CJ dashboard
          error: { type: String, maxlength: 500 },
          sentAt: Date,
        },
        { _id: false },
      ),
      default: undefined,
    },

    // SHA-256 of the receipt access token (the raw token only ever lives in the buyer's receipt URL).
    accessTokenHash: { type: String, select: false },
  },
  { timestamps: true, versionKey: false },
);

// Totals are always derived server-side from line items; never trust a client-sent total.
orderSchema.pre('validate', function computeTotals() {
  if (Array.isArray(this.items)) {
    this.subtotal = this.items.reduce((sum, i) => sum + i.price * (i.quantity ?? 1), 0);
    this.totalAmount = this.subtotal + (this.taxAmount ?? 0) + (this.feeAmount ?? 0) + (this.shippingAmount ?? 0);
  }
  // Smart default: unless an admin set it by hand, the status follows the payment.
  if (this.statusSetBy !== 'admin') this.status = autoOrderStatus(this);
});

// ---------- Indexes ----------
orderSchema.index({ buyerEmail: 1, createdAt: -1 }); // "My purchases" / download access lookup
orderSchema.index({ user: 1, createdAt: -1 }, { sparse: true });
orderSchema.index({ paymentStatus: 1, createdAt: -1 }); // admin dashboards
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ 'items.product': 1, paymentStatus: 1 }); // "has this buyer paid for product X?"
orderSchema.index({ paymentReference: 1 }, { unique: true, sparse: true }); // webhook idempotency

export default mongoose.models.Order || mongoose.model('Order', orderSchema);
