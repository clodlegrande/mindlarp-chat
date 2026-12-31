import { describe, expect, it } from 'vitest';
import type { User } from '@supabase/supabase-js';

import { hasVerifiedEmailIdentity } from './account';

function user(overrides: Record<string, unknown>): User {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'user@example.com',
    email_confirmed_at: '2026-01-01T00:00:00.000Z',
    app_metadata: { provider: 'email' },
    user_metadata: {},
    identities: [],
    ...overrides,
  } as unknown as User;
}

describe('hasVerifiedEmailIdentity', () => {
  it('accepts a confirmed email/password account', () => {
    expect(hasVerifiedEmailIdentity(user({}))).toBe(true);
  });

  it('rejects unconfirmed addresses', () => {
    expect(hasVerifiedEmailIdentity(user({ email_confirmed_at: null }))).toBe(false);
    expect(hasVerifiedEmailIdentity(user({ email: '' }))).toBe(false);
  });

  it('requires an explicit provider verification flag for OAuth', () => {
    const base = {
      app_metadata: { provider: 'github' },
      identities: [
        {
          provider: 'github',
          identity_data: { email: 'user@example.com' },
        },
      ],
    };
    expect(hasVerifiedEmailIdentity(user(base))).toBe(false);
    expect(
      hasVerifiedEmailIdentity(
        user({
          ...base,
          identities: [
            {
              provider: 'github',
              identity_data: { email: 'user@example.com', email_verified: true },
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('never trusts user-writable metadata as verification', () => {
    expect(
      hasVerifiedEmailIdentity(
        user({
          app_metadata: { provider: 'discord' },
          user_metadata: { email_verified: true },
          identities: [
            {
              provider: 'discord',
              identity_data: { email: 'user@example.com' },
            },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      hasVerifiedEmailIdentity(
        user({
          app_metadata: { provider: 'discord' },
          user_metadata: { email_verified: true },
          identities: [],
        }),
      ),
    ).toBe(false);
  });

  it('ignores a verified identity for a different email', () => {
    expect(
      hasVerifiedEmailIdentity(
        user({
          app_metadata: { provider: 'google' },
          identities: [
            {
              provider: 'google',
              identity_data: { email: 'other@example.com', email_verified: true },
            },
          ],
        }),
      ),
    ).toBe(false);
  });
});
