import { handleAuth } from './routes/auth';
import { handleBackup } from './routes/backup';
import { handleEmail } from './routes/email';
import { handleFiles } from './routes/files';
import { handleItemResource } from './routes/items';
import { handleRecords } from './routes/records';
import { handleState } from './routes/state';
import { json } from './shared/http';
import type { Env, ItemResource, PagesFunction } from './shared/types';

const ITEM_ROUTE_NAMES = new Set(['users', 'announcements', 'evaluation-templates', 'evaluation-responses']);

export const onRequest: PagesFunction<Env> = async ({ request, env, params }) => {
  try {
    const rawPath = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
    const path = rawPath.split('/').filter(Boolean);
    const resource = path[0];

    if (resource === 'health') {
      return json({ ok: true, service: 'dz-training-api' });
    }
    if (resource === 'state') {
      return handleState(request, env, path);
    }
    if (resource === 'auth') {
      return handleAuth(request, env, path);
    }
    if (resource === 'records') {
      return handleRecords(request, env, path);
    }
    if (ITEM_ROUTE_NAMES.has(resource)) {
      return handleItemResource(request, env, resource as ItemResource, path);
    }
    if (resource === 'backup') {
      return handleBackup(request, env);
    }
    if (resource === 'files') {
      return handleFiles(request, env, path);
    }
    if (resource === 'email') {
      return handleEmail(request, env, path);
    }

    return json({ error: 'Not found' }, 404);
  } catch (error) {
    console.error(error);
    return json(
      { error: error instanceof Error ? error.message : 'Unexpected server error' },
      500,
    );
  }
};
