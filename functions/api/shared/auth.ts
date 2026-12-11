import type { Env, SessionPayload } from './types';

const encoder = new TextEncoder();
const IDLE_MS = 30 * 60 * 1000;
const TOUCH_MS = 60 * 1000;
const base64url = (input: Uint8Array) => btoa(String.fromCharCode(...input)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const decode64 = (input: string) => Uint8Array.from(atob(input.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(input.length/4)*4,'=')), c=>c.charCodeAt(0));

export async function getSessionSecret(env: Env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (env.REQUIRE_SESSION_SECRET==='true') throw new Error('SESSION_SECRET is required');
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key='admin_password'").first<{value:string}>();
  return row?.value || 'dztraining-local-session-secret';
}
const signingKey = async (env: Env) => crypto.subtle.importKey('raw',encoder.encode(await getSessionSecret(env)),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
export const tokenFingerprint = async (token: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(token)))].map(n=>n.toString(16).padStart(2,'0')).join('');
export const bearerToken = (request: Request) => {
  const auth = request.headers.get('authorization') || '';
  return auth.startsWith('Bearer ') && auth.length<=4096 ? auth.slice(7) : '';
};
export class SessionChangedError extends Error {}
// `credential` is the STORED credential (hash, or legacy plaintext) that the
// login was verified against, so a concurrent password change aborts the login.
type LoginGuard = {id:string;version:number;credential:string;shared:boolean};

export async function signSession(env: Env, payload: SessionPayload, guard?: LoginGuard) {
  const body = base64url(encoder.encode(JSON.stringify({...payload,jti:crypto.randomUUID()})));
  const signature = await crypto.subtle.sign('HMAC',await signingKey(env),encoder.encode(body));
  const token = body+'.'+base64url(new Uint8Array(signature));
  const now = Date.now();
  const args: unknown[] = [await tokenFingerprint(token),payload.email.toLowerCase(),payload.exp,now];
  let condition = '';
  if (guard) {
    condition = " WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND version=? AND COALESCE(json_extract(payload,'$.isInactive'),0)=0)";
    args.push(guard.id,guard.version);
    condition += guard.shared
      ? " AND EXISTS (SELECT 1 FROM app_settings WHERE key='admin_password' AND value=?)"
      : " AND EXISTS (SELECT 1 FROM users WHERE id=? AND COALESCE(json_extract(payload,'$.passwordHash'),NULLIF(json_extract(payload,'$.password'),''),'')=?)";
    if (!guard.shared) args.push(guard.id);
    args.push(guard.credential);
  }
  const result = await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_sessions WHERE expires_at<=? OR last_seen_at<=?').bind(now,now-IDLE_MS),
    env.DB.prepare('INSERT INTO auth_sessions(token_hash,email,expires_at,last_seen_at) SELECT ?,?,?,?'+condition+' RETURNING token_hash').bind(...args),
  ]) as Array<{results:any[]}>;
  if (!result[1].results.length) throw new SessionChangedError('Account changed during login');
  return token;
}

export async function verifySession(env: Env, request: Request): Promise<SessionPayload | null> {
  const token = bearerToken(request);
  if (!token) return null;
  let payload: SessionPayload;
  try {
    const parts = token.split('.');
    if (parts.length!==2) return null;
    const [body,signature] = parts;
    if (!await crypto.subtle.verify('HMAC',await signingKey(env),decode64(signature),encoder.encode(body))) return null;
    payload = JSON.parse(new TextDecoder().decode(decode64(body)));
    if (!payload || typeof payload.email!=='string' || !Number.isSafeInteger(payload.exp) || payload.exp<=Date.now()) return null;
  } catch { return null; }
  const tokenHash = await tokenFingerprint(token);
  const now = Date.now();
  const row = await env.DB.prepare('SELECT email,expires_at,last_seen_at FROM auth_sessions WHERE token_hash=?').bind(tokenHash).first() as {email:string;expires_at:number;last_seen_at:number} | null;
  if (!row || row.email!==payload.email.toLowerCase() || row.expires_at<=now || row.last_seen_at<=now-IDLE_MS) return null;
  if (row.last_seen_at<=now-TOUCH_MS) {
    // A concurrent logout cannot be undone by touching an old session.
    const touched = await env.DB.prepare('UPDATE auth_sessions SET last_seen_at=MAX(last_seen_at,?) WHERE token_hash=? AND expires_at>? AND last_seen_at>? RETURNING token_hash')
      .bind(now,tokenHash,now,now-IDLE_MS).all();
    if (!touched.results.length) return null;
  }
  return payload;
}

export async function hasUsers(env: Env) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{count:number}>();
  return Number(row?.count || 0)>0;
}
// An account holding a temporary (admin-set) password, or a session signed in
// with the legacy default password, may only change it; every other endpoint
// treats that session as signed out.
export async function requireSession(env: Env, request: Request, options: {allowPasswordChange?: boolean} = {}) {
  const session = await verifySession(env,request);
  if (!session) return null;
  const row = await env.DB.prepare("SELECT payload FROM users WHERE lower(json_extract(payload,'$.email'))=?").bind(session.email.toLowerCase()).first() as {payload:string} | null;
  if (!row) return null;
  const user = JSON.parse(row.payload);
  if (user.isInactive===true || !['staff','hr_agent','hr_admin'].includes(user.role)) return null;
  if ((user.mustChangePassword===true || session.mustChangePassword===true) && !options.allowPasswordChange) return null;
  return {...session,role:user.role};
}
