import type { Env } from './types';
import { getSessionSecret } from './auth';
import { json } from './http';

const WINDOW_MS = 15 * 60 * 1000;
const ACCOUNT_LIMIT = 10;
const IP_LIMIT = 100; // Allow multiple staff behind the same office connection.

export async function reserveAuthAttempt(env: Env, request: Request, email: string, purpose = 'login') {
  const now = Date.now();
  const expires = (Math.floor(now / WINDOW_MS) + 1) * WINDOW_MS;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(await getSessionSecret(env)), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const fingerprint = async (value: string) => [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');
  const [ipKey,accountKey] = await Promise.all([
    fingerprint('auth/ip/' + (request.headers.get('cf-connecting-ip') || 'local-unknown').slice(0,100)),
    fingerprint('auth/' + purpose + '/account/' + email.trim().toLowerCase()),
  ]);
  const reserve = (bucket: string, limit: number, onlyAfterIp: boolean) => env.DB.prepare(`
    INSERT INTO auth_attempt_buckets(bucket_key,attempts,expires_at)
    SELECT ?,1,? WHERE ${onlyAfterIp ? 'changes()>0' : '1=1'}
    ON CONFLICT(bucket_key) DO UPDATE SET attempts=auth_attempt_buckets.attempts+1
    WHERE auth_attempt_buckets.attempts<? RETURNING bucket_key,expires_at`).bind(bucket,expires,limit);
  // Cleanup and both reservations share one D1 transaction. Do not create
  // arbitrary account buckets once the IP budget is exhausted.
  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_attempt_buckets WHERE expires_at<=?').bind(now),
    reserve(ipKey,IP_LIMIT,false), reserve(accountKey,ACCOUNT_LIMIT,true),
  ]) as Array<{results: any[]}>;
  if (results[1].results.length && results[2].results.length) return {accountKey,response:null};
  const response = json({error:'尝试次数过多，请稍后再试。 Too many attempts. Please try again later.'},429);
  response.headers.set('retry-after',String(Math.max(1,Math.ceil((expires-now)/1000))));
  return {accountKey,response};
}

export const clearSuccessfulAccountAttempts = (env: Env, accountKey: string) =>
  env.DB.prepare('DELETE FROM auth_attempt_buckets WHERE bucket_key=?').bind(accountKey).run();
