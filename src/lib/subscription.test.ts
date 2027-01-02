import { quotaMeter } from './quota';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WEEKLY_LIMITS,
  effectiveMaxOutputTokens,
  freeCodingWeeklyLimit,
  freeWeeklyLimit,
  fiveHourLimit,
  maxModelSteps,
  type Subscription,
} from './subscription';

const free: Subscription = {
  active: false,
  planId: null,
  planName: 'Free',
  weeklyLimit: DEFAULT_WEEKLY_LIMITS.free,
  codingWeeklyLimit: 60_000,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
};

const paid: Subscription = {
  active: true,
  planId: 'pro',
  planName: 'Pro',
  weeklyLimit: DEFAULT_WEEKLY_LIMITS.pro,
  codingWeeklyLimit: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
};

describe('subscription caps', () => {
  it('reserves 10% for each rolling window and 30% for free coding', () => {
    expect(Object.values(DEFAULT_WEEKLY_LIMITS).map(fiveHourLimit)).toEqual([
      20_000, 300_000, 1_200_000, 2_500_000,
    ]);
    expect(freeWeeklyLimit()).toBe(200_000);
    expect(freeCodingWeeklyLimit()).toBe(60_000);
  });

  it('limits model steps per plan and mode', () => {
    expect(maxModelSteps(free, 'chat')).toBe(3);
    expect(maxModelSteps(free, 'agent')).toBe(6);
    expect(maxModelSteps(free, 'coding')).toBe(12);
    expect(maxModelSteps(paid, 'chat')).toBe(6);
    expect(maxModelSteps(paid, 'agent')).toBe(12);
    expect(maxModelSteps(paid, 'coding')).toBe(24);
  });

  it('clamps output tokens for both requested and invalid values', () => {
    expect(effectiveMaxOutputTokens(free, 200000)).toBe(4096);
    expect(effectiveMaxOutputTokens(free, 100)).toBe(100);
    expect(effectiveMaxOutputTokens(paid, 200000)).toBe(8192);
    expect(effectiveMaxOutputTokens(paid, Number.NaN)).toBe(8192);
    expect(effectiveMaxOutputTokens(paid, -5)).toBe(1);
  });
});

it('does not round a remaining allowance up to a blocked window', () => {
  expect(
    [0, 1, 100000, 199999, 200000, 250000].map((v) => quotaMeter(v, 200000, null).percent),
  ).toEqual([0, 0.1, 50, 99.9, 100, 100]);
});
