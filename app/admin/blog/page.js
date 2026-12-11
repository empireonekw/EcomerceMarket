import Link from 'next/link';
import { Plus } from 'lucide-react';
import { PageTitle, TABLE_HEAD } from '@/components/admin/ui';
import { EmptyState, StatusBadge, formatDateTime } from '@/components/dashboard/ui';
import { requireAdmin } from '@/lib/auth';
import { getAdminPosts } from '@/lib/data/posts';

export const metadata = { title: 'Blog' };

/** Admin → Blog: every post, drafts included. */
export default async function AdminBlogPage() {
  await requireAdmin();
  const posts = await getAdminPosts();
  return (
    <>
      <PageTitle
        title="Blog"
        description="Articles on sellpify.com/blog. Published posts are listed for Google in the sitemap."
        actions={
          <Link href="/admin/blog/new" className="btn btn-md btn-dark">
            <Plus size={16} strokeWidth={2} aria-hidden="true" /> New post
          </Link>
        }
      />
      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
        {posts.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No posts yet">
              <p className="mt-1 text-sm text-stone-500">Write the first one: guides and tips about your products help shoppers find you on Google.</p>
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto px-3 py-3">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-3">Post</th>
                  <th scope="col" className="px-3">Status</th>
                  <th scope="col" className="px-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {posts.map((p) => (
                  <tr key={p._id}>
                    <td className="max-w-md px-3 py-3">
                      <Link href={`/admin/blog/${p._id}`} className="font-medium text-ink hover:underline">
                        {p.title}
                      </Link>
                      <p className="text-xs text-stone-500">/blog/{p.slug}</p>
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={p.isPublished ? 'approved' : 'cancelled'} label={p.isPublished ? 'Published' : 'Draft'} />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-stone-600">{formatDateTime(p.updatedAt).date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
