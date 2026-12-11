import type { Env, SessionPayload } from './types';
import { json } from './http';

// Trim as well as lowercase: the UI matches trimmed emails, so an untrimmed
// comparison here would let " me@x.com" bypass self-ownership checks.
export const normalizeEmail = (value: unknown) => String(value || '').trim().toLowerCase();
export const sameEmail = (a: unknown, b: unknown) => normalizeEmail(a) === normalizeEmail(b);
export const isObject = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
export const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[\x00-\x1f]/.test(id);
export const versionError = (version: unknown, current: number) => {
  if (version === undefined) return json({ error: 'A saved version is required. Reload before saving.' }, 428);
  if (!Number.isSafeInteger(version) || Number(version) < 1) return json({ error: 'Invalid version.' }, 400);
  if (version !== current) return conflict();
  return null;
};
export const conflict = () => json({ error: 'This item changed or already exists. Reload the saved data before retrying.' }, 409);

export type AuditEvent = {
  action: string;
  recordId: string;
  recordTitle: string;
  staffName?: string;
  remarks?: string;
};

export function auditStatement(env: Env, session: SessionPayload, event: AuditEvent, id: string, conditional = true) {
  const payload = { ...event, id, actorName: session.email, actorEmail: session.email, actorRole: session.role,
    timestamp: new Date().toISOString(), source: 'server' };
  return env.DB.prepare(`INSERT INTO audit_logs (id,payload) SELECT ?,? ${conditional ? 'WHERE changes() > 0' : ''}`)
    .bind(id, JSON.stringify(payload));
}

// D1 batch is a transaction. The audit must immediately follow the guarded
// mutation, so changes() describes that mutation, never a preceding request.
// Later effects are gated by this unique audit id, not by mutable browser state.
export async function auditedMutation(env: Env, session: SessionPayload, mutation: any, event: AuditEvent,
  effects: (auditId: string) => any[] = () => []) {
  const id = crypto.randomUUID();
  const results = await env.DB.batch([mutation, auditStatement(env, session, event, id), ...effects(id)]) as Array<{results: any[]}>;
  return results[0].results;
}

export function notificationStatement(env: Env, auditId: string, notifications: Record<string, unknown>[]) {
  return env.DB.prepare(`INSERT INTO notifications(id,payload)
    SELECT json_extract(value,'$.id'),value FROM json_each(?)
    WHERE EXISTS (SELECT 1 FROM audit_logs WHERE id=?)`).bind(JSON.stringify(notifications), auditId);
}

export function makeNotification(email: string, recordId: string, title: string, messageZh: string, messageEn: string, type = 'general') {
  return { id: crypto.randomUUID(), userEmail: email.toLowerCase(), recordId, recordTitle: title,
    titleZh: title, titleEn: title, messageZh, messageEn, timestamp: new Date().toISOString(), isRead: false, type };
}
