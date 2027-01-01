'use client';

import { Check, Wand2 } from 'lucide-react';

import { Popover } from '@/components/ui/popover';
import { BUILTIN_SKILLS } from '@/lib/skills';
import type { Skill } from '@/lib/types';
import { cn } from '@/lib/utils';

export function SkillsPicker({
  enabled,
  customSkills,
  onToggle,
}: {
  enabled: string[];
  customSkills: Pick<Skill, 'id' | 'name' | 'description'>[];
  onToggle: (key: string) => void;
}) {
  return (
    <Popover
      align="start"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          title="Skills"
          className={cn(
            'flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem] font-medium transition-colors sm:px-3',
            enabled.length > 0 ? 'bg-ink text-paper' : 'text-ink hover:bg-ink/5',
          )}
        >
          <Wand2 size={15.4} />
          <span className="hidden sm:inline">Skills</span>
          {enabled.length > 0 && <span className="tabular-nums">{enabled.length}</span>}
        </button>
      )}
    >
      <div>
        <h4 className="label px-2.5 py-1.5">Built-in</h4>
        {BUILTIN_SKILLS.map((skill) => {
          const active = enabled.includes(skill.key);
          return (
            <button
              key={skill.key}
              type="button"
              onClick={() => onToggle(skill.key)}
              className="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-well"
            >
              <span
                className={cn(
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                  active ? 'border-ink bg-ink text-paper' : 'border-line',
                )}
              >
                {active && <Check size={12.1} />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{skill.name}</span>
                <span className="block text-xs leading-snug text-muted">{skill.description}</span>
              </span>
            </button>
          );
        })}
        {customSkills.length > 0 && (
          <>
            <h4 className="label mt-1 px-2.5 py-1.5">Custom</h4>
            {customSkills.map((skill) => {
              const active = enabled.includes(skill.id);
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => onToggle(skill.id)}
                  className="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-well"
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                      active ? 'border-ink bg-ink text-paper' : 'border-line',
                    )}
                  >
                    {active && <Check size={12.1} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{skill.name}</span>
                    {skill.description && (
                      <span className="block text-xs leading-snug text-muted">
                        {skill.description}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>
    </Popover>
  );
}
