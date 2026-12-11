import PostForm from '@/components/admin/PostForm';
import { PageTitle } from '@/components/admin/ui';
import { requireAdmin } from '@/lib/auth';
import { uploadDriver } from '@/lib/uploads';

export const metadata = { title: 'New blog post' };

export default async function NewPostPage() {
  await requireAdmin();
  return (
    <>
      <PageTitle title="New blog post" back={{ href: '/admin/blog', label: 'Blog' }} />
      <PostForm post={null} uploads={uploadDriver()} />
    </>
  );
}
