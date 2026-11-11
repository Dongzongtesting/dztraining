-- No passwords or training records are rewritten by this migration.
-- Pre-release stateless tokens are intentionally absent and require re-login.
CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX auth_sessions_email ON auth_sessions(email);
CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);
CREATE INDEX auth_sessions_idle ON auth_sessions(last_seen_at);

CREATE TABLE auth_attempt_buckets (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_attempt_expiry ON auth_attempt_buckets(expires_at);
