'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { formatPrice, NEUTRAL_BLUR_DATA_URL } from '@/lib/utils';
import { chargeAmount, formatPkr, formatTaxRate } from '@/lib/pricing';
import { CreditCard, Landmark, Lock, QrCode, Smartphone, Truck } from 'lucide-react';
import { PENDING_ORDER_KEY } from '@/components/PaymentStatusHelpers';
import EmailVerification from '@/components/EmailVerification';
import { COUNTRIES } from '@/lib/countries';
import { savedCountry, saveCountry } from '@/lib/ship-country';

/** A policy linked under the pay button (opens in a new tab so the buyer doesn't leave checkout). */
function PolicyLink({ href, children }) {
  return (
    <Link href={href} target="_blank" className="underline underline-offset-2 hover:text-ink">
      {children}
    </Link>
  );
}

// What PayFast's page offers (the methods enabled on the merchant account).
const METHODS = [
  { icon: CreditCard, label: 'Card' },
  { icon: Smartphone, label: 'JazzCash' },
  { icon: Smartphone, label: 'Easypaisa' },
  { icon: Landmark, label: 'Bank account' },
  { icon: QrCode, label: 'Raast' },
];

/** Hands the buyer to PayFast: a real form POST, so PayFast receives the fields exactly as the server signed them. */
function submitToPayFast({ action, fields }) {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = action;
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}

/** A form field: a bordered box with its label small on top. `error` turns it red and shows the message under it. */
function Field({ name, label, error, optional, className = '', children, ...input }) {
  return (
    <div className={className}>
      <label
        htmlFor={name}
        className={`block rounded-lg border bg-white px-3 pt-1.5 pb-1 focus-within:border-black focus-within:ring-1 focus-within:ring-black ${error ? 'border-red-400' : 'border-stone-300'}`}
      >
        <span className="block text-xs text-stone-500">
          {label}
          {optional && ' (optional)'}
        </span>
        {children ?? (
          <input id={name} name={name} required={!optional} className="h-7 w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-stone-400" {...input} />
        )}
      </label>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

const SECTION = 'text-xl font-semibold text-ink';

/**
 * Delivery, for carts with delivered (dropship) products: any country (changing it re-prices the shipping).
 * `errors`: field → message from the server.
 */
function Delivery({ errors, country, onCountry }) {
  return (
    <section className="mt-10">
      <h2 className={SECTION}>Delivery</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-6">
        <Field name="shipCountry" label="Country / region" error={errors.shipCountry} className="sm:col-span-6">
          <select
            id="shipCountry"
            name="shipCountry"
            required
            value={country}
            onChange={(e) => onCountry(e.target.value)}
            autoComplete="country"
            className="-ml-1 h-7 w-full bg-transparent text-[15px] text-ink outline-none"
          >
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field name="shipFirstName" label="First name" optional maxLength={50} autoComplete="given-name" className="sm:col-span-3" />
        <Field name="shipLastName" label="Last name" maxLength={50} autoComplete="family-name" error={errors.shipName} className="sm:col-span-3" />
        <Field name="shipAddress" label="Address" maxLength={240} autoComplete="address-line1" placeholder="House, street and area" error={errors.shipAddress} className="sm:col-span-6" />
        <Field name="shipApartment" label="Apartment, suite, etc." optional maxLength={50} autoComplete="address-line2" className="sm:col-span-6" />
        <Field name="shipCity" label="City" maxLength={80} autoComplete="address-level2" error={errors.shipCity} className="sm:col-span-2" />
        <Field name="shipProvince" label="State / province" maxLength={80} autoComplete="address-level1" error={errors.shipProvince} className="sm:col-span-2" />
        <Field name="shipZip" label="Postal code" optional maxLength={12} autoComplete="postal-code" className="sm:col-span-2" />
        <Field
          name="shipPhone"
          label="Phone for the courier"
          type="tel"
          maxLength={20}
          autoComplete="tel"
          placeholder="+92 300 1234567"
          error={errors.shipPhone}
          className="sm:col-span-6"
        />
      </div>
    </section>
  );
}

/** The shipping price for the cart's delivered products to `country`, from POST /api/shipping. */
function useShippingQuote(items, country, enabled) {
  const [quote, setQuote] = useState({ state: 'idle' }); // idle | loading | ready | error
  const [attempt, setAttempt] = useState(0); // "Try again" asks CJ again
  const key = JSON.stringify(items.filter((i) => i.dropship).map((i) => [i._id, i.vid]));
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setQuote({ state: 'loading' });
    fetch('/api/shipping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country, items: JSON.parse(key).map(([_id, vid]) => ({ _id, vid })) }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!current) return;
        setQuote(
          res.ok
            ? { state: 'ready', charge: data.charge, days: data.days, method: data.method }
            : { state: 'error', error: data.error || 'We couldn’t get a shipping price.' },
        );
      })
      .catch(() => current && setQuote({ state: 'error', error: 'Network error. Check your connection.' }));
    return () => {
      current = false;
    };
  }, [country, key, enabled, attempt]);
  return { ...quote, retry: () => setAttempt((n) => n + 1) };
}

/** Shipping method: CJ's cheapest line for the cart and country, with its price and delivery time. */
function ShippingMethod({ shipping, money }) {
  return (
    <section className="mt-10">
      <h2 className={SECTION}>Shipping method</h2>
      <div className="mt-4 flex items-start justify-between gap-4 rounded-lg border border-black bg-stone-50 px-4 py-3.5 text-sm" aria-live="polite">
        {shipping.state === 'error' ? (
          <p className="text-red-700">
            {shipping.error}{' '}
            <button type="button" onClick={shipping.retry} className="font-semibold text-ink underline">
              Try again
            </button>
          </p>
        ) : (
          <>
            <p className="flex items-start gap-3">
              <Truck size={18} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-stone-500" />
              <span>
                <span className="block font-medium text-ink">{shipping.method || 'Standard shipping'}</span>
                <span className="text-stone-500">{shipping.days ? `${shipping.days} days · delivered to your door` : 'Worldwide delivery'}</span>
              </span>
            </p>
            <span className="shrink-0 font-semibold text-ink">{shipping.state === 'ready' ? money(shipping.charge) : 'Calculating…'}</span>
          </>
        )}
      </div>
    </section>
  );
}

function Spinner() {
  return <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />;
}

export default function CheckoutForm({ demoMode = false, paymentsEnabled = false }) {
  const router = useRouter();
  const { items, totals, currency, hydrated, clearCart, syncCart, removeFromCart } = useCart();
  const { user } = useAuth();
  const [status, setStatus] = useState('idle'); // idle | submitting | redirecting | paying
  const [error, setError] = useState(null);
  const [phoneError, setPhoneError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({}); // delivery address problems from the server
  const money = (cents) => formatPrice(cents, currency);
  const delivered = items.some((i) => i.dropship); // physical products: ask where to deliver them
  const [country, setCountry] = useState('PK');
  useEffect(() => setCountry(savedCountry()), []); // the country picked on a product page
  const shipping = useShippingQuote(items, country, delivered && hydrated);
  // Shipping is paid on top of the products (the server prices it again from CJ).
  const shippingCharge = delivered ? (shipping.charge ?? 0) : 0;
  const total = totals.total + shippingCharge;
  const shippingPending = delivered && shipping.state !== 'ready';
  // Paid orders go through PayFast (charged in rupees) unless this is a local demo.
  const viaPayFast = paymentsEnabled && !demoMode && total > 0;
  const charge = chargeAmount(total, currency);

  async function onSubmit(event) {
    event.preventDefault();
    if (status !== 'idle') return; // double-submit guard
    setError(null);
    setStatus('submitting');

    setPhoneError(null);
    setFieldErrors({});
    const form = new FormData(event.currentTarget);
    const text = (name) => String(form.get(name) ?? '').trim();
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          phone: form.get('phone') ?? undefined,
          items: items.map((i) => ({ _id: i._id, vid: i.vid })),
          expectedTotal: total,
          ...(delivered && {
            shipping: {
              name: [text('shipFirstName'), text('shipLastName')].filter(Boolean).join(' '),
              address: [text('shipAddress'), text('shipApartment')].filter(Boolean).join(', '),
              city: text('shipCity'),
              province: text('shipProvince'),
              zip: text('shipZip'),
              phone: text('shipPhone'),
              country,
            },
          }),
        }),
      });
      const data = await res.json().catch(() => ({}));

      // Pending: pay on PayFast. The cart stays until the payment is confirmed (the receipt clears it).
      if (res.status === 202 && data.payment) {
        setStatus('paying');
        try {
          sessionStorage.setItem(PENDING_ORDER_KEY, data.orderId);
        } catch {}
        submitToPayFast(data.payment);
        return;
      }

      if (res.status === 201) {
        setStatus('redirecting');
        clearCart();
        router.replace(data.receiptUrl);
        return;
      }

      if (data.details?.phone) setPhoneError(data.details.phone);
      if (data.details) setFieldErrors(data.details);
      if (data.code === 'price_changed') syncCart(data.details.items);
      if (data.code === 'items_unavailable') data.details.missing.forEach(removeFromCart);
      setError(data.error || 'Something went wrong. Please try again.');
    } catch {
      setError('Network error. Check your connection and try again.');
    }
    setStatus('idle');
  }

  if (status === 'paying') {
    return (
      <div className="grid min-h-[40vh] place-items-center text-center" role="status">
        <div>
          <span className="mx-auto block size-10 animate-spin rounded-full border-4 border-stone-200 border-t-brand-600" />
          <p className="mt-4 font-medium">Taking you to PayFast to pay {formatPkr(charge.paisa)}…</p>
          <p className="mt-1 text-sm text-stone-500">Choose a card, JazzCash, Easypaisa, your bank or Raast there.</p>
        </div>
      </div>
    );
  }

  if (status === 'redirecting') {
    return (
      <div className="grid min-h-[40vh] place-items-center text-center" role="status">
        <div>
          <span className="mx-auto block size-10 animate-spin rounded-full border-4 border-stone-200 border-t-brand-600" />
          <p className="mt-4 font-medium">Order confirmed, opening your receipt…</p>
        </div>
      </div>
    );
  }

  if (!hydrated) {
    return <div className="h-96 animate-pulse rounded-2xl bg-stone-200" aria-busy="true" aria-label="Loading cart" />;
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
        <p className="font-medium">Your cart is empty.</p>
        <Link href="/products" className="btn btn-md btn-dark mt-6">
          Browse products
        </Link>
      </div>
    );
  }

  const payLabel = total === 0 ? 'Get my free downloads' : viaPayFast ? `Pay now · ${formatPkr(charge.paisa)}` : `Pay now · ${money(total)}`;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-12">
      {/* ---------- Details ---------- */}
      <form onSubmit={onSubmit} className="order-2 lg:order-1" noValidate={false}>
        <section>
          <div className="flex items-baseline justify-between gap-4">
            <h2 className={SECTION}>Contact</h2>
            {!user && (
              <Link href="/login?next=/checkout" className="text-sm font-medium text-ink underline underline-offset-2">
                Log in
              </Link>
            )}
          </div>
          {/* While email verification is on, signed-in buyers verify before paying (the order API checks it too). */}
          {user?.mustVerifyEmail && (
            <EmailVerification email={user.email} title="Verify your email to buy" text="Your receipts and downloads are sent here." className="mt-3" />
          )}
          <Field
            key={user?.email ?? 'guest'} // remount with the account email once auth resolves
            name="email"
            label="Email"
            type="email"
            defaultValue={user?.email}
            maxLength={254}
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            aria-describedby={error ? 'checkout-error' : undefined}
            className="mt-4"
          />
          <p className="mt-2 text-xs text-stone-500">
            {user
              ? `Logged in as ${user.name}: this order is saved to your account.`
              : delivered
                ? 'Your receipt and delivery updates go to this email.'
                : 'Your receipt and download links go to this email.'}
          </p>
        </section>

        {delivered && (
          <>
            <Delivery
              errors={fieldErrors}
              country={country}
              onCountry={(code) => {
                setCountry(code);
                saveCountry(code);
                setFieldErrors(({ shipCountry: _, ...rest }) => rest);
              }}
            />
            <ShippingMethod shipping={shipping} money={money} />
          </>
        )}

        <section className="mt-10">
          <h2 className={SECTION}>Payment</h2>
          <p className="mt-1 text-sm text-stone-500">All transactions are secure and encrypted.</p>
          {demoMode ? (
            <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <strong>Demo mode:</strong> no payment is taken. Orders complete instantly so you can test delivery.
            </p>
          ) : viaPayFast ? (
            <div className="mt-4 overflow-hidden rounded-lg border border-black">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-stone-50 px-4 py-3.5">
                <p className="flex items-center gap-3 text-sm font-medium text-ink">
                  <span aria-hidden="true" className="grid size-4 place-items-center rounded-full border-[5px] border-black bg-white" />
                  Card, wallet or bank (PayFast)
                </p>
                <ul className="flex flex-wrap gap-1.5" aria-label="Payment methods">
                  {METHODS.map(({ icon: Icon, label }) => (
                    <li key={label} className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-medium text-stone-700 ring-1 ring-stone-200">
                      <Icon size={12} strokeWidth={1.75} aria-hidden="true" className="text-stone-500" />
                      {label}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="border-t border-stone-200 bg-stone-100/70 px-4 py-4">
                <Field
                  name="phone"
                  label="Mobile number"
                  type="tel"
                  maxLength={16}
                  autoComplete="tel"
                  inputMode="tel"
                  placeholder="0300 1234567"
                  aria-invalid={Boolean(phoneError) || undefined}
                  aria-describedby="phone-hint"
                  onChange={() => setPhoneError(null)}
                  error={phoneError}
                />
                {!phoneError && (
                  <p id="phone-hint" className="mt-1.5 text-xs text-stone-500">
                    For your JazzCash / Easypaisa wallet or the bank’s one-time code.
                  </p>
                )}
                <p className="mt-3 text-xs text-stone-600">
                  After “Pay now” you’ll finish paying securely on PayFast, a gateway licensed by the State Bank of Pakistan.
                </p>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-sm text-stone-500">
              {total === 0 ? 'Nothing to pay, these items are free.' : 'Online payments are being set up. Please check back soon.'}
            </p>
          )}
        </section>

        {error && (
          <p id="checkout-error" role="alert" className="mt-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={status === 'submitting' || user?.mustVerifyEmail || shippingPending}
          className="btn btn-lg btn-primary mt-6 w-full"
        >
          {status === 'submitting' ? (
            <>
              <Spinner /> Processing…
            </>
          ) : (
            <>
              <Lock size={16} strokeWidth={2} aria-hidden="true" /> {payLabel}
            </>
          )}
        </button>
        {/* What payment providers look for at checkout: the policies that apply, linked before the buyer pays. */}
        <p className="mt-4 text-center text-xs leading-relaxed text-stone-500">
          By placing your order you agree to our <PolicyLink href="/terms">Terms of Service</PolicyLink> and{' '}
          <PolicyLink href="/privacy">Privacy Policy</PolicyLink>, and to our <PolicyLink href="/legal/payment-policy">Payment</PolicyLink>,{' '}
          <PolicyLink href="/legal/delivery-policy">Delivery</PolicyLink> and <PolicyLink href="/legal/refund-policy">Refund</PolicyLink> policies.
        </p>
      </form>

      {/* ---------- Summary ---------- */}
      <aside className="order-1 rounded-2xl bg-stone-100/80 p-5 sm:p-6 lg:sticky lg:top-24 lg:order-2" aria-labelledby="summary-heading">
        <h2 id="summary-heading" className="sr-only">
          Order summary
        </h2>
        <ul className="space-y-4">
          {items.map((item) => (
            <li key={item._id} className="flex items-center gap-4">
              <div className="relative shrink-0">
                <div className="relative size-16 overflow-hidden rounded-lg border border-stone-200 bg-white">
                  {item.coverImage && (
                    <Image src={item.coverImage} alt="" fill sizes="64px" placeholder="blur" blurDataURL={NEUTRAL_BLUR_DATA_URL} className="object-cover" />
                  )}
                </div>
                <span className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-stone-700 text-[11px] font-semibold text-white" aria-label="Quantity 1">
                  1
                </span>
              </div>
              <p className="min-w-0 flex-1 text-sm">
                <span className="line-clamp-2 font-medium text-ink">{item.title}</span>
                {item.variantName && <span className="block text-xs text-stone-500">{item.variantName}</span>}
              </p>
              <span className="text-sm font-medium text-ink">{item.price === 0 ? 'Free' : money(item.price)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-6 space-y-2 text-sm">
          <div className="flex justify-between text-stone-600">
            <dt>Subtotal</dt>
            <dd className="font-medium text-ink">{money(totals.subtotal)}</dd>
          </div>
          {totals.fee > 0 && (
            <div className="flex justify-between text-stone-600">
              <dt>Service fee</dt>
              <dd className="font-medium text-ink">{money(totals.fee)}</dd>
            </div>
          )}
          {totals.tax > 0 && (
            <div className="flex justify-between text-stone-600">
              <dt>Tax ({formatTaxRate()})</dt>
              <dd className="font-medium text-ink">{money(totals.tax)}</dd>
            </div>
          )}
          {delivered && (
            <div className="flex justify-between text-stone-600">
              <dt>Shipping</dt>
              <dd className="font-medium text-ink">{shipping.state === 'ready' ? money(shipping.charge) : shipping.state === 'error' ? '—' : 'Calculating…'}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between pt-3">
            <dt className="text-lg font-semibold text-ink">Total</dt>
            <dd className="text-xl font-semibold text-ink">
              <span className="mr-1.5 text-xs font-normal text-stone-500">{currency}</span>
              {money(total)}
            </dd>
          </div>
          {viaPayFast && charge.rate !== 1 && (
            <div className="mt-2 rounded-lg bg-white px-4 py-3 ring-1 ring-stone-200">
              <div className="flex justify-between text-base font-semibold text-ink">
                <dt>You pay</dt>
                <dd>{formatPkr(charge.paisa)}</dd>
              </div>
              <p className="mt-1 text-xs text-stone-600">Charged in Pakistani rupees at $1 = Rs {charge.rate}.</p>
            </div>
          )}
        </dl>
      </aside>
    </div>
  );
}
