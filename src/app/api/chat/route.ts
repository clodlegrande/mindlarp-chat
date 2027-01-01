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
  deleteMessagesFrom,
  finishUsage,
  latestUserNoteIds,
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
    const { data } = await supabase
      .schema('chat')
      .from('projects')
      .select('*')
      .eq('id', conversation.project_id)
      .maybeSingle();
    project = (data as Project) ?? null;
    if (project) {
      const { data: files } = await supabase
        .schema('chat')
        .from('project_files')
        .select('*')
        .eq('project_id', project.id)
        .limit(MAX_PROJECT_FILES_PER_USER);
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
    const { data } = await supabase
      .schema('chat')
      .from('skills')
      .select('*')
      .in('id', customSkillIds)
      .limit(MAX_ENABLED_SKILLS);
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

  // Claim the quota slot BEFORE any mutation (regenerate deletes the old
  // answer, submit persists the message): a 429/503 must not destroy data.
  const quota = await reserveRequest({
    user,
    conversationId: conversation.id,
    provider: GATEWAY_PROVIDER,
    model: modelId,
    mode,
    skills: conversationSkills,
  });
  if (!quota.ok) {
    if (quota.reason === 'unavailable') {
      return Response.json({ error: quota.message }, { status: 503 });
    }
    const error =
      quota.cap === 'coding'
        ? `Weekly Agent & Coding limit reached (${quota.limit} runs/week on the ${quota.subscription.planName} plan). Upgrade on the billing page for 250–2,500 requests/week with no coding cap.`
        : `Weekly limit reached (${quota.limit} requests/week on the ${quota.subscription.planName} plan). Upgrade on the billing page to raise your weekly quota.`;
    return Response.json(
      {
        error,
        code: 'quota_exceeded',
        limit: quota.limit,
        used: quota.used,
        window: quota.window,
        cap: quota.cap,
        plan: quota.subscription.planName,
      },
      { status: 429 },
    );
  }

  const releaseReservation = () =>
    finishUsage(quota.usageId, {
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      status: 'error',
    }).catch(() => {});

  let uiMessages: ChatUIMessage[];
  let selectedNoteIds: string[] = [];
  try {
    if (regenerateMessageId) {
      await deleteMessagesFrom(conversation.id, regenerateMessageId);
      uiMessages = await loadMessages(conversation.id);
      selectedNoteIds = await latestUserNoteIds(conversation.id);
    } else {
      const incoming = incomingMessage;
      if (!incoming) {
        await releaseReservation();
        return Response.json({ error: 'Expected a user message.' }, { status: 400 });
      }
      const previous = await loadMessages(conversation.id);
      let stored: ChatUIMessage;
      try {
        stored = await persistUserMessage(conversation.id, user.id, incoming, requestedNoteIds);
      } catch (error) {
        if (error instanceof ChatInputError) {
          await releaseReservation();
          return Response.json({ error: error.message }, { status: 400 });
        }
        throw error;
      }
      selectedNoteIds = requestedNoteIds;
      uiMessages = [...previous, stored];

      const text = stored.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join(' ');
      const title = conversation.title === 'New chat' ? titleFromText(text) : undefined;
      await touchConversation(conversation.id, title);
    }
  } catch (error) {
    await releaseReservation();
    throw error;
  }

  if (uiMessages.length === 0) {
    await releaseReservation();
    return Response.json({ error: 'Nothing to respond to.' }, { status: 400 });
  }

  uiMessages = trimPromptHistory(uiMessages);

  const validated = await validateUIMessages({
    messages: uiMessages,
    tools: validationTools,
  }).catch(() => uiMessages);

  let selectedNotes: Pick<Note, 'title' | 'content'>[] = [];
  if (selectedNoteIds.length > 0) {
    const { data: noteRows } = await supabase
      .schema('chat')
      .from('notes')
      .select('id,title,content')
      .eq('user_id', user.id)
      .in('id', selectedNoteIds)
      .limit(selectedNoteIds.length);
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

  const modelMessages = await convertToModelMessages(validated);

  const startedAt = Date.now();
  let streamError: string | null = null;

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
    maxOutputTokens: effectiveMaxOutputTokens(quota.subscription, Number(settings.max_tokens)),
    topP: Math.min(Math.max(Number(settings.top_p) || 1, 0), 1),
    abortSignal: request.signal,
    experimental_download: attachmentDownload(),
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: uiMessages,
      sendReasoning: true,
      onError: (error) => {
        console.error('[chat] model stream failed:', error);
        streamError = 'The model request failed.';
        return streamError;
      },
      onEnd: async ({ messages, isAborted }) => {
        const usage = await Promise.resolve(result.totalUsage).catch(() => undefined);
        const promptTokens = usage?.inputTokens ?? 0;
        const completionTokens = usage?.outputTokens ?? 0;
        const status = streamError ? 'error' : isAborted ? 'stopped' : 'complete';
        const latencyMs = Date.now() - startedAt;

        const responseMessage = messages[messages.length - 1];
        try {
          if (responseMessage?.role === 'assistant') {
            await persistAssistantMessage(conversation.id, user.id, responseMessage, {
              provider: GATEWAY_PROVIDER,
              model: modelId,
              status,
              error: streamError ?? undefined,
              promptTokens,
              completionTokens,
            });
          }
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
}
