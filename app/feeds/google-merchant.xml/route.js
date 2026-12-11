import { merchantFeed } from '@/lib/google-merchant';

export const dynamic = 'force-dynamic';

/** GET /feeds/google-merchant.xml: the Google Merchant Center feed of live physical products (lib/google-merchant.js). */
export async function GET() {
  const encoder = new TextEncoder();
  const parts = merchantFeed();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await parts.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (err) {
        console.error('[google-merchant feed]', err);
        controller.error(err);
      }
    },
    cancel() {
      parts.return();
    },
  });
  return new Response(body, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
}
