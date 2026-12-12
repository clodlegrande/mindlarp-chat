'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { refreshPaymentStatus } from '@/app/(app)/billing/actions';

const STATUS_LABELS: Record<string, string> = {
  paid: 'Payment confirmed — your plan is active.',
  created: 'Still waiting for the payment to be completed.',
  processing: 'The payment is being processed.',
  pending: 'Still waiting for the payment to be completed.',
  canceled: 'The payment was canceled.',
  expired: 'The payment link expired. Start a new checkout.',
  refunded: 'The payment was refunded.',
  chargeback: 'The payment was reversed.',
  creation_failed: 'The payment could not be created. Try again.',
  none: 'No payment order yet.',
};

export function PaymentStatusButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function check() {
    setMessage('');
    setError('');
    startTransition(async () => {
      const result = await refreshPaymentStatus();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(STATUS_LABELS[result.data] ?? `Status: ${result.data}`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={check}
        disabled={pending}
        className="w-fit cursor-pointer rounded-md border border-line px-4 py-2 text-sm hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? 'Checking…' : 'Check payment'}
      </button>
      {message && <p role="status" className="text-xs text-muted">{message}</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  );
}
