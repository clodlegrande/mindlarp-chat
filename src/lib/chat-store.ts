import 'server-only';

import { randomUUID } from 'node:crypto';

import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { loadSettings } from '@/lib/auth';
import { MAX_ATTACHMENT_TOTAL_BYTES, MAX_HISTORY_MESSAGES } from '@/lib/limits';
import { DEFAULT_MODEL, GATEWAY_PROVIDER, isAllowedModel, normalizeModelId } from '@/lib/models';
import { parseNoteIds } from '@/lib/notes';
import type { ChatUIMessage, Conversation, MessageRow, MessageStatus, Project } from '@/lib/types';
import { isUnsafeStoragePath, safeStorageContentType } from '@/lib/utils';

const SIGNED_URL_TTL = 3600;
const ATTACHMENT_BUCKET = 'chat-attachments';
const MAX_FILES = 6;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 100_000;

/** Client-input problem (bad attachment, id collision) — maps to 400, not 500. */
export class ChatInputError extends Error {}

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Insert a conversation row without revalidation, so server components can
 * call it during render (revalidatePath is Server-Action/Route-Handler only).
 */
export async function createConversationRow(
  supabase: ServerClient,
  userId: string,
  projectId?: string,
): Promise<string> {
  const settings = await loadSettings(userId);
  let defaults = {
    provider: GATEWAY_PROVIDER,
    model: settings.default_model,
    mode: settings.mode,
    enabled_skills: settings.enabled_skills,
  };

  if (projectId) {
    const { data } = await supabase
      .schema('chat')
      .from('projects')
      .select('*')
      .eq('id', projectId)
      .maybeSingle();
    const project = data as Project | null;
    if (project) {
      defaults = {
        provider: defaults.provider,
        model: project.default_model || defaults.model,
        mode: project.mode,
        enabled_skills: project.enabled_skills,
      };
    }
  }

  const requestedModel = normalizeModelId(defaults.model || DEFAULT_MODEL);
  defaults = {
    ...defaults,
    model: isAllowedModel(requestedModel) ? requestedModel : DEFAULT_MODEL,
  };

  const { data, error } = await supabase
    .schema('chat')
    .from('conversations')
    .insert({ user_id: userId, project_id: projectId ?? null, ...defaults })
    .select('id')
    .single();
  if (error || !data) throw new Error(error?.message ?? 'Could not create the chat.');
  return data.id;
}

const STORAGE_PAGE = 1000;
const STORAGE_BUCKETS = [
  'chat-attachments',
  'chat-artifacts',
  'chat-project-files',
  'chat-exports',
];

/**
 * Walk a user's storage folder recursively. `list` caps at 1000 entries per
 * call and reports folders with a null id, so both pagination and nesting have
 * to be handled or large accounts leave orphaned objects behind.
 */
async function collectStoragePaths(
  storage: ServerClient['storage'],
  bucket: string,
  prefix: string,
): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += STORAGE_PAGE) {
    const { data, error } = await storage.from(bucket).list(prefix, {
      limit: STORAGE_PAGE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(error.message);
    const entries = data ?? [];
    for (const entry of entries) {
      const path = `${prefix}/${entry.name}`;
      if (entry.id === null) {
        paths.push(...(await collectStoragePaths(storage, bucket, path)));
      } else {
        paths.push(path);
      }
    }
    if (entries.length < STORAGE_PAGE) break;
  }
  return paths;
}

/** Remove every storage object under the user's folder in all chat buckets. */
export async function removeUserStorage(
  supabase: { storage: ServerClient['storage'] },
  userId: string,
): Promise<void> {
  for (const bucket of STORAGE_BUCKETS) {
    const paths = await collectStoragePaths(supabase.storage, bucket, userId);
    for (let index = 0; index < paths.length; index += STORAGE_PAGE) {
      const batch = paths.slice(index, index + STORAGE_PAGE);
      const { error } = await supabase.storage.from(bucket).remove(batch);
      if (error) throw new Error(error.message);
    }
  }
}

export async function loadConversation(id: string): Promise<Conversation | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .schema('chat')
    .from('conversations')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  return (data as Conversation) ?? null;
}

export async function loadMessages(conversationId: string): Promise<ChatUIMessage[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .schema('chat')
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(MAX_HISTORY_MESSAGES);

  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as MessageRow[]).slice().reverse();

  const noteIds = Array.from(
    new Set(rows.flatMap((row) => (Array.isArray(row.note_ids) ? row.note_ids : []))),
  ).slice(0, 500);
  const noteTitles = new Map<string, string>();
  for (let index = 0; index < noteIds.length; index += 100) {
    const batch = noteIds.slice(index, index + 100);
    const { data: notes } = await supabase
      .schema('chat')
      .from('notes')
      .select('id,title')
      .in('id', batch)
      .limit(batch.length);
    for (const note of (notes ?? []) as { id: string; title: string }[]) {
      noteTitles.set(note.id, note.title);
    }
  }

  return Promise.all(rows.map((row) => rowToUIMessage(row, noteTitles)));
}

async function rowToUIMessage(
  row: MessageRow,
  noteTitles: Map<string, string>,
): Promise<ChatUIMessage> {
  const parts = await Promise.all(
    row.parts.map(async (part) => {
      if (part.type !== 'file') return part;
      const storagePath = part.providerMetadata?.mindlarp?.storagePath;
      // The admin client bypasses storage RLS: only ever sign objects inside
      // the message owner's own folder, never a client-claimed foreign path.
      if (
        typeof storagePath !== 'string' ||
        isUnsafeStoragePath(storagePath) ||
        !storagePath.startsWith(`${row.user_id}/`)
      ) {
        return part;
      }
      const admin = createAdminClient();
      const { data } = await admin.storage
        .from(ATTACHMENT_BUCKET)
        .createSignedUrl(storagePath, SIGNED_URL_TTL);
      return data ? { ...part, url: data.signedUrl } : part;
    }),
  );

  const notes = (Array.isArray(row.note_ids) ? row.note_ids : [])
    .map((id) => ({ id, title: noteTitles.get(id) }))
    .filter((entry): entry is { id: string; title: string } => Boolean(entry.title));

  return {
    id: row.id,
    role: row.role,
    parts,
    metadata: {
      createdAt: row.created_at,
      provider: row.provider || undefined,
      model: row.model || undefined,
      status: row.status,
      usage:
        row.prompt_tokens || row.completion_tokens
          ? {
              promptTokens: row.prompt_tokens,
              completionTokens: row.completion_tokens,
              totalTokens: row.prompt_tokens + row.completion_tokens,
            }
          : undefined,
      notes: notes.length > 0 ? notes : undefined,
    },
  };
}

/** Note ids attached to the most recent user message (used on regenerate). */
export async function latestUserNoteIds(conversationId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .schema('chat')
    .from('messages')
    .select('note_ids')
    .eq('conversation_id', conversationId)
    .eq('role', 'user')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return parseNoteIds(data?.note_ids) ?? [];
}

/** Validate untrusted client message input before it touches quota/storage. */
export function validateUserMessageInput(message: unknown): asserts message is ChatUIMessage {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw new ChatInputError('Message is required.');
  }
  const candidate = message as {
    id?: unknown;
    parts?: unknown;
  };
  if (typeof candidate.id !== 'string' || !candidate.id || candidate.id.length > 256) {
    throw new ChatInputError('Message id is invalid.');
  }
  if (!Array.isArray(candidate.parts)) {
    throw new ChatInputError('Message parts are required.');
  }
  if (candidate.parts.length > 100) {
    throw new ChatInputError('Message has too many parts.');
  }
  const fileParts: { url: string; filename?: unknown; mediaType?: unknown }[] = [];
  let textChars = 0;
  for (const rawPart of candidate.parts) {
    if (!rawPart || typeof rawPart !== 'object' || Array.isArray(rawPart)) {
      throw new ChatInputError('Message part is invalid.');
    }
    const part = rawPart as {
      type?: unknown;
      text?: unknown;
      url?: unknown;
      filename?: unknown;
      mediaType?: unknown;
    };
    if (typeof part.type !== 'string' || !part.type) {
      throw new ChatInputError('Message part type is invalid.');
    }
    if (part.type === 'text') {
      if (typeof part.text !== 'string') {
        throw new ChatInputError('Text parts must contain a string.');
      }
      textChars += part.text.length;
    } else if (part.type === 'file') {
      if (typeof part.url !== 'string') {
        throw new ChatInputError('File parts must contain a URL.');
      }
      if (part.filename !== undefined && typeof part.filename !== 'string') {
        throw new ChatInputError('Attachment filename is invalid.');
      }
      if (part.mediaType !== undefined && typeof part.mediaType !== 'string') {
        throw new ChatInputError('Attachment media type is invalid.');
      }
      fileParts.push({ url: part.url, filename: part.filename, mediaType: part.mediaType });
    }
  }
  if (textChars > MAX_TEXT_CHARS) {
    throw new ChatInputError('Message is too long.');
  }
  if (fileParts.length > MAX_FILES) {
    throw new ChatInputError(`Up to ${MAX_FILES} files per message.`);
  }
  let estimatedAttachmentBytes = 0;
  for (const part of fileParts) {
    if (part.url.startsWith('data:')) {
      const match = /^data:([^;]+);base64,([A-Za-z0-9+/]+={0,2})$/s.exec(part.url);
      if (!match) throw new ChatInputError('Attachment must be a base64 data URL.');
      const bytes = Math.floor((match[2].length * 3) / 4);
      if (bytes > MAX_ATTACHMENT_BYTES) {
        throw new ChatInputError('Attachment is larger than 10 MB.');
      }
      estimatedAttachmentBytes += bytes;
    } else {
      let urlOrigin: string;
      try {
        urlOrigin = new URL(part.url).origin;
      } catch {
        throw new ChatInputError('Attachment URL is invalid.');
      }
      const storageOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
      if (urlOrigin !== storageOrigin) {
        throw new ChatInputError('Attachments must be uploaded through the chat.');
      }
    }
  }
  if (estimatedAttachmentBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
    throw new ChatInputError('Attachments are larger than 20 MB in total.');
  }
}

/**
 * Persist a user message. Data-URL attachments are moved to private storage
 * and replaced with signed URLs before both model conversion and persistence.
 */
export async function persistUserMessage(
  conversationId: string,
  userId: string,
  message: ChatUIMessage,
  noteIds: string[] = [],
): Promise<ChatUIMessage> {
  validateUserMessageInput(message);
  const cleanNoteIds = parseNoteIds(noteIds);
  if (cleanNoteIds === null) throw new ChatInputError('Invalid note selection.');

  const storageOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
  const admin = createAdminClient();
  const parts = await Promise.all(
    message.parts.map(async (part) => {
      if (part.type !== 'file') return part;

      if (!part.url.startsWith('data:')) {
        // A non-data attachment must already live in this project's storage,
        // and any client-claimed storage path must stay in the caller's own
        // folder — otherwise it is dropped before it can be re-signed later.
        let urlOrigin: string;
        try {
          urlOrigin = new URL(part.url).origin;
        } catch {
          throw new ChatInputError('Attachment URL is invalid.');
        }
        if (urlOrigin !== storageOrigin) {
          throw new ChatInputError('Attachments must be uploaded through the chat.');
        }
        const claimedPath = part.providerMetadata?.mindlarp?.storagePath;
        if (
          typeof claimedPath === 'string' &&
          (isUnsafeStoragePath(claimedPath) ||
            !claimedPath.startsWith(`${userId}/${conversationId}/`))
        ) {
          const { mindlarp: _dropped, ...restMeta } = part.providerMetadata ?? {};
          return { ...part, providerMetadata: restMeta };
        }
        return part;
      }

      const match = /^data:([^;]+);base64,([A-Za-z0-9+/]+={0,2})$/s.exec(part.url);
      if (!match) throw new ChatInputError('Attachment must be a base64 data URL.');
      if ((match[2].length * 3) / 4 > MAX_ATTACHMENT_BYTES) {
        throw new ChatInputError('Attachment is larger than 10 MB.');
      }

      const bytes = Buffer.from(match[2], 'base64');
      const safeName =
        (part.filename ?? 'attachment').replace(/[^\w.\-]+/g, '_').slice(0, 100) || 'attachment';
      const storagePath = `${userId}/${conversationId}/${randomUUID()}-${safeName}`;

      const { error } = await admin.storage
        .from(ATTACHMENT_BUCKET)
        .upload(storagePath, bytes, { contentType: safeStorageContentType(part.mediaType) });
      if (error) throw new Error(`Attachment upload failed: ${error.message}`);

      const { data: signed } = await admin.storage
        .from(ATTACHMENT_BUCKET)
        .createSignedUrl(storagePath, SIGNED_URL_TTL);

      return {
        ...part,
        url: signed?.signedUrl ?? part.url,
        providerMetadata: {
          ...part.providerMetadata,
          mindlarp: { storagePath, bucket: ATTACHMENT_BUCKET },
        },
      };
    }),
  );

  const stored: ChatUIMessage = { ...message, parts };

  // The message id is supplied by the client. Write through the caller's own
  // RLS-scoped client so a guessed id can never overwrite somebody else's row,
  // and reject ids that already belong to a different conversation.
  const supabase = await createClient();
  const { data: existing } = await supabase
    .schema('chat')
    .from('messages')
    .select('conversation_id, user_id')
    .eq('id', stored.id)
    .maybeSingle();
  if (existing && (existing.conversation_id !== conversationId || existing.user_id !== userId)) {
    throw new ChatInputError('This message id is already used by another conversation.');
  }

  const { error } = await supabase.schema('chat').from('messages').upsert({
    id: stored.id,
    conversation_id: conversationId,
    user_id: userId,
    role: stored.role,
    parts: stored.parts,
    status: 'complete',
    note_ids: cleanNoteIds,
  });
  if (error) {
    // A conflicting id owned by another user is invisible to the RLS-scoped
    // pre-check above, so the upsert itself fails with 42501/23505.
    if (error.code === '42501' || error.code === '23505') {
      throw new ChatInputError('This message id is already used by another conversation.');
    }
    throw new Error(error.message);
  }

  return stored;
}

export async function persistAssistantMessage(
  conversationId: string,
  userId: string,
  message: ChatUIMessage,
  info: {
    provider: string;
    model: string;
    status: MessageStatus;
    error?: string;
    promptTokens?: number;
    completionTokens?: number;
  },
) {
  const admin = createAdminClient();
  const { error } = await admin
    .schema('chat')
    .from('messages')
    .upsert({
      id: message.id,
      conversation_id: conversationId,
      user_id: userId,
      role: 'assistant',
      parts: message.parts,
      status: info.status,
      provider: info.provider,
      model: info.model,
      error: info.error ?? '',
      prompt_tokens: info.promptTokens ?? 0,
      completion_tokens: info.completionTokens ?? 0,
    });
  if (error) throw new Error(error.message);
}

/** Delete a message and everything after it (used by regenerate). */
export async function deleteMessagesFrom(conversationId: string, messageId: string) {
  const supabase = await createClient();
  const { data: target } = await supabase
    .schema('chat')
    .from('messages')
    .select('created_at')
    .eq('id', messageId)
    .eq('conversation_id', conversationId)
    .maybeSingle();
  if (!target) return;

  const { error } = await supabase
    .schema('chat')
    .from('messages')
    .delete()
    .eq('conversation_id', conversationId)
    .gte('created_at', target.created_at);
  if (error) throw new Error(error.message);
}

export async function touchConversation(conversationId: string, title?: string) {
  const supabase = await createClient();
  const patch: { last_message_at: string; title?: string } = {
    last_message_at: new Date().toISOString(),
  };
  if (title) patch.title = title;
  await supabase.schema('chat').from('conversations').update(patch).eq('id', conversationId);
}

/**
 * Close out a usage row reserved before the stream started. The reservation
 * already counts against the daily quota, so a stream that never reaches this
 * point is still billed.
 */
export async function finishUsage(
  usageId: number,
  event: {
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    status: string;
  },
) {
  const admin = createAdminClient();
  const { error } = await admin
    .schema('chat')
    .from('usage_events')
    .update({
      prompt_tokens: event.promptTokens,
      completion_tokens: event.completionTokens,
      total_tokens: event.promptTokens + event.completionTokens,
      latency_ms: event.latencyMs,
      status: event.status,
    })
    .eq('id', usageId);
  if (error) throw new Error(error.message);
}
