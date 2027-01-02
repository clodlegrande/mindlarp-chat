export interface QuotaMeter {
  percent: number;
  nextAt: string | null;
}

export interface QuotaMeters {
  week: QuotaMeter;
  fiveHour: QuotaMeter;
  coding: QuotaMeter | null;
}

export function quotaMeter(used: number, limit: number, nextAt: string | null): QuotaMeter {
  // Only a blocked window should display 100%. Keep small fractions visible.
  const percent =
    used >= limit
      ? 100
      : used === 0
        ? 0
        : Math.min(99.9, Math.max(0.1, Math.round((used * 1000) / limit) / 10));
  return { percent, nextAt };
}
