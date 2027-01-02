'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/components/theme-provider';
import { mountSky } from './tear-effect';

export function Sky() {
  const { resolved } = useTheme();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => mountSky(canvas.current, resolved === 'dark'), [resolved]);
  return (
    <div className="sky-band" aria-hidden>
      <canvas key={resolved} ref={canvas} />
    </div>
  );
}

const ideas = [
  [
    ['Write a brief', 'Write a one-page project brief as a PDF for '],
    ['Build a deck', 'Build a 6-slide pitch deck for '],
    [
      'Plan a launch',
      'Draft a launch plan for next month with milestones, channels and rollout steps for ',
    ],
    ['Make a dashboard', 'Create a self-contained HTML dashboard to track '],
  ],
  [
    ['Compare options', 'Compare these options in a table with tradeoffs and a recommendation: '],
    ['Explain a topic', 'Explain this topic with a concrete example and a short quiz: '],
    [
      'Edit a draft',
      'Edit this draft for clarity while preserving my voice. Explain the biggest changes: ',
    ],
    ['Review code', 'Review this code for logic errors and suggest tests: '],
  ],
  [
    ['Map an idea', 'Create a hierarchical mind map of '],
    ['Design a lesson', 'Design a 30-minute lesson with exercises on '],
    ['Find patterns', 'Find patterns and outliers in this dataset and summarize them: '],
    ['Sketch a site', 'Design an accessible single-page HTML prototype for '],
  ],
];

export function PromptLinks({ choose }: { choose: (value: string) => void }) {
  const [page, setPage] = useState(0);
  return (
    <div className="prompt-links" aria-label="Prompt ideas" role="group">
      <div aria-live="polite">
        {ideas[page].map(([title, prompt]) => (
          <button type="button" key={title} onClick={() => choose(prompt)}>
            {title}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => setPage((page + 1) % ideas.length)}>
        More ideas ↻
      </button>
    </div>
  );
}
