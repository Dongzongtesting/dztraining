import { requireSession } from '../shared/auth';
import { ITEM_RESOURCES, TABLES } from '../shared/database';
import { json } from '../shared/http';
import { publicUser } from '../shared/public-user';
import { canPatchItemResource, canStaffPatchAnnouncement, canWriteItemResource } from '../shared/permissions';
import type { Env, ItemResource } from '../shared/types';

export async function handleItemResource(request: Request, env: Env, resource: ItemResource, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized item write' }, 401);

  const collectionName = ITEM_RESOURCES[resource];
  const table = TABLES[collectionName];
  const id = path[1] ? decodeURIComponent(path[1]) : '';
  const responseItem = (item: Record<string, unknown>) => resource === 'users' ? publicUser(item) : item;

  if (request.method === 'POST' && !id) {
    const item = await request.json() as Record<string, unknown>;
    if (!item.id) return json({ error: 'Item id is required' }, 400);
    if (!canWriteItemResource(session, resource, item)) return json({ error: 'Forbidden for this account role' }, 403);

    const payload = { ...item, version: 1 };
    await env.DB.prepare(
      `INSERT INTO ${table} (id, payload, sort_order, updated_at, version)
       VALUES (?, ?, 0, CURRENT_TIMESTAMP, 1)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = CURRENT_TIMESTAMP, version = ${table}.version + 1`,
    ).bind(String(item.id), JSON.stringify(payload)).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM ${table} WHERE id = ?`).bind(String(item.id)).first() as { payload: string; version: number } | null;
    return json({ ok: true, item: responseItem({ ...JSON.parse(saved?.payload || '{}'), version: saved?.version || 1 }) }, 201);
  }

  if (!id) return json({ error: 'Missing item id' }, 400);

  const existing = await env.DB.prepare(`SELECT payload, version FROM ${table} WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
  if (!existing) return json({ error: 'Item not found' }, 404);
  const existingItem = JSON.parse(existing.payload) as Record<string, unknown>;

  if (request.method === 'PATCH') {
    const body = await request.json() as { patch?: Record<string, unknown>; expectedVersion?: number };
    if (resource === 'users') {
      // An empty password means keep the server-side credential unchanged.
      if (body.patch?.password === '' || body.patch?.password === undefined) delete body.patch?.password;
      if (body.patch?.isInactive !== undefined && typeof body.patch.isInactive !== 'boolean') return json({ error: 'Inactive status must be true or false.' }, 400);
      if (body.patch?.isInactive === true && String(existingItem.email).toLowerCase() === session.email.toLowerCase()) return json({ error: 'You cannot deactivate your own account.' }, 400);
    }
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Item was updated by another user. Please reload before saving.', currentVersion: existing.version }, 409);
    }
    const nextItem = {
      ...existingItem,
      ...(body.patch || {}),
      id,
      version: existing.version + 1,
    };
    if (resource === 'announcements' && session.role === 'staff') {
      if (!canStaffPatchAnnouncement(session, existingItem, nextItem)) {
        return json({ error: 'Staff can only update their own announcement registration or mandatory response' }, 403);
      }
    } else if (!canPatchItemResource(session, resource, existingItem, nextItem)) {
      return json({ error: 'Forbidden for this account role' }, 403);
    }
    await env.DB.prepare(
      `UPDATE ${table} SET payload = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ?`,
    ).bind(JSON.stringify(nextItem), id).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM ${table} WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
    return json({ ok: true, item: responseItem({ ...JSON.parse(saved?.payload || '{}'), version: saved?.version || nextItem.version }) });
  }

  if (request.method === 'DELETE') {
    if (!canWriteItemResource(session, resource, existingItem)) {
      return json({ error: 'Forbidden for this account role' }, 403);
    }
    const body = await request.json().catch(() => ({})) as { expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Item was updated by another user. Please reload before deleting.', currentVersion: existing.version }, 409);
    }
    await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}
