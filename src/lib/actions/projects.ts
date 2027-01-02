'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';

import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import {
  MAX_ENABLED_SKILLS,
  MAX_PROJECT_COLOR_CHARS,
  MAX_PROJECT_DESCRIPTION_CHARS,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_FILE_EXTRACTED_CHARS,
  MAX_PROJECT_FILE_NAME_CHARS,
  MAX_PROJECT_FILES_PER_USER,
  MAX_PROJECT_FILES_TOTAL_BYTES,
  MAX_PROJECT_ICON_CHARS,
  MAX_PROJECT_INSTRUCTIONS_CHARS,
  MAX_PROJECT_NAME_CHARS,
  MAX_SKILL_NAME_CHARS,
} from '@/lib/limits';
import { isAllowedModel, normalizeModelId } from '@/lib/models';
import { PROJECT_COLORS, PROJECT_ICONS } from '@/lib/project-options';
import type { ChatMode } from '@/lib/types';
import { safeStorageContentType } from '@/lib/utils';

const MODES = new Set(['chat', 'agent', 'coding']);

export interface ProjectInput {
  name: string;
  description: string;
  instructions: string;
  icon: string;
  color: string;
  default_model: string;
  enabled_skills: string[];
  mode: ChatMode;
}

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
function cleanProjectInput(input: unknown): ProjectInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError('Invalid project details.');
  }
  const raw = input as Record<string, unknown>;
  if (typeof raw.name !== 'string') throw new PublicError('Project name is required.');
  const name = raw.name.trim();
  if (!name) throw new PublicError('Project name is required.');
  if (name.length > MAX_PROJECT_NAME_CHARS) {
    throw new PublicError(`Project name must be at most ${MAX_PROJECT_NAME_CHARS} characters.`);
  }

  if (typeof raw.description !== 'string') throw new PublicError('Invalid description.');
  if (raw.description.length > MAX_PROJECT_DESCRIPTION_CHARS) {
    throw new PublicError(
      `Description must be at most ${MAX_PROJECT_DESCRIPTION_CHARS} characters.`,
    );
  }
  if (typeof raw.instructions !== 'string') throw new PublicError('Invalid instructions.');
  if (raw.instructions.length > MAX_PROJECT_INSTRUCTIONS_CHARS) {
    throw new PublicError(
      `Instructions must be at most ${MAX_PROJECT_INSTRUCTIONS_CHARS} characters.`,
    );
  }

  if (
    typeof raw.icon !== 'string' ||
    raw.icon.length > MAX_PROJECT_ICON_CHARS ||
    !(PROJECT_ICONS as readonly string[]).includes(raw.icon)
  ) {
    throw new PublicError('Unknown project icon.');
  }
  if (
    typeof raw.color !== 'string' ||
    raw.color.length > MAX_PROJECT_COLOR_CHARS ||
    !(PROJECT_COLORS as readonly string[]).includes(raw.color)
  ) {
    throw new PublicError('Unknown project color.');
  }

  let defaultModel = '';
  if (raw.default_model !== undefined && raw.default_model !== '') {
    if (typeof raw.default_model !== 'string') throw new PublicError('Unknown model.');
    defaultModel = normalizeModelId(raw.default_model.trim());
    if (!isAllowedModel(defaultModel)) throw new PublicError('Unknown model.');
  }

  if (typeof raw.mode !== 'string' || !MODES.has(raw.mode)) {
    throw new PublicError('Unsupported mode.');
  }

  return {
    name,
    description: raw.description,
    instructions: raw.instructions,
    icon: raw.icon,
    color: raw.color,
    default_model: defaultModel,
    enabled_skills: cleanSkills(raw.enabled_skills ?? []),
    mode: raw.mode as ChatMode,
  };
}

export async function createProject(input: ProjectInput): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();
    const clean = cleanProjectInput(input);

    const { data, error } = await supabase
      .schema('chat')
      .from('projects')
      .insert({ ...clean, user_id: user.id })
      .select('id')
      .single();

    if (error || !data) {
      if (error) console.error('[projects] create failed:', error.message);
      throw new Error('Could not create the project.');
    }
    revalidatePath('/projects');
    return { ok: true, data: data.id };
  } catch (error) {
    return failure(error);
  }
}

export async function updateProject(id: string, input: ProjectInput): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    const clean = cleanProjectInput(input);
    const { error } = await supabase.schema('chat').from('projects').update(clean).eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/projects');
    revalidatePath(`/projects/${id}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteProject(id: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();

    const { data: files, error: listError } = await supabase
      .schema('chat')
      .from('project_files')
      .select('storage_path')
      .eq('project_id', id)
      .limit(MAX_PROJECT_FILES_PER_USER);
    if (listError) throw new Error(listError.message);
    if (files?.length) {
      const { error: storageError } = await supabase.storage
        .from('chat-project-files')
        .remove(files.map((file) => file.storage_path));
      if (storageError) throw new Error(storageError.message);
    }

    const { error } = await supabase.schema('chat').from('projects').delete().eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/projects');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function uploadProjectFile(
  projectId: string,
  formData: FormData,
): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();
    const file = formData.get('file');
    if (!(file instanceof File)) throw new PublicError('No file provided.');
    if (file.size > MAX_PROJECT_FILE_BYTES) {
      throw new PublicError('File is larger than 20 MB.');
    }
    if (file.size < 0) throw new PublicError('Invalid file.');

    const { data: project } = await supabase
      .schema('chat')
      .from('projects')
      .select('id')
      .eq('id', projectId)
      .maybeSingle();
    if (!project) throw new PublicError('Project not found.');

    const [{ count, error: countError }, { data: sizeRows, error: sizeError }] = await Promise.all([
      supabase
        .schema('chat')
        .from('project_files')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id),
      supabase
        .schema('chat')
        .from('project_files')
        .select('size_bytes')
        .eq('user_id', user.id)
        .limit(MAX_PROJECT_FILES_PER_USER + 1),
    ]);
    if (countError || sizeError) throw new Error((countError ?? sizeError)?.message ?? 'quota');
    if ((count ?? 0) >= MAX_PROJECT_FILES_PER_USER) {
      throw new PublicError(
        `You can store up to ${MAX_PROJECT_FILES_PER_USER} project files. Delete some files first.`,
      );
    }
    const usedBytes = (sizeRows ?? []).reduce(
      (total, row) => total + Number(row.size_bytes ?? 0),
      0,
    );
    if (usedBytes + file.size > MAX_PROJECT_FILES_TOTAL_BYTES) {
      throw new PublicError('Project file storage quota exceeded (100 MB per account).');
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const originalName = (file.name || 'file').slice(0, MAX_PROJECT_FILE_NAME_CHARS);
    const safeName = originalName.replace(/[^\w.\-]+/g, '_').slice(0, 100) || 'file';
    const storagePath = `${user.id}/${projectId}/${randomUUID()}-${safeName}`;

    const { error: uploadError } = await supabase.storage
      .from('chat-project-files')
      .upload(storagePath, bytes, { contentType: safeStorageContentType(file.type) });
    if (uploadError) throw new Error(uploadError.message);

    const extractedText = extractText(originalName, file.type, bytes);

    const { data, error } = await supabase
      .schema('chat')
      .from('project_files')
      .insert({
        project_id: projectId,
        user_id: user.id,
        name: originalName,
        storage_path: storagePath,
        mime_type: (file.type || 'application/octet-stream').slice(0, 120),
        size_bytes: file.size,
        extracted_text: extractedText,
      })
      .select('id')
      .single();

    if (error || !data) {
      await supabase.storage
        .from('chat-project-files')
        .remove([storagePath])
        .catch(() => {});
      if (error) console.error('[projects] file insert failed:', error.message);
      throw new Error('Could not save the file.');
    }
    revalidatePath(`/projects/${projectId}`);
    return { ok: true, data: data.id };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteProjectFile(id: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    const { data: file, error: lookupError } = await supabase
      .schema('chat')
      .from('project_files')
      .select('storage_path, project_id')
      .eq('id', id)
      .maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!file) throw new PublicError('File not found.');

    const { error: storageError } = await supabase.storage
      .from('chat-project-files')
      .remove([file.storage_path]);
    if (storageError) throw new Error(storageError.message);
    const { error } = await supabase.schema('chat').from('project_files').delete().eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath(`/projects/${file.project_id}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const TEXT_EXTENSIONS =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|ya?ml|toml|ini|log|html?|css|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|c|h|cpp|sh|sql|xml)$/i;

function extractText(name: string, mimeType: string, bytes: Buffer): string {
  const isText =
    mimeType.startsWith('text/') || TEXT_EXTENSIONS.test(name) || mimeType === 'application/json';
  if (!isText) return '';
  return bytes.toString('utf8').slice(0, MAX_PROJECT_FILE_EXTRACTED_CHARS);
}
