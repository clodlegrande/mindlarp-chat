import 'server-only';

import { randomUUID } from 'node:crypto';
import type { User } from '@supabase/supabase-js';

import { PublicError } from '@/lib/action-result';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Canonical MindLarp account and RollyPay payment flow.
 *
 * The account and billing records live in the `mindlarp` schema of the shared
 * Supabase project (migrations maintained in this repo). Both RollyPay checkout
 * creation (`createCheckout`) and HMAC-verified webhook processing
 * (`POST /api/webhooks/rollypay`) run directly in `mindlarp-chat` using
 * server-only credentials.
 */

export class AccountError extends PublicError {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AccountError';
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

export const CHECKOUT_PLANS = {
  pro: { name: 'Pro', amount: 1600 },
  plus: { name: 'Plus', amount: 6600 },
  studio: { name: 'Studio', amount: 10000 },
} as const;

export type PlanId = keyof typeof CHECKOUT_PLANS;
export const PLAN_IDS = Object.keys(CHECKOUT_PLANS) as PlanId[];

function dbUnavailable(): never {
  throw new AccountError(503, 'Billing database is temporarily unavailable.');
}

function isTrueFlag(value: unknown): boolean {
  return value === true || value === 'true';
}

/**
 * True when the signed-in auth identity has an email verified by its provider.
 * Supabase sets email_confirmed_at for OAuth too, but some providers (GitHub,
 * Discord) can return addresses they have not verified. Auto-linking a
 * canonical billing account therefore requires an explicit verified flag from
 * the identity for OAuth users, not only email_confirmed_at.
 */
export function hasVerifiedEmailIdentity(user: User): boolean {
  const email = user.email?.trim().toLowerCase();
  if (!email || !user.email_confirmed_at) return false;

  const provider =
    typeof user.app_metadata?.provider === 'string' ? user.app_metadata.provider : '';
  if (provider === 'email') return true;

  const identities = user.identities ?? [];
  const matching = identities.filter((identity) => {
    const identityEmail =
      typeof identity.identity_data?.email === 'string'
        ? identity.identity_data.email.trim().toLowerCase()
        : '';
    return identityEmail === email;
  });
  if (matching.length === 0) return false;
  return matching.some((identity) => isTrueFlag(identity.identity_data?.email_verified));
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

  // Self-heal the link's email after an address change; the billing account
  // stays attached to the same user regardless of the new address.
  const linkEmail = links?.[0]?.email as string | undefined;
  const currentEmail = user.email?.trim().toLowerCase();
  if (siteUserId && currentEmail && linkEmail !== currentEmail && hasVerifiedEmailIdentity(user)) {
    await admin
      .from('sso_identity_links')
      .update({ email: currentEmail })
      .eq('auth_user_id', user.id);
  }

  if (!siteUserId) {
    const email = user.email?.trim().toLowerCase();
    if (!email || !hasVerifiedEmailIdentity(user)) {
      throw new AccountError(
        403,
        'Verify your email address with your sign-in provider before linking your MindLarp account.',
      );
    }

    // eq, not ilike: '_' and '%' are legal in emails and would act as wildcards.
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
    // 23505: the canonical account is already linked to another chat identity.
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

/** API requests recorded against the canonical account in the rolling 7-day window. */
export async function countApiUsageThisWeek(accountId: string): Promise<number> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { count, error } = await createAdminClient()
    .schema('mindlarp')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', accountId)
    .gte('created_at', weekAgo);
  if (error) dbUnavailable();
  return count ?? 0;
}

function checkoutRedirectUrls(): { successUrl: string; failUrl: string } {
  let origin = 'https://chat.mindlarp.com';
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (
        parsed.protocol === 'https:' ||
        (process.env.VERCEL_ENV !== 'production' && parsed.protocol === 'http:')
      ) {
        origin = parsed.origin;
      }
    } catch {
      // Fall back to canonical production chat domain.
    }
  }
  const rawBase = (process.env.NEXT_PUBLIC_BASE_PATH || '').trim().replace(/\/+$/, '');
  const basePath = rawBase && rawBase.startsWith('/') ? rawBase : '';
  return {
    successUrl: `${origin}${basePath}/payment/success`,
    failUrl: `${origin}${basePath}/payment/failed`,
  };
}

/**
 * Best-effort: release an order whose provider creation failed so the
 * in-flight guard in mindlarp.begin_checkout does not block retries. A failure
 * of this update is logged but never replaces the original checkout error.
 * Contract: this helper NEVER throws.
 */
async function markCreationFailed(
  admin: ReturnType<typeof createAdminClient>,
  orderId: string,
): Promise<void> {
  try {
    const { error } = await admin
      .schema('mindlarp')
      .from('payment_orders')
      .update({ status: 'creation_failed', updated_at: new Date().toISOString() })
      .eq('order_id', orderId);
    if (error) {
      console.error('[billing] Could not mark order creation_failed:', error.message);
    }
  } catch (error) {
    console.error(
      '[billing] Could not mark order creation_failed:',
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Create a RollyPay payment directly from `mindlarp-chat`.
 * Sandbox mode (`test: true`) is strictly opt-in via `ROLLYPAY_TEST_MODE="true"`
 * and is always disabled when `VERCEL_ENV === 'production'`.
 *
 * Creation is idempotent and throttled inside `mindlarp.begin_checkout`:
 * a live pending order for the same plan/amount/mode is reused, a concurrent
 * in-flight creation is rejected, stale pending orders expire lazily, and at
 * most 5 orders may be created per rolling 10 minutes.
 */
export async function createCheckout(
  user: User,
  planId: PlanId,
): Promise<{ payUrl: string; orderId: string }> {
  const plan = CHECKOUT_PLANS[planId];
  if (!plan) throw new AccountError(400, 'Unknown subscription plan.');

  const apiKey = process.env.ROLLYPAY_API_KEY;
  if (!apiKey) {
    throw new AccountError(503, 'Payment checkout is not configured.');
  }

  const account = await resolveCanonicalAccount(user);
  const admin = createAdminClient();
  const orderId = `mlp_${randomUUID()}`;
  const testMode =
    process.env.VERCEL_ENV !== 'production' && process.env.ROLLYPAY_TEST_MODE === 'true';
  const { successUrl, failUrl } = checkoutRedirectUrls();

  const { data: begin, error: beginError } = await admin.schema('mindlarp').rpc('begin_checkout', {
    p_user_id: account.id,
    p_plan_id: planId,
    p_amount: plan.amount,
    p_test_mode: testMode,
    p_order_id: orderId,
  });
  if (beginError) {
    throw new AccountError(503, 'Could not create a payment order in the billing database.');
  }
  const started = begin as {
    reuse?: boolean;
    in_progress?: boolean;
    throttled?: boolean;
    id?: string;
    order_id?: string;
    pay_url?: string;
  } | null;
  if (started?.throttled) {
    throw new AccountError(
      429,
      'Too many checkout attempts. Please wait about 10 minutes before trying again.',
    );
  }
  if (started?.in_progress) {
    throw new AccountError(
      409,
      'A checkout is already being created. Please wait a moment and try again.',
    );
  }
  if (started?.reuse && started.pay_url && started.order_id) {
    return { payUrl: started.pay_url, orderId: started.order_id };
  }
  if (!started?.id || !started.order_id) {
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
        success_redirect_url: successUrl,
        fail_redirect_url: failUrl,
        metadata: { planId, userId: account.id },
        ...(testMode ? { test: true } : {}),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    await markCreationFailed(admin, started.order_id);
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
    await markCreationFailed(admin, started.order_id);
    throw new AccountError(
      502,
      payment.error || payment.message || `RollyPay rejected the request (${response.status}).`,
    );
  }

  let payUrl: URL;
  try {
    payUrl = new URL(payment.pay_url);
  } catch {
    await markCreationFailed(admin, started.order_id);
    throw new AccountError(502, 'RollyPay returned an invalid payment link.');
  }
  if (payUrl.protocol !== 'https:') {
    await markCreationFailed(admin, started.order_id);
    throw new AccountError(502, 'RollyPay returned an insecure payment link.');
  }

  const { error: updateError } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .update({
      provider_payment_id: payment.payment_id,
      pay_url: payUrl.toString(),
      expires_at: payment.expires_at ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('order_id', started.order_id);

  if (updateError) {
    await markCreationFailed(admin, started.order_id);
    throw new AccountError(503, 'Payment was created, but the order could not be saved.');
  }

  return { payUrl: payUrl.toString(), orderId: started.order_id };
}

/**
 * Read the most relevant payment order and canonical billing record.
 * Payment state changes only through `POST /api/webhooks/rollypay` on this app.
 * A paid order outranks a newer pending one so paying the first of two orders
 * never reads as "awaiting payment"; stale pending orders expire lazily here.
 */
export async function readPaymentStatus(
  user: User,
): Promise<{ order: PaymentOrder | null; billing: BillingRecord }> {
  const account = await resolveCanonicalAccount(user);
  const admin = createAdminClient();
  const select =
    'order_id,plan_id,status,provider_payment_id,pay_url,amount_rub,currency,test_mode,expires_at,paid_at,created_at';

  const { error: expireError } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .eq('user_id', account.id)
    .eq('status', 'pending')
    .not('expires_at', 'is', null)
    .lte('expires_at', new Date().toISOString());
  if (expireError) dbUnavailable();

  const { data: orders, error: orderError } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .select(select)
    .eq('user_id', account.id)
    .order('created_at', { ascending: false })
    .limit(20);
  if (orderError) dbUnavailable();

  const rows = (orders ?? []) as PaymentOrder[];
  const order = rows.find((row) => row.status === 'paid') ?? rows[0] ?? null;

  const { data: refreshed, error: billingError } = await admin
    .schema('mindlarp')
    .from('users')
    .select('billing')
    .eq('id', account.id)
    .limit(1);
  if (billingError) dbUnavailable();

  return {
    order,
    billing: (refreshed?.[0]?.billing as BillingRecord | null) ?? {},
  };
}

/**
 * Cancel at period end: access stays until currentPeriodEnd, then the plan
 * auto-cancels (hourly sweep + lazy expiry). Works for every plan source,
 * including admin-granted subscriptions.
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
