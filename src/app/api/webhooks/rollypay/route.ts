import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

type RollyPayEvent = {
  event_type?: string;
  payment_id?: string;
  order_id?: string;
  status?: string;
  amount?: string;
  currency?: string;
  test?: boolean;
};

const PAYMENT_STATUSES = [
  'created',
  'processing',
  'paid',
  'canceled',
  'expired',
  'chargeback',
  'refunded',
];

export async function POST(request: NextRequest) {
  const secret = process.env.ROLLYPAY_SIGNING_SECRET;
  if (!secret) return NextResponse.json({ error: 'Webhook is not configured.' }, { status: 503 });

  const rawBody = await request.text();
  const timestamp = request.headers.get('x-timestamp') ?? '';
  const signature = request.headers.get('x-signature') ?? '';
  const timestampNumber = Number(timestamp);
  if (
    !/^\d+$/.test(timestamp) ||
    !Number.isFinite(timestampNumber) ||
    Math.abs(Date.now() / 1000 - timestampNumber) > 300 ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    return NextResponse.json({ error: 'Invalid webhook headers.' }, { status: 401 });
  }

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  const received = Buffer.from(signature, 'hex');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: RollyPayEvent;
  try {
    event = JSON.parse(rawBody) as RollyPayEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  // Payout / refund-request events carry no payment status. Acknowledge them
  // with 2xx so RollyPay does not retry for an hour over an event we ignore.
  if (!event.status || !PAYMENT_STATUSES.includes(event.status)) {
    return NextResponse.json({ received: true, ignored: true });
  }
  if (!event.order_id || !event.payment_id || !event.amount || !event.currency) {
    return NextResponse.json({ error: 'Incomplete payment event.' }, { status: 400 });
  }
  // Crypto underpayment arrives with status "processing" and is explicitly not
  // a payment; the final outcome still comes as paid or expired.
  if (event.event_type === 'payment.underpaid') {
    return NextResponse.json({ received: true, ignored: true });
  }

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Billing database is not configured.' }, { status: 503 });
  }

  const { data, error } = await createAdminClient()
    .schema('mindlarp')
    .rpc('apply_rollypay_event', {
      p_order_id: event.order_id,
      p_payment_id: event.payment_id,
      p_status: event.status,
      p_amount: event.amount,
      p_currency: event.currency,
      p_test: Boolean(event.test),
    });
  if (error) {
    return NextResponse.json({ error: 'Payment event could not be recorded.' }, { status: 503 });
  }
  return NextResponse.json({ received: true, accepted: Boolean(data) });
}
