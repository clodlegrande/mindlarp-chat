import { describe, expect, it } from 'vitest';
import type { User } from '@supabase/supabase-js';

import { CHECKOUT_PLANS, hasVerifiedEmailIdentity } from './account';
import { PRICING_PLANS } from './pricing';

describe('CHECKOUT_PLANS', () => {
  it('matches public RUB storefront prices across Pro, Plus and Studio', () => {
    expect(CHECKOUT_PLANS).toEqual({
      pro: { name: 'Pro', amount: 1600 },
      plus: { name: 'Plus', amount: 6600 },
      studio: { name: 'Studio', amount: 10000 },
    });
    for (const plan of PRICING_PLANS) {
      const rubDigits = Number(plan.rub.replace(/[^\d]/g, ''));
      expect(CHECKOUT_PLANS[plan.id].amount).toBe(rubDigits);
    }
  });
});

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
