# MindLarp Chat

A minimal, full-featured chat interface for the MindLarp models — part of the
MindLarp workspace (site + chat on one Supabase project).

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 ·
Supabase (Auth, Postgres, Storage) · Vercel AI SDK 7 · deployed on Vercel.

## Features

- **Chat** — streaming responses, Markdown + code highlighting, reasoning
  traces, attachments (images and files), stop / regenerate / copy, pinned and
  searchable history, per-chat model selection.
- **Three modes** — a segmented selector in the composer:
  - **Chat** — plain conversation.
  - **Agent** — the model chains up to 12 tool steps on paid plans (6 on
    Free) and produces real files.
  - **Coding agent** — an autonomous coding loop (plan → implement → review)
    that publishes a task plan and writes complete code files as artifacts
    (up to 24 steps on paid plans, 12 on Free). Defaults to the `larp-1-coder`
    model.
- **Projects** — group chats around a goal with shared instructions, knowledge
  files (text extracted for the model) and per-project defaults.
- **Notes** — an Obsidian-style Markdown vault at `/notes`: folders, tags,
  full-text search, a live preview with `[[wiki links]]` (unresolved links
  create a note), backlinks, and an interactive graph of note connections.
  Attach up to 8 notes as context in the chat composer; they are stored with
  the message and passed to the model on send and regenerate (bounded by a
  shared character budget). Notes are private to their owner.
- **Skills** — built-in capability packs plus your own instruction packs:
  - Presentations → downloadable **PPTX**
  - PDF documents → typeset **PDF** (Unicode / Cyrillic safe)
  - Word documents → editable **DOCX**
  - HTML & visuals → self-contained pages with sandboxed preview
  - Coding agent → **code files** with download / preview
- **One model gateway** — every user chats through the MindLarp
  OpenAI-compatible gateway (`api.mindlarp.com/v1`) with a single server-side
  key (`MINDLARP_API_KEY`). Models: `larp-1` (256K context) and `larp-1-coder`
  (512K context), matching [mindlarp.com/models](https://mindlarp.com/models).
  No per-user API keys.
- **Subscriptions & payments** — the plan is read from the canonical MindLarp
  billing record (shared Supabase, linked by verified email) and sets the
  token budgets reset Monday at 00:00 UTC. Free 200K, Pro 3M, Plus 12M and
  Studio 25M. The rolling 5-hour cap is 10% of the weekly budget. Free
  Agent/Coding also uses a 30% weekly sub-cap. Checkout and webhook verification both run directly in this app
  (`/billing` → RollyPay API + `POST /api/webhooks/rollypay`); a plan activates
  only after a verified payment callback. Checkout creation is idempotent and
  throttled in `mindlarp.begin_checkout`: a live pending order for the same
  plan is reused instead of creating a second payment, stale pending orders
  expire lazily, and at most 5 orders may be created per rolling 10 minutes.
  Each request atomically reserves a
  slot before the stream starts; upstream provider errors (`status = 'error'`)
  do not consume the user's weekly quota, while completed and client-aborted
  streams are billed. Shown on the Usage page. Users can cancel on `/billing`
  (access stays until the paid-through date, then the plan auto-cancels); every
  subscription — including admin-granted ones — expires automatically via an
  hourly sweep plus lazy expiry on read.
- **Refund policy** — pro-rata for unused full days of a RollyPay-paid period.
  Users request a refund on `/billing` (plan stays active until approval);
  admins approve/reject in the `/admin` queue or initiate «Cancel with
  pro-rata refund» themselves. RollyPay has no merchant refund API: after
  approval the transfer is executed in the RollyPay dashboard, and the
  `payment.refunded` webhook marks the request completed and deactivates the
  plan. Admin-granted plans are not refundable; user cancellation at period
  end refunds nothing (the period is lived out).
- **Settings** — temperature / top-p / max tokens / global system prompt;
  default model and mode; response language; theme; data export, data deletion
  and full account deletion. The full export streams every user table
  batch-by-batch into an NDJSON archive in the private `chat-exports` bucket
  (flat memory, no row cap) and returns a 24-hour signed download URL; only
  the newest export is kept per user.
- **Service accounts** — admins manage users and subscriptions at `/admin`
  without opening Supabase: plans (Free/Pro/Plus/Studio, paid-through date),
  immediate subscription cancellation, email changes, password resets,
  authenticator-app (TOTP) resets, bans, account deletion and
  appointing/dismissing other admins. Admin access and
  every admin action require TOTP/MFA (AAL2) plus a sign-in no older than 12
  hours; mutations are written to the append-only `chat.admin_audit_log` and
  affected users are notified by email when Resend is configured. Promote the
  first account with `node scripts/make-admin.mjs <email>` (`--off` to demote).
- **Email change** — users change their address in Settings (confirmation link
  to the new address); admins can request a change from `/admin`, which also
  requires confirmation by the user before it takes effect. Plans and chats
  stay attached to the account.
- **Password change** — users change their password in Settings (or set one
  for an OAuth-only account) by confirming the current password; the same
  password policy as sign-up applies.
- **Usage** — per-request token / latency statistics, stored in the shared database.
- **Sync** — one account with the MindLarp site. Sign-in is
  **Google / GitHub / Discord** via Supabase OAuth (same client ids as
  mindlarp.com) plus email/password. Accounts are linked by verified email;
  shared usage views. See [docs/SYNC.md](docs/SYNC.md).

Design: editorial monochrome (paper / ink + one cobalt accent), Instrument
Serif display type, Geist body/mono. Light + dark. UI language: English.
Agent and Coding modes have distinct motion that runs only while the mode is
active (and respects `prefers-reduced-motion`).

## Quick start (local)

Prerequisites: Node ≥ 20.9, Docker.

```bash
npm install
cp .env.example .env.local        # then fill in the values printed by db:start
npm run setup:local               # Supabase in Docker (ports 563xx) + migrations + seed
npm run dev                       # http://localhost:3000
```

Sign-in: Google/GitHub/Discord run through Supabase OAuth (configure the
providers in the Supabase dashboard; for local Google see
`supabase/config.toml` + `supabase/.env`). Email/password works out of the box.
The seeded `demo@mindlarp.local` account is used by the smoke script.

Local Supabase: API `http://127.0.0.1:56321`, Studio `http://127.0.0.1:56323`,
DB `postgres://postgres:postgres@127.0.0.1:56322/postgres`.

### Chat without a real gateway key

```bash
npm run mock:provider             # OpenAI-compatible mock on :8787
```

Point the gateway at the mock in `.env.local`:

```
MINDLARP_API_KEY=mock-key
MINDLARP_GATEWAY_BASE_URL=http://localhost:8787/v1
```

Ask for a "PDF report" with Agent mode on to exercise the full tool loop, or
switch to Coding agent to see the task plan and code files.

### End-to-end check

```bash
node scripts/smoke.mjs
```

Signs in the demo user, renders the chat home page, streams a chat, verifies
persistence + usage finalization, runs an agent request that must produce a
downloadable PDF, and checks that artifact previews are served under a CSP
sandbox.

## Scripts

| Script                                | Purpose                                    |
| ------------------------------------- | ------------------------------------------ |
| `npm run dev`                         | Next.js dev server                         |
| `npm run build`                       | Production build                           |
| `npm run lint`                        | ESLint (next/core-web-vitals + TS)         |
| `npm run typecheck`                   | `tsc --noEmit`                             |
| `npm test`                            | Vitest unit tests                          |
| `npm run format`                      | Prettier                                   |
| `npm run db:start/stop`               | Local Supabase stack                       |
| `npm run db:reset`                    | Recreate local DB + migrations + seed      |
| `npm run setup:local`                 | `db:start` + `db:reset`                    |
| `npm run mock:provider`               | Local mock OpenAI-compatible API           |
| `node scripts/security-audit.mjs`     | Educational attack harness (local only)    |
| `node scripts/make-admin.mjs <email>` | Promote/demote a service account (`--off`) |

## Deploy (Vercel)

1. Push this repo and import it in Vercel.
2. Set the environment variables from `.env.example` (the confirmed production
   Supabase project ref is in
   [docs/PRODUCTION-DEPLOY.md](docs/PRODUCTION-DEPLOY.md)). Crucially set
   `MINDLARP_API_KEY` to a valid MindLarp gateway key and the RollyPay cashier
   credentials (`ROLLYPAY_API_KEY`, `ROLLYPAY_SIGNING_SECRET`); point the
   cashier `callback_url` at `https://chat.mindlarp.com/api/webhooks/rollypay`
   — see [docs/PRODUCTION-DEPLOY.md](docs/PRODUCTION-DEPLOY.md).
3. Apply the migrations to the shared project — see
   [docs/SYNC.md](docs/SYNC.md). **Never run `seed.sql` against production.**
4. In the Supabase dashboard enable the Google/GitHub/Discord providers and add
   `https://chat.mindlarp.com/auth/callback` to the redirect allow-list; add
   `https://<project-ref>.supabase.co/auth/v1/callback` to each OAuth app.
5. `maxDuration` is already configured for `/api/chat` (300 s).

### Domain: chat.mindlarp.com

1. Vercel → project → **Settings → Domains** → add `chat.mindlarp.com`.
2. At your DNS provider add the record Vercel shows — typically
   `CNAME chat → cname.vercel-dns.com`. Wait for the certificate (automatic).
3. Set in Vercel env: `NEXT_PUBLIC_SITE_URL=https://chat.mindlarp.com`, then
   redeploy. Session cookies are host-only by design — there is no shared
   `.mindlarp.com` cookie. Set `NEXT_PUBLIC_BASE_PATH=/chat` only when the app
   is mounted behind `mindlarp.com/chat`.

## Structure

```
src/
  app/
    (auth)/            sign-in / sign-up
    (app)/             chat, projects, notes, skills, usage, settings (session-guarded)
    auth/              OAuth callback, sign-out
    api/               chat streaming, artifact downloads / sandboxed previews,
                       RollyPay payment webhook
  components/          UI primitives + feature components
  lib/
    ai/                gateway, providers, system prompt, tools (pptx/pdf/docx/html/code)
    actions/           server actions (conversations, projects, skills, settings)
    supabase/          browser / server / admin / middleware clients
    account.ts         canonical MindLarp account + direct RollyPay checkout / status
    subscription.ts    plan sync from the canonical billing record + atomic weekly quota
    modes.ts           chat / agent / coding mode metadata
    chat-store.ts      message persistence, attachments, usage finalization
supabase/
  migrations/          chat schema + RLS + storage + integration views + modes/gateway
  seed.sql             local demo data only
scripts/               mock provider + E2E smoke test
docs/SYNC.md           site / chat integration guide
```

## Security notes

- The gateway key is server-only (`MINDLARP_API_KEY`) and never reaches the
  browser; there are no per-user provider keys.
- All chat tables have row-level security keyed to `auth.uid()`. Notes and
  note links are owner-only (link rows must reference the caller's own source
  and target notes); note fields, tags, per-user note count (500) and attached
  note selection (8) are validated server-side.
- Storage buckets are private; objects live under per-user folders and are
  served through short-lived signed URLs.
- HTML artifacts preview in a sandboxed iframe (`allow-scripts`, no
  `allow-same-origin`). Previews are served from `/api/artifacts/[id]?preview=1`
  with a single `Content-Security-Policy: sandbox allow-scripts` header (excluded
  from the app-origin page CSP), so "Open in new tab" also gets an opaque origin
  with no cookies, storage or same-origin access.
- Request quotas are enforced server-side in `/api/chat`: a usage row is
  reserved inside a per-user Postgres advisory lock before the stream opens, so
  parallel requests cannot overshoot the limit and a client-aborted stream is
  still counted, whereas upstream gateway errors (`status = 'error'`) are
  excluded from quota counts. Apply `20270102000000_quota_windows.sql` before
  deploying the chat. Both windows count input plus output. The shared API
  producer must write actual `mindlarp.usage_events.total_tokens` once per API
  call. Old API events with no counts contribute zero. The gateway is a separate
  service and must enforce admission there for independent API calls. Chat
  reserves estimated prompt and output capacity under a user lock, then settles
  using streamed usage. Without gateway counts it estimates via o200k_base,
  allowing 1,024 tokens per media part. An unreadable canonical account fails
  closed (503). Request bodies, message text, attachments, history, project
  files and output tokens are bounded server-side, and model ids are checked
  against the catalog allow-list.
- RollyPay webhooks are verified with HMAC-SHA256 (`X-Signature` over
  `timestamp.rawBody`, ±300 s window) and applied idempotently through
  `mindlarp.apply_rollypay_event()`; a plan activates only after a verified
  `paid` event, and sandbox (`test`) payments never grant a real plan.
- Redirect targets supplied by the client are resolved against the app origin
  and rejected when they leave it (including `\`-based bypasses).
- Client-supplied message ids are written through the caller's RLS-scoped
  client, so a guessed id cannot overwrite another user's row.
- Attachment URLs and storage paths are validated server-side: only base64
  uploads or this project's storage origin are accepted, paths must stay in
  the caller's own folder, and signed URLs are only ever minted for objects
  under the message owner's prefix. Message text, file count and attachment
  size are capped before persistence.
- `scripts/security-audit.mjs` replays an educational attack (auth bypass,
  webhook forgery, IDOR, quota races, XSS, open redirects) against the local
  stack; run it after security-relevant changes.
- The admin role lives in `chat.settings.role` and is guarded by a trigger:
  only the service-role key can assign it (a column-level revoke alone is
  ineffective against table-level UPDATE). `/admin` and every management action
  re-check the role server-side, require AAL2 (TOTP) and a recent sign-in, and
  audit privileged mutations; admins cannot ban/delete themselves.
- Database hardening (`20261231000000_security_hardening.sql`) enforces parent
  ownership in RLS, makes `usage_events` read-only to clients, validates model
  ids and text quotas with CHECK constraints, enforces project storage quotas
  in a trigger, and removes excess schema/table/sequence privileges.
- Responses include nonce-based CSP (`script-src 'self' 'nonce-...'` via
  `src/proxy.ts`, no `'unsafe-inline'` in `script-src`), HSTS (production),
  nosniff, frame and referrer policies; auth forms never render arbitrary
  query-string error text.
