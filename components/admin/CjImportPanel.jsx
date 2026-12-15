'use client';

import { useEffect, useState } from 'react';
import { Loader2, Pause, Play } from 'lucide-react';
import { useToast } from '@/components/dashboard/Toaster';

const STATE_LABELS = { idle: 'Not running', running: 'Importing', waiting: 'Waiting for API points', stopped: 'Stopped', done: 'Finished', error: 'Stopped by an error' };

/**
 * Admin → Dropshipping: start / stop the CJ product import and watch it (GET /api/admin/cj every 5 seconds while open).
 */
export default function CjImportPanel({ initial }) {
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [perCategory, setPerCategory] = useState(initial.status.perCategory || 500);
  const [busy, setBusy] = useState(false);
  const { status, progress, points } = data;
  const active = status.state === 'running' || status.state === 'waiting';

  useEffect(() => {
    const timer = setInterval(async () => {
      const res = await fetch('/api/admin/cj', { cache: 'no-store' }).catch(() => null);
      if (res?.ok) setData(await res.json());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  async function act(body) {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/cj', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Something went wrong');
      setData((d) => ({ ...d, status: result.status }));
    } catch (err) {
      toast.error('CJ import', err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Product import</h2>
          <p className="mt-1 text-sm text-stone-600">
            <span className={`font-medium ${status.state === 'error' ? 'text-red-700' : 'text-ink'}`}>{STATE_LABELS[status.state] ?? status.state}</span>
            {status.message && ` · ${status.message}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!active && (
            <label className="flex items-center gap-2 text-sm text-stone-600">
              Products per category
              <input
                type="number"
                min={1}
                max={6000}
                value={perCategory}
                onChange={(e) => setPerCategory(Number(e.target.value))}
                className="h-9 w-24 rounded-lg border border-stone-300 px-3 text-ink"
              />
            </label>
          )}
          <button
            type="button"
            disabled={busy || !data.configured}
            onClick={() => act(active ? { action: 'stop' } : { action: 'start', perCategory })}
            className={`btn btn-md ${active ? 'btn-outline' : 'btn-dark'}`}
          >
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : active ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {active ? 'Stop' : 'Start import'}
          </button>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Stat label="CJ products in store" value={progress.products} />
        <Stat label="CJ categories copied" value={progress.categories} />
        <Stat label="Categories full" value={`${progress.full} of ${progress.categories}`} />
        <Stat
          label={points?.keys > 1 ? `API points left today · ${points.counted} of ${points.keys} keys counted so far` : 'API points left today'}
          value={points ? `${points.remaining?.toLocaleString('en-US')} of ${points.total?.toLocaleString('en-US')}` : '—'}
        />
      </dl>
      {status.startedAt && (
        <p className="mt-4 text-xs text-stone-500">
          This run: {status.imported} imported, {status.skipped} skipped (already here, or no price or photo), {status.failed} failed
          {status.lastTitle && ` · last: ${status.lastTitle}`}
        </p>
      )}
      {status.lastError && <p className="mt-1 text-xs text-red-700">Last error: {status.lastError}</p>}
    </section>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl bg-stone-50 px-4 py-3">
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{typeof value === 'number' ? value.toLocaleString('en-US') : value}</dd>
    </div>
  );
}
