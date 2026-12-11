import Link from '@/components/PrefetchLink';
import { PRODUCT_TYPES } from '@/lib/utils';

/** All / Physical / Digital pills for a product list. `href(type)` builds the link for each choice. */
export default function TypeFilter({ current, href }) {
  const options = [['', 'All'], ...Object.entries(PRODUCT_TYPES).map(([key, { label }]) => [key, label])];
  return (
    <nav aria-label="Product type" className="flex rounded-full border border-stone-300 bg-white p-0.5 text-sm">
      {options.map(([key, label]) => {
        const active = (current ?? '') === key;
        return (
          <Link
            key={key || 'all'}
            href={href(key || undefined)}
            aria-current={active ? 'page' : undefined}
            className={`rounded-full px-3 py-1.5 font-medium ${active ? 'bg-ink text-white' : 'text-stone-600 hover:text-ink'}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
