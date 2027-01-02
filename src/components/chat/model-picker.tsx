'use client';

import { Check, ChevronDown, Sparkles } from 'lucide-react';

import { useShell } from '@/components/layout/app-shell';
import { Popover } from '@/components/ui/popover';
import { GATEWAY_MODELS, modelLabel } from '@/lib/models';
import { cn } from '@/lib/utils';

export function ModelPicker({
  currentModel,
  onSelect,
}: {
  currentModel: string;
  onSelect: (model: string) => void;
}) {
  const { quota, openUpgrade } = useShell();
  const currentLabel = currentModel ? modelLabel(currentModel) : 'Select model';

  return (
    <Popover
      align="start"
      side="bottom"
      className="min-w-0"
      panelClassName="w-68"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex h-9 max-w-full sm:max-w-56 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[0.9375rem] font-medium text-ink transition-colors hover:bg-well"
        >
          <span className="agent-dot h-1.5 w-1.5 shrink-0 rounded-full bg-success" aria-hidden />
          <span className="truncate">{currentLabel}</span>
          <ChevronDown size={15.4} className="shrink-0 text-muted" />
        </button>
      )}
    >
      {(close) => (
        <div>
          <h4 className="label px-2.5 py-1.5">MindLarp models</h4>
          {GATEWAY_MODELS.map((model) => {
            const selected = model.id === currentModel;
            return (
              <button
                key={model.id}
                type="button"
                onClick={() => {
                  onSelect(model.id);
                  close();
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-well',
                  selected && 'bg-well',
                )}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{model.label}</span>
                    {model.comingSoon && (
                      <span className="shrink-0 rounded-full border border-line px-1.5 py-px text-[0.625rem] text-muted">
                        Coming soon
                      </span>
                    )}
                  </span>
                  {model.contextWindow && (
                    <span className="block text-[0.6875rem] text-muted">
                      {new Intl.NumberFormat('en-US', { notation: 'compact' }).format(
                        model.contextWindow,
                      )}{' '}
                      context window
                    </span>
                  )}
                </span>
                {selected && <Check size={15.4} className="shrink-0 text-ink" />}
              </button>
            );
          })}
          {!quota.active && (
            <div className="mt-1.5 border-t border-line/70 pt-1.5">
              <button
                type="button"
                onClick={() => {
                  close();
                  openUpgrade('Get more tokens, 8K replies and 24-step Coding.');
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent/10 px-2.5 py-2 text-left text-xs transition-colors hover:bg-accent/15"
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1 font-semibold text-accent">
                    <Sparkles size={13.2} className="shrink-0" />
                    Unlock Pro limits
                  </span>
                  <span className="mt-0.5 block text-[0.6875rem] text-muted">
                    More tokens · 8K replies · 24-step Coding
                  </span>
                </span>
                <span className="shrink-0 text-[0.6875rem] font-semibold text-accent">$19</span>
              </button>
            </div>
          )}
        </div>
      )}
    </Popover>
  );
}
