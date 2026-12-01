'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Send } from 'lucide-react';
import { useToast } from '@/components/dashboard/Toaster';

/** Admin → Dropshipping: sends a paid order that hasn't reached CJ (demo order, or it failed) to CJ. */
export default function SendToCjButton({ orderId }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  async function send() {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/cj', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send', orderId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send');
      if (data.status === 'failed') toast.error('CJ refused the order', data.error);
      else toast.success('Sent to CJ', data.error || `CJ order ${data.cjOrderId}`);
      startTransition(() => router.refresh());
    } catch (err) {
      toast.error('Could not send to CJ', err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={send} disabled={busy} className="btn btn-sm btn-outline">
      {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
      Send to CJ
    </button>
  );
}
