'use client';

import { Bot, Code2, MessageSquare } from 'lucide-react';

import { MODES } from '@/lib/modes';
import type { ChatMode } from '@/lib/types';
import { cn } from '@/lib/utils';

const MODE_ICONS: Record<ChatMode, typeof MessageSquare> = {
  chat: MessageSquare,
  agent: Bot,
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
      className="glass flex h-9 items-center gap-0.5 rounded-full p-1"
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
              'flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium transition-all sm:gap-1.5 sm:px-2.5',
              active
                ? 'bg-raised text-ink shadow-2xs ring-1 ring-line/80'
                : 'text-muted hover:text-ink',
            )}
          >
            <Icon size={14.3} className={cn(active && entry.value !== 'chat' && 'text-accent')} />
            <span className="hidden sm:inline">{entry.short}</span>
            {active && entry.value !== 'chat' && (
              <span className="agent-dot h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
            )}
          </button>
        );
      })}
    </div>
  );
}
