# Cloudflare deployment

This application is prepared for:

- Cloudflare Pages hosting and Pages Functions
- Cloudflare D1 relational persistence
- Cloudflare Workers KV attachment storage

The deployed application uses these bindings:

| Binding | Resource |
| --- | --- |
| `DB` | D1 database `dztraining-db` |
| `FILES` | Workers KV namespace `dztraining-files` |

## Prerequisites

1. Install Node.js 20.19 or newer.
2. Create or sign in to a Cloudflare account.
3. Run `npm ci`.
4. Authenticate Wrangler with `npx wrangler login`.

## Provision resources

Create the D1 database:

```powershell
npx wrangler d1 create dztraining-db
```

The configured production D1 database is `dztraining-db`. If the application
is moved to another Cloudflare account, replace its database ID in
`wrangler.jsonc` with the ID returned by the create command.

Create the Workers KV namespace:

```powershell
npx wrangler kv namespace create dztraining-files
```

Copy the returned namespace ID into `wrangler.jsonc`, replacing
the existing namespace ID when moving the application to another Cloudflare
account.

Apply the database schema:

```powershell
npm run db:migrate:remote
```

## Test with local Cloudflare services

Apply the local schema and launch Pages locally:

```powershell
npm run db:migrate:local
npm run dev:cloud
```

Wrangler persists local D1 and KV data under `.wrangler/`.

## Deploy

The first deployment may prompt Wrangler to create the `dztraining` Pages
project:

```powershell
npm run deploy
```

The resulting URL will resemble:

```text
https://dztraining.pages.dev
```

For Git-connected deployments, use:

- Build command: `npm run build`
- Build output directory: `dist`
- Root directory: `/`

Confirm that the production Pages project has both `DB` and `FILES` bindings.
If they are configured in the Cloudflare dashboard, redeploy after adding them.

Configure the session-signing secret before using the system with real staff
accounts:

```powershell
npx wrangler pages secret put SESSION_SECRET --project-name dztraining
npx wrangler pages secret put REQUIRE_SESSION_SECRET --project-name dztraining
```

Use a long random value for `SESSION_SECRET`, and set
`REQUIRE_SESSION_SECRET` to `true` after the secret is present. This prevents
production sessions from being signed with the legacy administrator password
fallback.

## Runtime behavior

- `/api/state` reads all application collections from D1 for authenticated
  users. The first empty database bootstrap remains available before user
  accounts exist.
- `/api/state/:collection` replaces one collection transactionally.
- `/api/files` uploads PDF, PNG, and JPEG attachments to Workers KV for signed
  in users.
- `/api/files/:key` serves stored attachments through the application origin
  for signed in users.
- Browser local storage remains an offline cache if the cloud API is unavailable.

## Free-plan limits

This deployment is designed for the Cloudflare Workers Free plan:

- D1: 5 GB total storage, 5 million rows read/day, 100,000 rows written/day.
- Workers KV: 1 GB storage, 100,000 reads/day, 1,000 writes/day.
- A single KV value can be up to 25 MiB; this application limits uploads to 8 MB.

On the Workers Free plan, operations fail after a daily or storage limit is
reached instead of creating paid overage usage. Do not upgrade this project to
Workers Paid if a strict zero-charge deployment is required.

## Production security checklist

Before using real personnel information:

1. Replace the demonstration password flow with server-side sessions.
2. Hash passwords using a password hashing service or identity provider.
3. Remove demo credentials and account-prefill controls from the login screen.
4. Put the application behind Cloudflare Access or another identity provider.
5. Restrict file read/write routes by authenticated user and role.
6. Configure a custom domain and update the canonical URL in `index.html`.

Implemented hardening:

- Full `/api/state` reads now require a valid login session after setup.
- `/api/files` upload/read/delete routes now require a valid login session;
  file deletion is HR Admin only.
- Mandatory announcement email sending now requires HR Admin or HR Agent.
- Login is server-first and refreshes cloud state after authentication.
