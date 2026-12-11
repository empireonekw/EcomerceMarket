import 'server-only';
import mongoose from 'mongoose';
import { revalidatePath, revalidateTag } from 'next/cache';
import { connectDB } from '@/lib/mongodb';
import { InputError } from '@/lib/data/product-writes';
import { isAllowedImageUrl } from '@/lib/image-hosts';
import { slugify, toPlain } from '@/lib/utils';
import Post from '@/models/Post';

// Blog posts: the public blog (/blog) reads published ones; Admin → Blog writes them.

const LIST_FIELDS = 'title slug excerpt coverImage publishedAt updatedAt';

/** Published posts, newest first, for /blog. */
export async function getPublishedPosts() {
  await connectDB();
  return toPlain(await Post.find({ isPublished: true }).select(LIST_FIELDS).sort({ publishedAt: -1 }).lean());
}

/** One published post by slug, or null. */
export async function getPublishedPost(slug) {
  await connectDB();
  return toPlain(await Post.findOne({ slug: String(slug).toLowerCase(), isPublished: true }).lean());
}

/** Every post, drafts too, newest first (Admin → Blog). UNGUARDED: the page checks for an admin. */
export async function getAdminPosts() {
  await connectDB();
  return toPlain(await Post.find().select(`${LIST_FIELDS} isPublished createdAt`).sort({ createdAt: -1 }).lean());
}

/** One post for the editor, or null. UNGUARDED. */
export async function getPostForEdit(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  await connectDB();
  return toPlain(await Post.findById(id).lean());
}

/** The checked fields of a post from the editor, or an InputError with a message per field. */
function postFields(input) {
  const text = (key, max) => String(input?.[key] ?? '').trim().slice(0, max);
  const fields = {
    title: text('title', 150),
    slug: slugify(text('slug', 120) || text('title', 150)).slice(0, 120),
    excerpt: text('excerpt', 300),
    content: String(input?.content ?? '').trim().slice(0, 50_000),
    coverImage: text('coverImage', 1000),
    isPublished: Boolean(input?.isPublished),
  };
  const errors = {};
  if (fields.title.length < 5) errors.title = 'Give the post a title (at least 5 characters).';
  if (!fields.slug) errors.slug = 'Choose a web address for the post.';
  if (fields.content.length < 50) errors.content = 'Write the post (at least a few sentences).';
  if (fields.coverImage && !fields.coverImage.startsWith('/') && !isAllowedImageUrl(fields.coverImage)) {
    errors.coverImage = 'Upload the cover photo here, or use an image from an allowed site.';
  }
  if (Object.keys(errors).length) throw new InputError('Please check the highlighted fields.', errors);
  return fields;
}

/** After a change: the blog pages and the sitemap show it at once. */
function refreshBlog(slug) {
  revalidatePath('/blog');
  if (slug) revalidatePath(`/blog/${slug}`);
  revalidateTag('seo', { expire: 0 });
}

/** Creates a post (id null) or updates one. Returns the saved post. UNGUARDED: the API route checks for an admin. */
export async function savePost(id, input) {
  const fields = postFields(input);
  await connectDB();
  if (await Post.exists({ slug: fields.slug, ...(id && { _id: { $ne: id } }) })) {
    throw new InputError('Another post already uses this web address.', { slug: 'Choose a different web address.' });
  }
  let post;
  if (id) {
    if (!mongoose.isValidObjectId(id)) throw new InputError('Unknown post.', {}, 404);
    const old = await Post.findById(id).select('slug publishedAt').lean();
    if (!old) throw new InputError('Unknown post.', {}, 404);
    const publishedAt = fields.isPublished ? (old.publishedAt ?? new Date()) : old.publishedAt;
    post = await Post.findByIdAndUpdate(id, { $set: { ...fields, publishedAt } }, { returnDocument: 'after', runValidators: true }).lean();
    if (old.slug !== post.slug) refreshBlog(old.slug);
  } else {
    post = (await Post.create({ ...fields, publishedAt: fields.isPublished ? new Date() : undefined })).toObject();
  }
  refreshBlog(post.slug);
  return toPlain(post);
}

/** Deletes a post. UNGUARDED. */
export async function deletePost(id) {
  if (!mongoose.isValidObjectId(id)) throw new InputError('Unknown post.', {}, 404);
  await connectDB();
  const post = await Post.findByIdAndDelete(id).select('slug').lean();
  if (!post) throw new InputError('Unknown post.', {}, 404);
  refreshBlog(post.slug);
}
