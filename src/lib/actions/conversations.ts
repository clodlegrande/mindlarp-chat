'use server';

import { revalidatePath } from 'next/cache';

import { failure, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import { createConversationRow } from '@/lib/chat-store';
import type { Conversation } from '@/lib/types';

export async function createConversation(projectId?: string): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();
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
    const clean = title.trim().slice(0, 120);
    if (!clean) throw new Error('Title cannot be empty.');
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
    const clean: Record<string, unknown> = {};
    for (const key of EDITABLE_CONVERSATION_FIELDS) {
      const value = patch[key];
      if (value !== undefined) clean[key] = value;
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
    if (ids.length === 0) return { ok: true };
    if (ids.length > 200) throw new Error('Select at most 200 chats at once.');
    const { error } = await supabase.schema('chat').from('conversations').delete().in('id', ids);
    if (error) throw new Error(error.message);
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
