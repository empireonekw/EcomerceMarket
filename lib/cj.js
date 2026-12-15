import 'server-only';

// CJ Dropshipping Open API v2 (https://developers.cjdropshipping.com). An API key (cjdropshipping.com → My CJ → API)
// buys an access token that every call sends in the CJ-Access-Token header.
// CJ limits each account to a few calls a second (1 on the free level: CJ_QPS raises it) and a daily budget of
// "points" (about 50,000; a product list costs 50, a product or a shipping quote 10).
//
// Keys (.env.local):
//   CJ_API_KEY           the main account: orders, the wallet, and checkout shipping prices first.
//   CJ_EXTRA_API_KEYS    optional, comma-separated keys of OTHER CJ accounts: their points go to the product import
//                        first (then to shipping prices if the main account runs out). Points are per account, so
//                        extra keys of the same account add nothing.
// Each key has its own per-second turn and its own points; a key that runs out of points rests for an hour.
// CJ allows at most 3 CJ accounts per IP address: a 4th or 5th key is skipped (with a warning in the log).

const BASE = 'https://developers.cjdropshipping.com/api2.0/v1';
const QPS = Number(process.env.CJ_QPS) > 0 ? Number(process.env.CJ_QPS) : 1;
const GAP_MS = Math.ceil(1000 / QPS) + 100; // a little slack over CJ's limit
const REST_MS = 60 * 60 * 1000; // a key out of points is tried again after an hour
const FRESH_MS = 60 * 60 * 1000; // a points figure older than this is not trusted
// Points the import leaves on the MAIN account each day, for checkout shipping prices and sending orders to CJ.
export const RESERVE_POINTS = Number(process.env.CJ_IMPORT_RESERVE_POINTS) || 10_000;

export const cjConfigured = () => Boolean(process.env.CJ_API_KEY);

export class CjError extends Error {
  /** outOfPoints: no key has points left for this (they come back over the day; the importer waits). */
  constructor(message, { code, outOfPoints = false } = {}) {
    super(message);
    this.code = code;
    this.outOfPoints = outOfPoints;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- Accounts (one per key) ----------

const keys = [process.env.CJ_API_KEY, ...String(process.env.CJ_EXTRA_API_KEYS ?? '').split(',')].map((k) => k?.trim()).filter(Boolean);
const accounts = [...new Set(keys)].map((key, i) => ({
  name: i === 0 ? 'main' : `extra ${i}`,
  key,
  token: null, // { value, expiresAt }
  points: null, // { remaining, total, at }
  restUntil: 0, // out of points: skipped until then
  nextSlot: 0, // its next free turn (per-second limit)
}));
const main = accounts[0];
const extras = accounts.slice(1);

const pointsFresh = (a) => a.points && Date.now() - a.points.at < FRESH_MS;
const resting = (a) => a.restUntil > Date.now();
const usable = (a) => !resting(a) && !(pointsFresh(a) && a.points.remaining <= 0);
// The import keeps RESERVE_POINTS on the main account for the shop.
const usableForImport = (a) => usable(a) && !(a === main && pointsFresh(a) && a.points.remaining < RESERVE_POINTS);

/** Which keys a call may use, in order: 'main' (orders, wallet), 'shop' (main first), 'import' (extras first). */
function candidates(use) {
  if (!main) return [];
  if (use === 'main') return [main];
  if (use === 'shop') return [main, ...extras].filter(usable);
  return [...extras, main].filter(usableForImport);
}

/**
 * Today's points over the keys called in the last hour: { remaining, total, counted, keys } (Admin → Dropshipping),
 * or null. A key is counted once a call has used it (CJ reports its points with each answer).
 */
export function pointsSummary() {
  const seen = accounts.filter(pointsFresh);
  if (!seen.length) return null;
  return {
    remaining: seen.reduce((sum, a) => sum + (a.points.remaining ?? 0), 0),
    total: seen.reduce((sum, a) => sum + (a.points.total ?? 0), 0),
    counted: seen.length,
    keys: accounts.length,
  };
}

/** True when the import can't run now: no key has points beyond the main account's reserve. */
export const importOutOfPoints = () => Boolean(main) && candidates('import').length === 0;

// ---------- Calls ----------

async function waitTurn(account) {
  const now = Date.now();
  const at = Math.max(now, account.nextSlot);
  account.nextSlot = at + GAP_MS;
  if (at > now) await sleep(at - now);
}

async function accessToken(account) {
  if (account.token && account.token.expiresAt > Date.now() + 60 * 60 * 1000) return account.token.value;
  // CJ returns the same token for 24 hours, so asking again after a restart is harmless.
  const data = await request(account, 'POST', '/authentication/getAccessToken', { body: { apiKey: account.key }, auth: false });
  account.token = { value: data.accessToken, expiresAt: new Date(data.accessTokenExpiryDate).getTime() || Date.now() + 24 * 60 * 60 * 1000 };
  return account.token.value;
}

/** One call with one key. Throws CjError (outOfPoints when this key has no points left). */
async function request(account, method, path, { query, body, auth = true } = {}, attempt = 1) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  const headers = { 'Content-Type': 'application/json', ...(auth && { 'CJ-Access-Token': await accessToken(account) }) };

  await waitTurn(account);
  const res = await fetch(url, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) }).catch((err) => {
    throw new CjError(`CJ didn't answer (${err.name}).`);
  });
  const json = await res.json().catch(() => ({}));
  if (json.pointsInfo?.total) {
    // CJ's "remaining" stays at the full total all day, so work it out from what's been used.
    const { total, usedToday } = json.pointsInfo;
    account.points = { remaining: usedToday != null ? Math.max(0, total - usedToday) : json.pointsInfo.remaining, total, at: Date.now() };
  }

  // "Too Many Requests, one ip limit 3 users": CJ lets one server (IP address) use at most 3 CJ accounts.
  // This key is one too many here: skip it for a day and let the next key answer.
  if (/ip limit/i.test(json.message ?? '')) {
    account.restUntil = Date.now() + 24 * REST_MS;
    console.warn(`[cj] ${account.name} key skipped: CJ allows only 3 CJ accounts per server IP`);
    throw new CjError(json.message, { code: json.code, outOfPoints: true });
  }

  // "Insufficient API points. Used today: …, Remaining: 0": this key's points are gone for today.
  if (json.code !== 200 && /points/i.test(json.message ?? '') && (/insufficient|api points/i.test(json.message) || res.status === 429 || json.code === 429)) {
    account.points = { ...account.points, remaining: 0, at: Date.now() };
    account.restUntil = Date.now() + REST_MS;
    throw new CjError('Today’s CJ API points are used up.', { code: json.code, outOfPoints: true });
  }
  if (res.status === 429 || json.code === 429 || json.code === 1600200) {
    // Too fast. The limit is per account, so the live site, an import and a laptop all share it:
    // back off longer each time (1, 2, 4, 8, 8, 8 s), with a random part so two callers don't retry together.
    if (attempt <= 6) {
      await sleep(Math.min(8000, 1000 * 2 ** (attempt - 1)) + Math.random() * 1000);
      return request(account, method, path, { query, body, auth }, attempt + 1);
    }
  }
  if (auth && json.code === 1600001 && attempt === 1) {
    account.token = null; // token no longer valid: get a new one once
    return request(account, method, path, { query, body, auth }, attempt + 1);
  }
  if (!res.ok || json.result === false || (json.code !== undefined && json.code !== 200)) {
    throw new CjError(json.message || `CJ error (HTTP ${res.status}).`, { code: json.code });
  }
  return json.data;
}

/** A call with the first key of `use` that has points; on "out of points" the next key tries. */
async function call(use, method, path, options) {
  if (!main) throw new CjError('CJ_API_KEY is not set in .env.local.');
  for (const account of candidates(use)) {
    try {
      return await request(account, method, path, options);
    } catch (err) {
      if (!(err instanceof CjError && err.outOfPoints)) throw err;
      console.warn(`[cj] ${account.name} key is out of API points for now`);
    }
  }
  throw new CjError('Today’s CJ API points are used up.', { outOfPoints: true });
}

/** CJ's category tree: [{ categoryFirstName, categoryFirstList: [{ categorySecondName, categorySecondList: [{ categoryId, categoryName }] }] }]. */
export const getCategories = () => call('import', 'GET', '/product/getCategory');

/** One page of a category's products, most listed (best selling) first: { total, list: [{ pid, productNameEn, … }] }. */
export const listProducts = ({ categoryId, page = 1, size = 200 }) =>
  call('import', 'GET', '/product/list', { query: { categoryId, pageNum: page, pageSize: size, orderBy: 'listedNum', sort: 'desc' } });

/** A product with its photos, description and variants (vid, variantNameEn, variantSellPrice, variantImage…). */
export const getProduct = (pid) => call('import', 'GET', '/product/query', { query: { pid } });

/**
 * The cheapest way to ship `products` ([{ vid, quantity }]) from China to country `to`:
 * { logisticName, price (USD), days } or null when CJ can't ship them there.
 */
export async function cheapestShipping({ products, to }) {
  const options = await call('shop', 'POST', '/logistic/freightCalculate', { body: { startCountryCode: 'CN', endCountryCode: to, products } });
  // totalPostageFee = postage + taxes and customs fees: what CJ actually charges.
  const cost = (o) => Number(o.totalPostageFee ?? o.logisticPrice);
  const best = (options ?? []).filter((o) => cost(o) > 0).sort((a, b) => cost(a) - cost(b))[0];
  return best ? { logisticName: best.logisticName, price: cost(best), days: best.logisticAging ?? null } : null;
}

/**
 * Places an order with CJ (createOrderV2), always on the main account. payType 2 pays it from the CJ wallet at once;
 * 3 only creates it, and you pay it in the CJ dashboard. @returns {{ orderId, orderStatus, orderAmount, … }}
 */
export const createOrder = (order) => call('main', 'POST', '/shopping/order/createOrderV2', { body: order });

/** The main account's CJ wallet balance in USD: { amount, freezeAmount, … }. */
export const getBalance = () => call('main', 'GET', '/shopping/pay/getBalance');
