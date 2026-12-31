import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Badge } from '@/components/ui/misc';
import { SUPPORT_EMAIL } from '@/lib/contact';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Integration' };

export default async function IntegrationPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const supabaseHost = (() => {
    try {
      return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').host;
    } catch {
      return 'not configured';
    }
  })();

  const consoleUrl = process.env.NEXT_PUBLIC_CONSOLE_URL;
  const siteUrl = process.env.NEXT_PUBLIC_MAIN_SITE_URL;

  const rows = [
    {
      title: 'Shared Supabase project',
      body: `This chat signs in against ${supabaseHost} — the same project as the MindLarp site. One account works everywhere; chat data lives in the dedicated "chat" schema.`,
      badge: 'active',
    },
    {
      title: 'Sign-in',
      body: 'Google / GitHub / Discord via Supabase OAuth, plus email and password. Accounts are matched to your MindLarp account by verified email.',
      badge: 'active',
    },
    {
      title: 'Shared model gateway',
      body: 'Every chat uses the MindLarp OpenAI-compatible gateway (api.mindlarp.com/v1) with one server-side key. Models: larp-1 (256K context) and larp-1-coder (512K context), matching mindlarp.com/models. No per-user API keys.',
      badge: 'active',
    },
    {
      title: 'Subscription sync',
      body: 'Your plan is read from the canonical MindLarp billing record by verified email. The daily request limit follows the plan: Free 50 (plus a weekly cap on coding/agent requests), Pro 500, Plus 2500, Studio 10000. Buy or renew on the billing page.',
      badge: 'active',
    },
    {
      title: 'Account linking',
      body: 'public.sso_identity_links keeps a permanent one-to-one mapping between your MindLarp account and this chat identity. It is created on first verified-email match and rejects ambiguous or already-linked accounts.',
      badge: 'active',
    },
    {
      title: 'Shared statistics',
      body: 'Every request lands in chat.usage_events. The views public.chat_usage_daily, public.chat_usage_totals and public.chat_activity expose the same numbers to the site dashboards, scoped by row-level security.',
      badge: 'active',
    },
    {
      title: 'Host-only session cookies',
      body: 'Session cookies are deliberately host-only: this chat never receives or issues a sibling app\'s auth cookie through a shared domain. Each MindLarp property signs in against the same Supabase project instead.',
      badge: 'active',
    },
    {
      title: 'Support',
      body: `Questions about your account, plan or a payment: ${SUPPORT_EMAIL}. The same address is used across MindLarp.`,
      badge: 'active',
    },
  ];

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-sm text-muted">
        Signed in as <span className="font-medium text-ink">{user.email}</span>.
      </p>

      {rows.map((row) => (
        <section key={row.title} className="rounded-lg border border-line bg-raised p-5">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{row.title}</h2>
            <Badge tone="accent">{row.badge}</Badge>
          </div>
          <p className="text-[0.8125rem] leading-relaxed text-muted">{row.body}</p>
        </section>
      ))}

      <div className="flex flex-wrap gap-3 text-sm">
        {consoleUrl && (
          <a href={consoleUrl} className="text-accent hover:underline">
            MindLarp Console ↗
          </a>
        )}
        {siteUrl && (
          <a href={siteUrl} className="text-accent hover:underline">
            mindlarp.com ↗
          </a>
        )}
      </div>
    </div>
  );
}
