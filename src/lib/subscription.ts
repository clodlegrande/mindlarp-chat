import 'server-only';

import { callMainSite } from '@/lib/main-site-bridge';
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

function freeDailyLimit(): number {
  return Number(process.env.INFERENCE_DAILY_REQUEST_LIMIT_FREE || 50);
}

function planDailyLimit(plan: PlanDef): number {
  return Number(process.env[plan.limitEnv] || plan.dailyLimit);
}

interface Billing {
  status?: string;
  planId?: string;
  priceId?: string;
  currentPeriodEnd?: string;
}

export interface Subscription {
  active: boolean;
  planId: string | null;
  planName: string;
  dailyLimit: number;
  currentPeriodEnd: string | null;
}

function isSubscriptionActive(billing: Billing, now = Date.now()): boolean {
  if (!['active', 'trialing'].includes(billing.status ?? '')) return false;
  return Boolean(billing.currentPeriodEnd && Date.parse(billing.currentPeriodEnd) > now);
}

/** Subscription is read from the canonical account through the main-site bridge. */
export async function loadSubscription(email: string | undefined): Promise<Subscription> {
  const free: Subscription = {
    active: false,
    planId: null,
    planName: FREE_PLAN_NAME,
    dailyLimit: freeDailyLimit(),
    currentPeriodEnd: null,
  };
  if (!email) return free;

  try {
    const { billing } = await callMainSite<{ billing: Billing }>({ action: 'subscription' });
    if (!isSubscriptionActive(billing ?? {})) return free;
    const planId = billing.planId || billing.priceId || null;
    const plan = planId ? PLANS[planId] : undefined;
    return {
      active: true,
      planId,
      planName: plan?.name ?? 'Subscription',
      dailyLimit: plan ? planDailyLimit(plan) : freeDailyLimit(),
      currentPeriodEnd: billing.currentPeriodEnd ?? null,
    };
  } catch {
    // An unreachable account service must not upgrade anyone: fall back to the
    // most restrictive plan.
    return free;
  }
}

function startOfUtcDay(now = new Date()): string {
  return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

/**
 * API usage recorded against the canonical account. Throws when the account
 * service is unreachable — quota enforcement must not read an outage as zero.
 */
async function countApiRequestsToday(): Promise<number> {
  const { count } = await callMainSite<{ count: number }>({ action: 'count_usage_today' });
  return Number.isFinite(count) ? count : 0;
}

/**
 * Combined API and chat requests used today (UTC), for display. Tolerates an
 * unreachable account service; enforcement goes through reserveRequest().
 */
export async function countRequestsToday(userId: string): Promise<number> {
  const admin = createAdminClient();
  const [chatUsage, apiCount] = await Promise.all([
    admin.schema('chat').from('usage_events').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).gte('created_at', startOfUtcDay()),
    countApiRequestsToday().catch(() => 0),
  ]);
  if (chatUsage.error) throw new Error(chatUsage.error.message);
  return (chatUsage.count ?? 0) + apiCount;
}

export interface QuotaStatus {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  subscription: Subscription;
}

export async function getQuotaStatus(
  userId: string,
  email: string | undefined,
): Promise<QuotaStatus> {
  const [subscription, used] = await Promise.all([
    loadSubscription(email),
    countRequestsToday(userId),
  ]);
  const limit = subscription.dailyLimit;
  return {
    allowed: used < limit,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    subscription,
  };
}

export interface ReserveRequestInput {
  userId: string;
  email: string | undefined;
  conversationId: string;
  provider: string;
  model: string;
  mode: ChatMode;
  skills: string[];
}

export type ReserveRequestResult =
  | { ok: true; usageId: number; used: number; limit: number; subscription: Subscription }
  | { ok: false; reason: 'quota_exceeded'; used: number; limit: number; subscription: Subscription }
  | { ok: false; reason: 'unavailable'; message: string };

/**
 * Atomically claim one request against today's quota. The row is written
 * before the model stream starts, so parallel requests cannot all pass a stale
 * count and a crashed or timed-out stream is still billed.
 */
export async function reserveRequest(input: ReserveRequestInput): Promise<ReserveRequestResult> {
  const subscription = await loadSubscription(input.email);

  let apiCount: number;
  try {
    apiCount = await countApiRequestsToday();
  } catch {
    return {
      ok: false,
      reason: 'unavailable',
      message:
        'The MindLarp account service is unreachable, so your daily quota cannot be verified. Please try again shortly.',
    };
  }

  const admin = createAdminClient();
  const { data, error } = await admin.schema('chat').rpc('reserve_usage', {
    p_user_id: input.userId,
    p_daily_limit: subscription.dailyLimit,
    p_external_used: apiCount,
    p_conversation_id: input.conversationId,
    p_provider: input.provider,
    p_model: input.model,
    p_mode: input.mode,
    p_agent_mode: input.mode !== 'chat',
    p_skills: input.skills,
  });

  if (error) return { ok: false, reason: 'unavailable', message: error.message };

  const result = data as { id: number | null; used: number } | null;
  if (!result || result.id === null) {
    return {
      ok: false,
      reason: 'quota_exceeded',
      used: result?.used ?? subscription.dailyLimit,
      limit: subscription.dailyLimit,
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
