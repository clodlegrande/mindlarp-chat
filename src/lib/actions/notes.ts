'use server';

import { revalidatePath } from 'next/cache';

import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import {
  MAX_NOTE_CONTENT_CHARS,
  MAX_NOTE_FOLDER_CHARS,
  MAX_NOTE_TAGS,
  MAX_NOTE_TAG_CHARS,
  MAX_NOTE_TITLE_CHARS,
  MAX_NOTES_PER_USER,
} from '@/lib/limits';
import { extractWikiLinks } from '@/lib/notes';
import { createClient } from '@/lib/supabase/server';

const MAX_LINKS_PER_NOTE = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

export interface NoteInput {
  title: string;
  content: string;
  folder: string;
  tags: string[];
}

function cleanId(value: unknown): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new PublicError('Invalid note id.');
  }
  return value;
}

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') throw new PublicError('Note title is required.');
  const title = value.replace(/\s+/g, ' ').trim();
  if (!title) return 'Untitled';
  if (title.length > MAX_NOTE_TITLE_CHARS) {
    throw new PublicError(`Note title must be at most ${MAX_NOTE_TITLE_CHARS} characters.`);
  }
  return title;
}

function cleanContent(value: unknown): string {
  if (typeof value !== 'string') throw new PublicError('Invalid note content.');
  if (value.length > MAX_NOTE_CONTENT_CHARS) {
    throw new PublicError(`Note content must be at most ${MAX_NOTE_CONTENT_CHARS} characters.`);
  }
  return value;
}

function cleanFolder(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new PublicError('Invalid folder name.');
  const folder = value.replace(/\s+/g, ' ').trim();
  if (folder.length > MAX_NOTE_FOLDER_CHARS) {
    throw new PublicError(`Folder name must be at most ${MAX_NOTE_FOLDER_CHARS} characters.`);
  }
  return folder;
}

function cleanTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new PublicError('Tags must be a list.');
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string') throw new PublicError('Invalid tag.');
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ');
    if (!tag) continue;
    if (tag.length > MAX_NOTE_TAG_CHARS) {
      throw new PublicError(`Tags must be at most ${MAX_NOTE_TAG_CHARS} characters.`);
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  if (tags.length > MAX_NOTE_TAGS) {
    throw new PublicError(`A note can have at most ${MAX_NOTE_TAGS} tags.`);
  }
  return tags;
}

function cleanNoteInput(raw: unknown): NoteInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PublicError('Invalid note details.');
  }
  const input = raw as Record<string, unknown>;
  return {
    title: cleanTitle(input.title),
    content: cleanContent(input.content),
    folder: cleanFolder(input.folder),
    tags: cleanTags(input.tags),
  };
}

/**
 * Rebuild `note_links` for one note, detach renamed incoming links and resolve
 * previously dangling links inside a single advisory-locked Postgres RPC.
 */
async function syncNoteLinks(supabase: ServerSupabase, noteId: string, content: string) {
  const links = extractWikiLinks(content).slice(0, MAX_LINKS_PER_NOTE);
  const { error } = await supabase.schema('chat').rpc('sync_note_links', {
    p_note_id: noteId,
    p_links: links,
  });
  if (error) throw new Error(error.message);
}

export async function createNote(input?: Partial<NoteInput>): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();
    const raw = (input ?? {}) as Record<string, unknown>;
    const clean = cleanNoteInput({
      title: raw.title ?? 'Untitled',
      content: raw.content ?? '',
      folder: raw.folder ?? '',
      tags: raw.tags ?? [],
    });

    const { count, error: countError } = await supabase
      .schema('chat')
      .from('notes')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id);
    if (countError) throw new Error(countError.message);
    if ((count ?? 0) >= MAX_NOTES_PER_USER) {
      throw new PublicError(
        `You can keep up to ${MAX_NOTES_PER_USER} notes. Delete some notes first.`,
      );
    }

    const { data, error } = await supabase
      .schema('chat')
      .from('notes')
      .insert({ user_id: user.id, ...clean })
      .select('id')
      .single();
    if (error || !data) {
      if (error?.code === '23514') {
        throw new PublicError(
          `You can keep up to ${MAX_NOTES_PER_USER} notes. Delete some notes first.`,
        );
      }
      if (error) console.error('[notes] create failed:', error.message);
      throw new Error('Could not create the note.');
    }

    await syncNoteLinks(supabase, data.id as string, clean.content);
    revalidatePath('/notes');
    return { ok: true, data: data.id as string };
  } catch (error) {
    return failure(error);
  }
}

export async function updateNote(id: string, input: NoteInput): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const noteId = cleanId(id);
    const clean = cleanNoteInput(input);

    const { data, error } = await supabase
      .schema('chat')
      .from('notes')
      .update(clean)
      .eq('id', noteId)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new PublicError('Note not found.');

    await syncNoteLinks(supabase, noteId, clean.content);
    revalidatePath('/notes');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteNote(id: string): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const noteId = cleanId(id);
    const { error } = await supabase
      .schema('chat')
      .from('notes')
      .delete()
      .eq('id', noteId)
      .eq('user_id', user.id);
    if (error) throw new Error(error.message);
    revalidatePath('/notes');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function toggleNotePin(id: string, pinned: boolean): Promise<ActionResult> {
  try {
    const { supabase, user } = await requireUser();
    const noteId = cleanId(id);
    if (typeof pinned !== 'boolean') throw new PublicError('Invalid pin state.');
    const { data, error } = await supabase
      .schema('chat')
      .from('notes')
      .update({ pinned })
      .eq('id', noteId)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new PublicError('Note not found.');
    revalidatePath('/notes');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
