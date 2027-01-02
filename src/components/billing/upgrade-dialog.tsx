'use client';

import { ArrowUpRight, Check, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import Link from 'next/link';

import { startCheckout } from '@/app/(app)/billing/actions';
import { Dialog } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/misc';
import { PRICING_PLANS } from '@/lib/pricing';
import { cn } from '@/lib/utils';

export interface ShellQuotaSummary {
  active: boolean;
  planName: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  codingUsed: number;
  codingLimit: number | null;
  codingRemaining: number | null;
}

export function UpgradeDialog({
  open,
  reason,
  quota,
  onClose,
}: {
  open: boolean;
  reason?: string;
  quota: ShellQuotaSummary;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Upgrade your MindLarp plan"
      wide
      panelClassName="max-w-3xl"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-accent/25 bg-accent/[0.06] px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
              <Sparkles size={16.5} className="shrink-0 text-accent" />
              {reason || 'Free includes 20 requests/week (5 in Agent & Coding)'}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Remove the 5-run Agent & Coding cap, unlock 2× longer 8,192-token answers, 24-step
              Coding loops and up to 2,500 requests/week across all MindLarp services.
            </p>
          </div>
          {!quota.active && quota.limit !== null && (
            <span className="shrink-0 rounded-full border border-line bg-raised px-2.5 py-1 text-[0.6875rem] font-medium text-muted tabular-nums">
              This week: {quota.used}/{quota.limit}
            </span>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {PRICING_PLANS.map((plan) => (
            <div
              key={plan.id}
              className={cn(
                'surface-card relative flex flex-col justify-between rounded-2xl p-4 sm:p-5',
                plan.popular && 'border-accent/50 ring-1 ring-accent/25',
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold tracking-tight">{plan.name}</h3>
                  {plan.popular ? (
                    <Badge tone="accent">Most popular</Badge>
                  ) : (
                    <Badge tone="neutral">{plan.multiplier}</Badge>
                  )}
                </div>
                <p className="mt-2.5 text-3xl font-semibold tracking-tight tabular-nums">
                  {plan.usd}
                  <span className="text-xs font-normal text-muted"> / month</span>
                </p>
                <p className="mt-0.5 text-xs text-muted tabular-nums">{plan.rub} / month</p>
                <p className="mt-2 text-xs leading-snug text-muted">{plan.tagline}</p>

                <ul className="mt-3.5 flex flex-col gap-1.5 border-t border-line/70 pt-3 text-xs text-ink/90">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2">
                      <Check size={14.3} className="mt-0.5 shrink-0 text-accent" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <form action={startCheckout} className="mt-5">
                <input type="hidden" name="planId" value={plan.id} />
                <button
                  type="submit"
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[0.8125rem] font-medium transition-opacity hover:opacity-90',
                    plan.popular ? 'bg-action text-white' : 'bg-ink text-paper',
                  )}
                >
                  <Zap size={14.3} />
                  Get {plan.name}
                </button>
              </form>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck size={15.4} className="shrink-0 text-success" />
            Secure RollyPay checkout · Cancel anytime · Shared across MindLarp
          </span>
          <Link
            href="/billing"
            onClick={onClose}
            className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
          >
            Full plan comparison
            <ArrowUpRight size={14.3} />
          </Link>
        </div>
      </div>
    </Dialog>
  );
}
