import 'server-only';
import { connectDB } from '@/lib/mongodb';
import { createBlurDataURL } from '@/lib/blur';
import { CjError, getCategories as getCjCategories, getProduct, listProducts } from '@/lib/cj';
import { sellingPrice, toCents } from '@/lib/cj-pricing';
import { isAllowedImageUrl } from '@/lib/image-hosts';
import { LISTING_LIMITS } from '@/lib/listing';
import { refreshCategories, refreshStorefront } from '@/lib/revalidate';
import { escapeRegex, slugify } from '@/lib/utils';
import Category from '@/models/Category';
import Product from '@/models/Product';

// Imports CJ Dropshipping products into the store (Admin → Dropshipping).
//  1. Copies CJ's category tree (main › sub › lowest) as physical categories.
//  2. Fills the lowest categories evenly: one page (PAGE products) for every category, then the next page for every
//     category, until each has `perCategory` products — so the whole store fills up at once, not one category a week.
//  3. For each product: its variants and a price with our profit (lib/cj-pricing.js). Shipping isn't in the price: the
//     buyer pays it at checkout for their country (lib/cj-shipping.js).
// Progress is saved on each category (Category.cjImport), so a stop, a restart or a day without API points only
// pauses it. Runs inside the server process; one run at a time.

const PAGE = 50; // products per category per round (one CJ list call: 50 points; then 10 per product)
const MAX_VARIANTS = 100;
const POINTS_WAIT_MS = 15 * 60 * 1000; // out of points: try again in 15 minutes (CJ refills them every minute)

const status = { state: 'idle', message: '', perCategory: 0, imported: 0, skipped: 0, failed: 0, startedAt: null, lastTitle: '' };
let stopRequested = false;

/** What the importer is doing now (Admin → Dropshipping). */
export const importStatus = () => ({ ...status });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Finds or creates a category by name under `parent`, as a physical category; returns it. */
async function upsertCategory(name, parent, extra = {}) {
  const slug = slugify(name).slice(0, 60) || 'category';
  return Category.findOneAndUpdate(
    { parent, slug },
    { $setOnInsert: { name: name.trim().slice(0, 60), slug, parent, type: 'physical', isActive: true }, $set: extra },
    { upsert: true, new: true },
  ).lean();
}

/** Copies CJ's category tree; returns how many lowest-level categories it has. */
export async function syncCategories() {
  await connectDB();
  const tree = (await getCjCategories()) ?? [];
  let leaves = 0;
  for (const first of tree) {
    const main = await upsertCategory(first.categoryFirstName, null);
    for (const second of first.categoryFirstList ?? []) {
      const sub = await upsertCategory(second.categorySecondName, main._id);
      for (const third of second.categorySecondList ?? []) {
        await upsertCategory(third.categoryName, sub._id, { cjId: String(third.categoryId) });
        leaves++;
      }
    }
  }
  refreshCategories();
  return leaves;
}

/** CJ's description (HTML) → our plain-text format (lib/rich-text.js): paragraphs and line breaks, no markup. */
function plainDescription(html) {
  const text = String(html ?? '')
    .replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
  return text.slice(0, LISTING_LIMITS.description);
}

/** CJ sends photo lists as an array or as a JSON string. */
function imageList(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value ?? '[]');
    return Array.isArray(parsed) ? parsed : [value];
  } catch {
    return value ? [value] : [];
  }
}

/** Imports one CJ product into `category`. Returns its slug, or 'skipped' when it's already here or has no price or photo. */
async function importProduct(pid, category, cjCategoryId) {
  if (await Product.exists({ 'cj.pid': pid })) return 'skipped';
  const p = await getProduct(pid);
  const variants = (p.variants ?? []).filter((v) => v.vid && toCents(v.variantSellPrice)).slice(0, MAX_VARIANTS);
  if (!variants.length) return 'skipped';

  const images = [...new Set([p.bigImage, ...imageList(p.productImageSet)].filter((u) => isAllowedImageUrl(u)))].slice(0, LISTING_LIMITS.photos);
  if (!images.length) return 'skipped';

  const priced = variants.map((v) => {
    const cost = toCents(v.variantSellPrice);
    return { vid: v.vid, name: (v.variantKey || v.variantNameEn || '').slice(0, 200), image: isAllowedImageUrl(v.variantImage) ? v.variantImage : undefined, cost, price: sellingPrice(cost) };
  });
  const title = String(p.productNameEn || p.productName).trim().slice(0, LISTING_LIMITS.title);
  const tags = String(p.categoryName ?? category.name).split(/[>/]/).map((t) => t.trim().slice(0, LISTING_LIMITS.tagLength)).filter(Boolean);

  const product = await Product.create({
    title,
    slug: `${slugify(title).slice(0, 80)}-${slugify(pid).slice(-8)}`, // the pid part keeps same-named products apart
    description: plainDescription(p.description) || title,
    price: Math.min(...priced.map((v) => v.price)),
    currency: 'USD',
    category: category._id,
    tags: tags.slice(0, LISTING_LIMITS.tags),
    coverImage: images[0],
    coverBlurDataURL: (await createBlurDataURL(images[0])) ?? undefined,
    images,
    deliveryType: 'dropship',
    // A variant picker only when there's a real choice.
    variants: priced.length > 1 ? priced.map(({ vid, name, image, price }) => ({ vid, name, image, price })) : undefined,
    cj: {
      pid,
      categoryId: cjCategoryId,
      costs: priced.map(({ vid, cost }) => ({ vid, cost })),
      syncedAt: new Date(),
    },
    status: 'approved',
    isPublished: true,
  });
  status.lastTitle = product.title;
  return product.slug;
}

/** One round for one category: the next page of its best sellers, until it has `perCategory` products. */
async function importPage(category, perCategory) {
  const page = category.cjImport?.page ?? 1;
  // Counted in the database, so a page cut short (stop, restart, no points) is never counted twice or lost.
  let imported = await Product.countDocuments({ 'cj.categoryId': category.cjId });
  const data = await listProducts({ categoryId: category.cjId, page, size: PAGE });
  const list = data?.list ?? [];
  const slugs = [];
  let finishedPage = true;
  for (const item of list) {
    if (stopRequested || imported >= perCategory) {
      finishedPage = false; // read this page again next time (what's imported is skipped then)
      break;
    }
    try {
      const result = await importProduct(String(item.pid), category, category.cjId);
      if (result === 'skipped') status.skipped++;
      else {
        slugs.push(result);
        imported++;
        status.imported++;
      }
    } catch (err) {
      if (err instanceof CjError && err.outOfPoints) throw err; // the run waits for points, then reads this page again
      status.failed++;
      console.error('[cj-import] product', item.pid, err.message);
    }
  }
  // done = CJ has nothing after this page (raising the target later carries on from here).
  const done = finishedPage && (list.length < PAGE || page * PAGE >= (data?.total ?? 0));
  await Category.updateOne({ _id: category._id }, { $set: { cjImport: { page: finishedPage ? page + 1 : page, imported, done } } });
  if (slugs.length) {
    try {
      refreshStorefront(...slugs);
    } catch {} // outside a request the cache refresh can't run: pages refresh on their own within the hour
  }
}

async function run(perCategory) {
  try {
    await connectDB();
    status.state = 'running';
    status.message = 'Copying CJ’s categories…';
    await syncCategories();
    // Rounds: every unfinished category gets one more page, until all are full.
    for (let round = 1; !stopRequested; round++) {
      const todo = await Category.find({ cjId: { $exists: true }, 'cjImport.done': { $ne: true }, $or: [{ cjImport: { $exists: false } }, { 'cjImport.imported': { $lt: perCategory } }] })
        .select('name cjId cjImport')
        .sort({ 'cjImport.imported': 1, name: 1 })
        .lean();
      if (!todo.length) break;
      for (const [i, category] of todo.entries()) {
        if (stopRequested) break;
        status.message = `Round ${round}: ${category.name} (${i + 1} of ${todo.length} categories)`;
        try {
          await importPage(category, perCategory);
        } catch (err) {
          if (!(err instanceof CjError && err.outOfPoints)) {
            status.failed++;
            console.error('[cj-import] category', category.name, err.message);
            continue;
          }
          // Out of API points for today: wait for CJ to refill them, then carry on with this category.
          status.state = 'waiting';
          status.message = 'Today’s CJ API points are used up. Waiting for them to refill…';
          await sleep(POINTS_WAIT_MS);
          status.state = 'running';
        }
      }
    }
    status.state = stopRequested ? 'stopped' : 'done';
    status.message = stopRequested ? 'Stopped. Start again to carry on where it left off.' : `Finished: every category has up to ${perCategory} products.`;
  } catch (err) {
    status.state = 'error';
    status.message = err.message;
    console.error('[cj-import]', err);
  }
}

/** Starts the import in the background (does nothing if it's already running). */
export function startImport(perCategory) {
  if (status.state === 'running' || status.state === 'waiting') return false;
  stopRequested = false;
  Object.assign(status, { perCategory, imported: 0, skipped: 0, failed: 0, startedAt: new Date(), lastTitle: '' });
  run(perCategory);
  return true;
}

/** Asks the import to stop after the product it's on. */
export function stopImport() {
  stopRequested = true;
  status.message = 'Stopping after the current product…';
}

/** How far each copied CJ category has got, for the admin page: { categories, full, products }. */
export async function importProgress(perCategory) {
  await connectDB();
  const [categories, full, products] = await Promise.all([
    Category.countDocuments({ cjId: { $exists: true } }),
    Category.countDocuments({ cjId: { $exists: true }, $or: [{ 'cjImport.done': true }, { 'cjImport.imported': { $gte: perCategory } }] }),
    Product.countDocuments({ deliveryType: 'dropship' }),
  ]);
  return { categories, full, products };
}

/**
 * Products imported from CJ, newest first, for Admin → Dropshipping: { items, total, page, totalPages }.
 * Each item has `cost` (CJ's cheapest variant, cents) next to its `price`. UNGUARDED: the page checks for an admin.
 */
export async function listImportedProducts({ page = 1, q = '', limit = 25 } = {}) {
  await connectDB();
  const filter = { 'cj.pid': { $exists: true } };
  if (q) filter.title = { $regex: escapeRegex(q.slice(0, 100)), $options: 'i' };
  const [items, total] = await Promise.all([
    Product.find(filter)
      .select('title slug price currency coverImage isPublished category createdAt +cj')
      .populate('category', 'name')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);
  return {
    items: items.map((p) => ({
      _id: String(p._id),
      title: p.title,
      slug: p.slug,
      price: p.price,
      currency: p.currency,
      coverImage: p.coverImage,
      isPublished: p.isPublished,
      category: p.category?.name ?? '',
      pid: p.cj.pid,
      cost: Math.min(...(p.cj.costs ?? []).map((c) => c.cost)),
      createdAt: p.createdAt,
    })),
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
