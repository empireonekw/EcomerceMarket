import CopyLinkButton from '@/components/CopyLinkButton';
import { Card, PageTitle } from '@/components/admin/ui';
import { requireAdmin } from '@/lib/auth';
import { FEED_PATH, merchantFeedCount } from '@/lib/google-merchant';
import { siteConfig } from '@/lib/site';

export const metadata = { title: 'Google Merchant' };

/** Admin → Google Merchant: the product feed link to add in Google Merchant Center, and how to add it. */
export default async function GoogleMerchantPage() {
  await requireAdmin();
  const count = await merchantFeedCount();
  const feedUrl = `${siteConfig.url}${FEED_PATH}`;

  return (
    <>
      <PageTitle
        title="Google Merchant"
        description="Your physical products (all CJ products) on Google Shopping and in Google’s free product listings."
      />

      <Card title="Product feed" sub={`${count.toLocaleString('en-US')} live physical products · updated live, Google fetches it daily`}>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-xl bg-stone-100 px-4 py-2.5 font-mono text-sm text-ink">{feedUrl}</code>
          <CopyLinkButton label="Copy link" url={feedUrl} />
          <a href={FEED_PATH} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline">
            Open
          </a>
        </div>
        <p className="mt-3 text-sm text-stone-600">
          Each product has its title, description, photos, price (the cheapest option), category and link. New, changed and
          unpublished products follow automatically.
        </p>
      </Card>

      <Card title="Connect it in Google Merchant Center" className="mt-4">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-700">
          <li>In Merchant Center go to Products → Add products → <b>Add products from a file</b>.</li>
          <li>
            Choose <b>Enter a link to your file</b>, paste the link above, and set it to fetch <b>daily</b>.
          </li>
          <li>Pick the countries to sell in (prices are in USD), then Continue.</li>
          <li>
            In Settings → <b>Shipping and returns</b>, add a shipping service for each country. Shipping is charged at checkout per
            country, so use a rate close to what checkout shows (see a product page’s “Ship to” box).
          </li>
          <li>Check Products → Needs attention after the first fetch (it can take a day for Google to review).</li>
        </ol>
      </Card>
    </>
  );
}
