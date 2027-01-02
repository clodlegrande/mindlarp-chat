'use client';

import { ArrowUpRight, Check, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Popover } from '@/components/ui/popover';

const BACKGROUNDS = ['Sky', 'Contours', 'Paper'] as const;
const key = 'mindlarp.background';

let sessionBackground: (typeof BACKGROUNDS)[number] | undefined;

function readBackground() {
  if (sessionBackground) return sessionBackground;
  try {
    return BACKGROUNDS.find((name) => name === localStorage.getItem(key)) ?? 'Sky';
  } catch {
    return 'Sky';
  }
}
function subscribe(refresh: () => void) {
  window.addEventListener('storage', refresh);
  window.addEventListener(key, refresh);
  return () => {
    window.removeEventListener('storage', refresh);
    window.removeEventListener(key, refresh);
  };
}
export function useBackground() {
  return useSyncExternalStore(subscribe, readBackground, () => 'Sky' as const);
}

export function BackgroundChoices({ onSelect }: { onSelect?: () => void }) {
  const current = useBackground();
  return (
    <div className="grid grid-cols-3 gap-2">
      {BACKGROUNDS.map((name) => (
        <button
          key={name}
          type="button"
          className="scene-choice"
          aria-pressed={current === name}
          onClick={() => {
            try {
              localStorage.setItem(key, name);
              sessionBackground = undefined;
            } catch {
              sessionBackground = name;
            }
            window.dispatchEvent(new Event(key));
            onSelect?.();
          }}
        >
          <span className="scene-swatch" data-scene={name}>
            {current === name && <Check size={15} />}
          </span>
          {name}
        </button>
      ))}
    </div>
  );
}

export function BackgroundPicker() {
  return (
    <Popover
      side="bottom"
      align="end"
      panelClassName="w-64"
      trigger={({ open, toggle }) => (
        <button
          className="scene-trigger"
          aria-label="Change background"
          title="Change background"
          aria-expanded={open}
          onClick={toggle}
        >
          <ImageIcon size={17} />
        </button>
      )}
    >
      {(close) => (
        <div className="p-2">
          <p className="mb-3 text-sm font-medium">New chat background</p>
          <BackgroundChoices onSelect={close} />
        </div>
      )}
    </Popover>
  );
}

const ideas = [
  [
    ['Write a brief', 'Project PDF', 'Write a one-page project brief as a PDF for '],
    ['Build a deck', '6 slides', 'Build a 6-slide pitch deck for '],
    [
      'Plan a launch',
      'Monthly roadmap',
      'Draft a launch plan for next month with milestones, channels and rollout steps for ',
    ],
    ['Make a dashboard', 'Interactive HTML', 'Create a self-contained HTML dashboard to track '],
  ],
  [
    [
      'Compare options',
      'Decision table',
      'Compare these options in a table with tradeoffs and a recommendation: ',
    ],
    [
      'Explain a topic',
      'Simple examples',
      'Explain this topic with a concrete example and a short quiz: ',
    ],
    [
      'Edit a draft',
      'Writing feedback',
      'Edit this draft for clarity while preserving my voice. Explain the biggest changes: ',
    ],
    ['Review code', 'Bugs and fixes', 'Review this code for logic errors and suggest tests: '],
  ],
  [
    ['Map an idea', 'Mind map', 'Create a hierarchical mind map of '],
    ['Design a lesson', 'Study guide', 'Design a 30-minute lesson with exercises on '],
    [
      'Find patterns',
      'Data analysis',
      'Find patterns and outliers in this dataset and summarize them: ',
    ],
    ['Sketch a site', 'HTML prototype', 'Design an accessible single-page HTML prototype for '],
  ],
];

// Four small line drawings, each constructed from one repeated primitive.
function Study({ index }: { index: number }) {
  return (
    <svg
      className="study"
      viewBox="0 0 88 64"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth=".95"
    >
      {Array.from({ length: 14 }, (_, i) => {
        switch (index) {
          case 0:
            return (
              <ellipse
                key={i}
                cx="44"
                cy="32"
                rx="29"
                ry="11"
                transform={`rotate(${(i * 180) / 14} 44 32)`}
              />
            );
          case 1:
            return (
              <path key={i} d="M12 45 43 32 76 44 45 57Z" transform={`translate(0 ${-i * 2.05})`} />
            );
          case 2:
            return (
              <ellipse
                key={i}
                cx={26 + i * 2.75}
                cy={36 - 9 * Math.sin(i * 0.31)}
                rx="11"
                ry="21"
                transform={`rotate(${i * 6 - 38} ${26 + i * 2.75} 32)`}
              />
            );
          default:
            return (
              <rect
                key={i}
                x="23"
                y="11"
                width="42"
                height="42"
                rx="3"
                transform={`translate(44 32) rotate(${i * 5}) scale(${1 - i * 0.036}) translate(-44 -32)`}
              />
            );
        }
      })}
    </svg>
  );
}

export function IdeaShelf({ choose }: { choose: (value: string) => void }) {
  const [page, setPage] = useState(0);
  return (
    <section className="idea-shelf" aria-label="Prompt ideas">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="label">Start with an idea</h3>
        <button
          type="button"
          onClick={() => setPage((page + 1) % ideas.length)}
          className="flex cursor-pointer items-center gap-1.5 text-xs text-muted hover:text-accent"
        >
          <RefreshCw size={13} />
          More ideas
        </button>
      </div>
      <div
        key={page}
        className="stagger grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3"
        aria-live="polite"
      >
        {ideas[page].map(([title, subtitle, prompt], index) => (
          <button type="button" key={title} className="idea-card" onClick={() => choose(prompt)}>
            <ArrowUpRight className="absolute top-3 right-3" size={15} />
            <Study index={(index + page) % 4} />
            <strong>{title}</strong>
            <span>{subtitle}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
