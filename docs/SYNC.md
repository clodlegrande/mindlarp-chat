# MindLarp account and service synchronization

The main website lives in `ClodLeGrande/mindlarp-site` at `https://mindlarp.com`.
The chat lives in `ClodLeGrande/mindlarp-chat` at `https://chat.mindlarp.com`.

Both properties use the **same Supabase project**. Chat data lives in a
dedicated `chat` schema; the canonical account and billing records live in
the `mindlarp` schema, whose migrations are maintained in this repo. The site
is a static marketing property with **no API routes** — the chat is the single
owner of checkout, webhooks and billing mutations.

## Identity

- Sign-in is Supabase Auth: Google / GitHub / Discord OAuth plus email/password.
- Session cookies are **host-only** on both properties. There is no shared
  `.mindlarp.com` cookie, and `AUTH_COOKIE_DOMAIN` is not read by the code.
- `public.sso_identity_links` holds a permanent one-to-one mapping between the
  canonical MindLarp account (`mindlarp.users.id`) and the Supabase Auth user.
  The table's canonical shape is defined by this repo's migrations; the chat
  creates the link on the first exact, verified-email match
  (`src/lib/account.ts`). Ambiguous or already-linked accounts are rejected.

The main site is a marketing property with no session of its own, so there is
no site-to-chat session handoff. The former `sso_handoffs` table and the chat's
`/auth/handoff` route were removed; migration
`20261212000000_chat_hardening.sql` drops the table and reconciles
`sso_identity_links` to the main site's shape.

## Billing and quotas

The chat owns the whole payment flow. `src/lib/account.ts` reads the canonical
account directly from the shared database with the service-role key (no
cross-site HTTP hop):

- `resolveCanonicalAccount` — Supabase user → `mindlarp.users` via
  `sso_identity_links`, linking by exact verified email on first use.
- `countApiUsageToday` — API requests recorded against the account today.
- `createCheckout` — creates a `mindlarp.payment_orders` row and a RollyPay
  payment (`POST https://rollypay.io/api/v1/payments`), returns the pay URL.
  Creation is idempotent and throttled in `mindlarp.begin_checkout()`: a live
  pending order for the same plan/amount/mode is reused, stale pending orders
  expire lazily, and at most 5 orders may be created per rolling 10 minutes.
- `readPaymentStatus` — most relevant stored order (a paid order outranks a
  newer pending one) and canonical billing record. Payment state changes only
  through the verified webhook below; "Check payment" on `/billing` re-reads
  the stored status.

RollyPay callbacks arrive at **`POST /api/webhooks/rollypay`** on this app. The
route verifies `X-Signature` (HMAC-SHA256 over `timestamp.rawBody` with
`ROLLYPAY_SIGNING_SECRET`, ±300 s timestamp window) and applies events
idempotently through `mindlarp.apply_rollypay_event()`. The cashier's
`callback_url` must point at `https://chat.mindlarp.com/api/webhooks/rollypay`.
Required env: `ROLLYPAY_API_KEY`, `ROLLYPAY_SIGNING_SECRET`, optional
`ROLLYPAY_TEST_MODE` (ignored on Vercel production).

The `mindlarp` schema itself — `users`, `usage_events`, `payment_orders`,
`apply_rollypay_event()`, `refund_requests` — is created by **this repo's**
migrations (`20261204000000_billing_prerequisites.sql` through
`20270101000005_checkout_idempotency.sql`). They were consolidated here from
mindlarp-site on 2026-12-15 so the chat is self-contained; the site is a
static marketing property with no checkout or webhook routes.

Limits (rolling 7-day window): Free — 20 requests per week
(`INFERENCE_WEEKLY_REQUEST_LIMIT_FREE`) with a 5/week sub-cap on coding/agent
requests (`INFERENCE_WEEKLY_CODING_LIMIT_FREE`; agent mode and the coding model
count too) · Pro 250/week · Plus 1000/week · Studio 2500/week, overridable with
`INFERENCE_WEEKLY_REQUEST_LIMIT_PRO/PLUS/STUDIO`.
Output tokens are clamped server-side (`INFERENCE_MAX_OUTPUT_TOKENS`, default 8192).

Subscriptions cancel automatically: users can schedule cancellation on
`/billing` (access until `currentPeriodEnd`), and every plan — RollyPay-paid or
admin-granted — flips to `canceled` once the period ends
(`mindlarp.expire_overdue_subscriptions()`, hourly pg_cron sweep plus lazy
expiry whenever the chat reads an overdue record).

`/api/chat` reserves a usage row through `chat.reserve_usage()` before the model
stream starts. The reservation runs inside a per-user advisory lock, so parallel
requests cannot all pass the same stale count, and a stream that times out or
crashes is still billed. If the canonical account cannot be read the request
fails closed with 503 rather than treating API usage as zero.

## Shared statistics

Every request lands in `chat.usage_events`. These views expose the same numbers
to the site dashboards, with `security_invoker = true` so chat RLS still applies:

- `public.chat_usage_daily`
- `public.chat_usage_totals`
- `public.chat_activity`

## Database setup

Apply `supabase/migrations/` to the shared production Supabase project, in
filename order. **Never run `seed.sql` against production.** See
[PRODUCTION-DEPLOY.md](./PRODUCTION-DEPLOY.md) for the deployment checklist.
