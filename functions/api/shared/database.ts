import type { CollectionName, Env, ItemResource } from './types';
import { publicUser } from './public-user';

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
    revisions,
    pointRuleRow,
    labels,
  ] = await Promise.all([
    readCollection(env, 'users'),
    readCollection(env, 'records'),
    readCollection(env, 'announcements'),
    readCollection(env, 'policies'),
    readCollection(env, 'departments'),
    readCollection(env, 'logs'),
    readCollection(env, 'notifications'),
    readCollection(env, 'evaluationTemplates'),
    readCollection(env, 'evaluationResponses'),
    env.DB.prepare('SELECT name,version FROM collection_revisions').all<{ name: string; version: number }>(),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'point_rule'`).first<{ value: string }>(),
    env.DB.prepare("SELECT key,value FROM app_settings WHERE key IN ('categories','skillAreas')").all<{key:string;value:string}>(),
  ]);

  return {
    initialized: users.length > 0,
    users: users.map(publicUser),
    records,
    announcements,
    policies,
    departments,
    logs,
    notifications,
    evaluationTemplates,
    evaluationResponses,
    collectionVersions: Object.fromEntries(revisions.results.map(row => [row.name, row.version])),
    pointRule: pointRuleRow ? JSON.parse(pointRuleRow.value) : null,
    ...Object.fromEntries(labels.results.map(row=>[row.key,JSON.parse(row.value)])),
  };
}
