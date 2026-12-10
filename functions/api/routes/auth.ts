import { readCollection } from '../shared/database';
import { json } from '../shared/http';
import { signSession, requireSession, bearerToken, tokenFingerprint, SessionChangedError } from '../shared/auth';
import { publicUser } from '../shared/public-user';
import { isObject, auditedMutation } from '../shared/mutations';
import { reserveAuthAttempt, clearSuccessfulAccountAttempts } from '../shared/login-limits';
import { hashPassword, isPasswordHash, matchesLegacyDefault, passwordPolicyError, storedUserCredential, verifyPassword, MAX_PASSWORD_LENGTH } from '../shared/passwords';
import type { Env, SessionPayload } from '../shared/types';

type StoredUser = {
  id: string;
  version: number;
  name: string;
  chineseName: string;
  email: string;
  role: 'hr_admin' | 'hr_agent' | 'staff';
  password?: string;
  passwordHash?: string;
  mustChangePassword?: boolean;
  isInactive?: boolean;
};

const validPasswordChange = (body: unknown): body is {currentPassword:string;newPassword:string} =>
  isObject(body) && typeof body.currentPassword==='string' && !!body.currentPassword && body.currentPassword.length<=1024
    && typeof body.newPassword==='string' && body.newPassword.length<=MAX_PASSWORD_LENGTH;

export async function handleAuth(request: Request, env: Env, path: string[]) {
  if (request.method === 'POST' && path[1] === 'logout' && path.length === 2) {
    const token = bearerToken(request);
    if (token) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await tokenFingerprint(token)).run();
    return json({ok:true});
  }
  if (request.method === 'POST' && path[1] === 'password' && path.length === 2) return changeOwnPassword(request, env);
  if (request.method === 'POST' && path[1] === 'admin-password') {
    const session = await requireSession(env, request);
    if (!session) return json({ error: 'Please sign in again.' }, 401);
    if (session.role !== 'hr_admin') return json({ error: 'Only HR Admin may change this password.' }, 403);
    const body = await request.json();
    if (!validPasswordChange(body)) return json({error:'Invalid password request'},400);
    const attempt = await reserveAuthAttempt(env,request,session.email,'password-change');
    if (attempt.response) return attempt.response;
    const existing = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
    if (!existing?.value || !(await verifyPassword(body.currentPassword, existing.value)).ok) return json({ error: 'Current password is incorrect.' }, 403);
    const policyError = passwordPolicyError(body.newPassword);
    if (policyError) return json({ error: policyError }, 400);
    const saved = await auditedMutation(env,session,env.DB.prepare("UPDATE app_settings SET value=?,updated_at=CURRENT_TIMESTAMP WHERE key='admin_password' AND value=? RETURNING key").bind(await hashPassword(body.newPassword),existing.value),
      {action:'System Activity',recordId:'account-security',recordTitle:'Changed HR control password'}, auditId=>[
        env.DB.prepare("DELETE FROM auth_sessions WHERE email IN (SELECT lower(json_extract(payload,'$.email')) FROM users WHERE json_extract(payload,'$.role') IN ('hr_admin','hr_agent')) AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)").bind(auditId),
      ]);
    if (!saved.length) return json({error:'The password changed. Please sign in again.'},409);
    await clearSuccessfulAccountAttempts(env,attempt.accountKey);
    return json({ ok: true });
  }
  if (request.method !== 'POST' || path[1] !== 'login') {
    return json({ error: 'Method not allowed' }, 405);
  }

  let body: { email?: string; password?: string };
  try {
    body = JSON.parse(await request.text()) as { email?: string; password?: string };
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }
  if (!isObject(body) || typeof body.email!=='string' || body.email.length>254 || typeof body.password!=='string' || body.password.length>1024) return json({error:'Invalid login request'},400);
  const normalizedEmail = body.email?.trim().toLowerCase();
  const password = body.password || '';
  if (!normalizedEmail || !password) {
    return json({ error: 'Email and password are required' }, 400);
  }
  const attempt = await reserveAuthAttempt(env,request,normalizedEmail);
  if (attempt.response) return attempt.response;

  const users = await readCollection(env, 'users') as StoredUser[];
  let user = users.find(item => item.email.toLowerCase() === normalizedEmail);
  if (!user || user.isInactive === true) return json({ error: 'Invalid login credentials' }, 401);

  let credential = storedUserCredential(user);
  let shared = false;
  let legacyDefault = false;
  let check = await verifyPassword(password, credential);
  if (!check.ok && (user.role === 'hr_admin' || user.role === 'hr_agent')) {
    const adminPassword = (await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>())?.value || '';
    const sharedCheck = await verifyPassword(password, adminPassword);
    if (sharedCheck.ok) { credential = adminPassword; shared = true; check = sharedCheck; }
  }
  // An account with no saved password still signs in with the legacy default,
  // as it did before passwords were hashed, but that session may only choose a
  // real password (see requireSession). Nothing is written to the account, so
  // typing the default cannot lock anyone out of the shared HR password.
  if (!check.ok && await matchesLegacyDefault(password, credential)) {
    legacyDefault = true;
    check = { ok: true, needsRehash: false };
  }
  if (!check.ok) return json({ error: 'Invalid login credentials' }, 401);

  // A plaintext password stored on the account (a legacy value, or one left
  // beside a hash by an older password-change handler) has been readable in
  // the database and backups, so the person must replace it. The flag is
  // stored on the account, so signing out does not skip the change.
  const ownPlaintext = !shared && !legacyDefault && typeof user.password === 'string' && user.password !== '';

  // Replace a legacy plaintext (or outdated) credential with a hash. Guarded
  // on the exact stored value, so a concurrent change aborts this login. The
  // row version is deliberately unchanged: this is a storage upgrade, not an
  // account edit, and must not make an HR edit in progress conflict.
  if (check.needsRehash || ownPlaintext) {
    const actor: SessionPayload = { email: user.email, role: user.role, exp: 0 };
    const upgraded = check.needsRehash ? await hashPassword(password) : credential;
    const requireChange = ownPlaintext ? ",'$.mustChangePassword',json('true')" : '';
    const saved = shared
      ? await auditedMutation(env, actor, env.DB.prepare("UPDATE app_settings SET value=?,updated_at=CURRENT_TIMESTAMP WHERE key='admin_password' AND value=? RETURNING key").bind(upgraded, credential),
        { action:'System Activity', recordId:'account-security', recordTitle:'Upgraded HR control password storage' })
      : await auditedMutation(env, actor, env.DB.prepare("UPDATE users SET payload=json_set(json_remove(payload,'$.password'),'$.passwordHash',?"+requireChange+"),updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? AND COALESCE(json_extract(payload,'$.passwordHash'),NULLIF(json_extract(payload,'$.password'),''))=? RETURNING payload,version")
        .bind(upgraded, user.id, user.version, credential), { action:'Manage Account', recordId:user.id,
          recordTitle: ownPlaintext ? 'Upgraded password storage; password change required' : 'Upgraded password storage' });
    if (saved.length) {
      credential = upgraded;
      if (!shared) user = { ...JSON.parse(saved[0].payload), version: saved[0].version } as StoredUser;
    } else {
      // A concurrent sign-in may have upgraded the same credential first:
      // accept the freshly stored hash if this password matches it.
      let fresh = '';
      if (shared) {
        fresh = (await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>())?.value || '';
      } else {
        const row = await env.DB.prepare('SELECT payload,version FROM users WHERE id=?').bind(user.id).first() as { payload: string; version: number } | null;
        if (row) { user = { ...JSON.parse(row.payload), version: row.version } as StoredUser; fresh = storedUserCredential(user); }
      }
      if (!isPasswordHash(fresh) || !(await verifyPassword(password, fresh)).ok) return json({ error: 'Invalid login credentials' }, 401);
      credential = fresh;
    }
  }

  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  let token: string;
  try {
    token = await signSession(env, {email:user.email,role:user.role,exp:expiresAt,...(legacyDefault ? {mustChangePassword:true} : {})},
      {id:user.id,version:user.version,credential,shared});
  } catch (error) {
    if (error instanceof SessionChangedError) return json({error:'Invalid login credentials'},401);
    throw error;
  }
  await clearSuccessfulAccountAttempts(env,attempt.accountKey);

  const mustChangePassword = user.mustChangePassword === true || legacyDefault;
  return json({ ok: true, user: publicUser(mustChangePassword ? { ...user, mustChangePassword } : user), token, expiresAt, mustChangePassword });
}

// Any signed-in account (including one holding a temporary password) may
// replace its own password. All of its sessions are revoked on success.
async function changeOwnPassword(request: Request, env: Env) {
  const session = await requireSession(env, request, { allowPasswordChange: true });
  if (!session) return json({ error: 'Please sign in again.' }, 401);
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON payload' }, 400); }
  if (!validPasswordChange(body)) return json({ error: 'Invalid password request' }, 400);
  const attempt = await reserveAuthAttempt(env, request, session.email, 'own-password-change');
  if (attempt.response) return attempt.response;
  const row = await env.DB.prepare("SELECT payload,version FROM users WHERE lower(json_extract(payload,'$.email'))=?").bind(session.email.toLowerCase()).first() as { payload: string; version: number } | null;
  if (!row) return json({ error: 'Please sign in again.' }, 401);
  const user = JSON.parse(row.payload) as StoredUser;
  const stored = storedUserCredential(user);
  const currentOk = stored
    ? (await verifyPassword(body.currentPassword, stored)).ok
    : await matchesLegacyDefault(body.currentPassword, stored);
  if (!currentOk) return json({ error: 'Current password is incorrect.' }, 403);
  const policyError = passwordPolicyError(body.newPassword);
  if (policyError) return json({ error: policyError }, 400);
  if (body.newPassword === body.currentPassword) return json({ error: 'Choose a password different from the current one.' }, 400);
  const saved = await auditedMutation(env, session,
    env.DB.prepare("UPDATE users SET payload=json_set(json_remove(payload,'$.password','$.mustChangePassword'),'$.passwordHash',?),version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? RETURNING id")
      .bind(await hashPassword(body.newPassword), user.id, row.version),
    { action: 'Manage Account', recordId: user.id, recordTitle: 'Changed own password' },
    auditId => [env.DB.prepare('DELETE FROM auth_sessions WHERE email=? AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)').bind(session.email.toLowerCase(), auditId)]);
  if (!saved.length) return json({ error: 'Your account changed. Please sign in again.' }, 409);
  await clearSuccessfulAccountAttempts(env, attempt.accountKey);
  return json({ ok: true });
}
