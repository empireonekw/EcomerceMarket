'use client';

import { useState } from 'react';
import AddToCartButton from '@/components/AddToCartButton';
import BuyNowButton from '@/components/BuyNowButton';
import ShippingEstimate from '@/components/ShippingEstimate';
import { formatPrice } from '@/lib/utils';

/**
 * Product page buttons for a dropship product with options (size, colour…): the buyer picks one, and Buy now / Add to
 * cart use that option and its price. The server checks the option and re-prices it at checkout.
 */
export default function VariantBuyBox({ product, variants }) {
  // Opens on the cheapest option: the price the shop and Google Shopping show for this product.
  const cheapest = variants.reduce((a, b) => (b.price < a.price ? b : a));
  const [vid, setVid] = useState(cheapest.vid);
  const variant = variants.find((v) => v.vid === vid) ?? variants[0];
  const choice = { ...product, price: variant.price, vid: variant.vid, variantName: variant.name };

  return (
    <div className="space-y-3">
      <label htmlFor="variant" className="block text-sm font-medium text-ink">
        Option
      </label>
      <select
        id="variant"
        value={vid}
        onChange={(e) => setVid(e.target.value)}
        className="h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base focus:border-black focus:outline-none"
      >
        {variants.map((v) => (
          <option key={v.vid} value={v.vid}>
            {v.name || 'Standard'} · {formatPrice(v.price, product.currency)}
          </option>
        ))}
      </select>
      <ShippingEstimate productId={product._id} vid={variant.vid} price={variant.price} currency={product.currency} />
      <BuyNowButton product={choice} />
      <AddToCartButton product={choice} />
    </div>
  );
}
