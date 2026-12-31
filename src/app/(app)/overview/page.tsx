import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getQuotaStatus } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import { formatNumber } from '@/lib/utils';

export const metadata: Metadata = { title: 'Workspace overview' };

const shortcuts = [
  {
    href: '/usage',
    title: 'Usage & analytics',
    description: 'Review requests, tokens and model activity.',
  },
  {
    href: '/billing',
    title: 'Plan & billing',
    description: 'View your subscription and payment status.',
  },
  {
    href: '/projects',
    title: 'Projects',
    description: 'Group chats around a goal with shared knowledge.',
  },
  {
    href: '/settings',
    title: 'Account settings',
    description: 'Manage your profile and chat preferences.',
  },
];

export default async function OverviewPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');
  const quota = await getQuotaStatus(user);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8">
        <p className="label mb-2">MindLarp workspace</p>
        <h1 className="font-display text-4xl">Overview</h1>
        <p className="mt-2 mb-8 text-sm text-muted">Your account and subscription in one place.</p>
        <section className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-line bg-raised p-4">
            <p className="label mb-2">Current plan</p>
            <p className="font-display text-2xl">{quota.subscription.planName}</p>
            <p className="mt-1 text-xs text-muted">
              {quota.subscription.active ? 'Active subscription' : 'Free plan'}
            </p>
          </div>
          <div className="rounded-lg border border-line bg-raised p-4">
            <p className="label mb-2">Requests today</p>
            <p className="font-display text-2xl tabular-nums">
              {formatNumber(quota.used)}
              {quota.limit !== null ? ` / ${formatNumber(quota.limit)}` : ''}
            </p>
            <p className="mt-1 text-xs text-muted">
              {quota.limit !== null
                ? `${formatNumber(quota.remaining ?? 0)} remaining`
                : 'No daily limit'}
              {quota.codingLimit !== null
                ? ` · coding/agent ${quota.codingUsed}/${quota.codingLimit} per week`
                : ''}
            </p>
          </div>
        </section>
        <div className="grid gap-3 sm:grid-cols-2">
          {shortcuts.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-lg border border-line bg-raised p-5 transition-colors hover:border-accent/50"
            >
              <h2 className="text-sm font-semibold">{item.title}</h2>
              <p className="mt-1 text-sm text-muted">{item.description}</p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
