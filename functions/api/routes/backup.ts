import { requireSession } from '../shared/auth';
import { getState } from '../shared/database';
import { json } from '../shared/http';
import type { Env } from '../shared/types';

export async function handleBackup(request: Request, env: Env) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed' }, 405);
  }
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized backup export' }, 401);
  if (session.role !== 'hr_admin') return json({ error: 'Only HR Admin can export backup data' }, 403);

  return json({
    backupVersion: '1.0',
    exportedAt: new Date().toISOString(),
    ...await getState(env),
  });
}
