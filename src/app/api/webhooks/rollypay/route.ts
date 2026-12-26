import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

type RollyPayEvent = {
  event_type?: string;
  payment_id?: string;
  order_id?: string;
  status?: string;
  amount?: string | number;
  currency?: string;
  test?: boolean;
};

export async function POST(request: NextRequest) {
  const secret = process.env.ROLLYPAY_SIGNING_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'RollyPay webhook is not configured on chat.' }, { status: 503 });
  }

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

  // Payout notifications are unrelated to checkout payments and may not
  // contain payment fields. Acknowledge them without touching billing.
  if (event.event_type?.startsWith('payout.')) {
    return NextResponse.json({ received: true, ignored: true });
  }

  if (!event.order_id || !event.payment_id || !event.status ||
      event.amount === undefined || !event.currency) {
    return NextResponse.json({ error: 'Incomplete payment event.' }, { status: 400 });
  }

  // Sandbox only: live callbacks are deliberately rejected.
  const isTestEvent = event.test === true ||
    request.headers.get('x-test-mode')?.toLowerCase() === 'true';
  if (!isTestEvent) {
    return NextResponse.json({ error: 'Only Sandbox callbacks are enabled.' }, { status: 403 });
  }

  const allowedStatuses = [
    'created', 'processing', 'paid', 'canceled', 'expired', 'chargeback', 'refunded',
  ];
  if (!allowedStatuses.includes(event.status)) {
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.schema('mindlarp').rpc('apply_rollypay_event', {
      p_order_id: event.order_id,
      p_payment_id: event.payment_id,
      p_status: event.status,
      p_amount: String(event.amount),
      p_currency: event.currency,
      p_test: true,
    });

    if (error) {
      return NextResponse.json({ error: 'Payment event could not be recorded.' }, { status: 503 });
    }

    return NextResponse.json({ received: true, accepted: Boolean(data) });
  } catch {
    return NextResponse.json({ error: 'Billing database is not configured.' }, { status: 503 });
  }
}
