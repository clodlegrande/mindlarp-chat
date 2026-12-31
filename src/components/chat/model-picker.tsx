'use client';

import { Check, ChevronDown } from 'lucide-react';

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
  const currentLabel = currentModel ? modelLabel(currentModel) : 'Select model';

  return (
    <Popover
      align="start"
      panelClassName="w-64"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex h-8 w-[6.25rem] max-w-[6.25rem] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-transparent bg-transparent px-1.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-ink sm:w-auto sm:max-w-52 sm:gap-1.5 sm:px-2.5"
        >
          <span className="truncate">{currentLabel}</span>
          <ChevronDown size={12} className="shrink-0 text-muted" />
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
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] transition-colors hover:bg-surface',
                  selected && 'bg-accent-soft',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{model.label}</span>
                  {model.comingSoon && (
                    <span className="shrink-0 rounded-full border border-line px-1.5 py-px text-[10px] text-muted">
                      Coming soon
                    </span>
                  )}
                </span>
                {selected && <Check size={13} className="shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>
      )}
    </Popover>
  );
}
