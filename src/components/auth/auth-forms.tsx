'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import { createClient } from '@/lib/supabase/client';
import { OAuthButtons } from '@/components/auth/oauth-buttons';
import { MIN_PASSWORD_LENGTH, validatePassword } from '@/lib/password-policy';
import { safeRelativePath } from '@/lib/utils';

function callbackUrl(next: string) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  return `${window.location.origin}${basePath}/auth/callback?next=${encodeURIComponent(next)}`;
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  oauth: 'The OAuth sign-in failed. Please try again.',
  auth: 'The confirmation or recovery link is invalid or expired. Request a new email and try again.',
  deleted: 'Your account and all chat data were permanently deleted.',
};

function AuthError() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error') ?? '';
  // Never render arbitrary query-string text here: attackers used the
  // ?error=oauth&message=... banner for phishing.
  const message = AUTH_ERROR_MESSAGES[error] ?? '';

  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-xl border border-danger/30 px-3.5 py-2.5 text-xs text-danger"
    >
      {message}
    </p>
  );
}

function PasswordForm({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const isSignUp = mode === 'sign-up';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');

    try {
      const supabase = createClient();
      const normalizedEmail = email.trim().toLowerCase();

      if (isSignUp) {
        const passwordError = validatePassword(password);
        if (passwordError) {
          setError(passwordError);
          return;
        }
        const { data, error: authError } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: { emailRedirectTo: callbackUrl('/') },
        });

        if (authError) {
          setError('Could not create your account. Check the details and try again.');
        } else if (data.session) {
          router.replace('/');
          router.refresh();
        } else {
          setMessage('Check your email and follow the confirmation link to activate your account.');
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });

        if (authError) {
          setError('Sign-in failed. Check your email and password and try again.');
        } else {
          router.replace(safeRelativePath(searchParams.get('next'), window.location.origin));
          router.refresh();
        }
      }
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">Email</span>
        <input
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          className="h-12 rounded-xl border border-line bg-raised px-4 outline-none transition-[border-color,box-shadow] focus:border-muted/60 focus:ring-2 focus:ring-ink/10"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">Password</span>
        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            minLength={isSignUp ? MIN_PASSWORD_LENGTH : undefined}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={
              isSignUp
                ? `At least ${MIN_PASSWORD_LENGTH} characters, with letters, numbers and a symbol`
                : 'Your password'
            }
            className="h-12 w-full rounded-xl border border-line bg-raised px-4 pr-10 outline-none transition-[border-color,box-shadow] focus:border-muted/60 focus:ring-2 focus:ring-ink/10"
          />
          <button
            type="button"
            onClick={() => setShowPassword((visible) => !visible)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword}
            className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-sm p-1 text-muted transition-colors hover:text-ink"
          >
            {showPassword ? <EyeOff size={17.6} /> : <Eye size={17.6} />}
          </button>
        </div>
      </label>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-danger/30 px-3.5 py-2.5 text-xs text-danger"
        >
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-xl border border-line px-3.5 py-2.5 text-xs text-muted">
          {message}
        </p>
      )}
      {!isSignUp && (
        <div className="-mt-1 text-right text-xs">
          <Link href="/forgot-password" className="font-medium text-ink hover:underline">
            Forgot password?
          </Link>
        </div>
      )}
      <button
        type="submit"
        disabled={busy}
        className="mt-1 flex h-12 items-center justify-center rounded-full bg-ink text-[0.9375rem] font-medium text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
      </button>
    </form>
  );
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');

    try {
      const supabase = createClient();
      const { error: authError } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        { redirectTo: callbackUrl('/reset-password') },
      );

      if (authError) {
        setError('Could not send the reset email. Please try again.');
      } else {
        setMessage(
          'If an account exists for this email, a password reset link has been sent. Check your inbox and spam folder.',
        );
      }
    } catch {
      setError('Could not send the email. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Reset password</h1>
        <p className="mt-1 text-sm text-muted">
          Enter the email address linked to your MindLarp account.
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">Email</span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            className="h-12 rounded-xl border border-line bg-raised px-4 outline-none transition-[border-color,box-shadow] focus:border-muted/60 focus:ring-2 focus:ring-ink/10"
          />
        </label>
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-danger/30 px-3.5 py-2.5 text-xs text-danger"
          >
            {error}
          </p>
        )}
        {message && (
          <p
            role="status"
            className="rounded-xl border border-line px-3.5 py-2.5 text-xs text-muted"
          >
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="flex h-12 items-center justify-center rounded-full bg-ink text-[0.9375rem] font-medium text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <p className="text-center text-sm text-muted">
        Remembered your password?{' '}
        <Link href="/sign-in" className="font-medium text-ink hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

export function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    createClient()
      .auth.getSession()
      .then(({ data }) => {
        if (active) setReady(Boolean(data.session));
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');

    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await createClient().auth.updateUser({ password });
      if (authError) {
        setError('Could not update the password. Request a new reset link and try again.');
      } else {
        setMessage('Your password has been updated. Redirecting…');
        router.replace('/');
        router.refresh();
      }
    } catch {
      setError('Could not update the password. Request a new reset link and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="mt-1 text-sm text-muted">Create a new password for your MindLarp account.</p>
      </div>
      {ready === false ? (
        <div className="flex flex-col gap-4">
          <p
            role="alert"
            className="rounded-xl border border-danger/30 px-3.5 py-2.5 text-xs text-danger"
          >
            This reset link is invalid or expired. Request a new one to continue.
          </p>
          <Link
            href="/forgot-password"
            className="text-center text-sm font-medium text-ink hover:underline"
          >
            Request another link
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">New password</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={`At least ${MIN_PASSWORD_LENGTH} characters, with letters, numbers and a symbol`}
              className="h-12 rounded-xl border border-line bg-raised px-4 outline-none transition-[border-color,box-shadow] focus:border-muted/60 focus:ring-2 focus:ring-ink/10"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted">Confirm new password</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Repeat your password"
              className="h-12 rounded-xl border border-line bg-raised px-4 outline-none transition-[border-color,box-shadow] focus:border-muted/60 focus:ring-2 focus:ring-ink/10"
            />
          </label>
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-danger/30 px-3.5 py-2.5 text-xs text-danger"
            >
              {error}
            </p>
          )}
          {message && (
            <p
              role="status"
              className="rounded-xl border border-line px-3.5 py-2.5 text-xs text-muted"
            >
              {message}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || ready !== true}
            className="flex h-12 items-center justify-center rounded-full bg-ink text-[0.9375rem] font-medium text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save new password'}
          </button>
        </form>
      )}
    </div>
  );
}

export function SignInForm() {
  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-muted">Sign in to your MindLarp account.</p>
      </div>
      <AuthError />
      <PasswordForm mode="sign-in" />
      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" />
        or continue with
        <span className="h-px flex-1 bg-line" />
      </div>
      <OAuthButtons />
      <p className="text-center text-sm text-muted">
        New here?{' '}
        <Link href="/sign-up" className="font-medium text-ink hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}

export function SignUpForm() {
  return (
    <div className="flex flex-col gap-5">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Create account</h1>
        <p className="mt-1 text-sm text-muted">
          Use your email and a password, or continue with a provider.
        </p>
      </div>
      <AuthError />
      <PasswordForm mode="sign-up" />
      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" />
        or sign up with
        <span className="h-px flex-1 bg-line" />
      </div>
      <OAuthButtons />
      <p className="text-center text-sm text-muted">
        Already registered?{' '}
        <Link href="/sign-in" className="font-medium text-ink hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
