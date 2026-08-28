import { hasUsers, requireSession } from '../shared/auth';
import { getState, TABLES, writeCollection } from '../shared/database';
import { json } from '../shared/http';
import { canWriteStateCollection } from '../shared/permissions';
import type { CollectionName, Env } from '../shared/types';

export async function handleState(request: Request, env: Env, path: string[]) {
  if (request.method === 'GET' && path.length === 1) {
    if (await hasUsers(env)) {
      const session = await requireSession(env, request);
      if (!session) return json({ error: 'Unauthorized state read' }, 401);
    }
    return json(await getState(env));
  }

  const name = path[1];
  if (request.method !== 'PUT' || !name) {
    return json({ error: 'Method not allowed' }, 405);
  }

  const body = await request.json() as unknown;
  const initialized = await hasUsers(env);
  const session = initialized ? await requireSession(env, request) : null;
  if (initialized && !session) {
    return json({ error: 'Unauthorized state write' }, 401);
  }
  if (initialized && session && !canWriteStateCollection(session.role, name)) {
    return json({ error: 'Forbidden for this account role' }, 403);
  }

  if (name === 'pointRule' || name === 'adminPassword' || name === 'evaluationTemplates' || name === 'evaluationResponses') {
    const key =
      name === 'pointRule' ? 'point_rule' :
      name === 'adminPassword' ? 'admin_password' :
      name === 'evaluationTemplates' ? 'evaluation_templates' :
      'evaluation_responses';
    const value = name === 'adminPassword' ? String(body) : JSON.stringify(body);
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
