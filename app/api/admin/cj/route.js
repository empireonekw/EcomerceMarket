import { authorizeAdminRequest } from '@/lib/auth';
import { errorResponse, json, readJson, unauthorized } from '@/lib/api';
import { cjConfigured } from '@/lib/cj';
import { importProgress, importStatus, startImport, stopImport } from '@/lib/cj-import';
import { sendOrderToCj } from '@/lib/cj-orders';
import { InputError } from '@/lib/data/product-writes';

const MAX_PER_CATEGORY = 6000; // CJ lists at most 6,000 products per search

/**
 * Admin → Dropshipping (CJ).
 *   GET                                     → { configured, status, progress, points }
 *   POST { action: 'start', perCategory }   → starts the product import in the background
 *   POST { action: 'stop' }                 → stops it after the current product
 *   POST { action: 'send', orderId }        → sends a paid order to CJ again (after it failed)
 */
export async function GET(request) {
  if (!(await authorizeAdminRequest(request))) return unauthorized('Admin access required.');
  try {
    const status = await importStatus();
    return json({ configured: cjConfigured(), status, progress: await importProgress(status.perCategory || 500), points: status.points ?? null });
  } catch (err) {
    return errorResponse(err, 'GET /api/admin/cj');
  }
}

export async function POST(request) {
  if (!(await authorizeAdminRequest(request))) return unauthorized('Admin access required.');
  try {
    const body = await readJson(request, 1024);
    if (!cjConfigured()) throw new InputError('Add CJ_API_KEY to .env.local and restart the site first.', {}, 409);
    if (body.action === 'start') {
      const perCategory = Number(body.perCategory);
      if (!Number.isInteger(perCategory) || perCategory < 1 || perCategory > MAX_PER_CATEGORY) {
        throw new InputError(`Products per category must be between 1 and ${MAX_PER_CATEGORY}.`);
      }
      return json({ started: await startImport(perCategory), status: await importStatus() });
    }
    if (body.action === 'stop') {
      await stopImport();
      return json({ status: await importStatus() });
    }
    if (body.action === 'send') return json(await sendOrderToCj(String(body.orderId ?? '')));
    throw new InputError('Unknown action.');
  } catch (err) {
    return errorResponse(err, 'POST /api/admin/cj');
  }
}
