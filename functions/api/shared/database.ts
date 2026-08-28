import type { CollectionName, Env, ItemResource } from './types';

export const TABLES: Record<CollectionName, string> = {
  users: 'users',
  records: 'training_records',
  announcements: 'announcements',
  policies: 'policies',
  departments: 'departments',
  logs: 'audit_logs',
  notifications: 'notifications',
  evaluationTemplates: 'evaluation_templates',
  evaluationResponses: 'evaluation_responses',
};

export const ITEM_RESOURCES: Record<ItemResource, CollectionName> = {
  users: 'users',
  announcements: 'announcements',
  'evaluation-templates': 'evaluationTemplates',
  'evaluation-responses': 'evaluationResponses',
};

export async function readCollection(env: Env, name: CollectionName) {
  const table = TABLES[name];
  const result = await env.DB.prepare(
    `SELECT payload, version FROM ${table} ORDER BY sort_order ASC, updated_at DESC`,
  ).all<{ payload: string; version: number }>();
  return result.results.map((row) => {
    const payload = JSON.parse(row.payload);
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      return {
        ...payload,
        version: row.version,
      };
    }
    return payload;
  });
}

export async function writeCollection(env: Env, name: CollectionName, items: unknown[]) {
  const table = TABLES[name];
  const statements = [env.DB.prepare(`DELETE FROM ${table}`)];

  items.forEach((item, index) => {
    const object = item as Record<string, unknown>;
    const id = String(object.id ?? object.name ?? `item-${index}`);
    const version = Number(object.version || 1);
    statements.push(
      env.DB.prepare(
        `INSERT INTO ${table} (id, payload, sort_order, updated_at, version)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)`,
      ).bind(id, JSON.stringify(item), index, version),
    );
  });

  await env.DB.batch(statements);
}

export async function getState(env: Env) {
  const [
    users,
    records,
    announcements,
    policies,
    departments,
    logs,
    notifications,
    evaluationTemplates,
    evaluationResponses,
    evaluationTemplatesRow,
    evaluationResponsesRow,
    pointRuleRow,
    adminPasswordRow,
  ] = await Promise.all([
    readCollection(env, 'users'),
    readCollection(env, 'records'),
    readCollection(env, 'announcements'),
    readCollection(env, 'policies'),
    readCollection(env, 'departments'),
    readCollection(env, 'logs'),
    readCollection(env, 'notifications'),
    readCollection(env, 'evaluationTemplates').catch(() => []),
    readCollection(env, 'evaluationResponses').catch(() => []),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'evaluation_templates'`).first<{ value: string }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'evaluation_responses'`).first<{ value: string }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'point_rule'`).first<{ value: string }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>(),
  ]);

  const legacyEvaluationTemplates = evaluationTemplatesRow ? JSON.parse(evaluationTemplatesRow.value) : [];
  const legacyEvaluationResponses = evaluationResponsesRow ? JSON.parse(evaluationResponsesRow.value) : [];
  const mergeById = (legacyItems: unknown[], rowItems: unknown[]) => {
    const merged = new Map<string, unknown>();
    legacyItems.forEach((item, index) => {
      const object = item as { id?: unknown };
      merged.set(String(object.id || `legacy-${index}`), item);
    });
    rowItems.forEach((item, index) => {
      const object = item as { id?: unknown };
      merged.set(String(object.id || `row-${index}`), item);
    });
    return Array.from(merged.values());
  };

  return {
    initialized: users.length > 0,
    users,
    records,
    announcements,
    policies,
    departments,
    logs,
    notifications,
    evaluationTemplates: mergeById(legacyEvaluationTemplates, evaluationTemplates),
    evaluationResponses: mergeById(legacyEvaluationResponses, evaluationResponses),
    pointRule: pointRuleRow ? JSON.parse(pointRuleRow.value) : null,
    adminPassword: adminPasswordRow?.value ?? null,
  };
}
