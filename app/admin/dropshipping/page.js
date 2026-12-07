import Link from 'next/link';
import Pagination from '@/components/Pagination';
import CjImportPanel from '@/components/admin/CjImportPanel';
import PublishToggle from '@/components/admin/PublishToggle';
import SendToCjButton from '@/components/admin/SendToCjButton';
import { PageTitle, TABLE_HEAD } from '@/components/admin/ui';
import Thumb from '@/components/dashboard/Thumb';
import { EmptyState, formatDateTime } from '@/components/dashboard/ui';
import { requireAdmin } from '@/lib/auth';
import { cjConfigured, getBalance } from '@/lib/cj';
import { importProgress, importStatus, listImportedProducts } from '@/lib/cj-import';
import { listCjOrders } from '@/lib/cj-orders';
import { formatPrice } from '@/lib/utils';

export const metadata = { title: 'Dropshipping' };

const CJ_STATUS = { waiting: 'Not sent yet', sending: 'Sending…', sent: 'Sent to CJ', failed: 'Failed' };

/** Admin → Dropshipping: the CJ product import, the CJ wallet, and paid orders on their way to CJ. */
export default async function DropshippingPage({ searchParams }) {
  await requireAdmin();
  const sp = await searchParams;
  const q = String(sp.q ?? '').trim();
  const page = Math.max(1, Number.parseInt(sp.page, 10) || 1);
  const configured = cjConfigured();
  const status = await importStatus();
  const [progress, orders, balance, products] = await Promise.all([
    importProgress(status.perCategory || 500),
    listCjOrders(),
    configured ? getBalance().catch(() => null) : null,
    listImportedProducts({ page, q }),
  ]);
  const autoPay = process.env.CJ_AUTO_PAY === 'true';

  return (
    <>
      <PageTitle
        title="Dropshipping"
        description="Products from CJ Dropshipping, shipped worldwide. Buyers pay CJ’s shipping at checkout; paid orders are sent to CJ, who ships them."
      />

      {!configured && (
        <p className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
          Add <code className="font-mono">CJ_API_KEY=…</code> (cjdropshipping.com → My CJ → API) to <code className="font-mono">.env.local</code> and restart the site
          to connect CJ.
        </p>
      )}

      <CjImportPanel initial={{ configured, status, progress, points: status.points ?? null }} />

      <section className="mt-4 rounded-2xl border border-stone-200 bg-white p-5 text-sm text-stone-600">
        <h2 className="text-[15px] font-semibold text-ink">Paying CJ</h2>
        <p className="mt-1">
          CJ wallet: <span className="font-semibold text-ink">{balance ? `$${Number(balance.amount).toFixed(2)}` : '—'}</span>
          {' · '}
          {autoPay
            ? 'Orders are paid from the CJ wallet as soon as they’re sent (CJ_AUTO_PAY=true). Keep it topped up.'
            : 'Orders are created at CJ but not paid: pay them in the CJ dashboard (My CJ → Orders). Set CJ_AUTO_PAY=true to pay from the wallet automatically.'}
        </p>
      </section>

      <section className="mt-4 overflow-hidden rounded-2xl border border-stone-200 bg-white">
        <p className="px-5 py-4 text-sm font-semibold text-ink">CJ orders</p>
        {orders.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState title="No paid CJ orders yet" />
          </div>
        ) : (
          <div className="overflow-x-auto px-3 pb-3">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-3">Order</th>
                  <th scope="col" className="px-3">Paid</th>
                  <th scope="col" className="px-3 text-right">Total</th>
                  <th scope="col" className="px-3">CJ</th>
                  <th scope="col" className="px-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {orders.map((o) => (
                  <tr key={o._id}>
                    <td className="max-w-64 px-3 py-3">
                      <p className="truncate font-medium text-ink">{o.items.map((i) => i.title).join(', ')}</p>
                      <p className="text-xs text-stone-500">#{o._id.slice(-8).toUpperCase()} · {o.buyerEmail}{o.shippingAddress?.city && ` · ${o.shippingAddress.city}`}</p>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-stone-600">{o.paidAt ? formatDateTime(o.paidAt).date : '—'}</td>
                    <td className="px-3 py-3 text-right font-semibold whitespace-nowrap tabular-nums">{formatPrice(o.totalAmount, o.currency)}</td>
                    <td className="max-w-72 px-3 py-3">
                      <p className={`font-medium ${o.cj.status === 'failed' ? 'text-red-700' : 'text-ink'}`}>{CJ_STATUS[o.cj.status]}</p>
                      {o.cj.orderId && (
                        <p className="text-xs text-stone-500">
                          CJ {o.cj.orderId}
                          {o.cj.amount ? ` · costs ${formatPrice(o.cj.amount)}` : ''}
                          {o.cj.paid ? ' · paid' : ' · pay in CJ'}
                        </p>
                      )}
                      {o.cj.error && <p className="text-xs text-red-700">{o.cj.error}</p>}
                    </td>
                    <td className="px-3 py-3 text-right">{(o.cj.status === 'waiting' || o.cj.status === 'failed') && <SendToCjButton orderId={o._id} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="products" className="mt-4 overflow-hidden rounded-2xl border border-stone-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-sm font-semibold text-ink">
            Imported from CJ <span className="font-normal text-stone-500">· {products.total.toLocaleString('en-US')} products</span>
          </p>
          <form action="/admin/dropshipping#products" className="flex gap-2">
            <input name="q" defaultValue={q} placeholder="Search titles…" className="h-9 w-56 rounded-full border border-stone-300 px-4 text-sm" />
            <button className="btn btn-sm btn-dark">Search</button>
          </form>
        </div>
        {products.items.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState title={q ? 'No imported products match' : 'No products imported yet'} />
          </div>
        ) : (
          <div className="overflow-x-auto px-3 pb-3">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-3">Product</th>
                  <th scope="col" className="px-3 text-right">CJ cost</th>
                  <th scope="col" className="px-3 text-right">Our price</th>
                  <th scope="col" className="px-3">Live</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {products.items.map((p) => (
                  <tr key={p._id}>
                    <td className="max-w-96 px-3 py-3">
                      <div className="flex items-center gap-3">
                        <Thumb src={p.coverImage} sizes="64px" className="aspect-square w-14 rounded-xl" />
                        <div className="min-w-0">
                          <Link href={`/products/${p.slug}`} target="_blank" className="line-clamp-2 font-medium text-ink hover:underline">
                            {p.title}
                          </Link>
                          <p className="text-xs text-stone-500">
                            {p.category} · added {formatDateTime(p.createdAt).date} ·{' '}
                            <Link href={`/admin/products/${p._id}/edit`} className="hover:underline">Edit</Link> · CJ {p.pid}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap text-stone-600 tabular-nums">{formatPrice(p.cost, p.currency)}</td>
                    <td className="px-3 py-3 text-right font-semibold whitespace-nowrap tabular-nums">{formatPrice(p.price, p.currency)}</td>
                    <td className="px-3 py-3"><PublishToggle id={p._id} title={p.title} isPublished={p.isPublished} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={products.page} totalPages={products.totalPages} basePath="/admin/dropshipping" params={{ q }} />
          </div>
        )}
      </section>
    </>
  );
}
