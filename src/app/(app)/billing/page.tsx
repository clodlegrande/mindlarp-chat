import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { PaymentStatusButton } from '@/components/billing/payment-status';
import { RefundRequest } from '@/components/billing/refund-request';
import { SubscriptionControls } from '@/components/billing/subscription-controls';
import { Badge } from '@/components/ui/misc';
import { readPaymentStatus, type BillingRecord, type PaymentOrder } from '@/lib/account';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/contact';
import { loadSubscription } from '@/lib/subscription';
import { getOpenRefundRequestFor, getRefundQuote } from '@/lib/refunds';
import { createClient } from '@/lib/supabase/server';
import { startCheckout } from './actions';

export const metadata: Metadata = { title: 'Billing' };

// Mirrors mindlarp.com/pricing: USD headline, RUB equivalent underneath.
const PLANS = [
  { id: 'pro', name: 'Pro', usd: '$19', rub: '1,600 ₽', quota: '500 requests / day' },
  { id: 'plus', name: 'Plus', usd: '$79', rub: '6,600 ₽', quota: '2,500 requests / day' },
  { id: 'studio', name: 'Studio', usd: '$120', rub: '10,000 ₽', quota: '10,000 requests / day' },
] as const;

const CHECKOUT_NOTICES: Record<string, string> = {
  return:
    'Thanks — RollyPay is confirming your payment. The plan activates automatically, usually within a minute.',
  failed: 'The payment was not completed. You have not been charged; you can try again.',
  invalid: 'The selected checkout request could not be processed.',
  unavailable: 'Checkout is temporarily unavailable. Please try again later.',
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

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  // The (app) layout already redirects anonymous visitors; redirect here too
  // instead of throwing so parallel rendering does not log a spurious error.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');
  const [payment, subscription] = await Promise.all([
    readPaymentStatus(user).catch((): { order: PaymentOrder | null; billing: BillingRecord } => ({
      order: null,
      billing: {},
    })),
    loadSubscription(user),
  ]);
  const { checkout } = await searchParams;
  const { order } = payment;
  const [refundQuote, openRefund] = await Promise.all([
    getRefundQuote(user).catch(() => null),
    getOpenRefundRequestFor(user).catch(() => null),
  ]);
  const openOrder = order && !SETTLED_STATUSES.includes(order.status) ? order : null;
  const planName = PLANS.find((plan) => plan.id === openOrder?.plan_id)?.name ?? openOrder?.plan_id;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8">
        <p className="label mb-2">Account</p>
        <h1 className="mb-2 font-display text-4xl">Plan & billing</h1>
        <p className="mb-8 max-w-xl text-sm text-muted">
          Your subscription is shared across MindLarp services.
        </p>

        {checkout && CHECKOUT_NOTICES[checkout] && (
          <p role="status" className="mb-5 rounded-lg border border-line p-3 text-sm text-muted">
            {CHECKOUT_NOTICES[checkout]}
          </p>
        )}

        <section className="rounded-lg border border-line bg-raised p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="label mb-2">Current plan</p>
              <h2 className="font-display text-3xl">{subscription.planName}</h2>
              <p className="mt-2 text-sm text-muted">
                {subscription.active
                  ? 'Your subscription is active.'
                  : `You are currently using the free plan: ${subscription.dailyLimit ?? 50} requests per day, with ${subscription.codingWeeklyLimit ?? 50} coding/agent requests per week.`}
              </p>
            </div>
            <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">
              {subscription.active ? 'Active' : 'Free'}
            </span>
          </div>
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
          <Link
            href="/usage"
            className="mt-6 inline-flex rounded-md border border-line px-4 py-2 text-sm hover:bg-surface"
          >
            View usage
          </Link>
        </section>

        {openOrder && (
          <section className="mt-6 rounded-lg border border-line bg-raised p-5">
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
                  className="inline-flex rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper transition-opacity hover:opacity-85"
                >
                  Continue payment
                </a>
              )}
              <PaymentStatusButton />
            </div>
          </section>
        )}

        <section className="mt-8">
          <h2 className="mb-2 font-display text-2xl">Choose a plan</h2>
          <p className="mb-5 text-sm text-muted">
            Monthly access. Payment is confirmed by RollyPay before your plan changes.
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            {PLANS.map((plan) => (
              <div key={plan.id} className="rounded-lg border border-line bg-raised p-5">
                <h3 className="font-display text-xl">{plan.name}</h3>
                <p className="mt-2 text-2xl tabular-nums">
                  {plan.usd}
                  <span className="text-sm text-muted"> / month</span>
                </p>
                <p className="mt-1 text-xs text-muted tabular-nums">{plan.rub} / month</p>
                <p className="mt-2 text-sm text-muted">{plan.quota}</p>
                <form action={startCheckout} className="mt-5">
                  <input type="hidden" name="planId" value={plan.id} />
                  <button
                    type="submit"
                    className="w-full rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper"
                  >
                    Continue to payment
                  </button>
                </form>
              </div>
            ))}
          </div>
        </section>
        <p className="mt-5 text-xs text-muted">
          Checkout opens the secure RollyPay payment page. A paid plan is activated only after a
          verified payment callback. If a payment does not appear within a few minutes, use “Check
          payment” or contact{' '}
          <a href={SUPPORT_MAILTO} className="text-accent hover:underline">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </div>
    </div>
  );
}
