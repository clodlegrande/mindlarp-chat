'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, isToolUIPart } from 'ai';
import { AlertCircle, NotebookPen, Sparkles, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Composer } from '@/components/chat/composer';
import { MessageItem } from '@/components/chat/message-item';
import { ModePicker } from '@/components/chat/mode-picker';
import { ModelPicker } from '@/components/chat/model-picker';
import { NotesPicker, type NoteOption } from '@/components/chat/notes-picker';
import { SkillsPicker } from '@/components/chat/skills-picker';
import { TaskPlanCard, TOOL_LABELS, type TaskPlan } from '@/components/chat/tool-part';
import { ProjectIcon } from '@/components/project-icon';
import { AgentSteps, CodingSteps, Spinner } from '@/components/ui/misc';
import { updateConversationSettings } from '@/lib/actions/conversations';
import { MAX_SELECTED_NOTES } from '@/lib/limits';
import { CODE_MODEL, DEFAULT_MODEL, GATEWAY_PROVIDER } from '@/lib/models';
import { isAgentMode, modeMeta } from '@/lib/modes';
import { colorClasses } from '@/lib/project-options';
import type { ChatMode, ChatUIMessage, Conversation, Project, Skill } from '@/lib/types';
import { cn } from '@/lib/utils';

const SUGGESTIONS = [
  'Write a one-page project brief as a PDF',
  'Build a 6-slide pitch deck for a product idea',
  'Draft a launch plan for next month',
  'Make a self-contained HTML status dashboard',
];

export function ChatView({
  conversation,
  initialMessages,
  customSkills,
  project,
  notes,
  sendOnEnter,
}: {
  conversation: Conversation;
  initialMessages: ChatUIMessage[];
  customSkills: Pick<Skill, 'id' | 'name' | 'description'>[];
  project: Pick<Project, 'id' | 'name' | 'icon' | 'color'> | null;
  notes: NoteOption[];
  sendOnEnter: boolean;
}) {
  const router = useRouter();
  const [model, setModel] = useState(conversation.model);
  const [mode, setMode] = useState<ChatMode>(conversation.mode);
  const [enabledSkills, setEnabledSkills] = useState(conversation.enabled_skills);
  const [selectedNotes, setSelectedNotes] = useState<string[]>([]);
  const [actionError, setActionError] = useState('');

  const { messages, sendMessage, regenerate, stop, status, error, clearError } = useChat({
    id: conversation.id,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: `${process.env.NEXT_PUBLIC_BASE_PATH || ''}/api/chat`,
    }),
    onFinish: () => router.refresh(),
  });

  const streaming = status === 'streaming' || status === 'submitted';
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const agentWorking = streaming && isAgentMode(mode);
  const coding = mode === 'coding';

  const activeToolLabel = useMemo(() => {
    if (!agentWorking) return '';
    const last = messages[messages.length - 1];
    const running = last?.parts.find(
      (part) =>
        isToolUIPart(part) &&
        (part.state === 'input-streaming' || part.state === 'input-available'),
    );
    if (!running || !isToolUIPart(running)) return '';
    const name = 'toolName' in running ? running.toolName : running.type.replace(/^tool-/, '');
    return TOOL_LABELS[name] ?? name;
  }, [agentWorking, messages]);

  const latestPlan = useMemo<TaskPlan | null>(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      for (const part of messages[i].parts) {
        if (
          isToolUIPart(part) &&
          part.type === 'tool-setTaskPlan' &&
          part.state === 'output-available'
        ) {
          const output = part.output as TaskPlan | undefined;
          if (output?.steps) return output;
        }
      }
    }
    return null;
  }, [messages]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element && stickToBottom.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages, status]);

  const errorMessage = useMemo(() => {
    if (!error) return '';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      return parsed.error ?? error.message;
    } catch {
      return error.message;
    }
  }, [error]);

  async function patchConversation(
    patch: Partial<Pick<Conversation, 'model' | 'provider' | 'mode' | 'enabled_skills'>>,
  ) {
    const result = await updateConversationSettings(conversation.id, patch);
    if (!result.ok) setActionError(result.error);
  }

  function handleSelectModel(nextModel: string) {
    setModel(nextModel);
    void patchConversation({ provider: GATEWAY_PROVIDER, model: nextModel });
  }

  function handleToggleSkill(key: string) {
    const next = enabledSkills.includes(key)
      ? enabledSkills.filter((entry) => entry !== key)
      : [...enabledSkills, key];
    setEnabledSkills(next);
    void patchConversation({ enabled_skills: next });
  }

  function handleModeChange(next: ChatMode) {
    setMode(next);
    const patch: Partial<Pick<Conversation, 'mode' | 'model' | 'provider'>> = { mode: next };
    if (next === 'coding' && (!model || model === DEFAULT_MODEL)) {
      setModel(CODE_MODEL);
      patch.model = CODE_MODEL;
      patch.provider = GATEWAY_PROVIDER;
    }
    void patchConversation(patch);
  }

  function handleToggleNote(id: string) {
    if (selectedNotes.includes(id)) {
      setSelectedNotes(selectedNotes.filter((entry) => entry !== id));
      return;
    }
    if (selectedNotes.length >= MAX_SELECTED_NOTES) {
      setActionError(`Up to ${MAX_SELECTED_NOTES} notes per message.`);
      return;
    }
    setSelectedNotes([...selectedNotes, id]);
  }

  function handleSend(text: string, files: File[]) {
    setActionError('');
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    const noteIds = selectedNotes;
    setSelectedNotes([]);
    void sendMessage({ text, files: transfer.files }, { body: { noteIds } });
  }

  const noteContext =
    selectedNotes.length > 0 ? (
      <>
        {selectedNotes.map((id) => {
          const note = notes.find((entry) => entry.id === id);
          if (!note) return null;
          return (
            <span
              key={id}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1 text-xs"
            >
              <NotebookPen size={11} className="text-muted" />
              {note.title}
              <button
                type="button"
                aria-label={`Remove note ${note.title}`}
                onClick={() => handleToggleNote(id)}
                className="cursor-pointer text-muted hover:text-ink"
              >
                <X size={11} />
              </button>
            </span>
          );
        })}
      </>
    ) : undefined;

  const composerBlock = (
    <div className="mx-auto w-full max-w-3xl">
      {coding && latestPlan && <TaskPlanCard plan={latestPlan} className="mb-2" />}
      {agentWorking && (
        <div
          className={cn(
            'rise-in mb-2 flex items-center gap-2.5 rounded-md border px-3 py-1.5 text-xs font-medium',
            coding
              ? 'mode-coding-banner border-line bg-surface text-muted'
              : 'border-line bg-surface text-muted',
          )}
        >
          {coding ? <CodingSteps /> : <AgentSteps />}
          <span>{activeToolLabel ? `${activeToolLabel}…` : 'Agent is working…'}</span>
          <span
            className={cn(
              'ml-auto h-0.5 w-16 rounded-full bg-accent/20',
              coding ? 'mode-coding-track' : 'agent-track',
            )}
            aria-hidden
          />
        </div>
      )}
      <Composer
        streaming={streaming}
        sendOnEnter={sendOnEnter}
        context={noteContext}
        onSend={handleSend}
        onStop={() => void stop()}
        toolbar={
          <>
            <ModelPicker currentModel={model} onSelect={handleSelectModel} />
            <NotesPicker notes={notes} selected={selectedNotes} onToggle={handleToggleNote} />
            <SkillsPicker
              enabled={enabledSkills}
              customSkills={customSkills}
              onToggle={handleToggleSkill}
            />
            <ModePicker mode={mode} onChange={handleModeChange} />
          </>
        }
      />
      <p className="mt-2 text-center text-[11px] text-muted/75">
        {isAgentMode(mode)
          ? modeMeta(mode).description
          : 'Enter to send · Shift+Enter for a new line'}
      </p>
    </div>
  );

  return (
    <div className={cn('flex h-full min-w-0 flex-col', coding && 'mode-coding-shell')}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line/70 bg-paper px-4 md:px-5">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
          {conversation.title}
        </h1>
        {isAgentMode(mode) && (
          <span
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[11px] font-medium',
              coding ? 'mode-coding-badge' : 'bg-surface text-muted',
            )}
          >
            {coding ? <CodingSteps /> : <AgentSteps />}
            {modeMeta(mode).label}
          </span>
        )}
        {project && (
          <a
            href={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/projects/${project.id}`}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
              colorClasses(project.color).soft,
              colorClasses(project.color).text,
            )}
          >
            <ProjectIcon icon={project.icon} size={12} />
            <span className="hidden sm:inline">{project.name}</span>
          </a>
        )}
      </header>

      {(errorMessage || actionError) && (
        <div className="rise-in flex items-start gap-2 border-b border-line bg-danger/5 px-4 py-2.5 text-[13px] md:px-5">
          <AlertCircle size={15} className="mt-0.5 shrink-0 text-danger" />
          <p className="flex-1">{errorMessage || actionError}</p>
          <button
            type="button"
            aria-label="Dismiss error"
            className="cursor-pointer text-muted hover:text-ink"
            onClick={() => {
              clearError();
              setActionError('');
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {messages.length === 0 ? (
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            stickToBottom.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          }}
          className="relative min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center px-4 py-10 text-center md:px-6">
            <Sparkles size={32} strokeWidth={1.5} className="text-accent" />
            <h2 className="mt-4 font-display text-[2.75rem] leading-[1.05] text-ink sm:text-[3.25rem]">
              How can I help?
            </h2>
            <div className="mt-8 w-full max-w-2xl text-left">{composerBlock}</div>
            <div className="mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => handleSend(suggestion, [])}
                  className="cursor-pointer rounded-full border border-line bg-transparent px-3.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-surface hover:text-ink"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div
            ref={scrollRef}
            onScroll={(event) => {
              const element = event.currentTarget;
              stickToBottom.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 80;
            }}
            className="relative min-h-0 flex-1 overflow-y-auto"
          >
            {isAgentMode(mode) && (
              <div
                aria-hidden
                className={cn(
                  'agent-ambient',
                  coding ? 'agent-ambient-coding' : 'agent-ambient-agent',
                  agentWorking && 'agent-ambient-active',
                )}
              />
            )}
            <div className="relative mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-7 md:px-6">
              {messages.map((message, index) => (
                <MessageItem
                  key={message.id}
                  message={message as ChatUIMessage}
                  isLast={index === messages.length - 1}
                  streaming={streaming}
                  onRegenerate={(messageId) => void regenerate({ messageId })}
                />
              ))}
              {status === 'submitted' && (
                <div className="flex w-fit items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-[13px] text-muted">
                  {coding ? (
                    <>
                      <CodingSteps /> Coding agent is planning…
                    </>
                  ) : isAgentMode(mode) ? (
                    <>
                      <AgentSteps /> Agent is planning…
                    </>
                  ) : (
                    <>
                      <Spinner /> Thinking…
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="shrink-0 bg-paper px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 md:px-6">
            {composerBlock}
          </div>
        </>
      )}
    </div>
  );
}
