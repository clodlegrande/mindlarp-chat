import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { NotesWorkspace } from '@/components/notes/notes-workspace';
import { MAX_NOTES_PER_USER } from '@/lib/limits';
import { createClient } from '@/lib/supabase/server';
import type { Note, NoteGraphEdge, NoteGraphNode, NoteSummary } from '@/lib/types';

export const metadata: Metadata = { title: 'Notes' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUMMARY_COLUMNS = 'id,title,folder,tags,pinned,created_at,updated_at';

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const params = await searchParams;
  const query = firstParam(params.q).trim().slice(0, 200);
  const requestedNote = firstParam(params.note);

  const { data: allRows } = await supabase
    .schema('chat')
    .from('notes')
    .select(SUMMARY_COLUMNS)
    .eq('user_id', user.id)
    .order('pinned', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(MAX_NOTES_PER_USER);
  const allNotes = (allRows ?? []) as NoteSummary[];

  let listNotes = allNotes;
  if (query) {
    const { data: matched } = await supabase
      .schema('chat')
      .from('notes')
      .select(SUMMARY_COLUMNS)
      .eq('user_id', user.id)
      .textSearch('search_vector', query, { type: 'websearch' })
      .order('pinned', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(100);
    listNotes = (matched ?? []) as NoteSummary[];
  }

  const requestedMatch = UUID_RE.test(requestedNote)
    ? (allNotes.find((note) => note.id === requestedNote) ??
      listNotes.find((note) => note.id === requestedNote))
    : undefined;
  const selectedId = requestedMatch?.id ?? listNotes[0]?.id ?? null;

  let selectedNote: Note | null = null;
  const backlinks: { id: string; title: string }[] = [];
  if (selectedId) {
    const { data: noteRow } = await supabase
      .schema('chat')
      .from('notes')
      .select('*')
      .eq('user_id', user.id)
      .eq('id', selectedId)
      .maybeSingle();
    selectedNote = (noteRow as Note | null) ?? null;

    if (selectedNote) {
      const { data: linkRows } = await supabase
        .schema('chat')
        .from('note_links')
        .select('source_note_id')
        .eq('user_id', user.id)
        .eq('target_note_id', selectedNote.id)
        .limit(2000);
      const titleById = new Map(allNotes.map((note) => [note.id, note.title]));
      const seen = new Set<string>();
      for (const row of (linkRows ?? []) as { source_note_id: string }[]) {
        if (seen.has(row.source_note_id)) continue;
        const title = titleById.get(row.source_note_id);
        if (!title) continue;
        seen.add(row.source_note_id);
        backlinks.push({ id: row.source_note_id, title });
      }
    }
  }

  const edgeRows: { source_note_id: string; target_note_id: string | null }[] = [];
  const EDGE_PAGE = 1000;
  for (let offset = 0; ; offset += EDGE_PAGE) {
    const { data: page } = await supabase
      .schema('chat')
      .from('note_links')
      .select('source_note_id,target_note_id')
      .eq('user_id', user.id)
      .not('target_note_id', 'is', null)
      .order('id', { ascending: true })
      .range(offset, offset + EDGE_PAGE - 1);
    const batch = (page ?? []) as { source_note_id: string; target_note_id: string | null }[];
    edgeRows.push(...batch);
    if (batch.length < EDGE_PAGE) break;
  }
  const noteIds = new Set(allNotes.map((note) => note.id));
  const graphEdges: NoteGraphEdge[] = [];
  const edgeSeen = new Set<string>();
  for (const row of edgeRows) {
    const target = row.target_note_id;
    if (!target || !noteIds.has(row.source_note_id) || !noteIds.has(target)) continue;
    if (row.source_note_id === target) continue;
    const key = `${row.source_note_id}->${target}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    graphEdges.push({ source: row.source_note_id, target });
  }
  const graphNodes: NoteGraphNode[] = allNotes.map((note) => ({
    id: note.id,
    title: note.title,
    folder: note.folder,
  }));

  return (
    <div className="h-full min-h-0">
      <NotesWorkspace
        notes={listNotes}
        allNotes={allNotes}
        selectedNote={selectedNote}
        backlinks={backlinks}
        graphNodes={graphNodes}
        graphEdges={graphEdges}
        query={query}
      />
    </div>
  );
}
