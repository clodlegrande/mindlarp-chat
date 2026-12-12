# MindLarp account and service synchronization

The main website lives in `ClodLeGrande/mindlarp-site` at `https://mindlarp.com`.
The chat lives in `ClodLeGrande/mindlarp-chat` at `https://chat.mindlarp.com`.

Both properties use the **same Supabase project**. Chat data lives in a
dedicated `chat` schema; the canonical account and billing records live in the
`mindlarp` schema owned by the main site.

## Identity

- Sign-in is Supabase Auth: Google / GitHub / Discord OAuth plus email/password.
- Session cookies are **host-only** on both properties. There is no shared
  `.mindlarp.com` cookie, and `AUTH_COOKIE_DOMAIN` is not read by the code.
- `public.sso_identity_links` holds a permanent one-to-one mapping between the
  canonical MindLarp account (`mindlarp.users.id`) and the Supabase Auth user.
  The main site owns this table and creates the link on the first exact,
  verified-email match. Ambiguous or already-linked accounts are rejected.

The main site is a marketing property with no session of its own, so there is
no site-to-chat session handoff. The former `sso_handoffs` table and the chat's
`/auth/handoff` route were removed; migration
`20261212000000_chat_hardening.sql` drops the table and reconciles
`sso_identity_links` to the main site's shape.

## Billing and quotas

The chat reads the canonical account through the main site's
`POST /api/chat-console`, authenticated with the caller's Supabase access token:

| Action              | Purpose                                            |
| ------------------- | -------------------------------------------------- |
| `subscription`      | Current billing record → plan and daily limit       |
| `billing`           | Billing record for the chat's Billing page          |
| `count_usage_today` | API requests recorded against the account today     |
| `checkout`          | Creates a RollyPay payment order and returns payUrl |

Daily limits: Free 50 · Pro 500 · Plus 2500 · Studio 10000, overridable with
`INFERENCE_DAILY_REQUEST_LIMIT_*`.

`/api/chat` reserves a usage row through `chat.reserve_usage()` before the model
stream starts. The reservation runs inside a per-user advisory lock, so parallel
requests cannot all pass the same stale count, and a stream that times out or
crashes is still billed. If the account service cannot be reached the request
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
