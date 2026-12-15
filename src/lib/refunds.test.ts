import { describe, expect, it } from 'vitest';

import { computeRefundQuote } from './refunds';

const DAY = 86_400_000;
const paidAt = '2026-12-01T00:00:00.000Z';
const periodEnd = '2026-12-31T00:00:00.000Z'; // 30 days

describe('computeRefundQuote (pro-rata, unused full days)', () => {
  it('refunds half the amount mid-period', () => {
    const now = Date.parse(paidAt) + 15 * DAY;
    expect(computeRefundQuote(1600, paidAt, periodEnd, now)).toEqual({
      amountRub: 800,
      daysUnused: 15,
      daysTotal: 30,
    });
  });

  it('refunds the full amount right after payment', () => {
    const now = Date.parse(paidAt);
    expect(computeRefundQuote(1600, paidAt, periodEnd, now)).toEqual({
      amountRub: 1600,
      daysUnused: 30,
      daysTotal: 30,
    });
  });

  it('refunds nothing once the period is used up', () => {
    expect(computeRefundQuote(1600, paidAt, periodEnd, Date.parse(periodEnd))).toBeNull();
    expect(computeRefundQuote(1600, paidAt, periodEnd, Date.parse(periodEnd) + DAY)).toBeNull();
  });

  it('rounds money to kopecks', () => {
    const now = Date.parse(periodEnd) - 7 * DAY;
    expect(computeRefundQuote(100, paidAt, periodEnd, now)).toEqual({
      amountRub: 23.33,
      daysUnused: 7,
      daysTotal: 30,
    });
  });

  it('rejects invalid inputs', () => {
    expect(computeRefundQuote(1600, 'not-a-date', periodEnd)).toBeNull();
    expect(computeRefundQuote(1600, periodEnd, paidAt)).toBeNull();
    expect(computeRefundQuote(0, paidAt, periodEnd)).toBeNull();
  });
});
