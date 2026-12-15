'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { requestRefund } from '@/app/(app)/billing/actions';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/field';
import { Spinner } from '@/components/ui/misc';

export function RefundRequest({
  quote,
  openRequestStatus,
  openRequestAmount,
}: {
  quote: { amountRub: number; daysUnused: number; daysTotal: number } | null;
  openRequestStatus: 'pending' | 'approved' | null;
  openRequestAmount: number | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  if (openRequestStatus === 'pending') {
    return (
      <p className="mt-3 text-xs text-muted">
        Refund request for {openRequestAmount?.toLocaleString('en-US')} ₽ is under review. Your plan
        stays active until an administrator approves it.
      </p>
    );
  }
  if (openRequestStatus === 'approved') {
    return (
      <p className="mt-3 text-xs text-muted">
        Refund of {openRequestAmount?.toLocaleString('en-US')} ₽ approved — the payment provider is
        processing the transfer. The plan is already canceled.
      </p>
    );
  }
  if (!quote) return null;

  async function submit() {
    setPending(true);
    setError('');
    const result = await requestRefund(reason);
    setPending(false);
    if (result.ok) {
      setOpen(false);
      setReason('');
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  return (
    <div className="mt-3">
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Request refund
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Request a pro-rata refund">
        <div className="flex flex-col gap-4">
          {error && <p className="text-xs text-danger">{error}</p>}
          <p className="text-sm text-muted">
            You get back the unused full days of the paid period:{' '}
            <span className="font-medium text-ink">
              {quote.daysUnused} of {quote.daysTotal} days →{' '}
              {quote.amountRub.toLocaleString('en-US')} ₽
            </span>
            . The plan stays active until an administrator approves the request; after approval the
            plan cancels immediately and the transfer is executed by the payment provider
            (RollyPay). Admin-granted plans are not refundable.
          </p>
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Reason (optional)"
            rows={3}
            maxLength={500}
            aria-label="Refund reason"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={() => void submit()}>
              {pending && <Spinner />} Request {quote.amountRub.toLocaleString('en-US')} ₽
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
