import Image from 'next/image';
import Link from '@/components/PrefetchLink';
import PageIntro from '@/components/PageIntro';
import { getPublishedPosts } from '@/lib/data/posts';
import { siteConfig } from '@/lib/site';
import { NEUTRAL_BLUR_DATA_URL } from '@/lib/utils';

// Always fresh: one small query, and a new post shows at once (and the page drops "noindex" with its first post).
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const posts = await getPublishedPosts();
  return {
    title: 'Blog',
    description: `Guides, creator stories and product news from ${siteConfig.name}.`,
    alternates: { canonical: '/blog' },
    // An empty blog is thin content: out of Google's index until the first post is published.
    ...(posts.length === 0 && { robots: { index: false, follow: true } }),
  };
}

const dateOf = (d) => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

export default async function BlogPage() {
  const posts = await getPublishedPosts();
  return (
    <div className="container-page py-16 sm:py-24">
      <PageIntro
        eyebrow="Blog"
        title="Stories, guides & news"
        description="Buying guides, tips for getting the most out of your products, and marketplace updates."
      />

      {posts.length === 0 ? (
        <div className="mt-16 rounded-2xl border border-dashed border-stone-300 px-6 py-20 text-center">
          <p className="headline text-2xl">No posts yet</p>
          <p className="mx-auto mt-2 max-w-md text-stone-500">Our first articles are on the way. In the meantime, see what’s new in the store.</p>
          <Link href="/products?sort=newest" className="btn btn-md btn-dark mt-8">
            Browse new arrivals
          </Link>
        </div>
      ) : (
        <ul className="mt-14 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {posts.map((post) => (
            <li key={post._id}>
              <article className="group relative">
                <div className="relative aspect-[16/9] overflow-hidden rounded-2xl bg-stone-100">
                  {post.coverImage && (
                    <Image
                      src={post.coverImage}
                      alt=""
                      fill
                      sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                      placeholder="blur"
                      blurDataURL={NEUTRAL_BLUR_DATA_URL}
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  )}
                </div>
                <p className="mt-4 text-xs text-stone-500">
                  <time dateTime={post.publishedAt}>{dateOf(post.publishedAt)}</time>
                </p>
                <h2 className="mt-1 text-lg leading-snug font-semibold text-ink">
                  <Link href={`/blog/${post.slug}`} className="after:absolute after:inset-0">
                    {post.title}
                  </Link>
                </h2>
                {post.excerpt && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-stone-600">{post.excerpt}</p>}
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
