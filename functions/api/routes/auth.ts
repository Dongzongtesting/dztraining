import { readCollection } from '../shared/database';
import { json } from '../shared/http';
import { signSession, requireSession, bearerToken, tokenFingerprint, SessionChangedError } from '../shared/auth';
import { publicUser } from '../shared/public-user';
import { isObject, auditedMutation } from '../shared/mutations';
import { reserveAuthAttempt, clearSuccessfulAccountAttempts } from '../shared/login-limits';
import type { Env } from '../shared/types';

export async function handleAuth(request: Request, env: Env, path: string[]) {
  if (request.method === 'POST' && path[1] === 'logout' && path.length === 2) {
    const token = bearerToken(request);
    if (token) await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash=?').bind(await tokenFingerprint(token)).run();
    return json({ok:true});
  }
  if (request.method === 'POST' && path[1] === 'admin-password') {
    const session = await requireSession(env, request);
    if (!session) return json({ error: 'Please sign in again.' }, 401);
    if (session.role !== 'hr_admin') return json({ error: 'Only HR Admin may change this password.' }, 403);
    const body = await request.json() as { currentPassword?: string; newPassword?: string };
    if (!isObject(body) || typeof body.currentPassword!=='string' || body.currentPassword.length>1024 || typeof body.newPassword!=='string' || body.newPassword.length>1024) return json({error:'Invalid password request'},400);
    const attempt = await reserveAuthAttempt(env,request,session.email,'password-change');
    if (attempt.response) return attempt.response;
    const existing = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
    if (!existing?.value || body.currentPassword !== existing.value) return json({ error: 'Current password is incorrect.' }, 403);
    if (typeof body.newPassword !== 'string' || body.newPassword.trim().length < 8) return json({ error: 'Use a password of at least 8 characters.' }, 400);
    const saved = await auditedMutation(env,session,env.DB.prepare("UPDATE app_settings SET value=?,updated_at=CURRENT_TIMESTAMP WHERE key='admin_password' AND value=? RETURNING key").bind(body.newPassword,existing.value),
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

  const users = await readCollection(env, 'users') as Array<{
    id: string;
    version: number;
    name: string;
    chineseName: string;
    email: string;
    role: 'hr_admin' | 'hr_agent' | 'staff';
    password?: string;
    isInactive?: boolean;
  }>;
  const user = users.find(item => item.email.toLowerCase() === normalizedEmail);
  if (!user) return json({ error: 'Invalid login credentials' }, 401);
  if (user.isInactive === true) {
    return json({ error: 'Invalid login credentials' }, 401);
  }

  const adminPasswordRow = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
  const userPassword = user.password || 'staff123';
  const adminPassword = adminPasswordRow?.value;
  const passwordMatches = password === userPassword || (
    (user.role === 'hr_admin' || user.role === 'hr_agent') && !!adminPassword && password === adminPassword
  );
  if (!passwordMatches) return json({ error: 'Invalid login credentials' }, 401);

  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  let token: string;
  try {
    token = await signSession(env, {email:user.email,role:user.role,exp:expiresAt},
      {id:user.id,version:user.version,credential:password,shared:password!==userPassword});
  } catch (error) {
    if (error instanceof SessionChangedError) return json({error:'Invalid login credentials'},401);
    throw error;
  }
  await clearSuccessfulAccountAttempts(env,attempt.accountKey);

  return json({ ok: true, user: publicUser(user), token, expiresAt });
}
