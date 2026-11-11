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

## Remaining limitations

- Password storage, shared/default credential removal, and a proper password-reset lifecycle remain pending. The local PBKDF2 benchmark uses synthetic data and does not establish that recommended work factors fit the production Free plan's CPU/iteration limits. No reduced-strength hashing or new identity provider was substituted.
- MFA remains deliberately excluded. Cloudflare API credentials remain unchanged at the owner's instruction.
- Browser authentication still uses bearer tokens in browser storage, not HttpOnly cookies. Cookie/CSRF redesign is not included in this bounded release.
- The Drive upload is a verified recovery copy, not an unattended backup schedule. A recurring schedule, retention owner, and separate safe copy of the recovery key still need to be arranged.
- The global health check does not prove authenticated production journeys or free-tier load capacity. Regression workflows run locally with synthetic accounts; no live staff password is used for testing.
- No paid services or automatic metered GitHub Actions workflows are enabled.

Website: https://dztraining.pages.dev/
