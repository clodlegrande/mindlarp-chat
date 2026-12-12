# MindLarp Chat — production deployment

## Vercel project

- Project: `mindlarp-chat`
- Project ID: `prj_ZaBH04yVTOXTm34ejeRFI6d9IFhY`
- Domain attached: `chat.mindlarp.com`
- Node.js: 22.x

The repository is **public** and owned by a GitHub organization. Vercel Hobby
rejected the Git integration with `repo_owned_by_org`, so deployment runs through
GitHub Actions + the Vercel CLI instead of Vercel's Git integration.

## GitHub Actions secrets

In GitHub → `ClodLeGrande/mindlarp-chat` → Settings → Secrets and variables →
Actions, add:

| Secret             | Value                                                  |
| ------------------ | ------------------------------------------------------ |
| `VERCEL_TOKEN`     | Create a token in Vercel Account Settings → Tokens      |
| `VERCEL_ORG_ID`    | `team_jW3JoOZpVXAEPrvRhGD7i1kc`                          |
| `VERCEL_PROJECT_ID`| `prj_ZaBH04yVTOXTm34ejeRFI6d9IFhY`                       |

Never commit the Vercel token. The workflow deploys only on pushes to `main` or
when started manually from Actions. Both workflows pin actions by commit SHA.

## Required Vercel production environment

Public:

- `NEXT_PUBLIC_SITE_URL=https://chat.mindlarp.com`
- `NEXT_PUBLIC_CONSOLE_URL=https://console.mindlarp.com`
- `NEXT_PUBLIC_MAIN_SITE_URL=https://mindlarp.com`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_BASE_PATH` — leave **empty** for `chat.mindlarp.com`. Set `/chat`
  only if the app is instead mounted behind `mindlarp.com/chat`.

Server-only:

- `SUPABASE_SERVICE_ROLE_KEY`
- `MINDLARP_API_KEY` — the shared MindLarp gateway key
- `MINDLARP_GATEWAY_BASE_URL` — optional, defaults to `https://api.mindlarp.com/v1`
- `INFERENCE_DAILY_REQUEST_LIMIT_FREE/PRO/PLUS/STUDIO` — optional overrides

There are **no OAuth client secrets in this app**. Google / GitHub / Discord run
through Supabase OAuth, so the provider credentials live in the Supabase
dashboard, not in Vercel. `AUTH_COOKIE_DOMAIN` and `KEY_ENCRYPTION_SECRET` are
not read by the code and must not be set.

## Supabase project

Use the same project as `mindlarp-site`: **`aqtjjwhjmejpfzaqwuwb`**. Confirm the
reference in the Supabase dashboard before copying keys or applying migrations —
earlier revisions of these docs named a different project.

## OAuth callback URLs

Sign-in uses `supabase.auth.signInWithOAuth`, so the only redirect URI this app
serves is:

- `https://chat.mindlarp.com/auth/callback`

Add it to Supabase → Authentication → URL Configuration → Redirect URLs.

Each provider application (Google Cloud Console, GitHub OAuth app, Discord
Developer Portal) must instead allow the **Supabase** callback:

- `https://aqtjjwhjmejpfzaqwuwb.supabase.co/auth/v1/callback`

Enable Google, GitHub and Discord in Supabase → Authentication → Providers with
the same client ids used by mindlarp.com. Discord needs the `identify` and
`email` scopes and a verified email; account matching is by verified email.

There are no `/auth/oauth/<provider>/callback` routes in this app.

## Database migrations

Apply `supabase/migrations/` in filename order to the confirmed shared project.
The latest, `20261212000000_chat_hardening.sql`, remaps stored model ids to
`larp-1` / `larp-1-coder`, adds `chat.reserve_usage()`, rebuilds
`public.chat_activity`, drops `public.sso_handoffs`, reconciles
`public.sso_identity_links`, and removes blanket default privileges on future
`chat` tables. **Never run `seed.sql` against production.**

## Domain

`chat.mindlarp.com` is attached to the Vercel project. If DNS still needs
adjustment, use the exact record Vercel shows under Project → Settings → Domains;
do not guess the value.

Once environment variables and migrations are complete, push to `main` (or run
the `Deploy Chat to Vercel` workflow). Then verify all three OAuth providers,
email/password sign-in, a streamed reply, and checkout.
