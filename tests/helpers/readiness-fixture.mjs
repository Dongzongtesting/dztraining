import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { hashPassword } from '../../scripts/hash-legacy-passwords.mjs';

const bundle = await build({ stdin: { contents: `
  export { handleAuth } from './functions/api/routes/auth.ts';
  export { handleState } from './functions/api/routes/state.ts';
  export { handleItemResource } from './functions/api/routes/items.ts';
  export { handleBackup } from './functions/api/routes/backup.ts';
  export { handleRecords } from './functions/api/routes/records.ts';
  export { handleFiles } from './functions/api/routes/files.ts';
  export { onRequest } from './functions/api/[[path]].ts';
  export { signSession } from './functions/api/shared/auth.ts';
  export * as client from './src/lib/api.ts';
  export * as session from './src/lib/session.ts';
`, resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', write: false });
export const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

// Accounts hold hashed passwords, as after release. Tests of legacy plaintext
// passwords set `password` on the account themselves.
export const fixtureHashes = Object.fromEntries(['staff', 'hr_agent', 'hr_admin'].map(role => [role, hashPassword('fixture-' + role)]));

// Real route handlers and SQL migrations, isolated from production and external services.
export function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync('migrations/' + f, 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
    execute: () => ({ results: db.prepare(sql).all(...args) }),
  });
  const files = new Map();
  const env = { SESSION_SECRET: 'readiness-fixture-secret', FILES: {
    put: async (key, value, options) => files.set(key, { value, metadata: options?.metadata || {} }),
    getWithMetadata: async key => files.get(key) || { value: null, metadata: null },
    delete: async key => { files.delete(key); },
  }, DB: { prepare: statement, batch: async statements => {
    db.exec('BEGIN');
    try { const result = statements.map(s => s.execute()); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  } } };
  for (const role of ['staff', 'hr_agent', 'hr_admin']) {
    db.prepare('INSERT INTO users(id,payload) VALUES(?,?)').run(role, JSON.stringify({ id: role, role, email: role + '@example.test', name: role, chineseName: role, department: 'Test', passwordHash: fixtureHashes[role] }));
  }
  db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run('admin_password', 'fixture-control-password');
  const request = async (method, path, body, role = 'hr_admin', token) => new Request('https://example.test/api/' + path, {
    method, headers: { 'content-type': 'application/json', ...(role ? { authorization: 'Bearer ' + (token || await api.signSession(env, { email: role + '@example.test', role, exp: Date.now() + 60000 })) } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { db, env, request, files };
}
