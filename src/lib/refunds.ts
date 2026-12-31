import 'server-only';

import type { User } from '@supabase/supabase-js';

import { resolveCanonicalAccount } from '@/lib/account';
import { PublicError } from '@/lib/action-result';
import { createAdminClient } from '@/lib/supabase/admin';

const DAY_MS = 86_400_000;

export interface RefundQuote {
  orderId: string;
  amountRub: number;
  daysUnused: number;
  daysTotal: number;
  periodEnd: string;
}

/**
 * Pro-rata policy: refund the unused FULL days of the paid period.
 * Pure and unit-tested; now is injectable.
 */
export function computeRefundQuote(
  amountRub: number,
  paidAt: string,
  periodEnd: string,
  now = Date.now(),
): { amountRub: number; daysUnused: number; daysTotal: number } | null {
  const paid = Date.parse(paidAt);
  const end = Date.parse(periodEnd);
  if (!Number.isFinite(paid) || !Number.isFinite(end) || end <= paid || amountRub <= 0) {
    return null;
  }
  const daysTotal = Math.max(1, Math.round((end - paid) / DAY_MS));
  const daysUnused = Math.min(daysTotal, Math.max(0, Math.floor((end - now) / DAY_MS)));
  if (daysUnused === 0) return null;
  const amount = Math.round(((amountRub * daysUnused) / daysTotal) * 100) / 100;
  return { amountRub: amount, daysUnused, daysTotal };
}

/**
 * Quote for the signed-in user: only real (non-sandbox) RollyPay-paid plans
 * qualify; admin-granted plans had no payment, so nothing to refund.
 */
export async function getRefundQuote(user: User): Promise<RefundQuote | null> {
  const account = await resolveCanonicalAccount(user);
  const billing = account.billing ?? {};
  const active =
    ['active', 'trialing'].includes(billing.status ?? '') &&
    Boolean(billing.currentPeriodEnd) &&
    Date.parse(billing.currentPeriodEnd!) > Date.now();
  if (!active || billing.provider !== 'rollypay' || !billing.paymentId) return null;

  const { data: orders } = await createAdminClient()
    .schema('mindlarp')
    .from('payment_orders')
    .select('order_id, amount_rub, paid_at, test_mode, status')
    .eq('provider_payment_id', billing.paymentId)
    .eq('status', 'paid')
    .limit(1);
  const order = orders?.[0];
  if (!order || order.test_mode || !order.paid_at) return null;

  const quote = computeRefundQuote(
    Number(order.amount_rub),
    order.paid_at,
    billing.currentPeriodEnd!,
  );
  if (!quote) return null;
  return { orderId: order.order_id, periodEnd: billing.currentPeriodEnd!, ...quote };
}

/** User-initiated request; the plan stays active until an admin approves. */
export async function createRefundRequest(user: User, reason: string): Promise<RefundQuote> {
  const quote = await getRefundQuote(user);
  if (!quote) {
    throw new PublicError('No refundable paid subscription (admin-granted plans are not refundable).');
  }
  const account = await resolveCanonicalAccount(user);
  const { error } = await createAdminClient()
    .schema('mindlarp')
    .from('refund_requests')
    .insert({
      order_id: quote.orderId,
      user_id: account.id,
      amount_rub: quote.amountRub,
      days_unused: quote.daysUnused,
      days_total: quote.daysTotal,
      reason: reason.slice(0, 500),
      requested_by: 'user',
      status: 'pending',
    });
  if (error) {
    if (error.code === '23505') {
      throw new PublicError('A refund request for this payment is already open.');
    }
    throw new Error(error.message);
  }
  return quote;
}

export interface RefundRequestRow {
  id: string;
  order_id: string;
  user_id: string;
  amount_rub: number;
  days_unused: number;
  days_total: number;
  reason: string;
  requested_by: 'user' | 'admin';
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  created_at: string;
}

export async function listOpenRefundRequests(): Promise<RefundRequestRow[]> {
  const { data, error } = await createAdminClient()
    .schema('mindlarp')
    .from('refund_requests')
    .select('*')
    .in('status', ['pending', 'approved'])
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as RefundRequestRow[];
}

/** The user's own open (pending/approved) request, if any. */
export async function getOpenRefundRequestFor(user: User): Promise<RefundRequestRow | null> {
  const account = await resolveCanonicalAccount(user);
  const { data } = await createAdminClient()
    .schema('mindlarp')
    .from('refund_requests')
    .select('*')
    .eq('user_id', account.id)
    .in('status', ['pending', 'approved'])
    .order('created_at', { ascending: false })
    .limit(1);
  return (data?.[0] as RefundRequestRow) ?? null;
}

/**
 * Approve: cancel the plan immediately and queue the money transfer (executed
 * manually in the RollyPay dashboard; the refunded webhook completes it).
 * Reject: leave the plan untouched.
 */
export async function resolveRefundRequest(
  id: string,
  approve: boolean,
): Promise<{ email: string | null; amountRub: number; daysUnused: number }> {
  const admin = createAdminClient();
  const { data: request, error } = await admin
    .schema('mindlarp')
    .from('refund_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error || !request) throw new PublicError('Refund request not found.');
  if (request.status !== 'pending') throw new PublicError('This request is already resolved.');

  const now = new Date().toISOString();
  // Conditional update: concurrent admins cannot overwrite each other —
  // only the transition from 'pending' wins.
  const { data: updated, error: updateError } = await admin
    .schema('mindlarp')
    .from('refund_requests')
    .update({
      status: approve ? 'approved' : 'rejected',
      resolved_at: now,
      updated_at: now,
    })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id');
  if (updateError) throw new Error(updateError.message);
  if (!updated?.length) throw new PublicError('This request is already resolved.');

  const { data: account } = await admin
    .schema('mindlarp')
    .from('users')
    .select('email, billing')
    .eq('id', request.user_id)
    .maybeSingle();

  if (approve) {
    const billing = (account?.billing ?? {}) as Record<string, unknown>;
    const { error: cancelError } = await admin
      .schema('mindlarp')
      .from('users')
      .update({
        billing: { ...billing, status: 'canceled', cancelAtPeriodEnd: false },
        updated_at: now,
      })
      .eq('id', request.user_id);
    if (cancelError) throw new Error(cancelError.message);
  }

  return {
    email: (account?.email as string | undefined) ?? null,
    amountRub: Number(request.amount_rub),
    daysUnused: Number(request.days_unused),
  };
}

/** Admin-initiated pro-rata refund: approved request + immediate cancellation. */
export async function adminRefundCancel(userId: string): Promise<RefundQuote> {
  const admin = createAdminClient();
  const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
  if (targetError || !target.user?.email) throw new PublicError('User not found.');

  const { data: link } = await admin
    .from('sso_identity_links')
    .select('site_user_id')
    .eq('auth_user_id', userId)
    .maybeSingle();
  const canonicalId = link?.site_user_id as string | undefined;
  if (!canonicalId) throw new PublicError('This user has no refundable subscription.');

  const { data: account, error: accountError } = await admin
    .schema('mindlarp')
    .from('users')
    .select('billing')
    .eq('id', canonicalId)
    .single();
  if (accountError) throw new Error(accountError.message);
  const billing = (account?.billing ?? {}) as {
    status?: string;
    currentPeriodEnd?: string;
    provider?: string;
    paymentId?: string;
  };
  const active =
    ['active', 'trialing'].includes(billing.status ?? '') &&
    Boolean(billing.currentPeriodEnd) &&
    Date.parse(billing.currentPeriodEnd!) > Date.now();
  if (!active || billing.provider !== 'rollypay' || !billing.paymentId) {
    throw new PublicError('Only real RollyPay-paid plans can be refunded.');
  }

  const { data: orders } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .select('order_id, amount_rub, paid_at, test_mode')
    .eq('provider_payment_id', billing.paymentId)
    .eq('status', 'paid')
    .limit(1);
  const order = orders?.[0];
  if (!order || order.test_mode || !order.paid_at) {
    throw new PublicError('No refundable payment found.');
  }
  const quote = computeRefundQuote(
    Number(order.amount_rub),
    order.paid_at,
    billing.currentPeriodEnd!,
  );
  if (!quote) throw new PublicError('The paid period is already used up — nothing to refund.');

  const now = new Date().toISOString();
  const { error: insertError } = await admin.schema('mindlarp').from('refund_requests').insert({
    order_id: order.order_id,
    user_id: canonicalId,
    amount_rub: quote.amountRub,
    days_unused: quote.daysUnused,
    days_total: quote.daysTotal,
    reason: 'Admin-initiated cancellation with pro-rata refund',
    requested_by: 'admin',
    status: 'approved',
    resolved_at: now,
  });
  if (insertError) {
    if (insertError.code === '23505') {
      throw new PublicError('A refund request for this payment is already open.');
    }
    throw new Error(insertError.message);
  }

  const { error: cancelError } = await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: { ...billing, status: 'canceled', cancelAtPeriodEnd: false },
      updated_at: now,
    })
    .eq('id', canonicalId);
  if (cancelError) throw new Error(cancelError.message);

  return { orderId: order.order_id, periodEnd: billing.currentPeriodEnd!, ...quote };
}
