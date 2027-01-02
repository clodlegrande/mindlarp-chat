import 'server-only';

import type { User } from '@supabase/supabase-js';

import { resolveCanonicalAccount, type BillingRecord } from '@/lib/account';
import { MAX_OUTPUT_TOKENS } from '@/lib/limits';
import { quotaMeter, type QuotaMeters } from '@/lib/quota';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ChatMode } from '@/lib/types';

interface PlanDef {
  name: string;
  weeklyLimit: number;
  limitEnv: string;
}

export const DEFAULT_WEEKLY_LIMITS = {
  free: 200_000,
  pro: 3_000_000,
  plus: 12_000_000,
  studio: 25_000_000,
} as const;

const PLANS: Record<string, PlanDef> = {
  pro: {
    name: 'Pro',
    weeklyLimit: DEFAULT_WEEKLY_LIMITS.pro,
    limitEnv: 'INFERENCE_WEEKLY_TOKEN_LIMIT_PRO',
  },
  plus: {
    name: 'Plus',
    weeklyLimit: DEFAULT_WEEKLY_LIMITS.plus,
    limitEnv: 'INFERENCE_WEEKLY_TOKEN_LIMIT_PLUS',
  },
  studio: {
    name: 'Studio',
    weeklyLimit: DEFAULT_WEEKLY_LIMITS.studio,
    limitEnv: 'INFERENCE_WEEKLY_TOKEN_LIMIT_STUDIO',
  },
};

const FREE_PLAN_NAME = 'Free';

function envPositiveInt(name: string, fallback: number): number {
  const parsed = Number(process.env[name] || fallback);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2147483647 ? parsed : fallback;
}

/**
 * Every plan is bounded on a UTC calendar week. Free gets a strict total
 * weekly allowance plus a smaller sub-cap on coding/agent runs; paid plans use
 * their full weekly quota across any mode without a separate coding sub-cap.
 */
export function freeWeeklyLimit(): number {
  return envPositiveInt('INFERENCE_WEEKLY_TOKEN_LIMIT_FREE', DEFAULT_WEEKLY_LIMITS.free);
}

export function freeCodingWeeklyLimit(): number {
  return Math.max(1, Math.floor(freeWeeklyLimit() * 0.3));
}

function planWeeklyLimit(plan: PlanDef): number {
  return envPositiveInt(plan.limitEnv, plan.weeklyLimit);
}

export interface Subscription {
  active: boolean;
  planId: string | null;
  planName: string;
  /** Token budget since Monday 00:00 UTC. */
  weeklyLimit: number;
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
async function subscriptionFor(billing: BillingRecord): Promise<Subscription> {
  const free: Subscription = {
    active: false,
    planId: null,
    planName: FREE_PLAN_NAME,
    weeklyLimit: freeWeeklyLimit(),
    codingWeeklyLimit: freeCodingWeeklyLimit(),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
  };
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
}

export function fiveHourLimit(weeklyLimit: number) {
  return Math.max(1, Math.floor(weeklyLimit / 10));
}

function windowParams(userId: string, accountId: string, plan: Subscription) {
  return {
    p_user_id: userId,
    p_account_id: accountId,
    p_week_limit: plan.weeklyLimit,
    p_five_hour_limit: fiveHourLimit(plan.weeklyLimit),
    p_coding_limit: plan.codingWeeklyLimit,
  };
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
  meters: QuotaMeters | null;
  subscription: Subscription;
}

export async function getQuotaStatus(user: User): Promise<QuotaStatus> {
  let subscription = await subscriptionFor({});
  try {
    const account = await resolveCanonicalAccount(user);
    subscription = await subscriptionFor(account.billing ?? {});
    const { data, error } = await createAdminClient()
      .schema('chat')
      .rpc('quota_windows', { p_user_id: user.id, p_account_id: account.id });
    if (error || !data) throw new Error(error?.message ?? 'Missing usage snapshot');
    return {
      subscription,
      meters: {
        week: quotaMeter(data.week, subscription.weeklyLimit, data.weekNext),
        fiveHour: quotaMeter(
          data.fiveHour,
          fiveHourLimit(subscription.weeklyLimit),
          data.fiveHourNext,
        ),
        coding:
          subscription.codingWeeklyLimit === null
            ? null
            : quotaMeter(data.coding, subscription.codingWeeklyLimit, data.weekNext),
      },
    };
  } catch (error) {
    console.error('[quota] snapshot unavailable', error);
    return { subscription, meters: null };
  }
}

export interface ReserveRequestInput {
  user: User;
  conversationId: string;
  provider: string;
  model: string;
  mode: ChatMode;
  skills: string[];
  inputTokens: number;
  outputTokens: number;
  hasTools: boolean;
}

export type ReserveRequestResult =
  | {
      ok: true;
      budget: number;
      usageId: number;
      used: number;
      limit: number | null;
      subscription: Subscription;
    }
  | {
      ok: false;
      reason: 'quota_exceeded';
      used: number;
      limit: number;
      window: '5h' | 'week';
      retryAt: string | null;
      oversized: boolean;
      cap: 'total' | 'coding';
      subscription: Subscription;
    }
  | { ok: false; reason: 'unavailable'; message: string };

// Both counts and the pending row are handled under one per-user Postgres lock.
export async function reserveRequest(input: ReserveRequestInput): Promise<ReserveRequestResult> {
  const unavailable = {
    ok: false,
    reason: 'unavailable',
    message: 'Request limits are temporarily unavailable. Please try again shortly.',
  } as const;
  try {
    const account = await resolveCanonicalAccount(input.user);
    const subscription = await subscriptionFor(account.billing ?? {});
    const { data, error } = await createAdminClient()
      .schema('chat')
      .rpc('reserve_usage_windows', {
        ...windowParams(input.user.id, account.id, subscription),
        p_conversation_id: input.conversationId,
        p_provider: input.provider,
        p_model: input.model,
        p_mode: input.mode,
        p_skills: input.skills,
        p_input_tokens: input.inputTokens,
        p_output_tokens: effectiveMaxOutputTokens(subscription, input.outputTokens),
        p_steps: input.hasTools ? maxModelSteps(subscription, input.mode) : 1,
      });
    if (error || !data || !Number.isInteger(data.used))
      throw new Error(error?.message ?? 'Invalid quota response');
    if (data.id === null) {
      if (
        (!data.oversized && !Number.isFinite(Date.parse(data.retryAt))) ||
        !['week', '5h'].includes(data.window)
      )
        return unavailable;
      return {
        ok: false,
        reason: 'quota_exceeded',
        used: data.used,
        limit: data.limit,
        window: data.window,
        cap: data.cap,
        retryAt: data.retryAt,
        oversized: data.oversized,
        subscription,
      };
    }
    if (
      !Number.isSafeInteger(data.budget) ||
      data.budget <= input.inputTokens ||
      !Number.isSafeInteger(data.id) ||
      data.id <= 0
    )
      return unavailable;
    return {
      ok: true,
      budget: data.budget,
      usageId: data.id,
      used: data.used,
      limit: subscription.weeklyLimit,
      subscription,
    };
  } catch (error) {
    console.error('[quota] reservation unavailable', error);
    return unavailable;
  }
}
