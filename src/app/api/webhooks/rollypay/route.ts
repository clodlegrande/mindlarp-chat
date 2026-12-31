import { createHmac, timingSafeEqual } from 'node:crypto';

import { NextResponse, type NextRequest } from 'next/server';

import { PayloadTooLargeError, readTextBody } from '@/lib/http';
import { MAX_WEBHOOK_BODY_BYTES } from '@/lib/limits';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SIGNATURE_TOLERANCE_SECONDS = 300;
const PAYMENT_STATUSES = new Set([
  'created',
  'processing',
  'paid',
  'canceled',
  'expired',
  'chargeback',
  'refunded',
]);

interface RollyPayPayload {
  event_type?: unknown;
  payment_id?: unknown;
  order_id?: unknown;
  status?: unknown;
  amount?: unknown;
  currency?: unknown;
  test?: unknown;
}

function unauthorized(message = 'Invalid webhook signature.') {
  return NextResponse.json({ error: message }, { status: 401 });
}

function signatureMatches(expectedHex: string, provided: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(provided, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function parseAmount(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value.toFixed(2);
  }
  if (typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value.trim())) {
    const trimmed = value.trim();
    if (Number(trimmed) <= 0) return null;
    return trimmed;
  }
  return null;
}

/**
 * RollyPay callback endpoint. Verification happens HERE with the local
 * signing secret; the verified event is applied idempotently through
 * mindlarp.apply_rollypay_event(). Nothing is relayed to another origin.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.ROLLYPAY_SIGNING_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Webhook signing secret is not configured.' }, { status: 503 });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Billing database is not configured.' }, { status: 503 });
  }

  const timestampHeader = request.headers.get('x-timestamp');
  const signatureHeader = request.headers.get('x-signature');
  if (!timestampHeader || !signatureHeader) return unauthorized();

  const timestamp = Number(timestampHeader);
  if (!Number.isInteger(timestamp) || timestamp <= 0) return unauthorized();
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
    return unauthorized('Stale webhook timestamp.');
  }

  let rawBody: string;
  try {
    rawBody = await readTextBody(request, MAX_WEBHOOK_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: 'Webhook payload is too large.' }, { status: 413 });
    }
    return NextResponse.json({ error: 'Could not read webhook body.' }, { status: 400 });
  }

  const expected = createHmac('sha256', secret).update(`${timestampHeader}.${rawBody}`).digest('hex');
  if (!signatureMatches(expected, signatureHeader)) return unauthorized();

  let payload: RollyPayPayload;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid webhook payload.' }, { status: 400 });
    }
    payload = parsed as RollyPayPayload;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const eventType = typeof payload.event_type === 'string' ? payload.event_type : '';

  // Payout events and underpayment notices do not change a plan.
  if (eventType.startsWith('payout.') || eventType === 'payment.underpaid') {
    return NextResponse.json({ received: true, ignored: true }, { status: 200 });
  }

  const status = typeof payload.status === 'string' ? payload.status : '';
  if (!eventType.startsWith('payment.') && !PAYMENT_STATUSES.has(status)) {
    return NextResponse.json({ received: true, ignored: true }, { status: 200 });
  }

  const orderId = typeof payload.order_id === 'string' ? payload.order_id.trim() : '';
  const paymentId = typeof payload.payment_id === 'string' ? payload.payment_id.trim() : '';
  const currency = typeof payload.currency === 'string' ? payload.currency.trim() : '';
  const amount = parseAmount(payload.amount);
  const isTest = payload.test === true;

  if (
    !orderId ||
    !paymentId ||
    !currency ||
    !amount ||
    !PAYMENT_STATUSES.has(status) ||
    (payload.test !== undefined && typeof payload.test !== 'boolean')
  ) {
    return NextResponse.json({ error: 'Incomplete payment event.' }, { status: 400 });
  }

  const { data, error } = await createAdminClient()
    .schema('mindlarp')
    .rpc('apply_rollypay_event', {
      p_order_id: orderId,
      p_payment_id: paymentId,
      p_status: status,
      p_amount: amount,
      p_currency: currency,
      p_test: isTest,
    });

  if (error) {
    console.error('[rollypay-webhook] apply_rollypay_event failed:', error.message);
    return NextResponse.json({ error: 'Billing database is temporarily unavailable.' }, { status: 503 });
  }

  return NextResponse.json({ received: true, accepted: Boolean(data) }, { status: 200 });
}
