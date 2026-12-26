import 'server-only';

import { randomUUID } from 'node:crypto';
import type { User } from '@supabase/supabase-js';

import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Canonical MindLarp account and RollyPay payment flow.
 * Payment creation and webhook processing run on chat.mindlarp.com.
 * RollyPay credentials are server-only environment variables in the chat
 * Vercel project; never expose them to browser code.
 */

export class AccountError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type BillingRecord = {
  status?: string;
  planId?: string;
  priceId?: string;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd?: boolean;
  provider?: string;
  paymentId?: string;
};

export type PaymentOrder = {
  order_id: string;
  plan_id: string;
  status: string;
  provider_payment_id: string | null;
  pay_url: string | null;
  amount_rub: number;
  currency: string;
  test_mode: boolean;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string;
};

export interface CanonicalAccount {
  id: string;
  email: string;
  billing: BillingRecord | null;
}

const PLANS = {
  pro: { name: 'Pro', amount: 1600 },
  plus: { name: 'Plus', amount: 6600 },
  studio: { name: 'Studio', amount: 16600 },
} as const;

export type PlanId = keyof typeof PLANS;
export const PLAN_IDS = Object.keys(PLANS) as PlanId[];

function dbUnavailable(): never {
  throw new AccountError(503, 'Billing database is temporarily unavailable.');
}

/**
 * Map the signed-in Supabase user to the canonical MindLarp account. Existing
 * accounts are linked once by an exact, verified email match; never auto-link
 * an unverified email or an ambiguous canonical account.
 */
export async function resolveCanonicalAccount(user: User): Promise<CanonicalAccount> {
  const admin = createAdminClient();

  const { data: links, error: linkError } = await admin
    .from('sso_identity_links')
    .select('site_user_id, email')
    .eq('auth_user_id', user.id)
    .limit(1);
  if (linkError) dbUnavailable();
  let siteUserId = links?.[0]?.site_user_id as string | undefined;

  const linkEmail = links?.[0]?.email as string | undefined;
  const currentEmail = user.email?.trim().toLowerCase();
  if (siteUserId && currentEmail && linkEmail !== currentEmail) {
    await admin
      .from('sso_identity_links')
      .update({ email: currentEmail })
      .eq('auth_user_id', user.id);
  }

  if (!siteUserId) {
    const email = user.email?.trim().toLowerCase();
    if (!email || !user.email_confirmed_at) {
      throw new AccountError(
        403,
        'Verify your email address before linking your MindLarp account.',
      );
    }

    const { data: candidates, error: candidateError } = await admin
      .schema('mindlarp')
      .from('users')
      .select('id,email')
      .eq('email', email)
      .limit(2);
    if (candidateError) dbUnavailable();
    if (candidates.length !== 1) {
      throw new AccountError(409, 'No unique MindLarp account matches this verified email.');
    }

    const canonicalUser = candidates[0];
    const { error: insertError } = await admin
      .from('sso_identity_links')
      .upsert(
        { site_user_id: canonicalUser.id, auth_user_id: user.id, email },
        { onConflict: 'auth_user_id', ignoreDuplicates: true },
      );
    if (insertError && insertError.code !== '23505') dbUnavailable();

    const { data: refreshed, error: refreshError } = await admin
      .from('sso_identity_links')
      .select('site_user_id')
      .eq('auth_user_id', user.id)
      .limit(1);
    if (refreshError) dbUnavailable();
    siteUserId = refreshed?.[0]?.site_user_id as string | undefined;
    if (siteUserId !== canonicalUser.id) {
      throw new AccountError(
        409,
        'This MindLarp account is already linked to another chat identity.',
      );
    }
  }

  const { data: users, error: userError } = await admin
    .schema('mindlarp')
    .from('users')
    .select('id,email,billing')
    .eq('id', siteUserId)
    .limit(1);
  if (userError) dbUnavailable();
  const account = users?.[0];
  if (!account) throw new AccountError(404, 'MindLarp account was not found.');
  return account as CanonicalAccount;
}

/** API requests recorded against the canonical account today (UTC). */
export async function countApiUsageToday(accountId: string): Promise<number> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const { count, error } = await createAdminClient()
    .schema('mindlarp')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', accountId)
    .gte('created_at', start.toISOString());
  if (error) dbUnavailable();
  return count ?? 0;
}

/**
 * Create a RollyPay Sandbox payment directly from the chat backend.
 * Sandbox is deliberately forced here so checkout tests cannot charge money.
 */
export async function createCheckout(
  user: User,
  planId: PlanId,
): Promise<{ payUrl: string; orderId: string }> {
  const plan = PLANS[planId];
  if (!plan) throw new AccountError(400, 'Unknown subscription plan.');

  const apiKey = process.env.ROLLYPAY_API_KEY;
  if (!apiKey) throw new AccountError(503, 'RollyPay API key is not configured on chat.');

  const account = await resolveCanonicalAccount(user);
  const admin = createAdminClient();
  const orderId = `mlp_${randomUUID()}`;

  const { data: inserted, error: insertError } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .insert({
      order_id: orderId,
      user_id: account.id,
      plan_id: planId,
      amount_rub: plan.amount,
      currency: 'RUB',
      status: 'pending',
      test_mode: true,
    })
    .select('id')
    .single();

  if (insertError || !inserted) {
    throw new AccountError(503, 'Could not create a payment order in the billing database.');
  }

  let response: Response;
  try {
    response = await fetch('https://rollypay.io/api/v1/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
        'X-Nonce': randomUUID(),
      },
      body: JSON.stringify({
        amount: plan.amount.toFixed(2),
        payment_currency: 'RUB',
        order_id: orderId,
        description: `MindLarp ${plan.name} — 1 month`,
        customer_id: account.id,
        success_redirect_url: 'https://chat.mindlarp.com/payment/success',
        fail_redirect_url: 'https://chat.mindlarp.com/payment/failed',
        metadata: { planId, userId: account.id },
        test: true,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    await admin.schema('mindlarp').from('payment_orders')
      .update({ status: 'creation_failed', updated_at: new Date().toISOString() })
      .eq('id', inserted.id);
    throw new AccountError(502, 'Could not connect to RollyPay.');
  }

  const payment = (await response.json().catch(() => ({}))) as {
    payment_id?: string;
    pay_url?: string;
    expires_at?: string;
    error?: string;
    message?: string;
  };

  if (!response.ok || !payment.payment_id || !payment.pay_url) {
    await admin.schema('mindlarp').from('payment_orders')
      .update({ status: 'creation_failed', updated_at: new Date().toISOString() })
      .eq('id', inserted.id);
    throw new AccountError(
      502,
      payment.error || payment.message || `RollyPay rejected the request (${response.status}).`,
    );
  }

  let payUrl: URL;
  try {
    payUrl = new URL(payment.pay_url);
  } catch {
    throw new AccountError(502, 'RollyPay returned an invalid payment URL.');
  }
  if (payUrl.protocol !== 'https:') {
    throw new AccountError(502, 'RollyPay returned an insecure payment URL.');
  }

  const { error: updateError } = await admin.schema('mindlarp')
    .from('payment_orders')
    .update({
      provider_payment_id: payment.payment_id,
      pay_url: payUrl.toString(),
      expires_at: payment.expires_at ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inserted.id);

  if (updateError) {
    throw new AccountError(503, 'Payment was created, but the order could not be updated.');
  }

  return { payUrl: payUrl.toString(), orderId };
}

/** Read the latest order and canonical billing record. */
export async function readPaymentStatus(
  user: User,
): Promise<{ order: PaymentOrder | null; billing: BillingRecord }> {
  const account = await resolveCanonicalAccount(user);
  const admin = createAdminClient();
  const select =
    'order_id,plan_id,status,provider_payment_id,pay_url,amount_rub,currency,test_mode,expires_at,paid_at,created_at';

  const { data: orders, error: orderError } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .select(select)
    .eq('user_id', account.id)
    .order('created_at', { ascending: false })
    .limit(1);
  if (orderError) dbUnavailable();

  const { data: refreshed, error: billingError } = await admin
    .schema('mindlarp')
    .from('users')
    .select('billing')
    .eq('id', account.id)
    .limit(1);
  if (billingError) dbUnavailable();

  return {
    order: (orders?.[0] as PaymentOrder | undefined) ?? null,
    billing: (refreshed?.[0]?.billing as BillingRecord | null) ?? {},
  };
}

/**
 * Cancel at period end: access stays until currentPeriodEnd, then the plan
 * auto-cancels (hourly sweep + lazy expiry). Works for every plan source.
 */
export async function setSubscriptionCanceled(user: User, canceled: boolean): Promise<void> {
  const account = await resolveCanonicalAccount(user);
  const billing = account.billing ?? {};
  const active =
    ['active', 'trialing'].includes(billing.status ?? '') &&
    Boolean(billing.currentPeriodEnd) &&
    Date.parse(billing.currentPeriodEnd!) > Date.now();
  if (!active) {
    throw new AccountError(409, 'There is no active subscription to change.');
  }

  const { error } = await createAdminClient()
    .schema('mindlarp')
    .from('users')
    .update({
      billing: { ...billing, cancelAtPeriodEnd: canceled },
      updated_at: new Date().toISOString(),
    })
    .eq('id', account.id);
  if (error) dbUnavailable();
}
