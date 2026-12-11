import 'server-only';
import { connectDB } from '@/lib/mongodb';
import { getCategories } from '@/lib/data/categories';
import { siteConfig } from '@/lib/site';
import Product, { PUBLIC_PRODUCT_FILTER } from '@/models/Product';

// The Google Merchant Center product feed: every live physical product (the CJ products) as Google Shopping XML.
// Merchant Center fetches it from /feeds/google-merchant.xml once a day ("Add products from a file" → "Enter a link
// to your file"), so new, changed and removed products reach Google on their own. Admin → Google Merchant has the link.
// Spec: https://support.google.com/merchants/answer/7052112

export const FEED_PATH = '/feeds/google-merchant.xml';
const FILTER = { ...PUBLIC_PRODUCT_FILTER, deliveryType: 'dropship' };

/** How many products the feed has (Admin → Google Merchant). */
export async function merchantFeedCount() {
  await connectDB();
  return Product.countDocuments(FILTER);
}

const escapeXml = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '') // characters XML can't hold
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const tag = (name, value) => (value ? `<${name}>${escapeXml(value)}</${name}>` : '');

/** One product as a feed <item>. `categoryPath` is its category as "Main > Sub > Inner". */
function itemXml(p, categoryPath) {
  const link = `${siteConfig.url}/products/${p.slug}`;
  const images = (p.images?.length ? p.images : [p.coverImage]).filter(Boolean);
  return [
    '<item>',
    tag('g:id', String(p._id)),
    tag('g:title', p.title.slice(0, 150)),
    tag('g:description', (p.description || p.title).slice(0, 5000)),
    tag('g:link', link),
    tag('g:image_link', images[0]),
    ...images.slice(1, 11).map((src) => tag('g:additional_image_link', src)),
    tag('g:availability', 'in_stock'),
    // The product page opens on the cheapest option, so this is the price a shopper lands on.
    tag('g:price', `${(p.price / 100).toFixed(2)} ${p.currency || 'USD'}`),
    tag('g:condition', 'new'),
    tag('g:identifier_exists', 'no'), // supplier products: no brand barcode (GTIN) or part number
    tag('g:product_type', categoryPath),
    tag('g:item_group_id', p.variants?.length > 1 ? String(p._id) : ''),
    '</item>',
  ].join('');
}

/** The whole feed, a piece at a time (it can hold hundreds of thousands of products). */
export async function* merchantFeed() {
  await connectDB();
  const paths = new Map((await getCategories()).map((c) => [String(c._id), c.path.replaceAll(' › ', ' > ')]));
  yield `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>`;
  yield `${tag('title', siteConfig.name)}${tag('link', siteConfig.url)}${tag('description', `${siteConfig.name} physical products`)}\n`;
  const cursor = Product.find(FILTER).select('title slug description price currency coverImage images category variants').lean().cursor({ batchSize: 500 });
  for await (const p of cursor) yield `${itemXml(p, paths.get(String(p.category)))}\n`;
  yield '</channel></rss>\n';
}
