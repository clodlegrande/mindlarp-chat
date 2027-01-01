'use client';

import { Check, ChevronRight, Circle, Loader2, Wrench } from 'lucide-react';
import { useState } from 'react';

import { ArtifactCard } from '@/components/chat/artifact-card';
import { AgentSteps } from '@/components/ui/misc';
import type { ArtifactToolOutput } from '@/lib/types';
import { cn } from '@/lib/utils';

export const TOOL_LABELS: Record<string, string> = {
  createPresentation: 'Building presentation',
  createPdf: 'Writing PDF',
  createDocument: 'Writing DOCX',
  createHtmlArtifact: 'Building HTML page',
  writeCodeFile: 'Writing code file',
  setTaskPlan: 'Updating task plan',
  listProjectFiles: 'Listing project files',
  readProjectFile: 'Reading project file',
};

export interface TaskPlan {
  goal: string;
  steps: { title: string; status: 'pending' | 'in_progress' | 'done' }[];
}

export function TaskPlanCard({ plan, className }: { plan: TaskPlan; className?: string }) {
  const done = plan.steps.filter((step) => step.status === 'done').length;
  return (
    <div className={cn('glass rise-in rounded-2xl p-4', className)}>
      <div className="mb-2 flex items-center gap-2">
        <span className="label">Task plan</span>
        <span className="ml-auto text-xs text-muted">
          {done}/{plan.steps.length} done
        </span>
      </div>
      {plan.goal && <p className="mb-2 text-sm text-ink">{plan.goal}</p>}
      <ul className="flex flex-col gap-1.5">
        {plan.steps.map((step, index) => (
          <li key={index} className="flex items-center gap-2 text-sm">
            {step.status === 'done' ? (
              <Check size={15.4} className="shrink-0 text-ink" />
            ) : step.status === 'in_progress' ? (
              <Loader2 size={15.4} className="shrink-0 animate-spin text-muted" />
            ) : (
              <Circle size={15.4} className="shrink-0 text-muted/50" />
            )}
            <span
              className={cn(
                step.status === 'done' && 'text-muted line-through',
                step.status === 'in_progress' ? 'font-medium text-ink' : 'text-muted',
              )}
            >
              {step.title}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface ToolPartProps {
  toolName: string;
  state: string;
  output?: unknown;
  errorText?: string;
}

export function ToolPart({ toolName, state, output, errorText }: ToolPartProps) {
  const [expanded, setExpanded] = useState(false);
  const running = state === 'input-streaming' || state === 'input-available';
  const label = TOOL_LABELS[toolName] ?? toolName;

  const artifact =
    output && typeof output === 'object' && 'artifactId' in output
      ? (output as ArtifactToolOutput)
      : null;

  const plan =
    toolName === 'setTaskPlan' && output && typeof output === 'object' && 'steps' in output
      ? (output as TaskPlan)
      : null;

  return (
    <div className="my-2">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className={cn(
          'flex w-full cursor-pointer items-center gap-2 rounded-xl border border-transparent bg-well px-4 py-2.5 text-left text-sm transition-colors hover:bg-ink/5',
          state === 'output-error' && 'border-danger/40',
        )}
      >
        {running ? <AgentSteps /> : <Wrench size={15.4} className="text-muted" />}
        <span className={cn('flex-1', running ? 'font-medium text-ink' : 'text-ink')}>
          {running ? `${label}…` : label}
        </span>
        {state === 'output-error' && <span className="text-xs text-danger">failed</span>}
        <ChevronRight
          size={14.3}
          className={cn('text-muted transition-transform', expanded && 'rotate-90')}
        />
      </button>

      {expanded && !plan && (
        <pre className="mt-1 max-h-48 overflow-auto rounded-xl bg-well p-3 font-mono text-xs leading-relaxed text-muted">
          {JSON.stringify(output ?? errorText ?? { state }, null, 2)}
        </pre>
      )}

      {state === 'output-error' && errorText && (
        <p className="mt-1 text-xs text-danger">{errorText}</p>
      )}

      {plan && <TaskPlanCard plan={plan} className="mt-1" />}
      {artifact && <ArtifactCard artifact={artifact} />}
    </div>
  );
}
