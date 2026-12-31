'use client';

import { useState } from 'react';

import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Spinner } from '@/components/ui/misc';

export function EmailForm({ currentEmail }: { currentEmail: string }) {
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit() {
    const normalized = email.trim().toLowerCase();
    if (!normalized || normalized === currentEmail) {
      setError('Enter a new email address.');
      return;
    }
    setPending(true);
    setError('');
    setMessage('');
    const supabase = createClient();
    const { error: updateError } = await supabase.auth.updateUser({ email: normalized });
    setPending(false);
    if (updateError) {
      console.error('[email-change] update failed:', updateError.message);
      setError('Could not change your email. Check the address and try again.');
    } else {
      setEmail('');
      setMessage(
        `Confirmation link sent to ${normalized}. The change takes effect after you click it.`,
      );
    }
  }

  return (
    <section className="mb-6 max-w-xl rounded-lg border border-line bg-raised p-5">
      <h2 className="text-sm font-semibold">Email address</h2>
      <p className="mt-1 mb-4 text-[0.8125rem] text-muted">
        Current: <span className="font-medium text-ink">{currentEmail}</span>. Changing it sends a
        confirmation link to the new address; your plan and chats stay intact.
      </p>
      <div className="flex flex-col gap-3">
        {error && <p className="text-xs text-danger">{error}</p>}
        {message && <p className="text-xs text-muted">{message}</p>}
        <Field label="New email" htmlFor="new-email">
          <Input
            id="new-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
          />
        </Field>
        <div>
          <Button onClick={() => void submit()} disabled={pending || !email.trim()}>
            {pending && <Spinner />} Change email
          </Button>
        </div>
      </div>
    </section>
  );
}
