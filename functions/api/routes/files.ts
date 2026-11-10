import { requireSession } from '../shared/auth';
import { cleanFileName, json } from '../shared/http';
import type { Env } from '../shared/types';
import { canReadFile } from '../shared/files';
import { auditedMutation } from '../shared/mutations';
import { boundedBody } from '../shared/body';

export async function handleFiles(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized file access' }, 401);

  if (request.method === 'POST' && path.length === 1) {
    const contentType = request.headers.get('content-type') || 'application/octet-stream';
    if (!['application/pdf','image/png','image/jpeg'].includes(contentType)) return json({error:'Only PDF, PNG and JPEG attachments are supported'},415);
    const originalName = decodeURIComponent(request.headers.get('x-file-name') || 'attachment');
    const body = await boundedBody(request,8*1024*1024);
    if (body===null) return json({error:'File exceeds 8 MB'},413);

    if (!body.byteLength) return json({ error: 'Empty file' }, 400);
    if (body.byteLength > 8 * 1024 * 1024) return json({ error: 'File exceeds 8 MB' }, 413);

    const key = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${cleanFileName(originalName)}`;
    const bytes = new Uint8Array(body);
    const validSignature = contentType === 'application/pdf' ? new TextDecoder().decode(bytes.slice(0,5)) === '%PDF-'
      : contentType === 'image/png' ? [137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b)
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!validSignature) return json({error:'Attachment content does not match its file type'},415);
    await env.FILES.put(key, body, { metadata: { contentType, originalName, ownerEmail: session.email } });
    try {
      await auditedMutation(env,session,env.DB.prepare('INSERT INTO file_assets(id,owner_email,content_type,size) VALUES(?,?,?,?) RETURNING id').bind(key,session.email.toLowerCase(),contentType,body.byteLength),
        {action:'System Activity',recordId:key,recordTitle:'Uploaded attachment'});
    } catch (error) { await env.FILES.delete(key); throw error; }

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
    if (!await canReadFile(env,session,key)) return json({error:'Forbidden attachment'},403);
    const object = await env.FILES.getWithMetadata<{
      contentType?: string;
      originalName?: string;
    }>(key, 'arrayBuffer');
    if (!object.value) return json({ error: 'File not found' }, 404);

    const headers = new Headers({
      'content-type': ['application/pdf','image/png','image/jpeg'].includes(object.metadata?.contentType || '') ? object.metadata!.contentType! : 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    });
    headers.set('etag', `"${key}"`);
    headers.set('cache-control', 'no-store');
    headers.set(
      'content-disposition',
      `attachment; filename="${cleanFileName(object.metadata?.originalName || 'attachment')}"`,
    );
    return new Response(object.value, { headers });
  }

  if (request.method === 'DELETE') {
    return json({ error: 'Attachment deletion is operator-only to preserve recovery and record history.' }, 403);
  }

  return json({ error: 'Method not allowed' }, 405);
}
