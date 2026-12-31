'use client';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Spinner } from '@/components/ui/misc';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, validatePassword } from '@/lib/password-policy';
import { createClient } from '@/lib/supabase/client';

export function PasswordForm({
  currentEmail,
  hasPassword,
}: {
  currentEmail: string;
  hasPassword: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    setMessage('');
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    if (hasPassword && !currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (hasPassword && !currentEmail) {
      setError('Could not verify your current password. Please sign in again.');
      return;
    }

    setPending(true);
    try {
      if (hasPassword) {
        // Verify the current password in an isolated, non-persisted client so
        // the active session (including AAL2 for admins) is not replaced.
        const verifier = createSupabaseClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          {
            auth: {
              persistSession: false,
              autoRefreshToken: false,
              detectSessionInUrl: false,
            },
          },
        );
        const { error: verifyError } = await verifier.auth.signInWithPassword({
          email: currentEmail,
          password: currentPassword,
        });
        if (verifyError) {
          if (verifyError.status === 429) {
            setError('Too many attempts. Wait a minute and try again.');
          } else if (verifyError.status === 400 || verifyError.status === 401) {
            setError('Current password is incorrect.');
          } else {
            setError('Could not verify your current password. Please try again.');
          }
          return;
        }
        await verifier.auth.signOut({ scope: 'local' }).catch(() => undefined);
      }

      const { error: updateError } = await createClient().auth.updateUser({ password });
      if (updateError) {
        console.error('[password-change] update failed:', updateError.message);
        setError('Could not update your password. Please try again.');
        return;
      }

      setCurrentPassword('');
      setPassword('');
      setConfirmPassword('');
      setMessage(
        hasPassword
          ? 'Password updated. Use it the next time you sign in.'
          : 'Password set. You can now sign in with your email and password.',
      );
    } catch {
      setError('Could not update your password. Please try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mb-6 max-w-xl rounded-lg border border-line bg-raised p-5">
      <h2 className="text-sm font-semibold">Password</h2>
      <p className="mt-1 mb-4 text-[0.8125rem] text-muted">
        {hasPassword
          ? 'Change the password used to sign in with your email address.'
          : 'You signed in with a social provider. Set a password to also sign in with your email address.'}
      </p>
      <div className="flex flex-col gap-3">
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="text-xs text-muted">
            {message}
          </p>
        )}
        {hasPassword && (
          <Field label="Current password" htmlFor="current-password">
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              placeholder="Your current password"
            />
          </Field>
        )}
        <Field
          label={hasPassword ? 'New password' : 'Password'}
          htmlFor="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters, with letters, numbers and a symbol.`}
        >
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_LENGTH}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
          />
        </Field>
        <Field label="Confirm password" htmlFor="confirm-password">
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_LENGTH}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="Repeat your password"
          />
        </Field>
        <div>
          <Button onClick={() => void submit()} disabled={pending || !password || !confirmPassword}>
            {pending && <Spinner />} {hasPassword ? 'Change password' : 'Set password'}
          </Button>
        </div>
      </div>
    </section>
  );
}
