import { hasUsers, requireSession } from '../shared/auth';
import { getState, TABLES, writeCollection } from '../shared/database';
import { json } from '../shared/http';
import { canWriteStateCollection } from '../shared/permissions';
import type { CollectionName, Env } from '../shared/types';

export async function handleState(request: Request, env: Env, path: string[]) {
  if (request.method === 'GET' && path.length === 1) {
    const session = await requireSession(env, request);
    if (!session) return json({ error: 'Unauthorized state read' }, 401);
    const state = await getState(env);
    const currentUser = state.users.find(user => String(user.email).toLowerCase() === session.email.toLowerCase());
    return json({ ...state, currentUser });
  }

  const name = path[1];
  if (request.method !== 'PUT' || !name) {
    return json({ error: 'Method not allowed' }, 405);
  }

  const body = await request.json() as unknown;
  const initialized = await hasUsers(env);
  if (!initialized) return json({ error: 'Initial provisioning must be performed by the system operator.' }, 403);
  const session = await requireSession(env, request);
  if (!session) {
    return json({ error: 'Unauthorized state write' }, 401);
  }
  if (!canWriteStateCollection(session.role, name)) {
    return json({ error: 'Forbidden for this account role' }, 403);
  }

  if (name === 'adminPassword') return json({ error: 'Use the password-change endpoint with your current password.' }, 400);
  if (name === 'users') return json({ error: 'Update accounts individually to preserve their stored credentials.' }, 400);

  if (name === 'pointRule' || name === 'evaluationTemplates' || name === 'evaluationResponses') {
    const key =
      name === 'pointRule' ? 'point_rule' :
      name === 'evaluationTemplates' ? 'evaluation_templates' :
      'evaluation_responses';
    const value = JSON.stringify(body);
    await env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).bind(key, value).run();
    return json({ ok: true });
  }

  if (!(name in TABLES) || !Array.isArray(body)) {
    return json({ error: 'Invalid collection payload' }, 400);
  }

  await writeCollection(env, name as CollectionName, body);
  return json({ ok: true });
}
