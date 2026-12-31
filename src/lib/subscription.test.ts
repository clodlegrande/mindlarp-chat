import { describe, expect, it } from 'vitest';

import { effectiveMaxOutputTokens, maxModelSteps, type Subscription } from './subscription';

const free: Subscription = {
  active: false,
  planId: null,
  planName: 'Free',
  dailyLimit: 50,
  codingWeeklyLimit: 50,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
};

const paid: Subscription = {
  active: true,
  planId: 'pro',
  planName: 'Pro',
  dailyLimit: 500,
  codingWeeklyLimit: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
};

describe('subscription caps', () => {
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
