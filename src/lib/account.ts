import 'server-only';

import type { User } from '@supabase/supabase-js';

import { PublicError } from '@/lib/action-result';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Canonical MindLarp account and RollyPay payment flow.
 *
 * The account/billing records live in the `mindlarp` schema of the shared
 * Supabase project (migrations owned by mindlarp-site); this module is the
 * chat's server-side access to them. Always uses the service-role key, never
 * a browser token.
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
  return matching.some((identity) =>
    isTrueFlag(identity.identity_data?.email_verified),
  );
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
  if (
    siteUserId &&
    currentEmail &&
    linkEmail !== currentEmail &&
    hasVerifiedEmailIdentity(user)
  ) {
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

/** Create checkout through the main-site billing API; RollyPay credentials stay on mindlarp-site. */
export async function createCheckout(
  user: User,
  planId: PlanId,
  accessToken: string,
): Promise<{ payUrl: string; orderId: string }> {
  if (!PLANS[planId]) throw new AccountError(400, 'Unknown subscription plan.');
  if (!accessToken) throw new AccountError(401, 'Authentication required.');
  await resolveCanonicalAccount(user);

  const baseUrl = new URL(
    process.env.MAIN_SITE_URL ||
    process.env.NEXT_PUBLIC_MAIN_SITE_URL ||
    'https://mindlarp.com',
  ).origin;

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/chat-console`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'checkout', planId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new AccountError(503, 'Main-site billing service is temporarily unavailable.');
  }

  const result = (await response.json().catch(() => ({}))) as {
    payUrl?: string;
    orderId?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new AccountError(response.status, result.error || 'Could not create a payment.');
  }
  let paymentUrl: URL;
  try {
    paymentUrl = new URL(result.payUrl || '');
  } catch {
    throw new AccountError(502, 'Billing service returned an invalid payment link.');
  }
  if (paymentUrl.protocol !== 'https:' || !result.orderId) {
    throw new AccountError(502, 'Billing service returned an invalid payment link.');
  }
  return { payUrl: paymentUrl.toString(), orderId: result.orderId };
}

/** Read the latest payment order and canonical billing record.
 * Payment state is updated only by the verified main-site webhook.
 */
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
