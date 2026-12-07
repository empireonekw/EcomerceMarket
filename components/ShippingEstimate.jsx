'use client';

import { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import { COUNTRIES } from '@/lib/countries';
import { savedCountry, saveCountry } from '@/lib/ship-country';
import { formatPrice } from '@/lib/utils';

/**
 * Product page "Ship to" box for a CJ product, like CJ's own: the buyer picks a country and sees CJ's live shipping
 * price for this option (POST /api/shipping), how long it takes, and the total. Our profit is in the product price;
 * shipping is CJ's cost plus the payment fee only.
 */
export default function ShippingEstimate({ productId, vid, price, currency }) {
  const [country, setCountry] = useState(null); // set after mount, from the buyer's last choice
  const [quote, setQuote] = useState({ state: 'loading' });

  useEffect(() => setCountry(savedCountry()), []);

  useEffect(() => {
    if (!country) return;
    let current = true;
    setQuote({ state: 'loading' });
    fetch('/api/shipping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country, items: [{ _id: productId, vid }] }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (current) setQuote(res.ok ? { state: 'ready', ...data } : { state: 'error', error: data.error || 'We couldn’t get a shipping price.' });
      })
      .catch(() => current && setQuote({ state: 'error', error: 'Network error. Check your connection.' }));
    return () => {
      current = false;
    };
  }, [country, productId, vid]);

  const money = (cents) => formatPrice(cents, currency);

  return (
    <div className="rounded-2xl border border-stone-200 p-4 text-sm">
      <label htmlFor="shipTo" className="flex items-center gap-2 font-medium text-ink">
        <Truck size={16} strokeWidth={2} aria-hidden="true" /> Ship to
      </label>
      <select
        id="shipTo"
        value={country ?? ''}
        onChange={(e) => {
          setCountry(e.target.value);
          saveCountry(e.target.value);
        }}
        className="mt-2 h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-base focus:border-black focus:outline-none"
      >
        {!country && <option value="">Loading…</option>}
        {COUNTRIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </select>

      <div className="mt-3" aria-live="polite">
        {quote.state === 'loading' && <p className="text-stone-500">Checking shipping…</p>}
        {quote.state === 'error' && <p className="text-red-700">{quote.error}</p>}
        {quote.state === 'ready' && (
          <dl className="space-y-1.5">
            <div className="flex justify-between gap-4">
              <dt className="text-stone-600">Item</dt>
              <dd className="tabular-nums">{money(price)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-stone-600">
                Shipping{quote.method ? ` · ${quote.method}` : ''}
              </dt>
              <dd className="tabular-nums">{money(quote.charge)}</dd>
            </div>
            {quote.days && (
              <div className="flex justify-between gap-4">
                <dt className="text-stone-600">Delivery time</dt>
                <dd>{quote.days} days</dd>
              </div>
            )}
            <div className="flex justify-between gap-4 border-t border-stone-200 pt-1.5 font-semibold text-ink">
              <dt>Total</dt>
              <dd className="tabular-nums">{money(price + quote.charge)}</dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}
