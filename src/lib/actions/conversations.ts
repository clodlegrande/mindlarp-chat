'use server';

import { revalidatePath } from 'next/cache';

import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import { createConversationRow } from '@/lib/chat-store';
import { MAX_ENABLED_SKILLS, MAX_SKILL_NAME_CHARS, MAX_TITLE_CHARS } from '@/lib/limits';
import { GATEWAY_PROVIDER, isAllowedModel, normalizeModelId } from '@/lib/models';
import type { Conversation } from '@/lib/types';

const MODES = new Set(['chat', 'agent', 'coding']);

function cleanSkills(value: unknown): string[] {
  if (!Array.isArray(value)) throw new PublicError('Enabled skills must be a list.');
  if (value.length > MAX_ENABLED_SKILLS) {
    throw new PublicError(`Choose at most ${MAX_ENABLED_SKILLS} skills.`);
  }
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') throw new PublicError('Invalid skill selection.');
    const key = entry.trim();
    if (!key || key.length > MAX_SKILL_NAME_CHARS) throw new PublicError('Invalid skill selection.');
    if (!result.includes(key)) result.push(key);
  }
  return result;
}

export async function createConversation(projectId?: string): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();
    if (projectId !== undefined && typeof projectId !== 'string') {
      throw new PublicError('Invalid project.');
    }
    const id = await createConversationRow(supabase, user.id, projectId);
    revalidatePath('/', 'layout');
    return { ok: true, data: id };
  } catch (error) {
    return failure(error);
  }
}

export async function renameConversation(id: string, title: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    if (typeof title !== 'string') throw new PublicError('Invalid title.');
    const clean = title.trim().slice(0, MAX_TITLE_CHARS);
    if (!clean) throw new PublicError('Title cannot be empty.');
    const { error } = await supabase
      .schema('chat')
      .from('conversations')
      .update({ title: clean })
      .eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const EDITABLE_CONVERSATION_FIELDS = [
  'model',
  'provider',
  'mode',
  'enabled_skills',
] as const satisfies readonly (keyof Conversation)[];

export async function updateConversationSettings(
  id: string,
  patch: Partial<Pick<Conversation, 'model' | 'provider' | 'mode' | 'enabled_skills'>>,
): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new PublicError('Invalid chat settings.');
    }
    const clean: Record<string, unknown> = {};
    for (const key of EDITABLE_CONVERSATION_FIELDS) {
      const value = patch[key];
      if (value === undefined) continue;
      if (key === 'model') {
        if (typeof value !== 'string' || !value.trim()) throw new PublicError('Unknown model.');
        const model = normalizeModelId(value.trim());
        if (!isAllowedModel(model)) throw new PublicError('Unknown model.');
        clean[key] = model;
      } else if (key === 'provider') {
        if (typeof value !== 'string') throw new PublicError('Invalid provider.');
        if (value !== '' && value !== GATEWAY_PROVIDER) throw new PublicError('Invalid provider.');
        clean[key] = value;
      } else if (key === 'mode') {
        if (typeof value !== 'string' || !MODES.has(value)) {
          throw new PublicError('Unsupported mode.');
        }
        clean[key] = value;
      } else if (key === 'enabled_skills') {
        clean[key] = cleanSkills(value);
      }
    }
    const { error } = await supabase
      .schema('chat')
      .from('conversations')
      .update(clean)
      .eq('id', id);
    if (error) throw new Error(error.message);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function toggleConversationPin(id: string, pinned: boolean): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    if (typeof pinned !== 'boolean') throw new PublicError('Invalid pin state.');
    const { error } = await supabase
      .schema('chat')
      .from('conversations')
      .update({ pinned })
      .eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteConversation(id: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase.schema('chat').from('conversations').delete().eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Bulk delete; RLS keeps the operation scoped to the caller's own chats. */
export async function deleteConversations(ids: string[]): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      throw new PublicError('Invalid chat selection.');
    }
    if (ids.length === 0) return { ok: true };
    if (ids.length > 200) throw new PublicError('Select at most 200 chats at once.');
    const { error } = await supabase.schema('chat').from('conversations').delete().in('id', ids);
    if (error) throw new Error(error.message);
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
