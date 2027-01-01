import 'server-only';

import type { User } from '@supabase/supabase-js';

import { countApiUsageThisWeek, resolveCanonicalAccount, type BillingRecord } from '@/lib/account';
import { MAX_OUTPUT_TOKENS } from '@/lib/limits';
import { CODE_MODEL } from '@/lib/models';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ChatMode } from '@/lib/types';

interface PlanDef {
  name: string;
  weeklyLimit: number;
  limitEnv: string;
}

export const DEFAULT_WEEKLY_LIMITS = {
  free: 20,
  freeCoding: 5,
  pro: 250,
  plus: 1000,
  studio: 2500,
} as const;

const PLANS: Record<string, PlanDef> = {
  pro: {
    name: 'Pro',
    weeklyLimit: DEFAULT_WEEKLY_LIMITS.pro,
    limitEnv: 'INFERENCE_WEEKLY_REQUEST_LIMIT_PRO',
  },
  plus: {
    name: 'Plus',
    weeklyLimit: DEFAULT_WEEKLY_LIMITS.plus,
    limitEnv: 'INFERENCE_WEEKLY_REQUEST_LIMIT_PLUS',
  },
  studio: {
    name: 'Studio',
    weeklyLimit: DEFAULT_WEEKLY_LIMITS.studio,
    limitEnv: 'INFERENCE_WEEKLY_REQUEST_LIMIT_STUDIO',
  },
};

const FREE_PLAN_NAME = 'Free';

function envPositiveInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name] || fallback);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/**
 * Every plan is bounded on a rolling 7-day window. Free gets a strict total
 * weekly allowance plus a smaller sub-cap on coding/agent runs; paid plans use
 * their full weekly quota across any mode without a separate coding sub-cap.
 */
export function freeWeeklyLimit(): number {
  return envPositiveInt('INFERENCE_WEEKLY_REQUEST_LIMIT_FREE', DEFAULT_WEEKLY_LIMITS.free);
}

export function freeCodingWeeklyLimit(): number {
  return envPositiveInt('INFERENCE_WEEKLY_CODING_LIMIT_FREE', DEFAULT_WEEKLY_LIMITS.freeCoding);
}

function planWeeklyLimit(plan: PlanDef): number {
  return envPositiveInt(plan.limitEnv, plan.weeklyLimit);
}

export interface Subscription {
  active: boolean;
  planId: string | null;
  planName: string;
  /** Rolling 7-day total request ceiling. */
  weeklyLimit: number | null;
  /** null = no separate weekly coding/agent sub-cap (paid plans). */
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
    weeklyLimit: freeWeeklyLimit(),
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
      weeklyLimit: planWeeklyLimit(plan),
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

function rollingWeekStartIso(now = Date.now()): string {
  return new Date(now - 7 * 86_400_000).toISOString();
}

/**
 * API usage recorded against the canonical account in the rolling 7-day window.
 * Throws when the account cannot be resolved or read — quota enforcement must
 * not read an outage as zero.
 */
async function countApiRequestsThisWeek(user: User): Promise<number> {
  const account = await resolveCanonicalAccount(user);
  return countApiUsageThisWeek(account.id);
}

/**
 * Combined API and chat requests used in the rolling 7-day window, for display.
 * Tolerates an unreachable account; enforcement goes through reserveRequest().
 */
export async function countRequestsThisWeek(user: User): Promise<number> {
  const admin = createAdminClient();
  const [chatUsage, apiCount] = await Promise.all([
    admin
      .schema('chat')
      .from('usage_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .neq('status', 'error')
      .gte('created_at', rollingWeekStartIso()),
    countApiRequestsThisWeek(user).catch(() => 0),
  ]);
  if (chatUsage.error) throw new Error(chatUsage.error.message);
  return (chatUsage.count ?? 0) + apiCount;
}

/** Coding/agent requests (coding or agent mode, or the coding model) in the rolling week. */
export async function countCodingRequestsThisWeek(user: User): Promise<number> {
  const { count, error } = await createAdminClient()
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .neq('status', 'error')
    .or(`mode.eq.coding,mode.eq.agent,model.eq.${CODE_MODEL}`)
    .gte('created_at', rollingWeekStartIso());
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Per-request model-step ceiling. Free gets smaller agent loops. */
export function maxModelSteps(subscription: Subscription, mode: ChatMode): number {
  if (subscription.active) {
    return mode === 'coding' ? 24 : mode === 'agent' ? 12 : 6;
  }
  return mode === 'coding' ? 12 : mode === 'agent' ? 6 : 3;
}

/** Hard server-side output-token ceiling, regardless of stored/requested value. */
export function effectiveMaxOutputTokens(subscription: Subscription, requested: number): number {
  const globalCap =
    Number.isFinite(MAX_OUTPUT_TOKENS) && MAX_OUTPUT_TOKENS > 0
      ? Math.floor(MAX_OUTPUT_TOKENS)
      : 8192;
  const planCap = subscription.active ? globalCap : Math.min(globalCap, 4096);
  const value = Number.isFinite(requested) ? Math.floor(requested) : planCap;
  return Math.min(Math.max(value, 1), planCap);
}

export interface QuotaStatus {
  allowed: boolean;
  used: number;
  /** Rolling 7-day request ceiling (null only if a plan explicitly has no cap). */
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
    countRequestsThisWeek(user),
    countCodingRequestsThisWeek(user).catch(() => 0),
  ]);
  const limit = subscription.weeklyLimit;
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
      cap: 'total' | 'coding';
      subscription: Subscription;
    }
  | { ok: false; reason: 'unavailable'; message: string };

/**
 * Atomically claim one request against the rolling weekly quota. The row is
 * written before the model stream starts, so parallel requests cannot all pass
 * a stale count and a crashed or timed-out stream is still billed.
 */
export async function reserveRequest(input: ReserveRequestInput): Promise<ReserveRequestResult> {
  const subscription = await loadSubscription(input.user);

  let apiCount: number;
  try {
    apiCount = await countApiRequestsThisWeek(input.user);
  } catch {
    return {
      ok: false,
      reason: 'unavailable',
      message:
        'The MindLarp account service is unreachable, so your weekly quota cannot be verified. Please try again shortly.',
    };
  }

  // The Free coding sub-cap applies to coding and agent modes and to the coding
  // model in any mode. All requests are also bounded by the weekly plan limit.
  const isCoding = input.mode === 'coding' || input.mode === 'agent' || input.model === CODE_MODEL;
  const codingWeeklyLimit = isCoding ? subscription.codingWeeklyLimit : null;

  const admin = createAdminClient();
  const { data, error } = await admin.schema('chat').rpc('reserve_usage', {
    p_user_id: input.user.id,
    p_daily_limit: subscription.weeklyLimit,
    p_external_used: apiCount,
    p_conversation_id: input.conversationId,
    p_provider: input.provider,
    p_model: input.model,
    p_mode: input.mode,
    p_agent_mode: input.mode !== 'chat',
    p_skills: input.skills,
    p_coding_weekly_limit: codingWeeklyLimit,
  });

  if (error) {
    console.error('[quota] reserve_usage failed:', error.message);
    return {
      ok: false,
      reason: 'unavailable',
      message: 'Request quota is temporarily unavailable. Please try again shortly.',
    };
  }

  const result = data as {
    id: number | null;
    used: number;
    limit: number | null;
    window?: 'day' | 'week';
    cap?: 'total' | 'coding';
  } | null;
  if (!result || result.id === null) {
    const hitCodingCap =
      result?.cap === 'coding' ||
      (!result?.cap && codingWeeklyLimit !== null && result?.limit === codingWeeklyLimit);
    return {
      ok: false,
      reason: 'quota_exceeded',
      used: result?.used ?? 0,
      limit: result?.limit ?? codingWeeklyLimit ?? subscription.weeklyLimit ?? 0,
      window: result?.window ?? 'week',
      cap: hitCodingCap ? 'coding' : 'total',
      subscription,
    };
  }

  return {
    ok: true,
    usageId: result.id,
    used: result.used,
    limit: subscription.weeklyLimit,
    subscription,
  };
}
