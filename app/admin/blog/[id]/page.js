import { notFound } from 'next/navigation';
import PostForm from '@/components/admin/PostForm';
import { PageTitle } from '@/components/admin/ui';
import { requireAdmin } from '@/lib/auth';
import { getPostForEdit } from '@/lib/data/posts';
import { uploadDriver } from '@/lib/uploads';

export const metadata = { title: 'Edit blog post' };

export default async function EditPostPage({ params }) {
  await requireAdmin();
  const post = await getPostForEdit((await params).id);
  if (!post) notFound();
  return (
    <>
      <PageTitle title="Edit blog post" back={{ href: '/admin/blog', label: 'Blog' }} />
      <PostForm key={post.updatedAt} post={post} uploads={uploadDriver()} />
    </>
  );
}
