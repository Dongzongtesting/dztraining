# Free-tier security and reliability release

This documents the 10 November release. See [BASIC_ACCOUNT_PROTECTION.md](BASIC_ACCOUNT_PROTECTION.md) for the subsequent owner-approved login limits/session changes and revised scope (no MFA, no Cloudflare credential rotation, password hashing pending).

## Approved scope

- Keep all application data on the existing Cloudflare free services. No paid services or new identity provider.
- Password hashing, password resets, MFA, and the login/session redesign are paused at the owner's request. Existing login remains a known production risk, not a completed security upgrade.
- Improve server-side authorization, protected audit events, confirmed saves, concurrency controls, backup/recovery evidence, and release checks.
- Preserve unfinished email work in the main workspace; this release is developed in the separate `codex/security-reliability` worktree.
- Sync/deploy only after relevant tests and recovery checks. Never restore over the live database or rotate Cloudflare credentials as part of this release.

## Acceptance gates

1. Staff cannot read or modify another account's private records, evaluations, notifications, or files; HR role restrictions are enforced by the server.
2. A successful business mutation creates a server-attributed audit event atomically. Failed/conflicting mutations create neither a business change nor a misleading audit. Application clients cannot replace or erase audit history.
3. Duplicate identifiers never overwrite existing items. Updates/deletes require versions and check them atomically. Forms retain drafts after failures and only report saved after server confirmation.
4. Department renames update related records/accounts in one transaction. Announcements, registration, mandatory responses, evaluations, and notifications preserve their role-specific behavior.
5. A fresh encrypted database-and-attachment backup can be restored and checked in isolation. Live restoration is not authorized.
6. Automated tests, type checking, production build, local browser workflows, and live read-only release checks pass before completion is reported.

## Status

The non-login changes passed the local release gates on 10 November 2026. This document is not a full go-live security approval: the authentication and operator-action blockers below remain open. Production verification must additionally pass after deployment.

### Verification evidence

- `node tests/smoke-build.mjs`: 39 tests passed, TypeScript passed, production build passed.
- Both browser suites passed against the completed production build: Admin/Agent desktop and mobile account controls, inactivity/restore persistence, Staff record creation and protected attachment preview, draft retention on failed saves, delayed-save protection, stable retry identifiers, and policy permissions.
- `node tests/security-runtime.mjs`: real local Workers/D1 migrations, existing-login compatibility, concurrent version checks, atomic audit/notification writes, and transaction rollback passed. These tests use isolated synthetic accounts, not live user mutations.
- Production dependency advisory check: nine locked production packages checked, zero advisories returned on 10 November 2026. This is not a claim that development dependencies or the application have no vulnerabilities.
- Encrypted D1/KV backup and isolated recovery/migration rehearsal passed. The ignored local report records the capture time, archive checksum, row counts, and attachment count. Recovery copies still need separate off-device storage.
- `git diff --check` passed. The GitHub verification workflow is prepared but has not been run on hosted infrastructure; no automatic deployment or metered hosted workflow was enabled.
- After publishing, run `node scripts/verify-production.mjs <commit>` to compare the production JavaScript bytes with `dist`, verify security headers/schema-aware health, and confirm anonymous and cross-origin requests are rejected. It does not change live business data.

## Compatibility and operation

- Staff only receive their own private data. Other course participants are hidden, with aggregate seat counts retained.
- Agents may review staff records and toggle staff inactivity; only Admin may change policy, departments, point rules, categories, skills, or evaluation templates.
- Account emails are immutable through the ordinary edit form because they link historical records. A deliberate operator migration is required to change an email.
- Reviewed history cannot be deleted by Staff; verified records require HR correction. In-use departments and course-linked evaluation templates cannot be deleted.
- New audit entries are server-generated and append-only. Older entries are retained and explicitly labelled unverified legacy client events. Login/session redesign is paused; do not treat this release as a complete authentication audit.
- Category and skill changes now save to the server. Existing browser-only custom labels remain locally visible until Admin saves them once to publish the shared settings.
- Attachments are PDF/PNG/JPEG only, ownership-checked and fetched with authorization headers. A failed upload cannot silently fall back to a browser-only copy.
- Old tabs must reload after deployment; the server rejects their unversioned or whole-collection writes.
- Email delivery work remains unpublished. A saved registration does not claim that an email was sent.

## Release and recovery runbook

1. Run `npm run smoke`, `npm run test:runtime`, both browser suites, and the production dependency audit. Use local synthetic accounts only.
2. Run `npm run backup:encrypted -- --rehearse-migration` before the first security migration. It reads D1 and all KV attachments, encrypts the archive with AES-256-GCM, and restores only in memory. After this migration has already been deployed, omit `--rehearse-migration`.
3. Keep the encrypted archive and recovery key in separate safe offline locations. They are currently in ignored, owner-restricted local folders; this is not yet an off-device backup. Never commit keys, plaintext dumps, or archives.
4. D1 Time Travel is independent of KV. Verify its current bookmark before release. A D1-only restore will not recover deleted attachments.
5. Apply only the reviewed migration, then deploy the matching tested build/commit. Run `node scripts/verify-production.mjs <commit>` to verify production asset hashes, security headers, schema-aware health, and anonymous access rejection.
6. Do not restore the live database as a rollback shortcut. The previous code is incompatible with protected audits and versioned settings. Roll forward with a corrected release, or use a separately reviewed schema-compatible rollback; an older deployment must not be blindly reactivated.
   For incident containment, deploy this same tested release with `READ_ONLY_MODE=true` in the production environment; business mutations then fail safely with 503 while reads remain available. Authentication is unchanged and must not be mistaken for a maintenance security bypass fix.
7. Manual GitHub verification is prepared, with read-only permissions and pinned actions. Automatic hosted triggers are deliberately disabled until the owner confirms a $0 Actions spending limit. Local release checks do not consume hosted minutes.

## Known go-live blockers

- Existing password handling, shared/default password paths, MFA, and revocable sessions remain unresolved because the owner paused the login upgrade.
- The previously disclosed Cloudflare credential has not been rotated; owner action is still needed. Do not paste replacement secrets into chat.
- No uptime SLA, paid monitoring, or paid backup storage has been added. Free-plan quota exhaustion remains an availability risk.
- An operator must retain off-device recovery copies and define recovery ownership/retention. This release tests a local recovery archive but does not invent an unattended off-site backup service.
