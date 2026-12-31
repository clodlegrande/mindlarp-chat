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
import { extractWikiLinks, noteTitleKey } from '@/lib/notes';
import { createClient } from '@/lib/supabase/server';

const MAX_LINKS_PER_NOTE = 500;
const LINK_INSERT_CHUNK = 200;
const ID_FILTER_CHUNK = 100;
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
 * Rebuild `note_links` for one note and resolve other notes' previously
 * dangling links that now point at this title.
 */
async function syncNoteLinks(
  supabase: ServerSupabase,
  userId: string,
  noteId: string,
  title: string,
  content: string,
) {
  const links = extractWikiLinks(content).slice(0, MAX_LINKS_PER_NOTE);

  const { error: deleteError } = await supabase
    .schema('chat')
    .from('note_links')
    .delete()
    .eq('user_id', userId)
    .eq('source_note_id', noteId);
  if (deleteError) throw new Error(deleteError.message);

  if (links.length > 0) {
    const { data: noteRows, error: notesError } = await supabase
      .schema('chat')
      .from('notes')
      .select('id,title')
      .eq('user_id', userId)
      .limit(MAX_NOTES_PER_USER);
    if (notesError) throw new Error(notesError.message);

    const byTitle = new Map<string, string>();
    for (const row of (noteRows ?? []) as { id: string; title: string }[]) {
      const key = noteTitleKey(row.title);
      if (!byTitle.has(key)) byTitle.set(key, row.id);
    }

    const rows = links.map((linkTitle) => ({
      user_id: userId,
      source_note_id: noteId,
      target_title: linkTitle,
      target_note_id: byTitle.get(noteTitleKey(linkTitle)) ?? null,
    }));

    for (let index = 0; index < rows.length; index += LINK_INSERT_CHUNK) {
      const { error: insertError } = await supabase
        .schema('chat')
        .from('note_links')
        .insert(rows.slice(index, index + LINK_INSERT_CHUNK));
      if (insertError) throw new Error(insertError.message);
    }
  }

  const titleKey = noteTitleKey(title);

  // A rename means links pointing at this note by its old title no longer
  // resolve; detach them so backlinks/graph stay consistent with note text.
  const { data: incoming, error: incomingError } = await supabase
    .schema('chat')
    .from('note_links')
    .select('id,target_title')
    .eq('user_id', userId)
    .eq('target_note_id', noteId)
    .limit(5000);
  if (incomingError) throw new Error(incomingError.message);
  const staleIds = ((incoming ?? []) as { id: string; target_title: string }[])
    .filter((row) => noteTitleKey(row.target_title) !== titleKey)
    .map((row) => row.id);
  for (let index = 0; index < staleIds.length; index += ID_FILTER_CHUNK) {
    const { error: detachError } = await supabase
      .schema('chat')
      .from('note_links')
      .update({ target_note_id: null })
      .eq('user_id', userId)
      .in('id', staleIds.slice(index, index + ID_FILTER_CHUNK));
    if (detachError) throw new Error(detachError.message);
  }

  const { data: dangling, error: danglingError } = await supabase
    .schema('chat')
    .from('note_links')
    .select('id,target_title')
    .eq('user_id', userId)
    .is('target_note_id', null)
    .limit(5000);
  if (danglingError) throw new Error(danglingError.message);

  const matchingIds = ((dangling ?? []) as { id: string; target_title: string }[])
    .filter((row) => noteTitleKey(row.target_title) === titleKey)
    .map((row) => row.id);
  for (let index = 0; index < matchingIds.length; index += ID_FILTER_CHUNK) {
    const { error: resolveError } = await supabase
      .schema('chat')
      .from('note_links')
      .update({ target_note_id: noteId })
      .eq('user_id', userId)
      .in('id', matchingIds.slice(index, index + ID_FILTER_CHUNK));
    if (resolveError) throw new Error(resolveError.message);
  }
}

export async function createNote(
  input?: Partial<NoteInput>,
): Promise<ActionResult<string>> {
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
      if (error) console.error('[notes] create failed:', error.message);
      throw new Error('Could not create the note.');
    }

    await syncNoteLinks(supabase, user.id, data.id as string, clean.title, clean.content);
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

    await syncNoteLinks(supabase, user.id, noteId, clean.title, clean.content);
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
