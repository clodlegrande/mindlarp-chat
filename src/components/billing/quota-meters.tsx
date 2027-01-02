import type { QuotaMeters as Meters } from '@/lib/quota';

export function QuotaMeters({
  meters,
  compact = false,
}: {
  meters: Meters | null;
  compact?: boolean;
}) {
  if (!meters) return <p className="text-xs text-muted">Usage temporarily unavailable</p>;
  const rows = [
    {
      label: 'Last 5 hours',
      meter: meters.fiveHour,
      hint: meters.fiveHour.nextAt
        ? 'Next release ' + new Date(meters.fiveHour.nextAt).toISOString().slice(11, 16) + ' UTC'
        : '10% of your weekly budget',
    },
    { label: 'This week', meter: meters.week, hint: 'Resets Monday at 00:00 UTC' },
    { label: 'Agent & Coding', meter: meters.coding, hint: '30% of the Free weekly budget' },
  ];
  return (
    <div className={compact ? 'space-y-2 text-[0.6875rem]' : 'space-y-4 text-xs'}>
      {rows.map(
        ({ label, meter, hint }) =>
          meter &&
          (!compact || meter !== meters.coding) && (
            <div key={label}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-muted">{label}</span>
                <span className="font-medium tabular-nums">{meter.percent}% used</span>
              </div>
              <div
                role="progressbar"
                aria-label={label}
                aria-valuenow={meter.percent}
                aria-valuemax={100}
                aria-valuemin={0}
                className="h-1.5 overflow-hidden bg-ink/10"
              >
                <div
                  className={meter.percent >= 90 ? 'h-full bg-danger' : 'h-full bg-accent'}
                  style={{ width: meter.percent + '%' }}
                />
              </div>
              {!compact && <p className="mt-1 text-muted">{hint}</p>}
            </div>
          ),
      )}
    </div>
  );
}
