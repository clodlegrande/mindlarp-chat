'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, isToolUIPart } from 'ai';
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  CalendarDays,
  FileText,
  LayoutDashboard,
  Menu,
  NotebookPen,
  PanelLeftOpen,
  Presentation,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Composer } from '@/components/chat/composer';
import { MessageItem } from '@/components/chat/message-item';
import { ModePicker } from '@/components/chat/mode-picker';
import { ModelPicker } from '@/components/chat/model-picker';
import { NotesPicker, type NoteOption } from '@/components/chat/notes-picker';
import { SkillsPicker } from '@/components/chat/skills-picker';
import { TaskPlanCard, TOOL_LABELS, type TaskPlan } from '@/components/chat/tool-part';
import { useShell } from '@/components/layout/app-shell';
import { ProjectIcon } from '@/components/project-icon';
import { AgentSteps, CodingSteps, Spinner } from '@/components/ui/misc';
import { createConversation, updateConversationSettings } from '@/lib/actions/conversations';
import { MAX_SELECTED_NOTES } from '@/lib/limits';
import { CODE_MODEL, DEFAULT_MODEL, GATEWAY_PROVIDER } from '@/lib/models';
import { isAgentMode, modeMeta } from '@/lib/modes';
import { colorClasses } from '@/lib/project-options';
import type { ChatMode, ChatUIMessage, Conversation, Project, Skill } from '@/lib/types';
import { cn } from '@/lib/utils';

const SUGGESTIONS = [
  {
    title: 'Project brief PDF',
    subtitle: 'One-page executive summary',
    prompt: 'Write a one-page project brief as a PDF',
    icon: FileText,
  },
  {
    title: '6-slide pitch deck',
    subtitle: 'Presentation for a new product idea',
    prompt: 'Build a 6-slide pitch deck for a product idea',
    icon: Presentation,
  },
  {
    title: 'Monthly launch plan',
    subtitle: 'Milestones, channels and rollout steps',
    prompt: 'Draft a launch plan for next month',
    icon: CalendarDays,
  },
  {
    title: 'HTML status dashboard',
    subtitle: 'Self-contained interactive metrics view',
    prompt: 'Make a self-contained HTML status dashboard',
    icon: LayoutDashboard,
  },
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
  const { openDrawer, sidebarCollapsed, expandSidebar, quota, openUpgrade } = useShell();
  const [model, setModel] = useState(conversation.model);
  const [mode, setMode] = useState<ChatMode>(conversation.mode);
  const [enabledSkills, setEnabledSkills] = useState(conversation.enabled_skills);
  const [selectedNotes, setSelectedNotes] = useState<string[]>([]);
  const [actionError, setActionError] = useState('');
  const [creatingChat, setCreatingChat] = useState(false);

  const previousAnswer = useRef<ChatUIMessage | null>(null);
  const { messages, setMessages, sendMessage, regenerate, stop, status, error, clearError } =
    useChat({
      id: conversation.id,
      messages: initialMessages,
      transport: new DefaultChatTransport({
        api: `${process.env.NEXT_PUBLIC_BASE_PATH || ''}/api/chat`,
      }),
      onFinish: ({ isError, isAbort, message }) => {
        const previous = previousAnswer.current;
        previousAnswer.current = null;
        if (previous && (isError || isAbort || !message.parts.length)) {
          setMessages((current) =>
            current.at(-1)?.role === 'assistant'
              ? [...current.slice(0, -1), previous]
              : [...current, previous],
          );
        }
        router.refresh();
      },
    });

  const streaming = status === 'streaming' || status === 'submitted';
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);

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
    if (messages.length && element && stickToBottom.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages, status]);

  const { errorMessage, isQuotaError } = useMemo(() => {
    if (!error) return { errorMessage: '', isQuotaError: false };
    try {
      const parsed = JSON.parse(error.message) as { error?: string; code?: string };
      const msg = parsed.error ?? error.message;
      return {
        errorMessage: msg,
        isQuotaError: parsed.code === 'quota_exceeded' || /limit reached/i.test(msg),
      };
    } catch {
      return {
        errorMessage: error.message,
        isQuotaError: /limit reached/i.test(error.message),
      };
    }
  }, [error]);

  async function patchConversation(
    patch: Partial<Pick<Conversation, 'model' | 'provider' | 'mode' | 'enabled_skills'>>,
  ) {
    const result = await updateConversationSettings(conversation.id, patch);
    if (!result.ok) setActionError(result.error);
  }

  async function handleQuickNewChat() {
    if (creatingChat) return;
    if (messages.length === 0) {
      document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus();
      return;
    }
    setCreatingChat(true);
    const result = await createConversation(project?.id);
    setCreatingChat(false);
    if (result.ok && result.data) {
      router.push(`/${result.data}`);
    } else if (!result.ok) {
      setActionError(result.error);
    }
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
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs"
            >
              <NotebookPen size={12.1} className="text-accent" />
              {note.title}
              <button
                type="button"
                aria-label={`Remove note ${note.title}`}
                onClick={() => handleToggleNote(id)}
                className="cursor-pointer text-muted hover:text-ink"
              >
                <X size={12.1} />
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
        <div className="glass shimmer rise-in mb-3 flex items-center gap-2.5 rounded-full px-4 py-2 text-xs font-medium text-muted">
          {coding ? <CodingSteps /> : <AgentSteps />}
          <span>{activeToolLabel ? `${activeToolLabel}…` : 'Agent is working…'}</span>
          <span className="agent-track ml-auto h-0.5 w-16 rounded-full bg-ink/15" aria-hidden />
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
      {isAgentMode(mode) ? (
        <p className="mt-2 text-center text-[0.6875rem] text-muted">
          {modeMeta(mode).description}
          {!quota.active && (
            <>
              {' · '}
              <button
                type="button"
                onClick={() =>
                  openUpgrade(
                    'Free allows 5 Agent/Coding runs per week. Unlock 250–2,500/wk & 2× deeper steps.',
                  )
                }
                className="cursor-pointer font-medium text-accent hover:underline"
              >
                5/wk on Free — unlock 250+/wk & 2× steps →
              </button>
            </>
          )}
        </p>
      ) : (
        <p className="mt-2 hidden text-center text-[0.6875rem] text-muted/75 sm:block">
          Enter to send · Shift+Enter for a new line
        </p>
      )}
    </div>
  );

  const errorBanner =
    errorMessage || actionError ? (
      <div className="glass rise-in sticky top-15 z-10 mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-danger/10 px-4 py-2.5 text-[0.8125rem] md:mx-5">
        <AlertCircle size={16.5} className="shrink-0 text-danger" />
        <p className="min-w-0 flex-1">{errorMessage || actionError}</p>
        {isQuotaError && !quota.active && (
          <button
            type="button"
            onClick={() => openUpgrade('Raise your weekly quota up to 2,500 requests/week.')}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 bg-action px-3 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90"
          >
            <Sparkles size={13.2} />
            Upgrade now
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss error"
          className="cursor-pointer text-muted hover:text-ink"
          onClick={() => {
            clearError();
            setActionError('');
          }}
        >
          <X size={15.4} />
        </button>
      </div>
    ) : null;

  return (
    <div className="chat-ambient relative flex h-full min-w-0 flex-col">
      <header className="glass absolute inset-x-0 top-0 z-20 flex h-13 items-center gap-1.5 rounded-none border-x-0 border-t-0 px-2.5 sm:h-14 sm:gap-2 sm:px-4 md:px-5">
        <button
          type="button"
          onClick={openDrawer}
          aria-label="Open menu"
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink lg:hidden"
        >
          <Menu size={19.8} />
        </button>
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={expandSidebar}
            title="Show sidebar"
            aria-label="Show sidebar"
            className="hidden h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink lg:flex"
          >
            <PanelLeftOpen size={18.7} />
          </button>
        )}
        <ModelPicker currentModel={model} onSelect={handleSelectModel} />
        {messages.length > 0 && (
          <h1 className="hidden min-w-0 flex-1 truncate text-sm text-muted sm:block">
            {conversation.title}
          </h1>
        )}
        {!quota.active && messages.length === 0 && (
          <button
            type="button"
            onClick={() => openUpgrade()}
            className="hidden h-8 shrink-0 cursor-pointer items-center gap-1.5 border border-accent/30 bg-accent/10 px-3.5 text-xs font-medium text-accent transition-colors hover:bg-accent/15 sm:mx-auto sm:inline-flex"
          >
            <Sparkles size={13.2} className="shrink-0" />
            <span>Get Pro · 250/wk</span>
          </button>
        )}
        <div
          className={cn(
            'flex shrink-0 items-center gap-1.5 sm:gap-2',
            (quota.active || messages.length > 0) && 'ml-auto',
            !quota.active && messages.length === 0 && 'ml-auto sm:ml-0',
          )}
        >
          {isAgentMode(mode) && (
            <span className="glass flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-ink sm:px-3 sm:py-1.5">
              {coding ? <CodingSteps /> : <AgentSteps />}
              <span className="hidden xs:inline sm:inline">{modeMeta(mode).short}</span>
            </span>
          )}
          {project && (
            <a
              href={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/projects/${project.id}`}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium sm:px-3 sm:py-1.5',
                colorClasses(project.color).soft,
                colorClasses(project.color).text,
              )}
            >
              <ProjectIcon icon={project.icon} size={13.2} />
              <span className="hidden sm:inline">{project.name}</span>
            </a>
          )}
          {!quota.active && (
            <button
              type="button"
              onClick={() => openUpgrade()}
              className={cn(
                'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 border border-accent/30 bg-accent/10 px-3 text-xs font-medium text-accent transition-colors hover:bg-accent/15',
                messages.length === 0 && 'sm:hidden',
              )}
            >
              <Sparkles size={13.2} className="shrink-0" />
              <span>Upgrade</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleQuickNewChat()}
            disabled={creatingChat}
            aria-label="Start new chat"
            title="New chat"
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors hover:bg-well hover:text-ink disabled:opacity-50 lg:hidden"
          >
            {creatingChat ? <Spinner className="h-3.5 w-3.5" /> : <SquarePen size={17.6} />}
          </button>
        </div>
        <span
          aria-hidden
          className=" absolute bottom-0 left-0 h-[1.5px] bg-accent/70 transition-[width] duration-150"
          style={{ width: `${scrollProgress}%` }}
        />
      </header>

      {messages.length === 0 ? (
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            stickToBottom.current =
              element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          }}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto pt-13 sm:pt-14"
        >
          {errorBanner}
          <div aria-hidden className="sky-band welcome-sky shrink-0" />
          <div className="mx-auto flex w-full max-w-3xl grow flex-col items-center justify-center px-3.5 py-6 sm:px-6 sm:py-10">
            <h2 className="word-in welcome-title text-center text-balance text-ink">
              {"What's on your mind today?".split(' ').map((word, index, words) => (
                <span
                  key={index}
                  className={index === words.length - 1 ? 'text-accent' : undefined}
                >
                  {word}
                  {index < words.length - 1 ? String.fromCharCode(160) : ''}
                </span>
              ))}
            </h2>
            <div className="mt-6 w-full max-w-2xl text-left sm:mt-8">{composerBlock}</div>
            <div className="stagger mt-4 grid w-full max-w-2xl grid-cols-1 border-t border-line sm:mt-6 sm:grid-cols-2 sm:gap-x-5">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion.prompt}
                  type="button"
                  onClick={() => handleSend(suggestion.prompt, [])}
                  className="group flex min-w-0 cursor-pointer items-center gap-3 border-b border-line px-1 py-2.5 text-left transition-colors hover:bg-accent-soft sm:py-3"
                >
                  <span className="flex w-7 shrink-0 justify-center text-accent">
                    <suggestion.icon size={16.5} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.8125rem] font-medium text-ink sm:text-sm">
                      {suggestion.title}
                    </span>
                    <span className="block truncate text-xs text-muted">{suggestion.subtitle}</span>
                  </span>
                  <ArrowUpRight
                    size={15.4}
                    className="shrink-0 text-muted/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink"
                  />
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
              const stick = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
              stickToBottom.current = stick;
              setShowScrollDown(!stick);
              const max = element.scrollHeight - element.clientHeight;
              setScrollProgress(max > 0 ? (element.scrollTop / max) * 100 : 0);
            }}
            className="relative min-h-0 flex-1 overflow-y-auto pt-13 pb-48 sm:pt-14"
          >
            {errorBanner}
            <div className="thread-stagger relative mx-auto flex w-full max-w-3xl flex-col gap-7 px-3.5 py-6 sm:gap-8 sm:px-6 sm:py-8">
              {messages.map((message, index) => (
                <MessageItem
                  key={message.id}
                  message={message as ChatUIMessage}
                  isLast={index === messages.length - 1}
                  streaming={streaming}
                  onRegenerate={(messageId) => {
                    previousAnswer.current = message as ChatUIMessage;
                    void regenerate({ messageId });
                  }}
                />
              ))}
              {status === 'submitted' && (
                <div className="glass shimmer flex w-fit items-center gap-2 rounded-full px-4 py-2 text-[0.8125rem] text-muted">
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

          <div className="composer-dock pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pt-8 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8">
            <div className="pointer-events-auto relative">
              {showScrollDown && (
                <button
                  type="button"
                  aria-label="Scroll to latest messages"
                  title="Scroll to latest"
                  onClick={() => {
                    const element = scrollRef.current;
                    if (element) {
                      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
                    }
                    stickToBottom.current = true;
                    setShowScrollDown(false);
                  }}
                  className="glass rise-in absolute -top-12 left-1/2 flex h-9 w-9 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full text-ink hover:bg-ink/10"
                >
                  <ArrowDown size={17.6} />
                </button>
              )}
              {composerBlock}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
