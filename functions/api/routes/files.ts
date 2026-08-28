import { requireSession } from '../shared/auth';
import { cleanFileName, json } from '../shared/http';
import type { Env } from '../shared/types';

export async function handleFiles(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized file access' }, 401);

  if (request.method === 'POST' && path.length === 1) {
    const contentType = request.headers.get('content-type') || 'application/octet-stream';
    const originalName = request.headers.get('x-file-name') || 'attachment';
    const body = await request.arrayBuffer();

    if (!body.byteLength) return json({ error: 'Empty file' }, 400);
    if (body.byteLength > 8 * 1024 * 1024) return json({ error: 'File exceeds 8 MB' }, 413);

    const key = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${cleanFileName(originalName)}`;
    await env.FILES.put(key, body, { metadata: { contentType, originalName } });

    return json({
      key,
      url: `/api/files/${key.split('/').map(encodeURIComponent).join('/')}`,
      name: originalName,
      size: body.byteLength,
      contentType,
    }, 201);
  }

  const key = path.slice(1).map(decodeURIComponent).join('/');
  if (!key) return json({ error: 'Missing file key' }, 400);

  if (request.method === 'GET') {
    const object = await env.FILES.getWithMetadata<{
      contentType?: string;
      originalName?: string;
    }>(key, 'arrayBuffer');
    if (!object.value) return json({ error: 'File not found' }, 404);

    const headers = new Headers({
      'content-type': object.metadata?.contentType || 'application/octet-stream',
    });
    headers.set('etag', `"${key}"`);
    headers.set('cache-control', 'private, max-age=3600');
    headers.set(
      'content-disposition',
      `inline; filename="${cleanFileName(object.metadata?.originalName || 'attachment')}"`,
    );
    return new Response(object.value, { headers });
  }

  if (request.method === 'DELETE') {
    if (session.role !== 'hr_admin') return json({ error: 'Only HR Admin can delete uploaded files' }, 403);
    await env.FILES.delete(key);
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}
