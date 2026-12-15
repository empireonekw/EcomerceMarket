import 'server-only';
import { connectDB } from '@/lib/mongodb';
import { createBlurDataURL } from '@/lib/blur';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { CjError, RESERVE_POINTS, cjConfigured, getCategories as getCjCategories, getProduct, importOutOfPoints, listProducts, pointsSummary } from '@/lib/cj';
import { sellingPrice, toCents } from '@/lib/cj-pricing';
import { isAllowedImageUrl } from '@/lib/image-hosts';
import { LISTING_LIMITS } from '@/lib/listing';
import { refreshCategories, refreshStorefront } from '@/lib/revalidate';
import { escapeRegex, slugify } from '@/lib/utils';
import Category from '@/models/Category';
import CjImportJob from '@/models/CjImportJob';
import Product from '@/models/Product';

// Imports CJ Dropshipping products into the store (Admin → Dropshipping).
//  1. Copies CJ's category tree (main › sub › lowest) as physical categories.
//  2. Fills the lowest categories evenly: one page (PAGE products) for every category, then the next page for every
//     category, until each has `perCategory` products — so the whole store fills up at once, not one category a week.
//  3. For each product: its variants and a price with our profit (lib/cj-pricing.js). Shipping isn't in the price: the
//     buyer pays it at checkout for their country (lib/cj-shipping.js).
// Progress is saved on each category (Category.cjImport), so a stop, a restart or a day without API points only
// pauses it. The job itself is kept in the database (models/CjImportJob.js): one worker runs it at a time, and if that
// worker restarts or crashes another takes it over within a few minutes.

const PAGE = 50; // products per category per round (one CJ list call: 50 points; then 10 per product)
const MAX_VARIANTS = 100;
const POINTS_WAIT_MS = 60 * 60 * 1000; // out of points (or down to the reserve): look again in an hour
// The import uses the extra CJ keys first, and leaves RESERVE_POINTS on the main key for the shop (checkout shipping
// prices, sending orders to CJ): lib/cj.js. Without them, buyers see "We couldn't get a shipping price".
const outOfImportPoints = importOutOfPoints;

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
export async function syncCategories(onProgress) {
  await connectDB();
  const tree = (await getCjCategories()) ?? [];
  let leaves = 0;
  for (const first of tree) {
    const main = await upsertCategory(first.categoryFirstName, null);
    await onProgress?.(); // the import's heartbeat: 578 categories take a while
    for (const second of first.categoryFirstList ?? []) {
      const sub = await upsertCategory(second.categorySecondName, main._id);
      for (const third of second.categorySecondList ?? []) {
        await upsertCategory(third.categoryName, sub._id, { cjId: String(third.categoryId) });
        leaves++;
      }
    }
  }
  try {
    refreshCategories();
  } catch {} // outside a request (a resumed import) the cache refresh can't run: menus refresh on their own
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

/** Imports one CJ product into `category`. Returns { slug, title }, or 'skipped' when it's already here or has no price or photo. */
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
  return { slug: product.slug, title: product.title };
}

// ---------- The job: in the database, run by one worker at a time ----------

const LEASE_MS = 3 * 60 * 1000; // no heartbeat for this long: the worker running it is gone, another takes over
const WATCH_MS = 60 * 1000; // how often each worker looks for a job to take over
const RETRY_MS = 2 * 60 * 1000; // after an unexpected error (CJ or the database down): wait, then carry on
const MAX_CATEGORY_ERRORS = 5; // this many categories failing in a row: CJ is having trouble, so pause

// Every run has its own name, saved as the job's `owner`. Starting or taking over the job names a new run, and an
// older one (even one hung in this same worker) finds it's no longer the owner at its next beat, and ends.
const currentRun = new AsyncLocalStorage();
const newRun = () => `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

class LostJob extends Error {} // another worker took over, or the job was reset

/**
 * Saves progress and proves this run still has the job. `inc` adds to the counters, `set` sets fields.
 * Returns the job; throws LostJob when another run owns it now.
 */
async function beat({ set = {}, inc } = {}) {
  const points = pointsSummary() ?? undefined; // today's points over all CJ keys
  const job = await CjImportJob.findOneAndUpdate(
    { _id: 'cj-import', owner: currentRun.getStore(), state: { $in: ['running', 'waiting'] } },
    { $set: { ...set, heartbeatAt: new Date(), ...(points && { points }) }, ...(inc && { $inc: inc }) },
    { returnDocument: 'after' },
  ).lean();
  if (!job) throw new LostJob();
  return job;
}

/** Waits `ms` with the job in `message`, still beating (so it isn't taken over) and still stoppable. */
async function wait(ms, message) {
  for (const until = Date.now() + ms; Date.now() < until; ) {
    const job = await beat({ set: { state: 'waiting', message } });
    if (job.stopRequested) return;
    await sleep(Math.min(30_000, until - Date.now()));
  }
  await beat({ set: { state: 'running' } });
}

/** One round for one category: the next page of its best sellers, until it has `perCategory` products. */
async function importPage(category, perCategory) {
  const page = category.cjImport?.page ?? 1;
  // Counted in the database, so a page cut short (stop, restart, no points) is never counted twice or lost.
  let imported = await Product.countDocuments({ 'cj.categoryId': category.cjId });
  if (imported >= perCategory) return;
  if (outOfImportPoints()) throw new CjError('Points reserve reached.', { outOfPoints: true });
  const data = await listProducts({ categoryId: category.cjId, page, size: PAGE });
  const list = data?.list ?? [];
  const slugs = [];
  let finishedPage = true;
  for (const item of list) {
    if (imported >= perCategory || (await beat()).stopRequested) {
      finishedPage = false; // read this page again next time (what's imported is skipped then)
      break;
    }
    if (outOfImportPoints()) throw new CjError('Points reserve reached.', { outOfPoints: true }); // read this page again later
    try {
      const result = await importProduct(String(item.pid), category, category.cjId);
      if (result === 'skipped') await beat({ inc: { skipped: 1 } });
      else {
        slugs.push(result.slug);
        imported++;
        await beat({ inc: { imported: 1 }, set: { lastTitle: result.title } });
      }
    } catch (err) {
      if (err instanceof LostJob || (err instanceof CjError && err.outOfPoints)) throw err; // the run deals with these
      console.error('[cj-import] product', item.pid, err.message);
      await beat({ inc: { failed: 1 }, set: { lastError: `${item.pid}: ${err.message}`.slice(0, 300) } });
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

/** Every unfinished category gets one more page per round, until all are full. Returns when done or stopped. */
async function importRounds(perCategory) {
  await beat({ set: { state: 'running', message: 'Copying CJ’s categories…' } });
  await syncCategories(() => beat());
  for (let round = 1; ; round++) {
    const todo = await Category.find({ cjId: { $exists: true }, 'cjImport.done': { $ne: true }, $or: [{ cjImport: { $exists: false } }, { 'cjImport.imported': { $lt: perCategory } }] })
      .select('name cjId cjImport')
      .sort({ 'cjImport.imported': 1, name: 1 })
      .lean();
    if (!todo.length) return 'done';
    let errorsInARow = 0;
    for (const [i, category] of todo.entries()) {
      const job = await beat({ set: { message: `Round ${round}: ${category.name} (${i + 1} of ${todo.length} categories)` } });
      if (job.stopRequested) return 'stopped';
      try {
        await importPage(category, perCategory);
        errorsInARow = 0;
      } catch (err) {
        if (err instanceof LostJob) throw err;
        if (err instanceof CjError && err.outOfPoints) {
          // Out of API points for today: wait for CJ to refill them, then carry on.
          await wait(POINTS_WAIT_MS, `Paused: today’s CJ API points are used up, apart from ${RESERVE_POINTS.toLocaleString('en-US')} kept for checkout shipping prices. Carries on when CJ refills them…`);
          continue;
        }
        console.error('[cj-import] category', category.name, err.message);
        await beat({ inc: { failed: 1 }, set: { lastError: `${category.name}: ${err.message}`.slice(0, 300) } });
        if (++errorsInARow >= MAX_CATEGORY_ERRORS) {
          await wait(RETRY_MS, `CJ isn’t answering properly (${err.message}). Trying again in 2 minutes…`);
          errorsInARow = 0;
        }
      }
    }
    if ((await beat()).stopRequested) return 'stopped';
  }
}

/** Runs the job in this worker as `run` until it's done or stopped. Unexpected errors pause it and it carries on. */
function runJob(run, perCategory) {
  return currentRun.run(run, async () => {
    for (;;) {
      try {
        const end = await importRounds(perCategory);
        await beat({
          set: {
            state: end,
            owner: '',
            message: end === 'stopped' ? 'Stopped. Start again to carry on where it left off.' : `Finished: every category has up to ${perCategory} products.`,
          },
        });
        return;
      } catch (err) {
        if (err instanceof LostJob) return; // stopped from the panel, or another worker has it
        console.error('[cj-import]', err);
        // The database or CJ failed: keep the job, wait, and go on. (If even this fails, the lease runs out and
        // another worker, or this one, picks the job up again.)
        try {
          await beat({ inc: { failed: 1 }, set: { lastError: String(err.message).slice(0, 300) } });
          await wait(RETRY_MS, `Paused by an error (${err.message}). Carrying on in 2 minutes…`);
        } catch (again) {
          if (again instanceof LostJob) return;
          await sleep(RETRY_MS);
        }
      }
    }
  });
}

/**
 * Takes the job if it should be running but nobody is (its heartbeat is old), and runs it here.
 * Called every minute by every worker, so a restart or a crash only pauses the import.
 */
async function takeOverIfIdle() {
  if (!cjConfigured()) return;
  try {
    await connectDB();
    const run = newRun();
    const job = await CjImportJob.findOneAndUpdate(
      { _id: 'cj-import', state: { $in: ['running', 'waiting'] }, heartbeatAt: { $lt: new Date(Date.now() - LEASE_MS) } },
      { $set: { owner: run, heartbeatAt: new Date(), state: 'running' } },
      { returnDocument: 'after' },
    ).lean();
    if (job) runJob(run, job.perCategory);
  } catch (err) {
    console.error('[cj-import] watch', err.message);
  }
}

let watching = false;
/** Starts the every-minute check in this worker (instrumentation.js, and whenever the admin panel is used). */
export function watchImport() {
  // Only the live site takes jobs over: a laptop's dev server (which may use the live database) never picks one up.
  if (watching || process.env.NODE_ENV !== 'production') return;
  watching = true;
  setInterval(takeOverIfIdle, WATCH_MS).unref();
  takeOverIfIdle();
}

const STALE_MESSAGE = 'The server restarted while importing. It carries on by itself within a few minutes…';

/** The job for Admin → Dropshipping: { state, message, perCategory, imported, skipped, failed, lastTitle, lastError, points }. */
export async function importStatus() {
  watchImport();
  await connectDB();
  const job = (await CjImportJob.findById('cj-import').lean()) ?? { state: 'idle', perCategory: 0, imported: 0, skipped: 0, failed: 0 };
  const stale = ['running', 'waiting'].includes(job.state) && Date.now() - new Date(job.heartbeatAt).getTime() > LEASE_MS;
  const { _id, owner, heartbeatAt, createdAt, updatedAt, ...rest } = job;
  return { ...rest, message: stale ? STALE_MESSAGE : job.message };
}

/** Starts the import (or carries on with it). Returns false when it's already running. */
export async function startImport(perCategory) {
  watchImport();
  await connectDB();
  const busy = await CjImportJob.exists({ _id: 'cj-import', state: { $in: ['running', 'waiting'] }, heartbeatAt: { $gte: new Date(Date.now() - LEASE_MS) } });
  if (busy) return false;
  const run = newRun();
  await CjImportJob.updateOne(
    { _id: 'cj-import' },
    {
      $set: {
        state: 'running',
        perCategory,
        stopRequested: false,
        imported: 0,
        skipped: 0,
        failed: 0,
        lastTitle: '',
        lastError: '',
        message: 'Starting…',
        startedAt: new Date(),
        owner: run,
        heartbeatAt: new Date(),
      },
    },
    { upsert: true },
  );
  runJob(run, perCategory);
  return true;
}

/** Asks the import to stop after the product it's on (whichever worker runs it). */
export async function stopImport() {
  await connectDB();
  await CjImportJob.updateOne({ _id: 'cj-import' }, { $set: { stopRequested: true, message: 'Stopping after the current product…' } });
  // Nobody is running it (restart): stop it now rather than let a worker pick it up.
  await CjImportJob.updateOne(
    { _id: 'cj-import', heartbeatAt: { $lt: new Date(Date.now() - LEASE_MS) } },
    { $set: { state: 'stopped', owner: '', message: 'Stopped. Start again to carry on where it left off.' } },
  );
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
