import { requireSession } from '../shared/auth';
import { json } from '../shared/http';
import type { Env } from '../shared/types';

export async function handleRecords(request: Request, env: Env, path: string[]) {
  const session = await requireSession(env, request);
  if (!session) return json({ error: 'Unauthorized record write' }, 401);

  const id = path[1] ? decodeURIComponent(path[1]) : '';
  if (request.method === 'POST' && !id) {
    const record = await request.json() as Record<string, unknown>;
    if (!record.id || !record.staffEmail) return json({ error: 'Record id and staffEmail are required' }, 400);
    if (session.role === 'staff' && String(record.staffEmail).toLowerCase() !== session.email.toLowerCase()) {
      return json({ error: 'Staff can only create their own training records' }, 403);
    }

    const payload = { ...record, version: 1 };
    await env.DB.prepare(
      `INSERT INTO training_records (id, payload, sort_order, updated_at, version)
       VALUES (?, ?, 0, CURRENT_TIMESTAMP, 1)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = CURRENT_TIMESTAMP, version = training_records.version + 1`,
    ).bind(String(record.id), JSON.stringify(payload)).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM training_records WHERE id = ?`).bind(String(record.id)).first() as { payload: string; version: number } | null;
    return json({ ok: true, record: { ...JSON.parse(saved?.payload || '{}'), version: saved?.version || 1 } }, 201);
  }

  if (!id) return json({ error: 'Missing record id' }, 400);

  const existing = await env.DB.prepare(`SELECT payload, version FROM training_records WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
  if (!existing) return json({ error: 'Training record not found' }, 404);
  const existingRecord = JSON.parse(existing.payload) as Record<string, unknown>;
  if (session.role === 'staff' && String(existingRecord.staffEmail || '').toLowerCase() !== session.email.toLowerCase()) {
    return json({ error: 'Staff can only update their own training records' }, 403);
  }

  if (request.method === 'PATCH') {
    const body = await request.json() as { patch?: Record<string, unknown>; expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Record was updated by another user. Please reload before saving.', currentVersion: existing.version }, 409);
    }
    const nextRecord = {
      ...existingRecord,
      ...(body.patch || {}),
      id,
      version: existing.version + 1,
      updatedAt: new Date().toISOString(),
    };
    await env.DB.prepare(
      `UPDATE training_records SET payload = ?, updated_at = CURRENT_TIMESTAMP, version = version + 1 WHERE id = ?`,
    ).bind(JSON.stringify(nextRecord), id).run();
    const saved = await env.DB.prepare(`SELECT payload, version FROM training_records WHERE id = ?`).bind(id).first() as { payload: string; version: number } | null;
    return json({ ok: true, record: { ...JSON.parse(saved?.payload || '{}'), version: saved?.version || nextRecord.version } });
  }

  if (request.method === 'DELETE') {
    const body = await request.json().catch(() => ({})) as { expectedVersion?: number };
    if (body.expectedVersion !== undefined && Number(body.expectedVersion) !== Number(existing.version)) {
      return json({ error: 'Record was updated by another user. Please reload before deleting.', currentVersion: existing.version }, 409);
    }
    await env.DB.prepare(`DELETE FROM training_records WHERE id = ?`).bind(id).run();
    return json({ ok: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}
