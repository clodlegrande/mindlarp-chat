'use server';

import { revalidatePath } from 'next/cache';

import { failure, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ChatSettings } from '@/lib/types';

type SettingsPatch = Partial<
  Pick<
    ChatSettings,
    | 'display_name'
    | 'response_language'
    | 'theme'
    | 'default_model'
    | 'temperature'
    | 'max_tokens'
    | 'top_p'
    | 'system_prompt'
    | 'mode'
    | 'enabled_skills'
    | 'send_on_enter'
  >
>;

/** Server actions receive untrusted input: copy only the editable columns. */
function pickEditableSettings(patch: SettingsPatch): SettingsPatch {
  return {
    display_name: patch.display_name,
    response_language: patch.response_language,
    theme: patch.theme,
    default_model: patch.default_model,
    temperature: patch.temperature,
    max_tokens: patch.max_tokens,
    top_p: patch.top_p,
    system_prompt: patch.system_prompt,
    mode: patch.mode,
    enabled_skills: patch.enabled_skills,
    send_on_enter: patch.send_on_enter,
  };
}

export async function updateSettings(patch: SettingsPatch): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const { error } = await supabase
      .schema('chat')
      .from('settings')
      .upsert({ user_id: user.id, ...pickEditableSettings(patch) });
    if (error) throw new Error(error.message);
    revalidatePath('/settings', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/** Full account export: settings, projects, conversations, messages, skills. */
export async function exportAccountData(): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();

    const [settings, projects, conversations, messages, skills, artifacts, usage] =
      await Promise.all([
        supabase.schema('chat').from('settings').select('*').eq('user_id', user.id),
        supabase.schema('chat').from('projects').select('*').eq('user_id', user.id),
        supabase.schema('chat').from('conversations').select('*').eq('user_id', user.id),
        supabase.schema('chat').from('messages').select('*').eq('user_id', user.id),
        supabase.schema('chat').from('skills').select('*').eq('user_id', user.id),
        supabase
          .schema('chat')
          .from('artifacts')
          .select('id, kind, title, mime_type, size_bytes, meta, created_at')
          .eq('user_id', user.id),
        supabase.schema('chat').from('usage_events').select('*').eq('user_id', user.id),
      ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      account: { id: user.id, email: user.email },
      settings: settings.data ?? [],
      projects: projects.data ?? [],
      conversations: conversations.data ?? [],
      messages: messages.data ?? [],
      skills: skills.data ?? [],
      artifacts: artifacts.data ?? [],
      usageEvents: usage.data ?? [],
    };

    return { ok: true, data: JSON.stringify(payload, null, 2) };
  } catch (error) {
    return failure(error);
  }
}

type UserClient = Awaited<ReturnType<typeof requireUser>>['supabase'];

const STORAGE_PAGE = 1000;
const STORAGE_BUCKETS = ['chat-attachments', 'chat-artifacts', 'chat-project-files'];

/**
 * Walk a user's storage folder recursively. `list` caps at 1000 entries per
 * call and reports folders with a null id, so both pagination and nesting have
 * to be handled or large accounts leave orphaned objects behind.
 */
async function collectStoragePaths(
  storage: UserClient['storage'],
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

async function removeUserStorage(supabase: UserClient, userId: string): Promise<void> {
  for (const bucket of STORAGE_BUCKETS) {
    const paths = await collectStoragePaths(supabase.storage, bucket, userId);
    for (let index = 0; index < paths.length; index += STORAGE_PAGE) {
      const batch = paths.slice(index, index + STORAGE_PAGE);
      const { error } = await supabase.storage.from(bucket).remove(batch);
      if (error) throw new Error(error.message);
    }
  }
}

/** Delete all chat data for the signed-in user (account itself is kept). */
export async function deleteAllChatData(): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();

    await removeUserStorage(supabase, user.id);

    // usage_events are billing records: RLS has no owner-delete policy on
    // purpose, so "delete all data" cannot be used to reset the daily quota.
    // They stay (the UI promises deletion of content, not usage history).
    const tables = [
      'artifacts',
      'messages',
      'conversations',
      'project_files',
      'projects',
      'skills',
    ];
    for (const table of tables) {
      const { error } = await supabase.schema('chat').from(table).delete().eq('user_id', user.id);
      if (error) throw new Error(error.message);
    }

    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

/**
 * Permanently delete the signed-in account: storage objects first, then the
 * auth user — chat tables and the identity link cascade from auth.users. The
 * canonical MindLarp account (billing/subscription on mindlarp.com) is shared
 * across products and stays intact.
 */
export async function deleteAccount(): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();

    await removeUserStorage(supabase, user.id);

    const { error } = await createAdminClient().auth.admin.deleteUser(user.id);
    if (error) throw new Error(error.message);

    // The user is gone server-side; clear the local session cookies too.
    await supabase.auth.signOut().catch(() => {});

    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
