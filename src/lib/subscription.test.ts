import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WEEKLY_LIMITS,
  effectiveMaxOutputTokens,
  freeCodingWeeklyLimit,
  freeWeeklyLimit,
  maxModelSteps,
  type Subscription,
} from './subscription';

const free: Subscription = {
  active: false,
  planId: null,
  planName: 'Free',
  weeklyLimit: DEFAULT_WEEKLY_LIMITS.free,
  codingWeeklyLimit: DEFAULT_WEEKLY_LIMITS.freeCoding,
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
  it('uses tight weekly defaults for sustainable unit economics', () => {
    expect(DEFAULT_WEEKLY_LIMITS).toEqual({
      free: 20,
      freeCoding: 5,
      pro: 250,
      plus: 1000,
      studio: 2500,
    });
    expect(freeWeeklyLimit()).toBe(20);
    expect(freeCodingWeeklyLimit()).toBe(5);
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
