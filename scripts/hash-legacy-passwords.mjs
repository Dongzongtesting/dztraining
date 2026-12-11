// One-off operator script: replace every remaining plaintext password in D1
// with a PBKDF2 hash, without waiting for each person to sign in.
//
//   node scripts/hash-legacy-passwords.mjs              # dry run, local D1
//   node scripts/hash-legacy-passwords.mjs --remote     # dry run, production
//   node scripts/hash-legacy-passwords.mjs --remote --apply
//
// Take an encrypted backup first (npm run backup:encrypted). Plaintext values
// are read into memory only; the generated SQL contains hashes, never
// passwords. Each update is guarded on the row version / updated_at it read,
// so a password changed meanwhile is left alone (re-run to pick it up).
// Note: D1 Time Travel and earlier backups still hold the old plaintext until
// they age out; treat them as sensitive.
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Must match PASSWORD_ITERATIONS and the format in functions/api/shared/passwords.ts.
export const ITERATIONS = 10_000;
const b64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const hashPassword = password => {
  const salt = randomBytes(16);
  return ['pbkdf2-sha256', ITERATIONS, b64url(salt), b64url(pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256'))].join('$');
};
const isHash = value => typeof value === 'string' && value.startsWith('pbkdf2-sha256$');
const sql = value => `'${String(value).replace(/'/g, "''")}'`;

const audit = (recordId, recordTitle) => {
  const id = randomUUID();
  const payload = { id, action: 'System Activity', recordId, recordTitle, actorName: 'operator script', actorEmail: '', actorRole: 'system',
    timestamp: new Date().toISOString(), source: 'operator', remarks: 'Hashed legacy plaintext password' };
  return `INSERT INTO audit_logs(id,payload) SELECT ${sql(id)},${sql(JSON.stringify(payload))} WHERE changes()>0;`;
};

/** users: rows of {id,version,payload}; control: {value,updated_at} | null. */
export function buildUpgradeSql(users, control) {
  const statements = [];
  const upgraded = [];
  const withoutPassword = [];
  // An account whose password was stored in plaintext must choose a new one
  // at its next sign-in (mustChangePassword), as the sign-in upgrade does.
  for (const row of users) {
    const user = JSON.parse(row.payload);
    const plaintext = typeof user.password === 'string' && user.password ? user.password : '';
    const guard = `WHERE id=${sql(row.id)} AND version=${Number(row.version)};`;
    if (isHash(user.passwordHash)) {
      if (!plaintext) continue;
      // Plaintext left beside a hash by an older password-change handler: the
      // hash is what sign-in checks, so only the plaintext is removed.
      statements.push(`UPDATE users SET payload=json_set(json_remove(payload,'$.password'),'$.mustChangePassword',json('true')),version=version+1,updated_at=CURRENT_TIMESTAMP ${guard}`,
        audit(row.id, 'Removed stored plaintext password; password change required'));
      upgraded.push(user.email);
      continue;
    }
    if (!plaintext) { withoutPassword.push(user.email); continue; }
    statements.push(`UPDATE users SET payload=json_set(json_remove(payload,'$.password'),'$.passwordHash',${sql(hashPassword(plaintext))},'$.mustChangePassword',json('true')),version=version+1,updated_at=CURRENT_TIMESTAMP ${guard}`,
      audit(row.id, 'Upgraded password storage; password change required'));
    upgraded.push(user.email);
  }
  let controlUpgraded = false;
  if (control?.value && !isHash(control.value)) {
    statements.push(`UPDATE app_settings SET value=${sql(hashPassword(control.value))},updated_at=CURRENT_TIMESTAMP WHERE key='admin_password' AND updated_at=${sql(control.updated_at)};`,
      audit('account-security', 'Upgraded HR control password storage'));
    controlUpgraded = true;
  }
  return { sql: statements.join('\n'), upgraded, withoutPassword, controlUpgraded };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const target = args.has('--remote') ? '--remote' : '--local';
  const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
  const run = (extra, inherit = false) => {
    const result = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'dztraining-db', target, ...extra],
      { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: inherit ? 'inherit' : 'pipe' });
    if (result.status !== 0) throw new Error('wrangler d1 execute failed' + (inherit ? '' : ': ' + (result.stderr || '').slice(0, 500)));
    return result.stdout;
  };
  const query = command => JSON.parse(run(['--json', '--command', command]))[0].results;
  const users = query('SELECT id,version,payload FROM users');
  const [control] = query("SELECT value,updated_at FROM app_settings WHERE key='admin_password'");
  const plan = buildUpgradeSql(users, control || null);
  console.log(`Target: ${target.slice(2)} D1`);
  console.log(`Accounts to hash (will be asked to choose a new password): ${plan.upgraded.length}`);
  console.log(`HR control password to hash: ${plan.controlUpgraded ? 'yes' : 'no'}`);
  console.log(`Accounts with no password (sign in with staff123, then must choose their own): ${plan.withoutPassword.length}`);
  for (const email of plan.withoutPassword) console.log('  - ' + email);
  if (!plan.sql) return console.log('Nothing to hash.');
  if (!args.has('--apply')) return console.log('Dry run only. Re-run with --apply to write the hashes.');
  const dir = mkdtempSync(join(tmpdir(), 'dz-hash-'));
  try {
    const file = join(dir, 'upgrade.sql');
    writeFileSync(file, plan.sql, { mode: 0o600 });
    run(['--file', file], true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  console.log('Done. Re-run the dry run to confirm nothing is left to hash.');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
