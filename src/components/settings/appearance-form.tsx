'use client';

import { Monitor, Moon, Sun } from 'lucide-react';

import { BackgroundChoices } from '@/components/chat/studio';
import { useMounted, useTheme } from '@/components/theme-provider';
import { updateSettings } from '@/lib/actions/settings';
import type { Theme } from '@/lib/types';
import { cn } from '@/lib/utils';

const OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function AppearanceForm({ initialTheme }: { initialTheme: Theme }) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const current = mounted ? theme : initialTheme;

  return (
    <div className="surface-card flex max-w-xl flex-col gap-4 rounded-2xl p-5 sm:p-6">
      <div>
        <h2 className="text-sm font-semibold">Theme</h2>
        <p className="mt-1 text-[0.8125rem] text-muted">
          Choose light, dark or follow your device preference.
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => {
              setTheme(option.value);
              void updateSettings({ theme: option.value });
            }}
            className={cn(
              'flex cursor-pointer flex-col items-center gap-2 rounded-xl border p-4 transition-colors sm:p-5',
              current === option.value
                ? 'border-accent/50 bg-accent/8 text-ink ring-1 ring-accent/20'
                : 'border-line bg-surface/60 hover:border-muted/50 hover:bg-well/60',
            )}
          >
            <option.icon
              size={19.8}
              className={current === option.value ? 'text-accent' : 'text-muted'}
            />
            <span className="text-sm font-medium">{option.label}</span>
          </button>
        ))}
      </div>
      <div className="border-t border-line pt-5">
        <h2 className="mb-3 text-sm font-semibold">New chat background</h2>
        <BackgroundChoices />
      </div>
    </div>
  );
}
