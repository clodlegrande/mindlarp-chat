'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { cancelSubscription, resumeSubscription } from '@/app/(app)/billing/actions';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/misc';

export function SubscriptionControls({
  cancelAtPeriodEnd,
  periodEnd,
}: {
  cancelAtPeriodEnd: boolean;
  periodEnd: string | null;
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const endLabel = periodEnd ? new Date(periodEnd).toLocaleDateString() : null;

  async function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setPending(true);
    setError('');
    const result = await action();
    setPending(false);
    if (result.ok) {
      setConfirmOpen(false);
      router.refresh();
    } else {
      setError(result.error ?? 'Something went wrong.');
    }
  }

  return (
    <div className="mt-5 border-t border-line pt-4">
      {cancelAtPeriodEnd ? (
        <p className="text-sm text-muted">
          Subscription cancels{endLabel ? ` on ${endLabel}` : ' at the end of the period'}. You keep
          full access until then; afterwards the Free plan applies automatically.
        </p>
      ) : (
        <p className="text-sm text-muted">
          {endLabel ? `Current period ends ${endLabel}.` : 'Subscription is active.'}
        </p>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <div className="mt-3">
        {cancelAtPeriodEnd ? (
          <Button variant="ghost" disabled={pending} onClick={() => void run(resumeSubscription)}>
            {pending && <Spinner />} Keep subscription
          </Button>
        ) : (
          <Button variant="danger" disabled={pending} onClick={() => setConfirmOpen(true)}>
            Cancel subscription
          </Button>
        )}
      </div>

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Cancel subscription?">
        <p className="text-sm text-muted">
          Your plan stays active
          {endLabel ? ` until ${endLabel}` : ' until the end of the current period'}, then cancels
          automatically and the Free plan applies. No further charges are made; the already paid
          period is not refunded.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
            Keep plan
          </Button>
          <Button variant="danger" disabled={pending} onClick={() => void run(cancelSubscription)}>
            {pending && <Spinner />} Cancel at period end
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
