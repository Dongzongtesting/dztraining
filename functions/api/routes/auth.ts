import { readCollection } from '../shared/database';
import { json } from '../shared/http';
import { signSession } from '../shared/auth';
import type { Env } from '../shared/types';

export async function handleAuth(request: Request, env: Env, path: string[]) {
  if (request.method !== 'POST' || path[1] !== 'login') {
    return json({ error: 'Method not allowed' }, 405);
  }

  let body: { email?: string; password?: string };
  try {
    body = JSON.parse(await request.text()) as { email?: string; password?: string };
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }
  const normalizedEmail = body.email?.trim().toLowerCase();
  const password = body.password || '';
  if (!normalizedEmail || !password) {
    return json({ error: 'Email and password are required' }, 400);
  }

  const users = await readCollection(env, 'users') as Array<{
    id: string;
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
    return json({ error: 'This account is inactive. Please contact HR.' }, 403);
  }

  const adminPasswordRow = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'admin_password'`).first<{ value: string }>();
  const userPassword = user.password || 'staff123';
  const adminPassword = adminPasswordRow?.value;
  const passwordMatches = password === userPassword || (
    (user.role === 'hr_admin' || user.role === 'hr_agent') && !!adminPassword && password === adminPassword
  );
  if (!passwordMatches) return json({ error: 'Invalid login credentials' }, 401);

  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const token = await signSession(env, {
    email: user.email,
    role: user.role,
    exp: expiresAt,
  });

  return json({ ok: true, user, token, expiresAt });
}
