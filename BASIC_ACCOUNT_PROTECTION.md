# Basic account protection — internal-use release

## Owner's scope and decisions

- Internal training-record system; MFA is not required for this project.
- Keep application hosting/data in Cloudflare and do not add paid services.
- Do not change Cloudflare credentials. The previously disclosed credential is intentionally not rotated; do not treat it as remediated.
- The owner approved publishing tested login limits and session revocation with password hashing still pending.
- The owner approved a private Google Drive backup destination. Only the encrypted recovery archive is uploaded; neither the decryption key nor plaintext database is uploaded, and sharing permissions are not changed.
- Unfinished email work in the main workspace remains untouched and unpublished.

## What this release changes

- Login and HR control-password verification reserve attempts atomically in D1: 10 per account/purpose and 100 per source IP in fixed 15-minute windows. Successful verification clears the account counter, not the IP counter. The IP allowance accommodates a shared office connection.
- A 429 response includes `Retry-After`. Unknown accounts, wrong passwords, and inactive accounts return the same generic credential error. Malformed login input is rejected before database work.
- Counters contain keyed fingerprints, not raw email/IP/password values. Expired counters are removed on authentication attempts.
- Each login has a unique server-registered session. Only token hashes are stored in D1. Sign-out deletes the corresponding session; capturing an old browser token no longer allows reuse after confirmed sign-out.
- Sessions have the existing 12-hour absolute lifetime and a new 30-minute idle lifetime. Activity is recorded at most once a minute, so idle expiry can occur up to one minute earlier than 30 minutes from the last request. Expired sessions are pruned at login.
- Account password changes, role changes, deactivation, and deletion revoke that account's sessions in the same transaction as the audited account mutation. Restoring an account does not restore its old sessions.
- Changing the legacy shared HR control password atomically revokes current HR sessions and creates a credential-free audit event. This preserves the old credential model; it is not a completed password-storage migration.
- A login based on stale account/password data cannot mint a session after a concurrent account change.
- The login button blocks duplicate submissions. A failed remote sign-out clears this device's cached access but warns that server revocation was not confirmed.

## Verification and release procedure

Pre-release checks on 12 November 2026 (Asia/Kuala_Lumpur): all 50 automated tests and TypeScript passed; the production build passed with its existing large-chunk warning; both desktop/mobile browser suites passed, including logout/token-replay rejection; real local Workers/D1 concurrent-login-limit and logout tests passed. Nine production packages had no advisories returned by the registry check. The encrypted archive uploaded to the approved Drive folder was downloaded again, matched the source SHA-256, and passed isolated restoration and migration rehearsal with eight accounts, fourteen training records, and six attachments. No live business data or Cloudflare credentials were changed by these checks.

1. Run `node tests/smoke-build.mjs`, `node tests/security-runtime.mjs`, and both browser suites against the completed production build. Do not build while the preview server is being tested.
2. Before first applying migration 0006, run `node scripts/backup-cloudflare.mjs --rehearse-migration=0006_account_protection.sql`. This reads live data and restores only in memory. After migration 0006 is live, omit the rehearsal argument.
3. Verify the encrypted archive checksum and recovery report before uploading only the `.encrypted.json` file to the approved private folder. Keep the recovery key separately; losing the only key makes the backup unusable.
4. Apply only pending migration 0006, then publish the tested build and commit. No password, account, or training record is rewritten by this migration. Existing sessions intentionally require sign-in again.
5. Run `node scripts/verify-production.mjs <commit>`, check live login rendering, and verify read-only row counts. Do not run live role tests that insert synthetic users/records.
6. The prior 8b1ab70 code ignores server session revocation. Do not reactivate it as a security rollback. Prefer a reviewed compatible correction or the tested read-only incident mode.

## Follow-up — credential storage and review fixes (25 November 2026)

### Owner's decisions

- Hash passwords at a work factor that fits the Free plan (no paid Workers plan).
- Keep the shared HR control password, stored hashed. Its known escalation (below) is accepted.
- Nobody who could sign in before this change may lose access (decision of 10 December 2026, replacing the earlier "no default password" decision). Accounts with no password of their own still sign in with `staff123`, but only to choose their own password.
- An account whose password is stored in plaintext or is unset must choose a new password after signing in (decision of 10 December 2026).

### What changed

- Passwords are stored as `pbkdf2-sha256$<iterations>$<salt>$<hash>` (per-password random salt, constant-time comparison). Cloudflare caps PBKDF2 at 100,000 iterations, and an HR login can verify two hashes within the Free plan's ~10 ms CPU budget, so 10,000 iterations are used (≈3.7 ms each, measured locally with synthetic data). This is below OWASP guidance; it is a deliberate trade-off, not an oversight. The iteration count is stored per hash, so it can be raised later and old hashes upgrade at the next sign-in.
- Legacy plaintext passwords (user accounts and the shared HR control password) are replaced by a hash at the next successful sign-in. The upgrade is audited and does not change the account's edit version. `scripts/hash-legacy-passwords.mjs` hashes all remaining plaintext at once (dry run by default; `--remote --apply` for production; needs Node 22+). Its SQL contains hashes only.
- A user account whose own password was stored in plaintext is also flagged `mustChangePassword` when it is hashed, at sign-in or by the script. The person can still sign in with that password, but the session may only change it, and the flag stays on the account until they do, so signing out does not skip it. The same applies to plaintext left beside a hash by the old password-change handler: the hash stays the password and the plaintext is removed. Signing in with the shared HR password does not trigger this, and the shared HR password itself is not forced to change.
- `staff123` is no longer a working password for normal use. An account with no saved password can still sign in with it, but that session is marked as a password-change session (in the signed token, not on the account) and may only call `POST /api/auth/password`. Nothing is written to the account at that sign-in, so typing `staff123` cannot lock an HR user out of the shared HR password. `staff123` is refused as a new password, and passwords must be at least 8 characters. CSV templates no longer suggest it.
- A password set by an HR Admin is temporary: the server flags the account, and that session may only call `POST /api/auth/password`. The person must choose their own password, after which all of their sessions are revoked. Clients cannot write `passwordHash` or `mustChangePassword`.
- Every account can change its own password from the navbar ("Password"); the change is rate-limited, audited, and revokes the account's sessions. The earlier staff-only `POST /api/auth/password` handler (which compared plaintext and still accepted `staff123` after hashing) was removed on 10 December 2026; it had been answering that route in place of the new one.
- Review fixes in the same change set: agents can no longer approve their own records by padding or re-casing `staffEmail` (emails are trimmed and lowercased); the mandatory-course email endpoint sends only to active staff assigned to a stored mandatory course, HTML-escapes course fields, and audits each send; user-supplied external attachment links are no longer embedded in in-app previews.

### Verification

On 25 November 2026: TypeScript and the production build passed (existing large-chunk warning); `node tests/security-runtime.mjs` passed on local Workers/D1, covering legacy upgrade, refusal of `staff123`/blank passwords, the temporary-password lifecycle, ignored client-supplied hashes, concurrent first sign-ins, shared-password hashing, and compatibility of the operator script's hashes. The `node --test` unit suites need Node 22.5+ (`node:sqlite`) and were not run on the Node 20 workstation; run them under Node 24 before release. No live data was read or changed.

Correction, 10 December 2026: on review, `npm run test:runtime` failed at commit c882a29 (the old staff-only password handler answered `POST /api/auth/password` instead of the new one). After removing it and restoring `staff123` as a change-only sign-in for accounts with no saved password, on Node 26: TypeScript, the production build, `npm test` (61/61) and `npm run test:runtime` passed. The runtime test now also covers sign-in with `staff123` for accounts with no password or a blank one, the change-only session, and an HR account with no password still using the shared HR password.

Later on 10 December 2026, after adding the forced change for plaintext passwords: TypeScript, the production build, `npm test` (61/61) and `npm run test:runtime` passed on Node 26. Test fixtures now hold hashed passwords; the runtime test covers a plaintext account (hashed, flagged, the flag surviving a second sign-in, cleared after the change), concurrent plaintext sign-ins, plaintext beside a hash, and the script setting the flag. The browser tests (`test:workflow-browser`, `test:readiness-browser`) were not run because Playwright is not installed on this workstation.

### Release steps

1. Run `npm test` and `npm run test:runtime` under Node 24, then take an encrypted backup (`npm run backup:encrypted`).
2. Publish. If `SESSION_SECRET` is not set in production, the first sign-in with the shared HR password changes the fallback signing key and signs everyone out once.
3. Run `node scripts/hash-legacy-passwords.mjs --remote` (dry run), review the list of accounts with no password, then re-run with `--apply`. Re-run the dry run to confirm nothing is left.
4. Every account the script hashes (and every account still holding plaintext at its next sign-in) is asked to choose a new password at its next sign-in. Before this release that is likely most accounts, so tell everyone in advance. The dry run lists accounts with no password. They keep signing in with `staff123` and are asked to set their own password at once. Tell staff to expect a "Set your own password" prompt. Anyone who knows such an account's email can claim it with `staff123` first, as before this change, so consider giving those accounts a temporary password instead.

## Remaining limitations

- The hashing work factor (10,000 PBKDF2-SHA256 iterations) is below OWASP guidance because of the Free plan's CPU limit. Raise `PASSWORD_ITERATIONS` (and the script's `ITERATIONS`) if the project moves to Workers Paid.
- The shared HR control password signs in to any HR account, including `hr_admin`, so any agent who knows it can act as an admin. It is kept at the owner's decision.
- Old backups and D1 Time Travel copies still contain plaintext passwords until they age out; treat them as sensitive.
- There is no self-service reset for a forgotten password; an HR Admin sets a temporary one.
- An HR user can re-send a course's mandatory-training email repeatedly; each send is audited but not limited.
- MFA remains deliberately excluded. Cloudflare API credentials remain unchanged at the owner's instruction.
- Browser authentication still uses bearer tokens in browser storage, not HttpOnly cookies. Cookie/CSRF redesign is not included in this bounded release.
- The Drive upload is a verified recovery copy, not an unattended backup schedule. A recurring schedule, retention owner, and separate safe copy of the recovery key still need to be arranged.
- The global health check does not prove authenticated production journeys or free-tier load capacity. Regression workflows run locally with synthetic accounts; no live staff password is used for testing.
- No paid services or automatic metered GitHub Actions workflows are enabled.

Website: https://dztraining.pages.dev/
