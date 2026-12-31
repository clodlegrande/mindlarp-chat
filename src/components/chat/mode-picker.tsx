'use client';

import { Code2, MessageSquare, Sparkles } from 'lucide-react';

import { MODES } from '@/lib/modes';
import type { ChatMode } from '@/lib/types';
import { cn } from '@/lib/utils';

const MODE_ICONS: Record<ChatMode, typeof MessageSquare> = {
  chat: MessageSquare,
  agent: Sparkles,
  coding: Code2,
};

/** Segmented Chat / Agent / Coding agent selector for the composer toolbar. */
export function ModePicker({
  mode,
  onChange,
}: {
  mode: ChatMode;
  onChange: (mode: ChatMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Conversation mode"
      className="flex h-8 items-center gap-0.5 rounded-md border border-line bg-surface p-0.5"
    >
      {MODES.map((entry) => {
        const Icon = MODE_ICONS[entry.value];
        const active = entry.value === mode;
        return (
          <button
            key={entry.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={entry.description}
            onClick={() => onChange(entry.value)}
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1 rounded-[5px] px-1.5 text-xs sm:gap-1.5 sm:px-2 font-medium transition-colors',
              active
                ? entry.value === 'coding'
                  ? 'mode-coding-active bg-raised text-ink shadow-sm'
                  : 'bg-raised text-ink shadow-sm'
                : 'text-muted hover:bg-raised/60 hover:text-ink',
            )}
          >
            <Icon
              size={13}
              className={cn(active && entry.value === 'coding' && 'mode-coding-icon')}
            />
            <span className="hidden sm:inline">{entry.short}</span>
            {active && entry.value !== 'chat' && (
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full bg-accent',
                  entry.value === 'coding' ? 'mode-coding-dot' : 'agent-dot',
                )}
                aria-hidden
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
