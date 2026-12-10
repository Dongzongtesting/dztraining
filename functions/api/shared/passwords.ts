// Password storage: PBKDF2-SHA256 with a per-password random salt.
//
// Work factor: Cloudflare Workers caps PBKDF2 at 100,000 iterations, and the
// Free plan allows ~10 ms CPU per request. An HR login can verify two hashes
// (own + shared control password), so 10,000 iterations (~3-4 ms each,
// measured locally) is the highest setting that reliably fits. It is below
// OWASP's PBKDF2 guidance; the iteration count is stored in every hash, so it
// can be raised (e.g. after moving to Workers Paid) and old hashes are
// upgraded transparently on the next successful sign-in (see needsRehash).
//
// Format: pbkdf2-sha256$<iterations>$<salt base64url>$<hash base64url>
export const PASSWORD_ITERATIONS = 10_000;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 256;
const PREFIX = 'pbkdf2-sha256';
const encoder = new TextEncoder();

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), c => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export const isPasswordHash = (value: unknown): value is string => typeof value === 'string' && value.startsWith(PREFIX + '$');

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return [PREFIX, PASSWORD_ITERATIONS, toB64(salt), toB64(await derive(password, salt, PASSWORD_ITERATIONS))].join('$');
}

/** Validates a new password chosen by a person. Returns an error message or null. */
export function passwordPolicyError(password: unknown) {
  if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH) return 'Invalid password.';
  if (password.trim().length < MIN_PASSWORD_LENGTH) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.trim().toLowerCase() === LEGACY_DEFAULT_PASSWORD) return 'This password is not allowed.';
  return null;
}

/**
 * Verifies a password against a stored credential. Legacy plaintext values
 * (written before hashing existed) are still accepted so existing accounts
 * keep working, and are reported as needing a rehash.
 */
export async function verifyPassword(password: string, stored: unknown): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (typeof stored !== 'string' || !stored || typeof password !== 'string' || !password) return { ok: false, needsRehash: false };
  if (!isPasswordHash(stored)) {
    // Compare digests so the comparison time does not depend on the plaintext.
    const [a, b] = await Promise.all([password, stored].map(v => crypto.subtle.digest('SHA-256', encoder.encode(v))));
    const ok = constantTimeEqual(new Uint8Array(a), new Uint8Array(b));
    return { ok, needsRehash: ok };
  }
  const [, rawIterations, salt, hash] = stored.split('$');
  const iterations = Number(rawIterations);
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 100_000 || !salt || !hash) return { ok: false, needsRehash: false };
  const ok = constantTimeEqual(await derive(password, fromB64(salt), iterations), fromB64(hash));
  return { ok, needsRehash: ok && iterations !== PASSWORD_ITERATIONS };
}

/** The stored credential of an account: a hash, or a legacy plaintext value. Never a default. */
export const storedUserCredential = (user: Record<string, unknown>) =>
  isPasswordHash(user.passwordHash) ? user.passwordHash : (typeof user.password === 'string' && user.password ? user.password : '');

// Before passwords were hashed, an account with no saved password signed in
// with this default. It is still accepted for such accounts so nobody loses
// access, but the resulting session may only choose a real password.
export const LEGACY_DEFAULT_PASSWORD = 'staff123';

/** Whether `password` is the legacy default for an account with no saved password. */
export const matchesLegacyDefault = async (password: string, storedCredential: string) =>
  !storedCredential && (await verifyPassword(password, LEGACY_DEFAULT_PASSWORD)).ok;
