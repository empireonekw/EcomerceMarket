import 'server-only';

// CJ Dropshipping Open API v2 (https://developers.cjdropshipping.com). The API key (CJ_API_KEY, from
// cjdropshipping.com → My CJ → API) buys an access token that every call sends in the CJ-Access-Token header.
// CJ limits each account to a few calls a second (1 on the free level: CJ_QPS raises it) and a daily budget of
// "points" (about 50,000; a product list costs 50, a product or a shipping quote 10). Every call here waits its turn,
// so the importer and the shop never go over the per-second limit together.

const BASE = 'https://developers.cjdropshipping.com/api2.0/v1';
const QPS = Number(process.env.CJ_QPS) > 0 ? Number(process.env.CJ_QPS) : 1;
const GAP_MS = Math.ceil(1000 / QPS) + 100; // a little slack over CJ's limit

export const cjConfigured = () => Boolean(process.env.CJ_API_KEY);

export class CjError extends Error {
  /** outOfPoints: today's API points are used up (they come back over the day; the importer waits). */
  constructor(message, { code, outOfPoints = false } = {}) {
    super(message);
    this.code = code;
    this.outOfPoints = outOfPoints;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One call at a time, GAP_MS apart.
let nextSlot = 0;
async function waitTurn() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + GAP_MS;
  if (at > now) await sleep(at - now);
}

/** The latest { usedToday, remaining, total } CJ reported for the daily points, or null before the first call. */
export let pointsInfo = null;

let token = null; // { value, expiresAt }

async function accessToken() {
  if (token && token.expiresAt > Date.now() + 60 * 60 * 1000) return token.value;
  if (!cjConfigured()) throw new CjError('CJ_API_KEY is not set in .env.local.');
  // CJ returns the same token for 24 hours, so asking again after a restart is harmless.
  const data = await call('POST', '/authentication/getAccessToken', { body: { apiKey: process.env.CJ_API_KEY }, auth: false });
  token = { value: data.accessToken, expiresAt: new Date(data.accessTokenExpiryDate).getTime() || Date.now() + 24 * 60 * 60 * 1000 };
  return token.value;
}

async function call(method, path, { query, body, auth = true } = {}, attempt = 1) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  const headers = { 'Content-Type': 'application/json', ...(auth && { 'CJ-Access-Token': await accessToken() }) };

  await waitTurn();
  const res = await fetch(url, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) }).catch((err) => {
    throw new CjError(`CJ didn't answer (${err.name}).`);
  });
  const json = await res.json().catch(() => ({}));
  if (json.pointsInfo) pointsInfo = json.pointsInfo;

  // "Insufficient API points. Used today: …, Remaining: 0": today's points are gone (they come back the next day).
  if (json.code !== 200 && /api points/i.test(json.message ?? '')) {
    pointsInfo = { ...pointsInfo, remaining: 0 };
    throw new CjError('Today’s CJ API points are used up.', { code: json.code, outOfPoints: true });
  }

  if (res.status === 429 || json.code === 429 || json.code === 1600200) {
    if (/points/i.test(json.message ?? '')) throw new CjError('Today’s CJ API points are used up.', { code: 429, outOfPoints: true });
    // Too fast. The limit is for the whole CJ account, so the live site, an import and a laptop all share it:
    // back off longer each time (1, 2, 4, 8, 8, 8 s), with a random part so two callers don't retry together.
    if (attempt <= 6) return sleep(Math.min(8000, 1000 * 2 ** (attempt - 1)) + Math.random() * 1000).then(() => call(method, path, { query, body, auth }, attempt + 1));
  }
  if (auth && json.code === 1600001 && attempt === 1) {
    token = null; // token no longer valid: get a new one once
    return call(method, path, { query, body, auth }, attempt + 1);
  }
  if (!res.ok || json.result === false || (json.code !== undefined && json.code !== 200)) {
    throw new CjError(json.message || `CJ error (HTTP ${res.status}).`, { code: json.code });
  }
  return json.data;
}

/** CJ's category tree: [{ categoryFirstName, categoryFirstList: [{ categorySecondName, categorySecondList: [{ categoryId, categoryName }] }] }]. */
export const getCategories = () => call('GET', '/product/getCategory');

/** One page of a category's products, most listed (best selling) first: { total, list: [{ pid, productNameEn, … }] }. */
export const listProducts = ({ categoryId, page = 1, size = 200 }) =>
  call('GET', '/product/list', { query: { categoryId, pageNum: page, pageSize: size, orderBy: 'listedNum', sort: 'desc' } });

/** A product with its photos, description and variants (vid, variantNameEn, variantSellPrice, variantImage…). */
export const getProduct = (pid) => call('GET', '/product/query', { query: { pid } });

/**
 * The cheapest way to ship `products` ([{ vid, quantity }]) from China to country `to`:
 * { logisticName, price (USD), days } or null when CJ can't ship them there.
 */
export async function cheapestShipping({ products, to }) {
  const options = await call('POST', '/logistic/freightCalculate', { body: { startCountryCode: 'CN', endCountryCode: to, products } });
  // totalPostageFee = postage + taxes and customs fees: what CJ actually charges.
  const cost = (o) => Number(o.totalPostageFee ?? o.logisticPrice);
  const best = (options ?? []).filter((o) => cost(o) > 0).sort((a, b) => cost(a) - cost(b))[0];
  return best ? { logisticName: best.logisticName, price: cost(best), days: best.logisticAging ?? null } : null;
}

/**
 * Places an order with CJ (createOrderV2). payType 2 pays it from the CJ wallet at once; 3 only creates it, and you pay
 * it in the CJ dashboard. @returns {{ orderId, orderStatus, orderAmount, … }}
 */
export const createOrder = (order) => call('POST', '/shopping/order/createOrderV2', { body: order });

/** CJ wallet balance in USD: { amount, freezeAmount, … }. */
export const getBalance = () => call('GET', '/shopping/pay/getBalance');
