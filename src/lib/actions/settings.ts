'use server';

import { createReadStream, createWriteStream, type WriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { revalidatePath } from 'next/cache';

import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import { removeUserStorage } from '@/lib/chat-store';
import {
  MAX_DISPLAY_NAME_CHARS,
  MAX_ENABLED_SKILLS,
  MAX_OUTPUT_TOKENS,
  MAX_SKILL_NAME_CHARS,
  MAX_SYSTEM_PROMPT_CHARS,
} from '@/lib/limits';
import { isAllowedModel, normalizeModelId } from '@/lib/models';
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

const LANGUAGES = new Set(['auto', 'en', 'ru', 'es', 'de', 'fr', 'zh']);
const THEMES = new Set(['light', 'dark', 'system']);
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
    if (!key || key.length > MAX_SKILL_NAME_CHARS)
      throw new PublicError('Invalid skill selection.');
    if (!result.includes(key)) result.push(key);
  }
  return result;
}

/** Server actions receive untrusted input: validate and copy only editable columns. */
function sanitizeSettingsPatch(input: unknown): SettingsPatch {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError('Invalid settings update.');
  }
  const patch = input as Record<string, unknown>;
  const clean: SettingsPatch = {};

  if (patch.display_name !== undefined) {
    if (typeof patch.display_name !== 'string') throw new PublicError('Invalid display name.');
    const displayName = patch.display_name.trim();
    if (displayName.length > MAX_DISPLAY_NAME_CHARS) {
      throw new PublicError(`Display name must be at most ${MAX_DISPLAY_NAME_CHARS} characters.`);
    }
    clean.display_name = displayName;
  }
  if (patch.response_language !== undefined) {
    if (typeof patch.response_language !== 'string' || !LANGUAGES.has(patch.response_language)) {
      throw new PublicError('Unsupported response language.');
    }
    clean.response_language = patch.response_language;
  }
  if (patch.theme !== undefined) {
    if (typeof patch.theme !== 'string' || !THEMES.has(patch.theme)) {
      throw new PublicError('Unsupported theme.');
    }
    clean.theme = patch.theme as ChatSettings['theme'];
  }
  if (patch.default_model !== undefined) {
    if (typeof patch.default_model !== 'string' || !patch.default_model.trim()) {
      throw new PublicError('Unknown model.');
    }
    const model = normalizeModelId(patch.default_model.trim());
    if (!isAllowedModel(model)) throw new PublicError('Unknown model.');
    clean.default_model = model;
  }
  if (patch.temperature !== undefined) {
    const value = Number(patch.temperature);
    if (!Number.isFinite(value) || value < 0 || value > 2) {
      throw new PublicError('Temperature must be between 0 and 2.');
    }
    clean.temperature = Math.round(value * 100) / 100;
  }
  if (patch.max_tokens !== undefined) {
    const value = Number(patch.max_tokens);
    if (!Number.isFinite(value) || value < 1) {
      throw new PublicError('Max output tokens must be a positive number.');
    }
    const cap =
      Number.isFinite(MAX_OUTPUT_TOKENS) && MAX_OUTPUT_TOKENS > 0 ? MAX_OUTPUT_TOKENS : 8192;
    clean.max_tokens = Math.min(Math.floor(value), Math.floor(cap));
  }
  if (patch.top_p !== undefined) {
    const value = Number(patch.top_p);
    if (!Number.isFinite(value) || value <= 0 || value > 1) {
      throw new PublicError('Top P must be between 0 and 1.');
    }
    clean.top_p = Math.round(value * 100) / 100;
  }
  if (patch.system_prompt !== undefined) {
    if (typeof patch.system_prompt !== 'string') throw new PublicError('Invalid system prompt.');
    if (patch.system_prompt.length > MAX_SYSTEM_PROMPT_CHARS) {
      throw new PublicError(`System prompt must be at most ${MAX_SYSTEM_PROMPT_CHARS} characters.`);
    }
    clean.system_prompt = patch.system_prompt;
  }
  if (patch.mode !== undefined) {
    if (typeof patch.mode !== 'string' || !MODES.has(patch.mode)) {
      throw new PublicError('Unsupported mode.');
    }
    clean.mode = patch.mode as ChatSettings['mode'];
  }
  if (patch.enabled_skills !== undefined) {
    clean.enabled_skills = cleanSkills(patch.enabled_skills);
  }
  if (patch.send_on_enter !== undefined) {
    if (typeof patch.send_on_enter !== 'boolean') {
      throw new PublicError('Invalid send-on-Enter preference.');
    }
    clean.send_on_enter = patch.send_on_enter;
  }
  return clean;
}

export async function updateSettings(patch: SettingsPatch): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const clean = sanitizeSettingsPatch(patch);
    const { error } = await supabase
      .schema('chat')
      .from('settings')
      .upsert({ user_id: user.id, ...clean });
    if (error) throw new Error(error.message);
    revalidatePath(clean.display_name !== undefined ? '/' : '/settings', 'layout');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const EXPORT_PAGE_SIZE = 1000;
const EXPORT_SIGNED_URL_SECONDS = 24 * 60 * 60;

interface ExportTableSpec {
  table: string;
  columns?: string;
  orderColumn?: string;
  ascending?: boolean;
}

const EXPORT_TABLES: ExportTableSpec[] = [
  { table: 'projects' },
  { table: 'conversations' },
  { table: 'messages' },
  { table: 'skills' },
  {
    table: 'artifacts',
    columns: 'id, kind, title, mime_type, size_bytes, meta, created_at',
  },
  { table: 'notes', orderColumn: 'updated_at', ascending: false },
  {
    table: 'note_links',
    columns: 'id, source_note_id, target_note_id, target_title, created_at',
  },
  { table: 'usage_events', orderColumn: 'created_at', ascending: false },
];

/**
 * Yield every row owned by `userId` in `table`, one bounded batch at a time.
 * No row cap and no full-table accumulation: the caller streams each batch to
 * disk, so memory stays flat regardless of account size.
 */
async function* exportTableBatches(
  supabase: Awaited<ReturnType<typeof requireUser>>['supabase'],
  userId: string,
  { table, columns = '*', orderColumn = 'created_at', ascending = true }: ExportTableSpec,
): AsyncGenerator<Record<string, unknown>[]> {
  for (let offset = 0; ; offset += EXPORT_PAGE_SIZE) {
    let query = supabase
      .schema('chat')
      .from(table)
      .select(columns)
      .eq('user_id', userId)
      .order(orderColumn, { ascending });
    if (orderColumn !== 'id') {
      query = query.order('id', { ascending: true });
    }
    const { data, error } = await query.range(offset, offset + EXPORT_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    if (batch.length > 0) yield batch;
    if (batch.length < EXPORT_PAGE_SIZE) break;
  }
}

function writeJsonLine(out: WriteStream, value: unknown): Promise<void> {
  const chunk = `${JSON.stringify(value)}\n`;
  if (out.write(chunk)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    out.once('drain', resolve);
    out.once('error', reject);
  });
}

export interface AccountExportResult {
  downloadUrl: string;
  expiresAt: string;
  fileName: string;
}

/**
 * Full account export, streamed: rows are paginated batch-by-batch into a
 * temporary NDJSON file (flat memory), uploaded to the private `chat-exports`
 * bucket as a stream, and returned as a 24-hour signed download URL. Only the
 * newest export is kept per user.
 */
export async function exportAccountData(): Promise<ActionResult<AccountExportResult>> {
  let tmpDir: string | null = null;
  try {
    const { supabase, user } = await requireUser();
    const admin = createAdminClient();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `mindlarp-chat-export-${stamp}.ndjson`;
    const objectPath = `${user.id}/${fileName}`;

    tmpDir = await mkdtemp(join(tmpdir(), 'mindlarp-export-'));
    const tmpPath = join(tmpDir, 'export.ndjson');
    const out = createWriteStream(tmpPath);
    try {
      await writeJsonLine(out, {
        type: 'manifest',
        exportedAt: new Date().toISOString(),
        format: 'ndjson',
        account: { id: user.id, email: user.email },
        tables: ['settings', ...EXPORT_TABLES.map((spec) => spec.table)],
      });

      const settingsResult = await supabase
        .schema('chat')
        .from('settings')
        .select('*')
        .eq('user_id', user.id)
        .limit(1);
      if (settingsResult.error) throw new Error(settingsResult.error.message);
      for (const row of settingsResult.data ?? []) {
        await writeJsonLine(out, { type: 'row', table: 'settings', row });
      }

      for (const spec of EXPORT_TABLES) {
        for await (const batch of exportTableBatches(supabase, user.id, spec)) {
          for (const row of batch) {
            await writeJsonLine(out, { type: 'row', table: spec.table, row });
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.once('error', reject);
      });

      const bucket = admin.storage.from('chat-exports');
      const { data: existing, error: listError } = await bucket.list(user.id, { limit: 100 });
      if (listError) throw new Error(listError.message);
      if (existing && existing.length > 0) {
        const { error: removeError } = await bucket.remove(
          existing.map((entry) => `${user.id}/${entry.name}`),
        );
        if (removeError) throw new Error(removeError.message);
      }

      const { error: uploadError } = await bucket.upload(objectPath, createReadStream(tmpPath), {
        contentType: 'application/x-ndjson',
        upsert: true,
      });
      if (uploadError) throw new Error(uploadError.message);

      const { data: signed, error: signError } = await bucket.createSignedUrl(
        objectPath,
        EXPORT_SIGNED_URL_SECONDS,
        { download: fileName },
      );
      if (signError || !signed) throw new Error(signError?.message ?? 'Could not sign export URL.');

      return {
        ok: true,
        data: {
          downloadUrl: signed.signedUrl,
          expiresAt: new Date(Date.now() + EXPORT_SIGNED_URL_SECONDS * 1000).toISOString(),
          fileName,
        },
      };
    } finally {
      out.destroy();
    }
  } catch (error) {
    return failure(error);
  } finally {
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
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
      'notes',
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
