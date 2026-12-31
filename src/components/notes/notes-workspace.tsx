'use client';

import {
  ArrowLeft,
  FolderOpen,
  Network,
  NotebookPen,
  Pin,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';

import { NoteEditor } from '@/components/notes/note-editor';
import { NoteGraph } from '@/components/notes/note-graph';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/misc';
import { createNote } from '@/lib/actions/notes';
import type {
  Note,
  NoteGraphEdge,
  NoteGraphNode,
  NoteSummary,
} from '@/lib/types';
import { cn, formatRelativeTime } from '@/lib/utils';

export function NotesWorkspace({
  notes,
  allNotes,
  selectedNote,
  backlinks,
  graphNodes,
  graphEdges,
  query,
}: {
  /** Notes matching the full-text search query (server-filtered). */
  notes: NoteSummary[];
  /** Every note's metadata, used for folders, tags, graph and wiki resolution. */
  allNotes: NoteSummary[];
  selectedNote: Note | null;
  backlinks: { id: string; title: string }[];
  graphNodes: NoteGraphNode[];
  graphEdges: NoteGraphEdge[];
  query: string;
}) {
  const router = useRouter();
  const [searchState, setSearchState] = useState({ query, value: query });
  const search = searchState.query === query ? searchState.value : query;
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [view, setView] = useState<'editor' | 'graph'>('editor');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const dirtyRef = useRef(false);

  function setSearch(value: string) {
    setSearchState({ query, value });
  }

  const handleDirtyChange = useCallback((value: boolean) => {
    dirtyRef.current = value;
  }, []);

  function applySearch(value: string) {
    const nextQuery = value.trim();
    const params = new URLSearchParams();
    if (nextQuery) params.set('q', nextQuery);
    if (selectedNote?.id) params.set('note', selectedNote.id);
    const searchString = params.toString();
    router.push(searchString ? `/notes?${searchString}` : '/notes', { scroll: false });
  }

  const navigateToNote = useCallback(
    (id: string, options?: { force?: boolean }) => {
      if (
        !options?.force &&
        dirtyRef.current &&
        !window.confirm('You have unsaved changes. Discard them?')
      ) {
        return;
      }
      dirtyRef.current = false;
      setView('editor');
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      params.set('note', id);
      router.push(`/notes?${params.toString()}`, { scroll: false });
    },
    [router, search],
  );

  async function handleCreate() {
    if (
      dirtyRef.current &&
      !window.confirm('You have unsaved changes. Discard them?')
    ) {
      return;
    }
    setCreating(true);
    setError('');
    const result = await createNote({ folder: folderFilter ?? '' });
    setCreating(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    dirtyRef.current = false;
    setView('editor');
    const params = new URLSearchParams();
    if (search.trim()) params.set('q', search.trim());
    params.set('note', result.data);
    router.push(`/notes?${params.toString()}`, { scroll: false });
  }

  function handleDeleted() {
    dirtyRef.current = false;
    setFolderFilter(null);
    setTagFilter(null);
    router.push('/notes', { scroll: false });
    router.refresh();
  }

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of allNotes) {
      map.set(note.folder, (map.get(note.folder) ?? 0) + 1);
    }
    return map;
  }, [allNotes]);

  const folders = useMemo(
    () =>
      Array.from(folderCounts.keys())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [folderCounts],
  );

  const tagList = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const note of allNotes) {
      for (const tag of note.tags) {
        const key = tag.toLowerCase();
        const entry = map.get(key);
        if (entry) entry.count += 1;
        else map.set(key, { label: tag, count: 1 });
      }
    }
    return Array.from(map.entries())
      .map(([key, value]) => ({ key, ...value }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [allNotes]);

  const visibleNotes = useMemo(() => {
    return notes.filter((note) => {
      if (folderFilter === '') {
        if (note.folder !== '') return false;
      } else if (folderFilter !== null && note.folder !== folderFilter) {
        return false;
      }
      if (
        tagFilter !== null &&
        !note.tags.some((tag) => tag.toLowerCase() === tagFilter.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [notes, folderFilter, tagFilter]);

  const unfiledCount = folderCounts.get('') ?? 0;
  const hasFilters = folderFilter !== null || tagFilter !== null || query.trim() !== '';

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <aside className="flex max-h-[42%] w-full shrink-0 flex-col border-b border-line bg-surface md:max-h-none md:w-72 md:border-r md:border-b-0">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <span className="label">Notes</span>
          <div className="ml-auto flex items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              title="Graph view"
              aria-label="Graph view"
              onClick={() => setView((current) => (current === 'graph' ? 'editor' : 'graph'))}
              className={cn(view === 'graph' && 'bg-accent-soft text-accent')}
            >
              <Network size={15} />
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void handleCreate()}
              disabled={creating}
            >
              <Plus size={13} /> New
            </Button>
          </div>
        </div>

        <form
          className="px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            applySearch(search);
          }}
        >
          <label className="flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1.5 focus-within:border-accent">
            <Search size={13} className="shrink-0 text-muted" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search notes…"
              aria-label="Search notes"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted/70"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  applySearch('');
                }}
                className="cursor-pointer text-muted hover:text-ink"
              >
                <X size={12} />
              </button>
            )}
          </label>
        </form>

        {error && <p className="px-3 pb-2 text-xs text-danger">{error}</p>}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <div className="px-1 pt-1 pb-1">
            <span className="label">Folders</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setFolderFilter(null);
              setTagFilter(null);
            }}
            className={cn(
              'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-raised',
              folderFilter === null && tagFilter === null
                ? 'bg-raised font-medium text-ink'
                : 'text-muted hover:text-ink',
            )}
          >
            <NotebookPen size={13} />
            <span className="flex-1 truncate">All notes</span>
            <span className="tabular-nums text-muted">{allNotes.length}</span>
          </button>
          {unfiledCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setFolderFilter('');
                setTagFilter(null);
              }}
              className={cn(
                'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-raised',
                folderFilter === ''
                  ? 'bg-raised font-medium text-ink'
                  : 'text-muted hover:text-ink',
              )}
            >
              <FolderOpen size={13} />
              <span className="flex-1 truncate">Unfiled</span>
              <span className="tabular-nums text-muted">{unfiledCount}</span>
            </button>
          )}
          {folders.map((folder) => (
            <button
              key={folder}
              type="button"
              onClick={() => {
                setFolderFilter(folder);
                setTagFilter(null);
              }}
              className={cn(
                'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-raised',
                folderFilter === folder
                  ? 'bg-raised font-medium text-ink'
                  : 'text-muted hover:text-ink',
              )}
            >
              <FolderOpen size={13} className="shrink-0" />
              <span className="flex-1 truncate">{folder}</span>
              <span className="tabular-nums text-muted">{folderCounts.get(folder) ?? 0}</span>
            </button>
          ))}

          {tagList.length > 0 && (
            <>
              <div className="px-1 pt-4 pb-1.5">
                <span className="label">Tags</span>
              </div>
              <div className="flex flex-wrap gap-1.5 px-1">
                {tagList.map((tag) => (
                  <button
                    key={tag.key}
                    type="button"
                    onClick={() => {
                      setTagFilter(tagFilter === tag.key ? null : tag.key);
                      setFolderFilter(null);
                    }}
                    className={cn(
                      'cursor-pointer rounded-full border px-2 py-0.5 text-[0.6875rem] transition-colors',
                      tagFilter === tag.key
                        ? 'border-accent/40 bg-accent-soft text-accent'
                        : 'border-line bg-raised text-muted hover:text-ink',
                    )}
                  >
                    #{tag.label} <span className="opacity-70">{tag.count}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="flex items-center justify-between px-1 pt-4 pb-1.5">
            <span className="label">Notes</span>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setFolderFilter(null);
                  setTagFilter(null);
                  setSearch('');
                  applySearch('');
                }}
                className="cursor-pointer text-[0.6875rem] text-muted hover:text-ink"
              >
                Reset filters
              </button>
            )}
          </div>

          {visibleNotes.length === 0 ? (
            <p className="px-2 py-4 text-xs leading-relaxed text-muted">
              {query.trim()
                ? `No notes match “${query.trim()}”.`
                : allNotes.length === 0
                  ? 'No notes yet. Create one to start building your vault.'
                  : 'No notes in this filter.'}
            </p>
          ) : (
            <div className="flex flex-col gap-0.5">
              {visibleNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => navigateToNote(note.id)}
                  className={cn(
                    'w-full cursor-pointer rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised',
                    selectedNote?.id === note.id && 'bg-raised ring-1 ring-accent/30',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    {note.pinned && <Pin size={11} className="shrink-0 text-accent" />}
                    <span className="truncate text-[0.8125rem] font-medium">{note.title}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[0.6875rem] text-muted">
                    {note.folder && <span>{note.folder}</span>}
                    {note.tags.slice(0, 2).map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                    {note.tags.length > 2 && <span>+{note.tags.length - 2}</span>}
                    <span className="ml-auto">{formatRelativeTime(note.updated_at)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      <section className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {view === 'graph' ? (
          <div className="flex h-full min-h-0 flex-col">
            <header className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2.5 md:px-6">
              <h1 className="font-display text-xl">Graph</h1>
              <span className="text-xs text-muted">
                {graphNodes.length} notes · {graphEdges.length} links
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => setView('editor')}
              >
                <ArrowLeft size={13} /> Editor
              </Button>
            </header>
            <div className="min-h-0 flex-1">
              <NoteGraph
                nodes={graphNodes}
                edges={graphEdges}
                selectedId={selectedNote?.id}
                onOpen={(id) => navigateToNote(id, { force: true })}
              />
            </div>
          </div>
        ) : selectedNote ? (
          <NoteEditor
            key={selectedNote.id}
            note={selectedNote}
            allNotes={allNotes}
            folders={folders}
            backlinks={backlinks}
            onNavigate={navigateToNote}
            onDirtyChange={handleDirtyChange}
            onDeleted={handleDeleted}
          />
        ) : (
          <div className="flex h-full items-center justify-center overflow-y-auto px-4">
            <EmptyState
              title={query.trim() ? 'No matching notes' : 'Your vault is empty'}
              description={
                query.trim()
                  ? 'Try a different search phrase or clear the search field.'
                  : 'Create Markdown notes, link them with [[wiki links]], explore the graph and attach them as context in chat.'
              }
              action={
                <Button variant="primary" onClick={() => void handleCreate()} disabled={creating}>
                  <Plus size={14} /> New note
                </Button>
              }
            />
          </div>
        )}
      </section>
    </div>
  );
}
