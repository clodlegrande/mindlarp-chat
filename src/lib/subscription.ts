import 'server-only';

import type { User } from '@supabase/supabase-js';

import { countApiUsageToday, resolveCanonicalAccount, type BillingRecord } from '@/lib/account';
import { CODE_MODEL } from '@/lib/models';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ChatMode } from '@/lib/types';

interface PlanDef {
  name: string;
  dailyLimit: number;
  limitEnv: string;
}

const PLANS: Record<string, PlanDef> = {
  pro: { name: 'Pro', dailyLimit: 500, limitEnv: 'INFERENCE_DAILY_REQUEST_LIMIT_PRO' },
  plus: { name: 'Plus', dailyLimit: 2500, limitEnv: 'INFERENCE_DAILY_REQUEST_LIMIT_PLUS' },
  studio: { name: 'Studio', dailyLimit: 10000, limitEnv: 'INFERENCE_DAILY_REQUEST_LIMIT_STUDIO' },
};

const FREE_PLAN_NAME = 'Free';

/**
 * Free plan: regular models are unlimited; the coding model / coding mode is
 * capped per rolling week. Paid plans keep their daily request limits.
 */
function freeCodingWeeklyLimit(): number {
  return Number(process.env.INFERENCE_WEEKLY_CODING_LIMIT_FREE || 50);
}

function planDailyLimit(plan: PlanDef): number {
  return Number(process.env[plan.limitEnv] || plan.dailyLimit);
}

export interface Subscription {
  active: boolean;
  planId: string | null;
  planName: string;
  /** null = no daily limit (Free plan). */
  dailyLimit: number | null;
  /** null = no weekly coding cap (paid plans). */
  codingWeeklyLimit: number | null;
  currentPeriodEnd: string | null;
  /** User cancelled: access stays until currentPeriodEnd, then auto-cancels. */
  cancelAtPeriodEnd: boolean;
}

function isSubscriptionActive(billing: BillingRecord, now = Date.now()): boolean {
  if (!['active', 'trialing'].includes(billing.status ?? '')) return false;
  return Boolean(billing.currentPeriodEnd && Date.parse(billing.currentPeriodEnd) > now);
}

/** True when the record claims an active plan whose period has already run out. */
function isOverdue(billing: BillingRecord, now = Date.now()): boolean {
  return (
    ['active', 'trialing'].includes(billing.status ?? '') &&
    Boolean(billing.currentPeriodEnd) &&
    Date.parse(billing.currentPeriodEnd!) <= now
  );
}

/** Subscription is read from the canonical account in the shared database. */
export async function loadSubscription(user: User | undefined): Promise<Subscription> {
  const free: Subscription = {
    active: false,
    planId: null,
    planName: FREE_PLAN_NAME,
    dailyLimit: null,
    codingWeeklyLimit: freeCodingWeeklyLimit(),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
  };
  if (!user?.email) return free;

  try {
    const account = await resolveCanonicalAccount(user);
    const billing = account.billing ?? {};
    if (isOverdue(billing)) {
      // Auto-cancel overdue plans (including admin-granted ones) even when
      // the hourly pg_cron sweep is unavailable. Best effort: access is
      // already denied by the isSubscriptionActive check below.
      await createAdminClient()
        .schema('mindlarp')
        .rpc('expire_overdue_subscriptions')
        .then(() => {});
    }
    if (!isSubscriptionActive(billing)) return free;
    const planId = billing.planId || billing.priceId || null;
    const plan = planId ? PLANS[planId] : undefined;
    // Unknown/legacy plan ids fail closed to Free — never grant paid limits.
    if (!plan) return free;
    return {
      active: true,
      planId,
      planName: plan.name,
      dailyLimit: planDailyLimit(plan),
      codingWeeklyLimit: null,
      currentPeriodEnd: billing.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: Boolean(billing.cancelAtPeriodEnd),
    };
  } catch {
    // An unreachable or unlinked account must not upgrade anyone: fall back to
    // the most restrictive plan.
    return free;
  }
}

function startOfUtcDay(now = new Date()): string {
  return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

/**
 * API usage recorded against the canonical account. Throws when the account
 * cannot be resolved or read — quota enforcement must not read an outage as
 * zero.
 */
async function countApiRequestsToday(user: User): Promise<number> {
  const account = await resolveCanonicalAccount(user);
  return countApiUsageToday(account.id);
}

/**
 * Combined API and chat requests used today (UTC), for display. Tolerates an
 * unreachable account; enforcement goes through reserveRequest().
 */
export async function countRequestsToday(user: User): Promise<number> {
  const admin = createAdminClient();
  const [chatUsage, apiCount] = await Promise.all([
    admin
      .schema('chat')
      .from('usage_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('created_at', startOfUtcDay()),
    countApiRequestsToday(user).catch(() => 0),
  ]);
  if (chatUsage.error) throw new Error(chatUsage.error.message);
  return (chatUsage.count ?? 0) + apiCount;
}

/** Coding requests (coding mode or the coding model) in the rolling week. */
export async function countCodingRequestsThisWeek(user: User): Promise<number> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { count, error } = await createAdminClient()
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .or(`mode.eq.coding,model.eq.${CODE_MODEL}`)
    .gte('created_at', weekAgo);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export interface QuotaStatus {
  allowed: boolean;
  used: number;
  /** null = unlimited regular requests (Free plan). */
  limit: number | null;
  remaining: number | null;
  codingUsed: number;
  codingLimit: number | null;
  codingRemaining: number | null;
  subscription: Subscription;
}

export async function getQuotaStatus(user: User): Promise<QuotaStatus> {
  const [subscription, used, codingUsed] = await Promise.all([
    loadSubscription(user),
    countRequestsToday(user),
    countCodingRequestsThisWeek(user).catch(() => 0),
  ]);
  const limit = subscription.dailyLimit;
  const codingLimit = subscription.codingWeeklyLimit;
  return {
    allowed: (limit === null || used < limit) && (codingLimit === null || codingUsed < codingLimit),
    used,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - used),
    codingUsed,
    codingLimit,
    codingRemaining: codingLimit === null ? null : Math.max(0, codingLimit - codingUsed),
    subscription,
  };
}

export interface ReserveRequestInput {
  user: User;
  conversationId: string;
  provider: string;
  model: string;
  mode: ChatMode;
  skills: string[];
}

export type ReserveRequestResult =
  | { ok: true; usageId: number; used: number; limit: number | null; subscription: Subscription }
  | {
      ok: false;
      reason: 'quota_exceeded';
      used: number;
      limit: number;
      window: 'day' | 'week';
      subscription: Subscription;
    }
  | { ok: false; reason: 'unavailable'; message: string };

/**
 * Atomically claim one request against today's quota. The row is written
 * before the model stream starts, so parallel requests cannot all pass a stale
 * count and a crashed or timed-out stream is still billed.
 */
export async function reserveRequest(input: ReserveRequestInput): Promise<ReserveRequestResult> {
  const subscription = await loadSubscription(input.user);

  let apiCount: number;
  try {
    apiCount = await countApiRequestsToday(input.user);
  } catch {
    return {
      ok: false,
      reason: 'unavailable',
      message:
        'The MindLarp account service is unreachable, so your daily quota cannot be verified. Please try again shortly.',
    };
  }

  // The weekly coding cap applies to coding mode and to the coding model in
  // any mode; regular requests on the Free plan are unlimited.
  const isCoding = input.mode === 'coding' || input.model === CODE_MODEL;
  const codingWeeklyLimit = isCoding ? subscription.codingWeeklyLimit : null;

  const admin = createAdminClient();
  const { data, error } = await admin.schema('chat').rpc('reserve_usage', {
    p_user_id: input.user.id,
    p_daily_limit: subscription.dailyLimit,
    p_external_used: apiCount,
    p_conversation_id: input.conversationId,
    p_provider: input.provider,
    p_model: input.model,
    p_mode: input.mode,
    p_agent_mode: input.mode !== 'chat',
    p_skills: input.skills,
    p_coding_weekly_limit: codingWeeklyLimit,
  });

  if (error) return { ok: false, reason: 'unavailable', message: error.message };

  const result = data as {
    id: number | null;
    used: number;
    limit: number | null;
    window: 'day' | 'week';
  } | null;
  if (!result || result.id === null) {
    return {
      ok: false,
      reason: 'quota_exceeded',
      used: result?.used ?? 0,
      limit: result?.limit ?? subscription.codingWeeklyLimit ?? subscription.dailyLimit ?? 0,
      window: result?.window ?? 'day',
      subscription,
    };
  }

  return {
    ok: true,
    usageId: result.id,
    used: result.used,
    limit: subscription.dailyLimit,
    subscription,
  };
}
