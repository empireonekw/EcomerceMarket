'use client';

import { useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import RichTextEditor from '@/components/seller/RichTextEditor';
import { useToast } from '@/components/dashboard/Toaster';
import { uploadFile } from '@/lib/upload-client';
import { slugify } from '@/lib/utils';

const INPUT = 'mt-1.5 h-11 w-full rounded-xl border px-4 text-sm focus:border-black focus:outline-none';

/** Admin → Blog: write or edit a post. `post` is null for a new one; `uploads` is the storage driver for the cover. */
export default function PostForm({ post, uploads }) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState({
    title: post?.title ?? '',
    slug: post?.slug ?? '',
    excerpt: post?.excerpt ?? '',
    content: post?.content ?? '',
    coverImage: post?.coverImage ?? '',
    isPublished: post?.isPublished ?? false,
  });
  const [slugEdited, setSlugEdited] = useState(Boolean(post)); // a new post's address follows its title until edited
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(null); // 'save' | 'delete' | 'upload'
  const set = (key, value) => {
    setValues((v) => ({ ...v, [key]: value, ...(key === 'title' && !slugEdited && { slug: slugify(value).slice(0, 120) }) }));
    setErrors(({ [key]: _, ...rest }) => rest);
  };
  const border = (key) => (errors[key] ? 'border-red-400' : 'border-stone-300');

  async function uploadCover(file) {
    if (!file) return;
    setBusy('upload');
    try {
      const { url } = await uploadFile(file, { kind: 'photo', driver: uploads });
      set('coverImage', url);
    } catch (err) {
      setErrors((e) => ({ ...e, coverImage: err.message }));
    } finally {
      setBusy(null);
    }
  }

  async function save(event) {
    event.preventDefault();
    setBusy('save');
    try {
      const res = await fetch(post ? `/api/admin/posts/${post._id}` : '/api/admin/posts', {
        method: post ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(data.fields ?? {});
        throw new Error(data.error || 'The post couldn’t be saved.');
      }
      toast.success(values.isPublished ? 'Post published' : 'Draft saved');
      if (post) router.refresh();
      else router.replace(`/admin/blog/${data.post._id}`);
    } catch (err) {
      toast.error('Blog post', err.message);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete “${post.title}”? This can’t be undone.`)) return;
    setBusy('delete');
    const res = await fetch(`/api/admin/posts/${post._id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Post deleted');
      router.replace('/admin/blog');
    } else {
      toast.error('Blog post', 'The post couldn’t be deleted.');
      setBusy(null);
    }
  }

  const error = (key) => errors[key] && <p className="mt-1 text-xs text-red-600">{errors[key]}</p>;

  return (
    <form onSubmit={save} className="grid gap-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <div>
        <label htmlFor="title" className="text-sm font-medium text-ink">Title</label>
        <input id="title" value={values.title} onChange={(e) => set('title', e.target.value)} maxLength={150} className={`${INPUT} ${border('title')}`} />
        {error('title')}
      </div>

      <div>
        <label htmlFor="slug" className="text-sm font-medium text-ink">Web address</label>
        <div className="mt-1.5 flex items-center rounded-xl border border-stone-300 text-sm focus-within:border-black">
          <span className="pl-4 text-stone-500">/blog/</span>
          <input
            id="slug"
            value={values.slug}
            onChange={(e) => {
              setSlugEdited(true);
              set('slug', slugify(e.target.value).slice(0, 120));
            }}
            className="h-11 min-w-0 flex-1 rounded-r-xl px-1 focus:outline-none"
          />
        </div>
        {error('slug')}
      </div>

      <div>
        <label htmlFor="excerpt" className="text-sm font-medium text-ink">Summary</label>
        <p className="text-xs text-stone-500">One or two sentences: shown on the blog page and in Google results.</p>
        <textarea
          id="excerpt"
          value={values.excerpt}
          onChange={(e) => set('excerpt', e.target.value)}
          maxLength={300}
          rows={2}
          className={`mt-1.5 w-full rounded-xl border px-4 py-3 text-sm focus:border-black focus:outline-none ${border('excerpt')}`}
        />
      </div>

      <div>
        <p className="text-sm font-medium text-ink">Cover photo</p>
        {values.coverImage ? (
          <div className="mt-1.5 flex items-end gap-3">
            <div className="relative aspect-[16/9] w-64 overflow-hidden rounded-xl bg-stone-100">
              <Image src={values.coverImage} alt="" fill sizes="256px" className="object-cover" />
            </div>
            <button type="button" onClick={() => set('coverImage', '')} className="btn btn-sm btn-outline">
              Remove
            </button>
          </div>
        ) : (
          <label className="mt-1.5 flex h-28 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-stone-300 text-sm text-stone-600 hover:border-stone-400">
            {busy === 'upload' ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}
            {busy === 'upload' ? 'Uploading…' : 'Upload a photo (JPG, PNG or WebP)'}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => uploadCover(e.target.files?.[0])} />
          </label>
        )}
        {error('coverImage')}
      </div>

      <div>
        <p id="content-label" className="text-sm font-medium text-ink">Post</p>
        <p className="text-xs text-stone-500">Use the toolbar for bold, italic and lists. A line starting with “### ” becomes a heading.</p>
        <div className="mt-1.5">
          <RichTextEditor id="content" value={values.content} onChange={(v) => set('content', v)} invalid={Boolean(errors.content)} describedBy="content-label" minHeight="20rem" />
        </div>
        {error('content')}
      </div>

      <label className="flex items-center gap-3 text-sm font-medium text-ink">
        <input type="checkbox" checked={values.isPublished} onChange={(e) => set('isPublished', e.target.checked)} className="size-4 accent-black" />
        Published (visible on the blog and to Google)
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-5">
        <button type="submit" disabled={Boolean(busy)} className="btn btn-md btn-dark">
          {busy === 'save' && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          {values.isPublished ? 'Save and publish' : 'Save draft'}
        </button>
        {post && (
          <div className="flex items-center gap-2">
            {post.isPublished && (
              <a href={`/blog/${post.slug}`} target="_blank" rel="noreferrer" className="btn btn-md btn-outline">
                View post
              </a>
            )}
            <button type="button" onClick={remove} disabled={Boolean(busy)} className="btn btn-md btn-outline text-red-700">
              <Trash2 size={16} aria-hidden="true" /> Delete
            </button>
          </div>
        )}
      </div>
    </form>
  );
}
