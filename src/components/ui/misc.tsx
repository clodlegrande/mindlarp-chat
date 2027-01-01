import { cn } from '@/lib/utils';

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cn(
        'inline-block h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent',
        className,
      )}
    />
  );
}

/** Three stepping squares — the agent-mode activity indicator. */
export function AgentSteps({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Agent working"
      className={cn('agent-steps inline-flex items-end gap-[0.1875rem] text-ink', className)}
    >
      <span className="h-1.5 w-1.5 rounded-[1px] bg-current" />
      <span className="h-1.5 w-1.5 rounded-[1px] bg-current" />
      <span className="h-1.5 w-1.5 rounded-[1px] bg-current" />
    </span>
  );
}

/** Coding-agent activity indicator: a scanning caret over three code bars. */
export function CodingSteps({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Coding agent working"
      className={cn('coding-steps inline-flex items-end gap-[0.1875rem] text-ink', className)}
    >
      <span className="h-2 w-1 rounded-[1px] bg-current" />
      <span className="h-3 w-1 rounded-[1px] bg-current" />
      <span className="h-1.5 w-1 rounded-[1px] bg-current" />
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'surface-card flex flex-col items-center gap-3 rounded-2xl px-6 py-12 text-center sm:py-14',
        className,
      )}
    >
      {icon && (
        <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl border border-line/80 bg-well text-muted">
          {icon}
        </span>
      )}
      <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
      {description && <p className="max-w-sm text-sm leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'danger';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-medium',
        tone === 'accent' && 'border-accent/25 bg-accent/10 text-accent',
        tone === 'neutral' && 'border-line bg-well/70 text-muted',
        tone === 'success' && 'border-success/30 bg-success/10 text-success',
        tone === 'danger' && 'border-danger/30 bg-danger/10 text-danger',
        className,
      )}
    >
      {children}
    </span>
  );
}
