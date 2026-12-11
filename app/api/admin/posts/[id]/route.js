import { authorizeAdminRequest } from '@/lib/auth';
import { errorResponse, json, readJson, unauthorized } from '@/lib/api';
import { deletePost, savePost } from '@/lib/data/posts';

/** PATCH /api/admin/posts/:id (same body as POST) → the saved post. */
export async function PATCH(request, { params }) {
  if (!(await authorizeAdminRequest(request))) return unauthorized('Admin access required.');
  try {
    const { id } = await params;
    return json({ post: await savePost(id, await readJson(request, 200 * 1024)) });
  } catch (err) {
    return errorResponse(err, 'PATCH /api/admin/posts/:id');
  }
}

/** DELETE /api/admin/posts/:id */
export async function DELETE(request, { params }) {
  if (!(await authorizeAdminRequest(request))) return unauthorized('Admin access required.');
  try {
    const { id } = await params;
    await deletePost(id);
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err, 'DELETE /api/admin/posts/:id');
  }
}
