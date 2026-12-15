import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  toUIMessageStream,
  validateUIMessages,
} from 'ai';

import { resolveGatewayKey } from '@/lib/ai/gateway';
import { resolveLanguageModel } from '@/lib/ai/providers';
import { buildSystemPrompt } from '@/lib/ai/system-prompt';
import { buildTools } from '@/lib/ai/tools';
import { loadSettings } from '@/lib/auth';
import {
  ChatInputError,
  deleteMessagesFrom,
  finishUsage,
  loadConversation,
  loadMessages,
  persistAssistantMessage,
  persistUserMessage,
  touchConversation,
} from '@/lib/chat-store';
import { CODE_MODEL, DEFAULT_MODEL, GATEWAY_PROVIDER, normalizeModelId } from '@/lib/models';
import { builtinSkill, BUILTIN_SKILLS } from '@/lib/skills';
import { reserveRequest } from '@/lib/subscription';
import { createClient } from '@/lib/supabase/server';
import type { ChatUIMessage, Project, ProjectFile, Skill } from '@/lib/types';
import { titleFromText } from '@/lib/utils';

export const maxDuration = 300;

interface ChatRequestBody {
  id: string;
  messages: ChatUIMessage[];
  trigger?: 'submit-message' | 'regenerate-message';
  messageId?: string;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: ChatRequestBody;
  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  if (!body || typeof body.id !== 'string') {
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
        .eq('project_id', project.id);
      projectFiles = (files ?? []) as ProjectFile[];
    }
  }

  const builtinKeys = conversation.enabled_skills.filter((entry) => builtinSkill(entry));
  const customSkillIds = conversation.enabled_skills.filter((entry) => !builtinSkill(entry));
  let customSkills: Skill[] = [];
  if (customSkillIds.length > 0) {
    const { data } = await supabase
      .schema('chat')
      .from('skills')
      .select('*')
      .in('id', customSkillIds);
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

  let uiMessages: ChatUIMessage[];
  if (body.trigger === 'regenerate-message' && body.messageId) {
    await deleteMessagesFrom(conversation.id, body.messageId);
    uiMessages = await loadMessages(conversation.id);
  } else {
    const incoming = Array.isArray(body.messages)
      ? body.messages[body.messages.length - 1]
      : undefined;
    if (!incoming || typeof incoming !== 'object' || incoming.role !== 'user') {
      return Response.json({ error: 'Expected a user message.' }, { status: 400 });
    }
    const previous = await loadMessages(conversation.id);
    let stored: ChatUIMessage;
    try {
      stored = await persistUserMessage(conversation.id, user.id, incoming);
    } catch (error) {
      if (error instanceof ChatInputError) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }
    uiMessages = [...previous, stored];

    const text = stored.parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(' ');
    const title = conversation.title === 'New chat' ? titleFromText(text) : undefined;
    await touchConversation(conversation.id, title);
  }

  if (uiMessages.length === 0) {
    return Response.json({ error: 'Nothing to respond to.' }, { status: 400 });
  }

  const validated = await validateUIMessages({
    messages: uiMessages,
    tools: validationTools,
  }).catch(() => uiMessages);

  const system = buildSystemPrompt({
    settings,
    project,
    projectFiles,
    enabledSkillKeys: builtinKeys,
    customSkills,
    mode,
  });

  const modelMessages = await convertToModelMessages(validated);

  // Claim the quota slot before the stream opens: the row is written inside a
  // per-user advisory lock, so parallel requests cannot all pass a stale count.
  const quota = await reserveRequest({
    user,
    conversationId: conversation.id,
    provider: GATEWAY_PROVIDER,
    model: modelId,
    mode,
    skills: conversation.enabled_skills,
  });
  if (!quota.ok) {
    if (quota.reason === 'unavailable') {
      return Response.json({ error: quota.message }, { status: 503 });
    }
    const error =
      quota.window === 'week'
        ? `Weekly coding limit reached (${quota.limit} coding requests on the ${quota.subscription.planName} plan). Upgrade on the billing page to raise it.`
        : `Daily limit reached (${quota.limit} requests on the ${quota.subscription.planName} plan). Upgrade on the billing page to raise it.`;
    return Response.json(
      {
        error,
        code: 'quota_exceeded',
        limit: quota.limit,
        used: quota.used,
        window: quota.window,
        plan: quota.subscription.planName,
      },
      { status: 429 },
    );
  }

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
    stopWhen: stepCountIs(mode === 'coding' ? 24 : mode === 'agent' ? 12 : 6),
    temperature: settings.temperature,
    maxOutputTokens: settings.max_tokens,
    topP: settings.top_p,
    abortSignal: request.signal,
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: uiMessages,
      sendReasoning: true,
      onError: (error) => {
        streamError = error instanceof Error ? error.message : 'The model request failed.';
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
