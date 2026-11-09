import { readCollection } from './database';
import type { Env, SessionPayload } from './types';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const toBase64Url = (input: string | ArrayBuffer) => {
  const bytes = typeof input === 'string' ? textEncoder.encode(input) : new Uint8Array(input);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

const fromBase64Url = (input: string) => {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(normalized);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return textDecoder.decode(bytes);
};

async function getSessionSecret(env: Env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (env.REQUIRE_SESSION_SECRET === 'true') {
    throw new Error('SESSION_SECRET is required for secure production sessions');
  }
  const adminPasswordRow = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
  return adminPasswordRow?.value || 'dztraining-local-session-secret';
}

export async function signSession(env: Env, payload: SessionPayload) {
  const body = toBase64Url(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(await getSessionSecret(env)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, textEncoder.encode(body));
  return `${body}.${toBase64Url(signature)}`;
}

export async function verifySession(env: Env, request: Request): Promise<SessionPayload | null> {
  try {
    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const [body, signature] = token.split('.');
    if (!body || !signature) return null;

    const payload = JSON.parse(fromBase64Url(body)) as SessionPayload;
    const expected = await signSession(env, payload);
    if (expected !== token) return null;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function hasUsers(env: Env) {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS count FROM users`).first<{ count: number }>();
  return Number(row?.count || 0) > 0;
}

export async function requireSession(env: Env, request: Request) {
  if (!await hasUsers(env)) return null;
  const session = await verifySession(env, request);
  if (!session) return null;

  const users = await readCollection(env, 'users') as Array<{ email?: string; role?: SessionPayload['role']; isInactive?: boolean }>;
  const user = users.find(item => String(item.email || '').toLowerCase() === session.email.toLowerCase());
  if (!user) return null;
  if (String(user.email || '').toLowerCase() !== session.email.toLowerCase()) return null;
  if (user.isInactive === true) return null;

  if (!user.role || !['staff', 'hr_agent', 'hr_admin'].includes(user.role)) return null;
  return { ...session, role: user.role };
}
