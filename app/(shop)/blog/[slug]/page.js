import { cache } from 'react';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import Link from '@/components/PrefetchLink';
import JsonLd, { breadcrumbLd } from '@/components/JsonLd';
import RichText from '@/components/RichText';
import { getPublishedPost } from '@/lib/data/posts';
import { stripRichText } from '@/lib/rich-text';
import { siteConfig } from '@/lib/site';

// Rendered on first visit and cached; saving the post in Admin → Blog refreshes it at once (lib/data/posts.js).
export const revalidate = 300;
export async function generateStaticParams() {
  return []; // no database access at build time
}

const postOf = cache(getPublishedPost); // metadata and page share one query

export async function generateMetadata({ params }) {
  const post = await postOf((await params).slug);
  if (!post) return { title: 'Post not found', robots: { index: false } };
  const description = post.excerpt || stripRichText(post.content).replace(/\s+/g, ' ').slice(0, 160);
  return {
    title: post.title,
    description,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: { type: 'article', title: post.title, description, publishedTime: post.publishedAt, images: post.coverImage ? [post.coverImage] : undefined },
  };
}

export default async function BlogPostPage({ params }) {
  const post = await postOf((await params).slug);
  if (!post) notFound();
  const url = `${siteConfig.url}/blog/${post.slug}`;

  return (
    <article className="container-page py-12 sm:py-16">
      <JsonLd
        data={[
          {
            '@type': 'BlogPosting',
            headline: post.title,
            description: post.excerpt || undefined,
            image: post.coverImage ? new URL(post.coverImage, siteConfig.url).href : undefined,
            datePublished: post.publishedAt,
            dateModified: post.updatedAt,
            mainEntityOfPage: url,
            author: { '@type': 'Organization', name: siteConfig.name, url: siteConfig.url },
            publisher: { '@type': 'Organization', name: siteConfig.name, url: siteConfig.url },
          },
          breadcrumbLd(siteConfig.url, [
            { name: 'Home', href: '/' },
            { name: 'Blog', href: '/blog' },
            { name: post.title, href: `/blog/${post.slug}` },
          ]),
        ]}
      />
      <div className="mx-auto max-w-3xl">
        <Link href="/blog" className="text-sm text-stone-500 hover:text-ink">
          ← Blog
        </Link>
        <h1 className="headline mt-4 text-4xl leading-tight sm:text-5xl">{post.title}</h1>
        <p className="mt-4 text-sm text-stone-500">
          <time dateTime={post.publishedAt}>
            {new Date(post.publishedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
          </time>
        </p>
        {post.coverImage && (
          <div className="relative mt-8 aspect-[16/9] overflow-hidden rounded-2xl bg-stone-100">
            <Image src={post.coverImage} alt="" fill priority sizes="(min-width: 768px) 48rem, 100vw" className="object-cover" />
          </div>
        )}
        <RichText text={post.content} className="mt-10 text-lg leading-relaxed text-stone-700" />
        <div className="mt-14 rounded-2xl bg-stone-50 px-6 py-8 text-center">
          <p className="font-medium text-ink">Find something you’ll love</p>
          <Link href="/products" className="btn btn-md btn-dark mt-4">
            Browse the shop
          </Link>
        </div>
      </div>
    </article>
  );
}
