import type { Metadata } from 'next';
import Link from 'next/link';

import { requireUser } from '@/lib/auth';
import { loadSubscription } from '@/lib/subscription';
import { callMainSite } from '@/lib/main-site-bridge';
import { startCheckout } from './actions';

export const metadata: Metadata = { title: 'Billing' };

type BillingRecord = {
  status?: string;
  planId?: string;
  priceId?: string;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd?: boolean;
};

// Mirrors mindlarp.com/pricing: USD headline, RUB equivalent underneath.
const PLANS = [
  { id: 'pro', name: 'Pro', usd: '$19', rub: '1,600 ₽', quota: '500 requests / day' },
  { id: 'plus', name: 'Plus', usd: '$79', rub: '6,600 ₽', quota: '2,500 requests / day' },
  { id: 'studio', name: 'Studio', usd: '$199', rub: '16,600 ₽', quota: '10,000 requests / day' },
] as const;

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { user } = await requireUser();
  const [{ billing }, subscription] = await Promise.all([
    callMainSite<{ billing: BillingRecord }>({ action: 'billing' }).catch((): { billing: BillingRecord } => ({ billing: {} })),
    loadSubscription(user.email),
  ]);
  const { checkout } = await searchParams;
  const endDate = billing.currentPeriodEnd ? new Date(billing.currentPeriodEnd) : null;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8">
        <p className="label mb-2">Account</p>
        <h1 className="mb-2 font-display text-4xl">Plan & billing</h1>
        <p className="mb-8 max-w-xl text-sm text-muted">
          Your subscription is shared across MindLarp services.
        </p>

        {checkout && (
          <p role="status" className="mb-5 rounded-lg border border-line p-3 text-sm text-muted">
            {checkout === 'unavailable'
              ? 'Checkout is temporarily unavailable. Please try again later.'
              : 'The selected checkout request could not be processed.'}
          </p>
        )}

        <section className="rounded-lg border border-line bg-raised p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="label mb-2">Current plan</p>
              <h2 className="font-display text-3xl">{subscription.planName}</h2>
              <p className="mt-2 text-sm text-muted">
                {subscription.active ? 'Your subscription is active.' : 'You are currently using the free plan.'}
              </p>
            </div>
            <span className="rounded-full border border-line px-3 py-1 text-xs text-muted">
              {subscription.active ? 'Active' : 'Free'}
            </span>
          </div>
          {endDate && (
            <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
              Current period ends {endDate.toLocaleDateString()}.
            </p>
          )}
          {billing.cancelAtPeriodEnd && (
            <p className="mt-2 text-sm text-muted">Cancellation is scheduled at the end of the current period.</p>
          )}
          <Link href="/usage" className="mt-6 inline-flex rounded-md border border-line px-4 py-2 text-sm hover:bg-surface">
            View usage
          </Link>
        </section>

        <section className="mt-8">
          <h2 className="mb-2 font-display text-2xl">Choose a plan</h2>
          <p className="mb-5 text-sm text-muted">Monthly access. Payment is confirmed by RollyPay before your plan changes.</p>
          <div className="grid gap-4 md:grid-cols-3">
            {PLANS.map((plan) => (
              <div key={plan.id} className="rounded-lg border border-line bg-raised p-5">
                <h3 className="font-display text-xl">{plan.name}</h3>
                <p className="mt-2 text-2xl tabular-nums">{plan.usd}<span className="text-sm text-muted"> / month</span></p>
                <p className="mt-1 text-xs text-muted tabular-nums">{plan.rub} / month</p>
                <p className="mt-2 text-sm text-muted">{plan.quota}</p>
                <form action={startCheckout} className="mt-5">
                  <input type="hidden" name="planId" value={plan.id} />
                  <button type="submit" className="w-full rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper">
                    Continue to payment
                  </button>
                </form>
              </div>
            ))}
          </div>
        </section>
        <p className="mt-5 text-xs text-muted">
          Checkout opens the secure RollyPay payment page. A paid plan is activated only after a verified payment callback.
        </p>
      </div>
    </div>
  );
}
