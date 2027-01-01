import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';

const { mockRpc, mockFrom } = vi.hoisted(() => ({ mockRpc: vi.fn(), mockFrom: vi.fn() }));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    schema: () => ({ from: mockFrom, rpc: mockRpc }),
    from: mockFrom,
  }),
}));

import { AccountError, createCheckout, readPaymentStatus, type PaymentOrder } from './account';

const LINKS = { data: [{ site_user_id: 'acct-1', email: 'user@example.com' }], error: null };
const CANONICAL = {
  data: [{ id: 'acct-1', email: 'user@example.com', billing: null }],
  error: null,
};
const UPDATE_OK = { data: null, error: null };

let ordersResult: { data: PaymentOrder[]; error: unknown };
let orderUpdates: Record<string, unknown>[];
let finalUpdateError: string | null;
let releaseUpdateThrows: boolean;

function chainable(settle: () => Promise<{ data: unknown; error: unknown }>) {
  const q: Record<string, unknown> = {};
  for (const op of ['select', 'insert', 'eq', 'neq', 'order', 'is', 'not', 'gte', 'lte', 'in']) {
    q[op] = () => q;
  }
  q.limit = settle;
  q.single = settle;
  q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    settle().then(resolve, reject);
  return q;
}

function ordersQuery() {
  let mode: 'select' | 'update' = 'select';
  let updateFailed = false;
  let releaseThrows = false;
  const q = chainable(() => {
    if (mode === 'update' && releaseThrows) return Promise.reject(new Error('boom'));
    return Promise.resolve(
      mode === 'select'
        ? ordersResult
        : updateFailed
          ? { data: null, error: { message: finalUpdateError } }
          : UPDATE_OK,
    );
  });
  q.select = () => {
    mode = 'select';
    return q;
  };
  q.update = (payload: Record<string, unknown>) => {
    mode = 'update';
    orderUpdates.push(payload);
    updateFailed = finalUpdateError !== null && payload.provider_payment_id !== undefined;
    releaseThrows = releaseUpdateThrows && payload.status === 'creation_failed';
    return q;
  };
  return q;
}

function user(): User {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'user@example.com',
    email_confirmed_at: '2026-01-01T00:00:00.000Z',
    app_metadata: { provider: 'email' },
    user_metadata: {},
    identities: [],
  } as unknown as User;
}

function order(overrides: Partial<PaymentOrder> = {}): PaymentOrder {
  return {
    order_id: 'mlp_x',
    plan_id: 'pro',
    status: 'pending',
    provider_payment_id: 'pay_1',
    pay_url: 'https://rollypay.io/pay/x',
    amount_rub: 1600,
    currency: 'RUB',
    test_mode: false,
    expires_at: null,
    paid_at: null,
    created_at: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function rollyPayResponse() {
  return {
    ok: true,
    json: async () => ({
      payment_id: 'pay_1',
      pay_url: 'https://rollypay.io/pay/1',
      expires_at: '2027-01-02T00:00:00.000Z',
    }),
  } as unknown as Response;
}

beforeEach(() => {
  process.env.ROLLYPAY_API_KEY = 'test-api-key';
  delete process.env.ROLLYPAY_TEST_MODE;
  delete process.env.VERCEL_ENV;
  delete process.env.NEXT_PUBLIC_SITE_URL;
  ordersResult = { data: [], error: null };
  orderUpdates = [];
  finalUpdateError = null;
  releaseUpdateThrows = false;
  mockRpc.mockReset();
  mockFrom.mockReset().mockImplementation((table: string) => {
    if (table === 'sso_identity_links') return chainable(() => Promise.resolve(LINKS));
    if (table === 'users') return chainable(() => Promise.resolve(CANONICAL));
    if (table === 'payment_orders') return ordersQuery();
    throw new Error(`unexpected table ${table}`);
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(rollyPayResponse()));
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ROLLYPAY_API_KEY;
});

describe('createCheckout idempotency', () => {
  it('double click creates one order and reuses its pay_url', async () => {
    mockRpc
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-1', order_id: 'mlp_a' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { reuse: true, order_id: 'mlp_a', pay_url: 'https://rollypay.io/pay/1' },
        error: null,
      });

    const first = await createCheckout(user(), 'pro');
    const second = await createCheckout(user(), 'pro');

    expect(first).toEqual({ payUrl: 'https://rollypay.io/pay/1', orderId: 'mlp_a' });
    expect(second).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenNthCalledWith(1, 'begin_checkout', {
      p_user_id: 'acct-1',
      p_plan_id: 'pro',
      p_amount: 1600,
      p_test_mode: false,
      p_order_id: expect.stringMatching(/^mlp_/),
    });
  });

  it('rejects a concurrent in-flight creation without a second RollyPay call', async () => {
    mockRpc.mockResolvedValue({ data: { in_progress: true, order_id: 'mlp_a' }, error: null });
    await expect(createCheckout(user(), 'pro')).rejects.toMatchObject({ status: 409 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throttles beyond 5 creations per 10 minutes with a human-readable error', async () => {
    mockRpc.mockResolvedValue({ data: { throttled: true }, error: null });
    const error = await createCheckout(user(), 'pro').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountError);
    expect((error as AccountError).status).toBe(429);
    expect((error as AccountError).message).toMatch(/10 minutes/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not reuse an expired pending order (RPC decided to create a new one)', async () => {
    mockRpc.mockResolvedValue({
      data: { reuse: false, id: 'row-2', order_id: 'mlp_b' },
      error: null,
    });
    const result = await createCheckout(user(), 'pro');
    expect(result.orderId).toBe('mlp_b');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('marks the order creation_failed when RollyPay is unreachable', async () => {
    mockRpc.mockResolvedValue({
      data: { reuse: false, id: 'row-1', order_id: 'mlp_a' },
      error: null,
    });
    vi.mocked(fetch).mockRejectedValue(new Error('network down'));
    await expect(createCheckout(user(), 'pro')).rejects.toMatchObject({ status: 502 });
    expect(orderUpdates).toContainEqual(expect.objectContaining({ status: 'creation_failed' }));
  });

  it('fails closed when the merchant API key is not configured', async () => {
    delete process.env.ROLLYPAY_API_KEY;
    await expect(createCheckout(user(), 'pro')).rejects.toMatchObject({ status: 503 });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('marks the order creation_failed on an invalid pay_url and allows a retry', async () => {
    mockRpc
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-1', order_id: 'mlp_a' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-2', order_id: 'mlp_b' },
        error: null,
      });
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ payment_id: 'pay_1', pay_url: 'not-a-url' }),
      } as unknown as Response)
      .mockResolvedValueOnce(rollyPayResponse());

    const error = await createCheckout(user(), 'pro').catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 502 });
    expect((error as AccountError).message).toMatch(/invalid payment link/);
    expect(orderUpdates).toContainEqual(expect.objectContaining({ status: 'creation_failed' }));

    // The released order must not trigger the in-flight guard on retry.
    const retry = await createCheckout(user(), 'pro');
    expect(retry.orderId).toBe('mlp_b');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('marks the order creation_failed on an insecure pay_url and allows a retry', async () => {
    mockRpc
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-1', order_id: 'mlp_a' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-2', order_id: 'mlp_b' },
        error: null,
      });
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ payment_id: 'pay_1', pay_url: 'http://evil.example/pay' }),
      } as unknown as Response)
      .mockResolvedValueOnce(rollyPayResponse());

    const error = await createCheckout(user(), 'pro').catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 502 });
    expect((error as AccountError).message).toMatch(/insecure payment link/);
    expect(orderUpdates).toContainEqual(expect.objectContaining({ status: 'creation_failed' }));

    const retry = await createCheckout(user(), 'pro');
    expect(retry.orderId).toBe('mlp_b');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('attempts to release the order when the final save fails', async () => {
    finalUpdateError = 'save failed';
    mockRpc.mockResolvedValue({
      data: { reuse: false, id: 'row-1', order_id: 'mlp_a' },
      error: null,
    });

    await expect(createCheckout(user(), 'pro')).rejects.toMatchObject({ status: 503 });
    expect(orderUpdates).toContainEqual(expect.objectContaining({ provider_payment_id: 'pay_1' }));
    expect(orderUpdates).toContainEqual(expect.objectContaining({ status: 'creation_failed' }));
  });

  it('keeps the original 502 when releasing the order itself throws', async () => {
    releaseUpdateThrows = true;
    mockRpc
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-1', order_id: 'mlp_a' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { reuse: false, id: 'row-2', order_id: 'mlp_b' },
        error: null,
      });
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ payment_id: 'pay_1', pay_url: 'not-a-url' }),
      } as unknown as Response)
      .mockResolvedValueOnce(rollyPayResponse());

    const error = await createCheckout(user(), 'pro').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountError);
    expect((error as AccountError).status).toBe(502);
    expect((error as AccountError).message).toBe('RollyPay returned an invalid payment link.');

    // The failed release must not block the retry either.
    const retry = await createCheckout(user(), 'pro');
    expect(retry.orderId).toBe('mlp_b');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('readPaymentStatus', () => {
  it('prefers a paid order over a newer pending one', async () => {
    const paid = order({
      order_id: 'mlp_paid',
      status: 'paid',
      paid_at: '2027-01-01T00:05:00.000Z',
      created_at: '2027-01-01T00:00:00.000Z',
    });
    const pending = order({ order_id: 'mlp_pending', created_at: '2027-01-01T00:10:00.000Z' });
    ordersResult = { data: [pending, paid], error: null };

    const { order: shown } = await readPaymentStatus(user());
    expect(shown?.order_id).toBe('mlp_paid');
  });

  it('falls back to the newest order when none is paid', async () => {
    const newer = order({ order_id: 'mlp_new', created_at: '2027-01-01T00:10:00.000Z' });
    const older = order({
      order_id: 'mlp_old',
      status: 'expired',
      created_at: '2027-01-01T00:00:00.000Z',
    });
    ordersResult = { data: [newer, older], error: null };

    const { order: shown } = await readPaymentStatus(user());
    expect(shown?.order_id).toBe('mlp_new');
  });

  it('lazily expires stale pending orders on read', async () => {
    ordersResult = { data: [], error: null };
    await readPaymentStatus(user());
    expect(orderUpdates[0]).toMatchObject({ status: 'expired' });
  });

  it('returns a null order for a user without payments', async () => {
    const { order: shown, billing } = await readPaymentStatus(user());
    expect(shown).toBeNull();
    expect(billing).toEqual({});
  });
});
