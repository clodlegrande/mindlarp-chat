import { Check, RefreshCw, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { PaymentStatusButton } from '@/components/billing/payment-status';
import { RefundRequest } from '@/components/billing/refund-request';
import { SubscriptionControls } from '@/components/billing/subscription-controls';
import { Badge } from '@/components/ui/misc';
import { readPaymentStatus, type BillingRecord, type PaymentOrder } from '@/lib/account';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/contact';
import { PLAN_COMPARISON, PRICING_PLANS } from '@/lib/pricing';
import { getOpenRefundRequestFor, getRefundQuote } from '@/lib/refunds';
import { getQuotaStatus } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { startCheckout } from './actions';

export const metadata: Metadata = { title: 'Billing' };

const CHECKOUT_NOTICES: Record<string, string> = {
  return:
    'Thanks — RollyPay is confirming your payment. The plan activates automatically, usually within a minute.',
  failed: 'The payment was not completed. You have not been charged; you can try again.',
  invalid: 'The selected checkout request could not be processed.',
  unavailable: 'Checkout is temporarily unavailable. Please try again later.',
  throttled:
    'Too many checkout attempts. Please wait about 10 minutes before trying again — your previous payment link is still valid.',
  'in-progress': 'A checkout is already being created. Please wait a moment and try again.',
};

const SETTLED_STATUSES = ['paid', 'refunded', 'chargeback'];

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'Awaiting payment',
  created: 'Awaiting payment',
  processing: 'Processing',
  paid: 'Paid',
  canceled: 'Canceled',
  expired: 'Expired',
  refunded: 'Refunded',
  chargeback: 'Reversed',
  creation_failed: 'Could not be created',
};

const VALUE_PILLS = [
  'Up to 125× higher weekly quota',
  'No 5-run Agent & Coding sub-cap',
  '2× longer 8,192-token replies',
  'One subscription across MindLarp',
];

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');
  const [payment, quota] = await Promise.all([
    readPaymentStatus(user).catch((): { order: PaymentOrder | null; billing: BillingRecord } => ({
      order: null,
      billing: {},
    })),
    getQuotaStatus(user),
  ]);
  const { subscription } = quota;
  const { checkout } = await searchParams;
  const { order } = payment;
  const [refundQuote, openRefund] = await Promise.all([
    getRefundQuote(user).catch(() => null),
    getOpenRefundRequestFor(user).catch(() => null),
  ]);
  const openOrder = order && !SETTLED_STATUSES.includes(order.status) ? order : null;
  const planName =
    PRICING_PLANS.find((plan) => plan.id === openOrder?.plan_id)?.name ?? openOrder?.plan_id;

  const dailyPct =
    quota.limit !== null ? Math.min((quota.used / (quota.limit || 1)) * 100, 100) : 0;
  const codingPct =
    quota.codingLimit !== null
      ? Math.min((quota.codingUsed / (quota.codingLimit || 1)) * 100, 100)
      : 0;

  return (
    <div className="workspace-ambient h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:py-10 md:px-6">
        <p className="label mb-2">Account & plans</p>
        <h1 className="mb-1.5 text-2xl font-semibold tracking-tight sm:text-3xl">
          {subscription.active ? 'Plan & billing' : 'Upgrade MindLarp'}
        </h1>
        <p className="mb-5 max-w-2xl text-sm text-muted sm:text-base">
          {subscription.active
            ? 'Your subscription is active across MindLarp Chat, API and connected services.'
            : 'Remove the 5-run Agent & Coding cap, double your output token limit and unlock 250–2,500 requests/week across every MindLarp service.'}
        </p>

        {!subscription.active && (
          <div className="mb-7 flex flex-wrap gap-2">
            {VALUE_PILLS.map((pill) => (
              <span
                key={pill}
                className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/[0.08] px-3 py-1 text-xs font-medium text-accent"
              >
                <Sparkles size={13.2} className="shrink-0" />
                {pill}
              </span>
            ))}
          </div>
        )}

        {checkout && CHECKOUT_NOTICES[checkout] && (
          <p role="status" className="surface-card mb-6 rounded-xl p-3.5 text-sm text-muted">
            {CHECKOUT_NOTICES[checkout]}
          </p>
        )}

        <section className="surface-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="label mb-1.5">Current plan</p>
              <div className="flex items-center gap-2.5">
                <h2 className="text-2xl font-semibold tracking-tight">{subscription.planName}</h2>
                <Badge tone={subscription.active ? 'success' : 'neutral'}>
                  {subscription.active ? 'Active' : 'Free tier'}
                </Badge>
              </div>
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted">
                {subscription.active
                  ? `Includes up to ${subscription.weeklyLimit?.toLocaleString('en-US') ?? 'unlimited'} requests per week, 8,192 output tokens and full Agent & Coding access.`
                  : `Limited to ${subscription.weeklyLimit ?? 20} requests/week (${subscription.codingWeeklyLimit ?? 5} in Agent & Coding) and 4,096 output tokens per reply.`}
              </p>
            </div>
            <Link
              href="/usage"
              className="inline-flex shrink-0 rounded-full border border-line px-4 py-2 text-xs font-medium transition-colors hover:bg-well sm:text-sm"
            >
              View usage
            </Link>
          </div>

          {!subscription.active && (
            <div className="mt-4 grid gap-3 border-t border-line/70 pt-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-muted">
                  <span>Weekly requests used</span>
                  <span className="font-medium text-ink tabular-nums">
                    {quota.used} / {quota.limit ?? 20}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${Math.max(dailyPct, quota.used > 0 ? 4 : 0)}%` }}
                  />
                </div>
              </div>
              {quota.codingLimit !== null && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs text-muted">
                    <span>Agent & Coding sub-cap</span>
                    <span className="font-medium text-ink tabular-nums">
                      {quota.codingUsed} / {quota.codingLimit}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
                    <div
                      className="h-full rounded-full bg-ink/70"
                      style={{ width: `${Math.max(codingPct, quota.codingUsed > 0 ? 4 : 0)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {subscription.active && (
            <SubscriptionControls
              cancelAtPeriodEnd={subscription.cancelAtPeriodEnd}
              periodEnd={subscription.currentPeriodEnd}
            />
          )}
          {subscription.active && (
            <RefundRequest
              quote={refundQuote}
              openRequestStatus={
                openRefund?.status === 'pending' || openRefund?.status === 'approved'
                  ? openRefund.status
                  : null
              }
              openRequestAmount={openRefund ? Number(openRefund.amount_rub) : null}
            />
          )}
        </section>

        {openOrder && (
          <section className="surface-card mt-6 rounded-2xl p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Latest payment</h2>
              <Badge
                tone={
                  openOrder.status === 'expired' || openOrder.status === 'creation_failed'
                    ? 'danger'
                    : 'neutral'
                }
              >
                {ORDER_STATUS_LABELS[openOrder.status] ?? openOrder.status}
              </Badge>
            </div>
            <p className="text-[0.8125rem] text-muted">
              {planName} ·{' '}
              <span className="tabular-nums">{openOrder.amount_rub.toLocaleString('en-US')} ₽</span>
              {openOrder.test_mode && ' · sandbox'}
              {' · '}order <span className="font-mono text-xs">{openOrder.order_id}</span>
            </p>
            {openOrder.expires_at && !openOrder.paid_at && (
              <p className="mt-1 text-xs text-muted">
                Pay link expires {new Date(openOrder.expires_at).toLocaleString()}.
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-start gap-3">
              {openOrder.pay_url && /^https:\/\//.test(openOrder.pay_url) && (
                <a
                  href={openOrder.pay_url}
                  className="inline-flex rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-paper transition-opacity hover:opacity-85"
                >
                  Continue payment
                </a>
              )}
              <PaymentStatusButton />
            </div>
          </section>
        )}

        <section className="mt-9">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">Choose your plan</h2>
              <p className="mt-1 text-sm text-muted">
                Monthly access with instant activation once RollyPay confirms payment.
              </p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {PRICING_PLANS.map((plan) => {
              const isCurrent = subscription.active && subscription.planId === plan.id;
              return (
                <div
                  key={plan.id}
                  className={cn(
                    'surface-card relative flex flex-col justify-between rounded-2xl p-5 sm:p-6',
                    plan.popular && 'border-accent/50 ring-1 ring-accent/25',
                  )}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-semibold tracking-tight">{plan.name}</h3>
                      {isCurrent ? (
                        <Badge tone="success">Current</Badge>
                      ) : plan.popular ? (
                        <Badge tone="accent">Most popular</Badge>
                      ) : (
                        <Badge tone="neutral">{plan.multiplier}</Badge>
                      )}
                    </div>
                    <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">
                      {plan.usd}
                      <span className="text-sm font-normal text-muted"> / month</span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted tabular-nums">{plan.rub} / month</p>
                    <p className="mt-2.5 text-xs leading-relaxed text-muted">{plan.tagline}</p>

                    <ul className="mt-4 flex flex-col gap-2 border-t border-line/70 pt-4 text-xs text-ink/90">
                      {plan.features.map((feature) => (
                        <li key={feature} className="flex items-start gap-2">
                          <Check size={15.4} className="mt-0.5 shrink-0 text-accent" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <form action={startCheckout} className="mt-6">
                    <input type="hidden" name="planId" value={plan.id} />
                    <button
                      type="submit"
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-medium transition-opacity hover:opacity-90',
                        plan.popular ? 'bg-accent text-white' : 'bg-ink text-paper',
                      )}
                    >
                      <Zap size={15.4} />
                      {isCurrent ? `Renew ${plan.name}` : `Upgrade to ${plan.name}`}
                    </button>
                  </form>
                </div>
              );
            })}
          </div>
        </section>

        <section className="mt-10">
          <h2 className="mb-1.5 text-lg font-semibold tracking-tight">Compare Free vs Paid</h2>
          <p className="mb-4 text-sm text-muted">
            Every paid tier unlocks full output length, deeper agent loops and removes the weekly
            coding cap.
          </p>
          <div className="surface-card overflow-x-auto rounded-2xl">
            <table className="w-full min-w-[33.75rem] text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="px-4 py-3 font-medium">Capability</th>
                  <th className="px-3 py-3 font-medium">Free</th>
                  <th className="px-3 py-3 font-medium text-ink">Pro</th>
                  <th className="px-3 py-3 font-semibold text-accent">Plus</th>
                  <th className="px-4 py-3 font-medium text-ink">Studio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {PLAN_COMPARISON.map((row) => (
                  <tr key={row.feature}>
                    <td className="px-4 py-3 font-medium text-ink">{row.feature}</td>
                    <td className="px-3 py-3 text-muted">{row.free}</td>
                    <td
                      className={cn(
                        'px-3 py-3',
                        row.highlight ? 'font-medium text-ink' : 'text-ink/85',
                      )}
                    >
                      {row.pro}
                    </td>
                    <td
                      className={cn(
                        'bg-accent/[0.04] px-3 py-3',
                        row.highlight ? 'font-semibold text-accent' : 'text-ink',
                      )}
                    >
                      {row.plus}
                    </td>
                    <td
                      className={cn(
                        'px-4 py-3',
                        row.highlight ? 'font-medium text-ink' : 'text-ink/85',
                      )}
                    >
                      {row.studio}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="surface-card flex items-start gap-2.5 rounded-2xl p-4">
            <Zap size={17.6} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <p className="text-xs font-semibold text-ink">Instant activation</p>
              <p className="mt-0.5 text-[0.71875rem] leading-relaxed text-muted">
                Limits update automatically as soon as RollyPay confirms your callback.
              </p>
            </div>
          </div>
          <div className="surface-card flex items-start gap-2.5 rounded-2xl p-4">
            <RefreshCw size={17.6} className="mt-0.5 shrink-0 text-accent" />
            <div>
              <p className="text-xs font-semibold text-ink">Cancel anytime</p>
              <p className="mt-0.5 text-[0.71875rem] leading-relaxed text-muted">
                One-click cancellation in Billing; your plan stays active through the paid period.
              </p>
            </div>
          </div>
          <div className="surface-card flex items-start gap-2.5 rounded-2xl p-4">
            <ShieldCheck size={17.6} className="mt-0.5 shrink-0 text-success" />
            <div>
              <p className="text-xs font-semibold text-ink">Built-in refund quotes</p>
              <p className="mt-0.5 text-[0.71875rem] leading-relaxed text-muted">
                Transparent pro-rata refund requests right from your billing dashboard.
              </p>
            </div>
          </div>
        </section>

        <p className="mt-6 text-xs leading-relaxed text-muted">
          Checkout opens the secure RollyPay payment page. A paid plan is activated only after a
          verified payment callback. If a payment does not appear within a few minutes, use “Check
          payment” or contact{' '}
          <a href={SUPPORT_MAILTO} className="font-medium text-ink hover:underline">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </div>
    </div>
  );
}
