'use client';

import { Suspense, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

function VerifyEmailForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const email = (searchParams.get('email') ?? '').trim().toLowerCase();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email || !/^\\d{6}$/.test(token)) {
      setError('Enter the six-digit code sent to your email address.');
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: verifyError } = await createClient().auth.verifyOtp({
        email,
        token,
        type: 'signup',
      });

      if (verifyError) {
        setError(verifyError.message);
      } else {
        router.replace('/');
        router.refresh();
      }
    } catch {
      setError('Verification failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!email || resending) return;
    setResending(true);
    setError('');
    setMessage('');
    try {
      const { error: resendError } = await createClient().auth.resend({
        type: 'signup',
        email,
      });
      if (resendError) setError(resendError.message);
      else setMessage('A new verification code has been sent. Check your inbox.');
    } catch {
      setError('Could not resend the code. Please try again shortly.');
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="font-display text-3xl">Check your email</h1>
        <p className="mt-1 text-sm text-muted">
          Enter the six-digit verification code sent to {email || 'your email address'}.
        </p>
      </div>
      {!email && (
        <p role="alert" className="rounded-md border border-danger/30 px-3 py-2 text-xs text-danger">
          Email address is missing. Return to sign up and try again.
        </p>
      )}
      <form onSubmit={verify} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">Verification code</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            value={token}
            onChange={(event) => setToken(event.target.value.replace(/\\D/g, '').slice(0, 6))}
            placeholder="000000"
            aria-label="Six-digit verification code"
            className="h-12 rounded-md border border-line bg-raised px-3 text-center text-xl tracking-[0.4em] outline-none transition focus:border-accent"
          />
        </label>
        {error && (
          <p role="alert" className="rounded-md border border-danger/30 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="rounded-md border border-line px-3 py-2 text-xs text-muted">
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !email || token.length !== 6}
          className="flex h-10 items-center justify-center rounded-md bg-ink text-sm font-medium text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Verifying…' : 'Verify email'}
        </button>
      </form>
      <button
        type="button"
        onClick={resend}
        disabled={resending || !email}
        className="text-sm text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50"
      >
        {resending ? 'Sending…' : 'Resend code'}
      </button>
      <p className="text-center text-sm text-muted">
        Wrong email?{' '}
        <Link href="/sign-up" className="text-accent hover:underline">
          Go back to sign up
        </Link>
      </p>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyEmailForm />
    </Suspense>
  );
}
