import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRpc } = vi.hoisted(() => ({ mockRpc: vi.fn() }));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ schema: () => ({ rpc: mockRpc }) }),
}));

import { POST } from './route';

const SECRET = 'test-signing-secret';
const URL = 'http://localhost:3000/api/webhooks/rollypay';

function paymentEvent(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    event_type: 'payment.paid',
    payment_id: 'pay_123',
    order_id: 'mlp_abc',
    status: 'paid',
    amount: '1600.00',
    currency: 'RUB',
    test: true,
    ...overrides,
  });
}

function signedRequest(
  body: string,
  overrides: { timestamp?: string; signature?: string } = {},
): NextRequest {
  const timestamp = overrides.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature =
    overrides.signature ??
    createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex');
  return new NextRequest(URL, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'x-timestamp': timestamp,
      'x-signature': signature,
    },
  });
}

beforeEach(() => {
  process.env.ROLLYPAY_SIGNING_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:56321';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  mockRpc.mockReset();
  mockRpc.mockResolvedValue({ data: true, error: null });
});

afterEach(() => {
  delete process.env.ROLLYPAY_SIGNING_SECRET;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

describe('RollyPay webhook', () => {
  it('rejects requests when the signing secret is not configured', async () => {
    delete process.env.ROLLYPAY_SIGNING_SECRET;
    const response = await POST(signedRequest(paymentEvent()));
    expect(response.status).toBe(503);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects an invalid signature', async () => {
    const body = paymentEvent();
    const signature = createHmac('sha256', 'wrong-secret').update(body).digest('hex');
    const response = await POST(signedRequest(body, { signature }));
    expect(response.status).toBe(401);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects a stale timestamp even with a valid signature', async () => {
    const body = paymentEvent();
    const timestamp = String(Math.floor(Date.now() / 1000) - 400);
    const signature = createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex');
    const response = await POST(signedRequest(body, { timestamp, signature }));
    expect(response.status).toBe(401);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects malformed headers', async () => {
    const response = await POST(signedRequest(paymentEvent(), { timestamp: 'not-a-number' }));
    expect(response.status).toBe(401);
  });

  it('rejects an invalid JSON body', async () => {
    const response = await POST(signedRequest('{broken'));
    expect(response.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('applies a Sandbox paid event through the idempotent database function', async () => {
    const response = await POST(signedRequest(paymentEvent()));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true, accepted: true });
    expect(mockRpc).toHaveBeenCalledWith('apply_rollypay_event', {
      p_order_id: 'mlp_abc',
      p_payment_id: 'pay_123',
      p_status: 'paid',
      p_amount: '1600.00',
      p_currency: 'RUB',
      p_test: true,
    });
  });

  it('passes the sandbox flag through and reports a rejected event', async () => {
    mockRpc.mockResolvedValue({ data: false, error: null });
    const response = await POST(signedRequest(paymentEvent({ test: true })));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true, accepted: false });
    expect(mockRpc).toHaveBeenCalledWith(
      'apply_rollypay_event',
      expect.objectContaining({ p_test: true }),
    );
  });

  it('acknowledges crypto underpayment without applying it', async () => {
    const response = await POST(
      signedRequest(paymentEvent({ event_type: 'payment.underpaid', status: 'processing' })),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true, ignored: true });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('acknowledges payout events that carry no payment status', async () => {
    const response = await POST(
      signedRequest(JSON.stringify({ event_type: 'payout.completed', payment_id: 'po_1' })),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true, ignored: true });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects an incomplete payment event', async () => {
    const response = await POST(signedRequest(paymentEvent({ order_id: undefined })));
    expect(response.status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 503 when the database call fails so RollyPay retries', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'db down' } });
    const response = await POST(signedRequest(paymentEvent()));
    expect(response.status).toBe(503);
  });

  it('returns 503 when the billing database is not configured', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const response = await POST(signedRequest(paymentEvent()));
    expect(response.status).toBe(503);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('rejects live payment callbacks', async () => {
    const response = await POST(signedRequest(paymentEvent({ test: false })));
    expect(response.status).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
