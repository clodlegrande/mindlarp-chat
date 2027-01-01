import { redirect } from 'next/navigation';

import { type ShellQuotaSummary } from '@/components/billing/upgrade-dialog';
import { AppShell } from '@/components/layout/app-shell';
import { getQuotaStatus } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import type { Conversation, Project } from '@/lib/types';

const FALLBACK_QUOTA: ShellQuotaSummary = {
  active: false,
  planName: 'Free',
  used: 0,
  limit: 20,
  remaining: 20,
  codingUsed: 0,
  codingLimit: 5,
  codingRemaining: 5,
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const [conversationsResult, projectsResult, settingsResult, quotaResult] = await Promise.all([
    supabase
      .schema('chat')
      .from('conversations')
      .select('id, title, project_id, pinned, archived, last_message_at')
      .eq('archived', false)
      .order('pinned', { ascending: false })
      .order('last_message_at', { ascending: false })
      .limit(300),
    supabase
      .schema('chat')
      .from('projects')
      .select('id, name, icon, color, archived')
      .eq('archived', false)
      .order('updated_at', { ascending: false }),
    supabase.schema('chat').from('settings').select('role').eq('user_id', user.id).maybeSingle(),
    getQuotaStatus(user).catch(() => null),
  ]);

  const quota: ShellQuotaSummary = quotaResult
    ? {
        active: quotaResult.subscription.active,
        planName: quotaResult.subscription.planName,
        used: quotaResult.used,
        limit: quotaResult.limit,
        remaining: quotaResult.remaining,
        codingUsed: quotaResult.codingUsed,
        codingLimit: quotaResult.codingLimit,
        codingRemaining: quotaResult.codingRemaining,
      }
    : FALLBACK_QUOTA;

  return (
    <AppShell
      userEmail={user.email ?? ''}
      userName={(user.user_metadata?.full_name as string) ?? ''}
      conversations={(conversationsResult.data ?? []) as Conversation[]}
      projects={(projectsResult.data ?? []) as Project[]}
      isAdmin={settingsResult.data?.role === 'admin'}
      quota={quota}
    >
      {children}
    </AppShell>
  );
}
