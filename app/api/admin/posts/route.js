import { authorizeAdminRequest } from '@/lib/auth';
import { errorResponse, json, readJson, unauthorized } from '@/lib/api';
import { savePost } from '@/lib/data/posts';

/** POST /api/admin/posts { title, slug, excerpt, content, coverImage, isPublished } → the new blog post. */
export async function POST(request) {
  if (!(await authorizeAdminRequest(request))) return unauthorized('Admin access required.');
  try {
    return json({ post: await savePost(null, await readJson(request, 200 * 1024)) }, 201);
  } catch (err) {
    return errorResponse(err, 'POST /api/admin/posts');
  }
}
