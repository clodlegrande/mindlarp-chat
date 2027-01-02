import { QuotaMeters } from '@/components/billing/quota-meters';
import { BarChart3, Sparkles, SquarePen } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Badge, EmptyState } from '@/components/ui/misc';
import { UsageChart } from '@/components/usage/usage-chart';
import { getQuotaStatus } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import type { UsageEvent } from '@/lib/types';
import { dailySeries, summarizeUsage, usageByModel } from '@/lib/usage';
import { formatCompact, formatNumber } from '@/lib/utils';

export const metadata: Metadata = { title: 'Usage' };

export default async function UsagePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const { data: chatUsage } = await supabase
    .schema('chat')
    .from('usage_events')
    .select('*')
    .eq('user_id', user.id)
    .neq('status', 'error')
    .order('created_at', { ascending: false })
    .limit(2000);
  const rows = (chatUsage ?? []) as UsageEvent[];
  const totals = summarizeUsage(rows);
  const series = dailySeries(rows);
  const models = usageByModel(rows);
  const quota = await getQuotaStatus(user);

  const cards = [
    { label: 'Requests', value: formatNumber(totals.requests) },
    { label: 'Tokens', value: formatCompact(totals.totalTokens) },
    { label: 'Models used', value: String(totals.modelsUsed) },
    {
      label: 'Avg latency',
      value: totals.avgLatencyMs > 0 ? `${(totals.avgLatencyMs / 1000).toFixed(1)}s` : '—',
    },
  ];

  return (
    <div className="workspace-ambient h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-10 md:px-6">
        <header className="mb-8">
          <p className="label mb-2">Statistics</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Usage</h1>
          <p className="mt-1.5 max-w-lg text-sm text-muted sm:text-base">
            Activity from your latest 2,000 chat requests. Failed requests are excluded.
          </p>
        </header>

        <section className="surface-card mb-6 rounded-2xl p-5 sm:p-6">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Subscription</h2>
            <div className="flex items-center gap-2">
              <Badge tone={quota.subscription.active ? 'accent' : 'neutral'}>
                {quota.subscription.planName}
                {quota.subscription.active ? ' · active' : ' · free'}
              </Badge>
              {!quota.subscription.active && (
                <Link
                  href="/billing"
                  className="inline-flex items-center gap-1 rounded-sm bg-action px-3 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90"
                >
                  <Sparkles size={12.1} />
                  Upgrade
                </Link>
              )}
            </div>
          </div>
          <QuotaMeters meters={quota.meters} />
          <p className="mt-4 text-xs text-muted">
            Each 5-hour window allows 10% of your weekly token budget. Input and output count
            equally. Usage becomes available again 5 hours after each request.
          </p>
        </section>

        {rows.length === 0 ? (
          <EmptyState
            icon={<BarChart3 size={24.2} />}
            title="No usage yet"
            description="Send your first message and daily token statistics will appear here."
            action={
              <Link
                href="/"
                className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-paper transition-opacity hover:opacity-90"
              >
                <SquarePen size={15.4} />
                Start a chat
              </Link>
            }
          />
        ) : (
          <>
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {cards.map((card) => (
                <div key={card.label} className="surface-card rounded-2xl p-5">
                  <p className="label mb-2">{card.label}</p>
                  <p className="text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
                    {card.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="mb-6">
              <UsageChart points={series} />
            </div>

            <section>
              <h2 className="label mb-3">By model</h2>
              <div className="surface-card overflow-x-auto rounded-2xl">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th className="px-4 py-2.5 font-medium">Model</th>
                      <th className="px-4 py-2.5 font-medium">Provider</th>
                      <th className="px-4 py-2.5 text-right font-medium">Requests</th>
                      <th className="px-4 py-2.5 text-right font-medium">Tokens</th>
                      <th className="w-32 px-4 py-2.5 font-medium">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((entry) => {
                      const share =
                        totals.totalTokens > 0 ? entry.totalTokens / totals.totalTokens : 0;
                      return (
                        <tr
                          key={`${entry.provider}:${entry.model}`}
                          className="border-b border-line last:border-0"
                        >
                          <td className="px-4 py-2.5 font-mono text-xs">{entry.model}</td>
                          <td className="px-4 py-2.5 text-muted">{entry.provider}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums">
                            {formatNumber(entry.requests)}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">
                            {formatCompact(entry.totalTokens)}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="h-1.5 w-full rounded-full bg-ink/10">
                              <div
                                className="h-1.5 rounded-full bg-accent"
                                style={{ width: `${Math.max(share * 100, 2)}%` }}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
