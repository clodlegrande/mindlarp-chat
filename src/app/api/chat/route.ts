import { estimateTokens, instructionTokens } from '@/lib/ai/token-budget';
import { quotaMeter } from '@/lib/quota';
import { randomUUID } from 'node:crypto';
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  toUIMessageStream,
  validateUIMessages,
} from 'ai';

import { attachmentDownload } from '@/lib/ai/attachment-download';
import { resolveGatewayKey } from '@/lib/ai/gateway';
import { resolveLanguageModel } from '@/lib/ai/providers';
import { buildSystemPrompt } from '@/lib/ai/system-prompt';
import { buildTools } from '@/lib/ai/tools';
import { loadSettings } from '@/lib/auth';
import {
  ChatInputError,
  regenerationContext,
  finishUsage,
  loadConversation,
  loadMessages,
  persistAssistantMessage,
  persistUserMessage,
  touchConversation,
  validateUserMessageInput,
} from '@/lib/chat-store';
import { PayloadTooLargeError, readJsonBody } from '@/lib/http';
import {
  MAX_CHAT_BODY_BYTES,
  MAX_ENABLED_SKILLS,
  MAX_HISTORY_MESSAGES,
  MAX_PROJECT_FILES_PER_USER,
  MAX_PROMPT_HISTORY_CHARS,
} from '@/lib/limits';
import {
  CODE_MODEL,
  DEFAULT_MODEL,
  GATEWAY_PROVIDER,
  isAllowedModel,
  normalizeModelId,
} from '@/lib/models';
import { parseNoteIds } from '@/lib/notes';
import { builtinSkill, BUILTIN_SKILLS } from '@/lib/skills';
import { effectiveMaxOutputTokens, maxModelSteps, reserveRequest } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import type { ChatUIMessage, Note, Project, ProjectFile, Skill } from '@/lib/types';
import { titleFromText } from '@/lib/utils';

export const maxDuration = 300;

interface ChatRequestBody {
  id: string;
  messages: ChatUIMessage[];
  trigger?: 'submit-message' | 'regenerate-message';
  messageId?: string;
  noteIds?: unknown;
}

function trimPromptHistory(messages: ChatUIMessage[]): ChatUIMessage[] {
  const kept: ChatUIMessage[] = [];
  let chars = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (kept.length >= MAX_HISTORY_MESSAGES) break;
    const message = messages[index];
    let size = 0;
    try {
      size = JSON.stringify(message.parts ?? []).length;
    } catch {
      size = MAX_PROMPT_HISTORY_CHARS + 1;
    }
    if (kept.length > 0 && chars + size > MAX_PROMPT_HISTORY_CHARS) break;
    kept.push(message);
    chars += size;
  }
  return kept.reverse();
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(request, MAX_CHAT_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return Response.json({ error: 'Request body is too large.' }, { status: 413 });
    }
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  const body = rawBody as Partial<ChatRequestBody>;
  if (typeof body.id !== 'string' || !body.id.trim()) {
    return Response.json({ error: 'Expected a conversation id.' }, { status: 400 });
  }
  const conversation = await loadConversation(body.id);
  if (!conversation) {
    return Response.json({ error: 'Conversation not found.' }, { status: 404 });
  }

  const settings = await loadSettings(user.id);
  const gateway = resolveGatewayKey();
  if (!gateway) {
    return Response.json(
      { error: 'The model service is not configured yet. Please try again later.' },
      { status: 503 },
    );
  }

  const mode = conversation.mode;
  const modelId = normalizeModelId(
    conversation.model ||
      (mode === 'coding' ? CODE_MODEL : settings.default_model || DEFAULT_MODEL),
  );
  if (!isAllowedModel(modelId)) {
    return Response.json({ error: 'Unknown or unavailable model.' }, { status: 400 });
  }

  let project: Project | null = null;
  let projectFiles: ProjectFile[] = [];
  if (conversation.project_id) {
    const { data, error: projectError } = await supabase
      .schema('chat')
      .from('projects')
      .select('*')
      .eq('id', conversation.project_id)
      .maybeSingle();
    if (projectError)
      return Response.json({ error: 'Could not load the project.' }, { status: 503 });
    project = (data as Project) ?? null;
    if (project) {
      const { data: files, error: filesError } = await supabase
        .schema('chat')
        .from('project_files')
        .select('*')
        .eq('project_id', project.id)
        .limit(MAX_PROJECT_FILES_PER_USER);
      if (filesError)
        return Response.json({ error: 'Could not load project files.' }, { status: 503 });
      projectFiles = (files ?? []) as ProjectFile[];
    }
  }

  const conversationSkills = Array.isArray(conversation.enabled_skills)
    ? conversation.enabled_skills.slice(0, MAX_ENABLED_SKILLS)
    : [];
  const builtinKeys = conversationSkills.filter((entry) => builtinSkill(entry));
  const customSkillIds = conversationSkills
    .filter((entry) => !builtinSkill(entry))
    .slice(0, MAX_ENABLED_SKILLS);
  let customSkills: Skill[] = [];
  if (customSkillIds.length > 0) {
    const { data, error: skillsError } = await supabase
      .schema('chat')
      .from('skills')
      .select('*')
      .in('id', customSkillIds)
      .limit(MAX_ENABLED_SKILLS);
    if (skillsError) return Response.json({ error: 'Could not load skills.' }, { status: 503 });
    customSkills = (data ?? []) as Skill[];
  }

  const origin = new URL(request.url).origin;
  const toolContext = {
    userId: user.id,
    conversationId: conversation.id,
    origin,
    projectFiles: projectFiles.map((file) => ({
      id: file.id,
      name: file.name,
      mime_type: file.mime_type,
      storage_path: file.storage_path,
      extracted_text: file.extracted_text,
    })),
  };
  const tools = buildTools(toolContext, {
    mode,
    enabledSkillKeys: builtinKeys,
  });
  // Validate persisted history against the full tool set so older tool parts
  // stay readable even when a skill is currently disabled.
  const validationTools = buildTools(toolContext, {
    mode: 'coding',
    enabledSkillKeys: BUILTIN_SKILLS.map((skill) => skill.key),
  });

  const requestedNoteIds = parseNoteIds(body.noteIds);
  if (requestedNoteIds === null) {
    return Response.json({ error: 'Invalid note selection.' }, { status: 400 });
  }

  // Validate the untrusted message payload BEFORE claiming quota, so malformed
  // or oversized input never consumes a request or reaches storage.
  let regenerateMessageId: string | null = null;
  let incomingMessage: ChatUIMessage | null = null;
  if (body.trigger === 'regenerate-message') {
    if (typeof body.messageId !== 'string' || !body.messageId || body.messageId.length > 256) {
      return Response.json({ error: 'Expected a message id to regenerate.' }, { status: 400 });
    }
    regenerateMessageId = body.messageId;
  } else {
    const incoming = Array.isArray(body.messages)
      ? body.messages[body.messages.length - 1]
      : undefined;
    if (!incoming || typeof incoming !== 'object' || incoming.role !== 'user') {
      return Response.json({ error: 'Expected a user message.' }, { status: 400 });
    }
    try {
      validateUserMessageInput(incoming);
    } catch (error) {
      if (error instanceof ChatInputError) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }
    incomingMessage = incoming;
  }

  const context = regenerateMessageId
    ? regenerationContext(await loadMessages(conversation.id), regenerateMessageId)
    : null;
  if (regenerateMessageId && !context) {
    return Response.json(
      { error: 'The conversation changed. Refresh before retrying.' },
      { status: 409 },
    );
  }
  const previous = context?.messages ?? (await loadMessages(conversation.id));
  const selectedNoteIds = context?.noteIds ?? requestedNoteIds;
  let selectedNotes: Pick<Note, 'title' | 'content'>[] = [];
  if (selectedNoteIds.length > 0) {
    const { data: noteRows, error: noteError } = await supabase
      .schema('chat')
      .from('notes')
      .select('id,title,content')
      .eq('user_id', user.id)
      .in('id', selectedNoteIds)
      .limit(selectedNoteIds.length);
    if (noteError) return Response.json({ error: 'Could not load notes.' }, { status: 503 });
    const notesById = new Map(
      ((noteRows ?? []) as { id: string; title: string; content: string }[]).map((note) => [
        note.id,
        note,
      ]),
    );
    selectedNotes = selectedNoteIds
      .map((id) => notesById.get(id))
      .filter((note): note is { id: string; title: string; content: string } => Boolean(note))
      .map((note) => ({ title: note.title, content: note.content }));
  }

  const system = buildSystemPrompt({
    settings,
    project,
    projectFiles,
    enabledSkillKeys: builtinKeys,
    customSkills,
    notes: selectedNotes,
    mode,
  });

  const instructions = instructionTokens(system, tools);
  const preview = trimPromptHistory(incomingMessage ? [...previous, incomingMessage] : previous);
  const inputTokens =
    instructions + estimateTokens(preview.map(({ role, parts }) => ({ role, parts })));
  // Reserve before writing anything, and release on any failure before streaming.
  const quota = await reserveRequest({
    user,
    conversationId: conversation.id,
    provider: GATEWAY_PROVIDER,
    model: modelId,
    mode,
    skills: conversationSkills,
    inputTokens,
    outputTokens: Number(settings.max_tokens),
    hasTools: Object.keys(tools).length > 0,
  });
  if (!quota.ok) {
    if (quota.reason === 'unavailable') {
      return Response.json({ error: quota.message }, { status: 503 });
    }
    const label =
      quota.cap === 'coding'
        ? 'Weekly Agent & Coding'
        : quota.window === '5h'
          ? '5-hour'
          : 'Weekly';
    if (quota.oversized || !quota.retryAt) {
      return Response.json(
        {
          code: 'context_too_large',
          error:
            'This conversation exceeds the ' +
            label +
            ' token budget. Shorten the prompt or start a new chat.',
        },
        { status: 413 },
      );
    }
    const seconds = Math.max(1, Math.ceil((Date.parse(quota.retryAt) - Date.now()) / 1000));
    const percent = quotaMeter(quota.used, quota.limit, quota.retryAt).percent;
    const error =
      label +
      ' limit reached for this prompt (' +
      percent +
      '% used). Shorten the context or check again after ' +
      new Date(quota.retryAt).toUTCString() +
      '.';
    return Response.json(
      {
        error,
        code: 'quota_exceeded',
        percent,
        retryAt: quota.retryAt,
        limit: quota.limit,
        used: quota.used,
        window: quota.window,
        cap: quota.cap,
        plan: quota.subscription.planName,
      },
      { status: 429, headers: { 'Retry-After': String(seconds) } },
    );
  }

  const releaseReservation = () =>
    finishUsage(quota.usageId, {
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      status: 'error',
    }).catch((error) => console.error('[chat] quota release failed', error));

  let uiMessages: ChatUIMessage[];

  try {
    if (context) {
      uiMessages = context.messages;
    } else if (incomingMessage) {
      const stored = await persistUserMessage(
        conversation.id,
        user.id,
        incomingMessage,
        requestedNoteIds,
      );

      uiMessages = [...previous, stored];

      const text = stored.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join(' ');
      const title = conversation.title === 'New chat' ? titleFromText(text) : undefined;
      await touchConversation(conversation.id, title);
    } else {
      throw new ChatInputError('Expected a user message.');
    }

    uiMessages = trimPromptHistory(uiMessages);

    const validated = await validateUIMessages({
      messages: uiMessages,
      tools: validationTools,
    }).catch(() => uiMessages);

    const modelMessages = await convertToModelMessages(validated);

    const startedAt = Date.now();

    const outputLimit = effectiveMaxOutputTokens(quota.subscription, Number(settings.max_tokens));
    let estimatedInput = 0;
    let estimatedOutput = 0;
    let budgetStopped = false;
    const result = streamText({
      model: resolveLanguageModel({
        model: modelId,
        apiKey: gateway.apiKey,
        baseUrl: gateway.baseUrl,
      }),
      system,
      messages: modelMessages,
      tools,
      stopWhen: stepCountIs(maxModelSteps(quota.subscription, mode)),
      temperature: Math.min(Math.max(Number(settings.temperature) || 0, 0), 2),
      maxOutputTokens: Math.min(outputLimit, quota.budget - inputTokens),
      prepareStep: ({ messages, steps }) => {
        const spent = steps.reduce((sum, step) => sum + (step.usage.totalTokens ?? 0), 0);
        const prompt = steps.length ? instructions + estimateTokens(messages) : inputTokens;
        const available = quota.budget - Math.max(spent, estimatedInput + estimatedOutput) - prompt;
        if (available < 1) {
          // Preserve usage for completed steps even if a large tool result
          // leaves no room for another model call.
          budgetStopped = true;
          throw new Error('Token budget reached during tool execution.');
        }
        estimatedInput += prompt;
        return { maxOutputTokens: Math.min(outputLimit, available) };
      },
      onStepEnd: ({ content }) => {
        estimatedOutput += estimateTokens(content);
      },
      topP: Math.min(Math.max(Number(settings.top_p) || 1, 0), 1),
      abortSignal: request.signal,
      experimental_download: attachmentDownload(),
    });

    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        originalMessages: uiMessages,
        generateMessageId: () => regenerateMessageId ?? randomUUID(),
        sendReasoning: true,
        onError: (error) => {
          console.error('[chat] model stream failed:', error);
          return budgetStopped
            ? 'Token limit reached during tool execution.'
            : 'The model request failed.';
        },
        onEnd: async ({ responseMessage, isAborted, isCancelled, outcome }) => {
          const usage = await Promise.resolve(result.totalUsage).catch(() => undefined);
          const promptTokens = usage?.inputTokens ?? (estimatedInput || inputTokens);
          const completionTokens =
            usage?.outputTokens ?? Math.max(estimatedOutput, estimateTokens(responseMessage.parts));
          const stopped = isAborted || isCancelled || request.signal.aborted;
          // Recoverable tool errors also call onError. Use the final SDK outcome.
          const failed =
            outcome.status === 'failed' ||
            (!stopped && (outcome.status !== 'completed' || !responseMessage.parts.length));
          let status: 'complete' | 'error' | 'stopped' = budgetStopped
            ? 'stopped'
            : failed
              ? 'error'
              : stopped
                ? 'stopped'
                : 'complete';
          const latencyMs = Date.now() - startedAt;

          try {
            if (
              status === 'complete' ||
              (!context && status === 'stopped' && responseMessage.parts.length)
            ) {
              await persistAssistantMessage(conversation.id, user.id, responseMessage, {
                replace: Boolean(context),
                provider: GATEWAY_PROVIDER,
                model: modelId,
                status,
                promptTokens,
                completionTokens,
              });
            }
          } catch (error) {
            status = 'error';
            throw error;
          } finally {
            await finishUsage(quota.usageId, {
              promptTokens,
              completionTokens,
              latencyMs,
              status,
            });
          }
          await touchConversation(conversation.id);
        },
      }),
    });
  } catch (error) {
    await releaseReservation();
    if (error instanceof ChatInputError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error('[chat] could not prepare response', error);
    return Response.json(
      { error: 'Could not prepare the response. Please try again.' },
      { status: 503 },
    );
  }
}
