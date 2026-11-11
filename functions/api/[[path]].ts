import { handleAuth } from './routes/auth';
import { handleBackup } from './routes/backup';
import { handleEmail } from './routes/email';
import { handleFiles } from './routes/files';
import { handleItemResource } from './routes/items';
import { handleRecords } from './routes/records';
import { handleState } from './routes/state';
import { handleNotifications } from './routes/notifications';
import { json } from './shared/http';
import { boundedBody } from './shared/body';
import type { Env, ItemResource, PagesFunction } from './shared/types';

const ITEM_ROUTE_NAMES = new Set(['users', 'announcements', 'evaluation-templates', 'evaluation-responses']);

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  try {
    const origin = request.headers.get('origin');
    if (!['GET','HEAD'].includes(request.method) && origin && origin !== new URL(request.url).origin) {
      return json({ error: 'Cross-origin writes are not allowed' }, 403);
    }
    const rawPath = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
    const path = rawPath.split('/').filter(Boolean);
    const resource = path[0];
    if (env.READ_ONLY_MODE==='true' && !['GET','HEAD'].includes(request.method) && resource!=='auth') {
      return json({error:'Maintenance: changes are temporarily disabled. Your draft has not been saved.'},503);
    }
    if (!['GET','HEAD'].includes(request.method) && resource!=='files') {
      const body = await boundedBody(request,1024*1024);
      if (body===null) return json({error:'Request exceeds 1 MB'},413);
      request = new Request(request,{body:body.byteLength?body:null});
    }

    if (resource === 'health') {
      if (request.method !== 'GET') return json({error:'Method not allowed'},405);
      const schema = await env.DB.prepare("SELECT version, (SELECT count(*) FROM auth_sessions WHERE 0) AS sessions, (SELECT count(*) FROM auth_attempt_buckets WHERE 0) AS limits_ready FROM collection_revisions WHERE name='pointRule'").first();
      if (!schema) return json({ok:false,error:'Required schema is not ready'},503);
      return json({ ok: true, service: 'dz-training-api', schema:6, release:'basic-account-protection-2026-11-12' });
    }
    if (resource === 'state') {
      return await handleState(request, env, path);
    }
    if (resource === 'notifications') return await handleNotifications(request,env,path);
    if (resource === 'auth') {
      return await handleAuth(request, env, path);
    }
    if (resource === 'records') {
      return await handleRecords(request, env, path);
    }
    if (ITEM_ROUTE_NAMES.has(resource)) {
      return await handleItemResource(request, env, resource as ItemResource, path);
    }
    if (resource === 'backup') {
      return await handleBackup(request, env);
    }
    if (resource === 'files') {
      return await handleFiles(request, env, path);
    }
    if (resource === 'email') {
      return await handleEmail(request, env, path);
    }

    return json({ error: 'Not found' }, 404);
  } catch (error) {
    // Never echo database errors, payloads, or credentials to clients/log streams.
    console.error('API request failed', { type: error instanceof Error ? error.name : 'UnknownError' });
    return json(
      { error: error instanceof SyntaxError ? 'Invalid JSON request' : 'The request could not be completed. Reload saved data before retrying.' },
      error instanceof SyntaxError ? 400 : 500,
    );
  }
};
