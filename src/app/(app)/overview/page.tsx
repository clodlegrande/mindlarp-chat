import { QuotaMeters } from '@/components/billing/quota-meters';
import {
  ArrowUpRight,
  BarChart3,
  CreditCard,
  FolderKanban,
  Settings,
  Sparkles,
  SquarePen,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Badge } from '@/components/ui/misc';
import { getQuotaStatus } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Workspace overview' };

const shortcuts = [
  {
    href: '/usage',
    title: 'Usage & analytics',
    description: 'Review requests, tokens and model activity.',
    icon: BarChart3,
  },
  {
    href: '/billing',
    title: 'Plan & billing',
    description: 'View your subscription and payment status.',
    icon: CreditCard,
  },
  {
    href: '/projects',
    title: 'Projects',
    description: 'Group chats around a goal with shared knowledge.',
    icon: FolderKanban,
  },
  {
    href: '/settings',
    title: 'Account settings',
    description: 'Manage your profile and chat preferences.',
    icon: Settings,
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
    <div className="workspace-ambient h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-10 md:px-6">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="label mb-2">MindLarp workspace</p>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Overview</h1>
            <p className="mt-1.5 text-sm text-muted sm:text-base">
              Your account and subscription in one place.
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-paper transition-opacity hover:opacity-90"
          >
            <SquarePen size={16.5} />
            Open chat
          </Link>
        </header>

        <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="surface-card flex flex-col justify-between rounded-2xl p-5 sm:p-6">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="label">Current plan</p>
                <Badge tone={quota.subscription.active ? 'success' : 'neutral'}>
                  {quota.subscription.active ? 'Active' : 'Free tier'}
                </Badge>
              </div>
              <p className="text-3xl font-semibold tracking-tight">{quota.subscription.planName}</p>
              <p className="mt-1.5 text-xs text-muted">
                {quota.subscription.active
                  ? 'Shared across all MindLarp services.'
                  : 'Upgrade for larger weekly and 5-hour budgets.'}
              </p>
            </div>
            <Link
              href="/billing"
              className="mt-5 inline-flex w-fit items-center gap-1 text-xs font-medium text-accent hover:underline"
            >
              {quota.subscription.active ? 'Manage subscription' : 'View plans'}
              <ArrowUpRight size={14.3} />
            </Link>
          </div>

          <div className="surface-card flex flex-col justify-between rounded-2xl p-5 sm:p-6">
            <p className="label mb-4">Token usage</p>
            <QuotaMeters meters={quota.meters} />
          </div>
        </section>

        {!quota.subscription.active && (
          <section className="surface-card mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border-accent/35 bg-accent/[0.05] p-5">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                <Sparkles size={16.5} className="shrink-0 text-accent" />
                Unlock Pro, Plus or Studio — from $19 / month
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted sm:text-[0.8125rem]">
                Get more tokens, longer answers and full access to your budget in Agent and Coding.
              </p>
            </div>
            <Link
              href="/billing"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-sm bg-action px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 sm:text-[0.8125rem]"
            >
              Compare plans
              <ArrowUpRight size={15.4} />
            </Link>
          </section>
        )}

        <div className="grid gap-3.5 sm:grid-cols-2">
          {shortcuts.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="surface-card group flex items-start gap-3.5 rounded-2xl p-5 transition-colors hover:bg-well/60"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line/80 bg-well text-muted transition-colors group-hover:border-accent/30 group-hover:bg-accent/10 group-hover:text-accent">
                <item.icon size={19.8} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink">{item.title}</h2>
                  <ArrowUpRight
                    size={16.5}
                    className="shrink-0 text-muted/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink"
                  />
                </div>
                <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted">
                  {item.description}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
