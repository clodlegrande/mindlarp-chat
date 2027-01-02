# MindLarp Chat — production deployment

## Vercel project

- Project: `mindlarp-chat`
- Project ID: `prj_ZaBH04yVTOXTm34ejeRFI6d9IFhY`
- Domain attached: `chat.mindlarp.com`
- Node.js: 22.x

The repository is **public** and owned by a GitHub organization. Production is
deployed by **Vercel's Git integration** on pushes to `main` (confirmed live on
2027-01-01). The `Deploy Chat to Vercel` GitHub Actions workflow also exists but
cannot run until the three secrets below are added; whether to keep it alongside
the Git integration or remove it is an open founder decision (see PR #17).

## GitHub Actions secrets

In GitHub → `ClodLeGrande/mindlarp-chat` → Settings → Secrets and variables →
Actions, add:

| Secret              | Value                                              |
| ------------------- | -------------------------------------------------- |
| `VERCEL_TOKEN`      | Create a token in Vercel Account Settings → Tokens |
| `VERCEL_ORG_ID`     | `team_jW3JoOZpVXAEPrvRhGD7i1kc`                    |
| `VERCEL_PROJECT_ID` | `prj_ZaBH04yVTOXTm34ejeRFI6d9IFhY`                 |

Never commit the Vercel token. The workflow deploys only on pushes to `main` or
when started manually from Actions. Both workflows pin actions by commit SHA.

## Required Vercel production environment

Public:

- `NEXT_PUBLIC_SITE_URL=https://chat.mindlarp.com`
- `NEXT_PUBLIC_MAIN_SITE_URL=https://mindlarp.com`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_BASE_PATH` — leave **empty** for `chat.mindlarp.com`. Set `/chat`
  only if the app is instead mounted behind `mindlarp.com/chat`.

Server-only:

- `SUPABASE_SERVICE_ROLE_KEY`
- `MINDLARP_API_KEY` — the shared MindLarp gateway key
- `MINDLARP_GATEWAY_BASE_URL` — optional, defaults to `https://api.mindlarp.com/v1`
- `ROLLYPAY_API_KEY` — RollyPay cashier API key (payments)
- `ROLLYPAY_SIGNING_SECRET` — RollyPay webhook HMAC secret
- `ROLLYPAY_TEST_MODE` — optional; `"true"` creates sandbox payments outside
  production (ignored when `VERCEL_ENV=production`)
- `INFERENCE_WEEKLY_TOKEN_LIMIT_FREE`, `INFERENCE_WEEKLY_TOKEN_LIMIT_PRO`,
  `INFERENCE_WEEKLY_TOKEN_LIMIT_PLUS`, `INFERENCE_WEEKLY_TOKEN_LIMIT_STUDIO`
  override the weekly token budgets (200K, 3M, 12M and 25M). Update plan copy
  in both apps if changing them. The former request-count variables are ignored.
- `INFERENCE_MAX_OUTPUT_TOKENS` — optional server-side output-token ceiling
  (default 8192)
- `RESEND_API_KEY` / `ADMIN_NOTIFY_FROM` — optional; enable best-effort email
  notifications to users affected by admin actions

There are **no OAuth client secrets in this app**. Google / GitHub / Discord run
through Supabase OAuth, so the provider credentials live in the Supabase
dashboard, not in Vercel. `AUTH_COOKIE_DOMAIN` and `KEY_ENCRYPTION_SECRET` are
not read by the code and must not be set.

## Supabase project

Production project: **`cpavdkcfwtevchmclfag`** — confirmed 2027-01-01 from the
live `Content-Security-Policy` `connect-src` on `https://chat.mindlarp.com`
(`https://cpavdkcfwtevchmclfag.supabase.co`). Earlier revisions of these docs
named a different, now-stale project reference. Re-confirm against the Vercel
env (`NEXT_PUBLIC_SUPABASE_URL`) before copying keys or applying migrations.

## OAuth callback URLs

Sign-in uses `supabase.auth.signInWithOAuth`, so the only redirect URI this app
serves is:

- `https://chat.mindlarp.com/auth/callback`

Add it to Supabase → Authentication → URL Configuration → Redirect URLs.

Each provider application (Google Cloud Console, GitHub OAuth app, Discord
Developer Portal) must instead allow the **Supabase** callback:

- `https://cpavdkcfwtevchmclfag.supabase.co/auth/v1/callback`

Enable Google, GitHub and Discord in Supabase → Authentication → Providers with
the same client ids used by mindlarp.com. Discord needs the `identify` and
`email` scopes and a verified email; account matching is by verified email.

There are no `/auth/oauth/<provider>/callback` routes in this app.

## Database migrations

Apply `supabase/migrations/` in filename order to the confirmed shared project.
`20261212000000_chat_hardening.sql` remaps stored model ids to `larp-1` /
`larp-1-coder`, adds `chat.reserve_usage()`, rebuilds `public.chat_activity`,
drops `public.sso_handoffs`, reconciles `public.sso_identity_links`, and
removes blanket default privileges on future `chat` tables.
`20261231000000_security_hardening.sql` adds the latest RLS/ownership checks,
model/text CHECK constraints, project-file quota trigger, `chat.admin_audit_log`
and removes excess grants. `20270101000000_grant_mindlarp_users_insert_to_service_role.sql`
grants `INSERT` on `mindlarp.users` to `service_role`, required when an admin
assigns a subscription to a chat user without a canonical MindLarp account yet.
`20270101000001_mindlarp_users_display_name.sql` ensures `mindlarp.users.display_name`
exists with a default on fresh/local databases (production already has it as
`NOT NULL`); admin-created accounts supply a display name derived from chat
settings, OAuth full name or the email local part.
`20270101000002_notes.sql` adds `chat.notes` (owner-only Markdown notes with
folder, tags, generated `search_vector` and a per-user quota trigger),
`chat.note_links` (owner-only `[[wiki link]]` targets for backlinks and the
graph), and `chat.messages.note_ids` (up to 8 note ids attached as chat
context). It grants explicit `authenticated`/`service_role` access because
default privileges in `chat` were revoked; apply it before deploying the
Notes tab.
`20270101000003_weekly_plan_quotas.sql` moves every plan to a rolling 7-day
quota window in `chat.reserve_usage()`.
`20270101000004_audit_hardening.sql` excludes provider stream errors
(`status = 'error'`) from quota counts and adds the transactional
`chat.sync_note_links()` RPC used by note autosaves.
`20270101000005_checkout_idempotency.sql` adds `mindlarp.begin_checkout()`
(advisory-locked, reuse/throttle/lazy-expiry checkout creation).
Apply `20270102000000_quota_windows.sql` before the new app. It supersedes
the rolling request quota with UTC weekly and rolling five-hour token limits.
The old RPC stays available to the previous release during rollout.
**Never run `seed.sql` against production.**

### Service accounts

After the migrations are applied, promote the owner account to a service
account (admin) with the cloud environment loaded:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
node scripts/make-admin.mjs you@example.com
```

Admins then manage users and subscriptions at `https://chat.mindlarp.com/admin`.
The role is trigger-guarded: only the service-role key can assign it. Further
admins can be appointed directly from `/admin` (shield button on a user row) —
the script is only needed for the first service account. Admin pages and
actions require a verified TOTP factor (AAL2) and a sign-in within the last 12
hours; the first visit after sign-in walks the admin through TOTP enrollment.
If an admin loses their authenticator, another admin can reset it from the
phone button on the user row (or via the Supabase admin API/SQL); the reset
logs the user out and forces a fresh enrollment. Every privileged mutation is
recorded in `chat.admin_audit_log`.

The canonical `mindlarp` schema (accounts, `payment_orders`,
`apply_rollypay_event()`, `refund_requests`) is created by **this repo's**
migrations — consolidated here from mindlarp-site on 2026-12-15 so a single
`supabase/migrations/` apply covers everything:
`20261204000000_billing_prerequisites.sql`,
`20261205000000_rollypay_billing.sql`,
`20261212100000_rollypay_event_fixes.sql` (fixes two bugs proven by
`scripts/security-audit.mjs` checks B12/B13: a test-mode `paid` event used to
block a later real `paid`, and the `currentPeriodEnd` regex never matched ISO
dates so renewals did not stack),
`20261215200000_subscription_auto_cancel.sql` (auto-expiry of all plans,
including admin-granted; enable the `pg_cron` extension in Supabase →
Database → Extensions for the hourly sweep — the chat also expires overdue
plans lazily on read, so the scheduler is a bonus, not a dependency) and
`20261215300000_refund_requests.sql` (pro-rata refund workflow: RollyPay has
no merchant refund API, so approved refunds are sent manually in the RollyPay
dashboard and confirmed by the `payment.refunded` webhook). Apply this repo's
`supabase/migrations/` to the shared project before deploying payments; do
not apply the legacy copies still present in mindlarp-site.

The shared project's API must expose the `mindlarp` schema (Supabase →
Settings → API → Exposed schemas, or the site's `config.toml`
`api.schemas`). The chat reads it with the service-role key; without it every
`/api/chat` request fails closed with 503. Its tables are default-deny for
`anon`/`authenticated`, so exposure is safe. The local stack already exposes it
(`supabase/config.toml`), and `seed.sql` creates a local-only `mindlarp`
fixture so `npm run setup:local` yields a working chat out of the box.

Email confirmation **must stay enabled** in the cloud project (Supabase →
Authentication → Providers → Email): account linking requires a confirmed
email identity (email/password `email_confirmed_at`; OAuth providers must
return an explicit `email_verified` claim), so auto-confirming signups or
providers returning unverified addresses would let someone link another
person's canonical MindLarp account. Enable TOTP under Authentication → MFA,
keep the password minimum at 12 characters, and restrict Redirect URLs to
`https://chat.mindlarp.com/auth/callback` plus the local dev origins — remove
any `https://*.vercel.app/auth/callback` wildcard.

## RollyPay payments

Checkout and the payment webhook live in this app (moved here from
mindlarp-site). Docs: <https://docs.rollypay.io/>.

1. Create a cashier (terminal) with RollyPay; it issues an `api_key` and a
   `signing_secret`. Set them as `ROLLYPAY_API_KEY` / `ROLLYPAY_SIGNING_SECRET`
   in Vercel.
2. Point the cashier's `callback_url` at
   **`https://chat.mindlarp.com/api/webhooks/rollypay`** (cashier settings, or
   `PUT /api/v1/terminals/{terminalID}` with `{"callback_url": "…"}`).
3. Keep `ROLLYPAY_TEST_MODE="false"` in production. For sandbox testing set it
   to `"true"` on a preview deployment; sandbox payments carry `test: true`
   and never activate a real plan.
4. Verify: start a checkout on `/billing`, pay (or use a sandbox payment), and
   confirm the webhook returns 200 and the plan activates. RollyPay retries
   failed deliveries 8 times over ~1 hour; "Check payment" on `/billing`
   re-reads the stored order and plan status.

## Domain

`chat.mindlarp.com` is attached to the Vercel project. If DNS still needs
adjustment, use the exact record Vercel shows under Project → Settings → Domains;
do not guess the value.

Once environment variables and migrations are complete, push to `main` (or run
the `Deploy Chat to Vercel` workflow). Then verify all three OAuth providers,
email/password sign-in, a streamed reply, and checkout.
