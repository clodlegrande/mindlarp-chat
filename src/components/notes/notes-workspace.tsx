'use client';

import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Hash,
  Network,
  NotebookPen,
  PanelRight,
  Pin,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';

import { NoteEditor } from '@/components/notes/note-editor';
import { NoteGraph } from '@/components/notes/note-graph';
import { createNote } from '@/lib/actions/notes';
import type { Note, NoteGraphEdge, NoteGraphNode, NoteSummary } from '@/lib/types';
import { cn, formatRelativeTime } from '@/lib/utils';

interface FolderTreeNode {
  name: string;
  path: string;
  notes: NoteSummary[];
  children: FolderTreeNode[];
}

function buildFolderTree(notes: NoteSummary[]): {
  rootNotes: NoteSummary[];
  tree: FolderTreeNode[];
} {
  const rootNotes: NoteSummary[] = [];
  const roots: FolderTreeNode[] = [];
  const nodes = new Map<string, FolderTreeNode>();

  function ensureNode(segments: string[]): FolderTreeNode {
    const path = segments.join('/');
    const existing = nodes.get(path);
    if (existing) return existing;
    const node: FolderTreeNode = {
      name: segments[segments.length - 1],
      path,
      notes: [],
      children: [],
    };
    nodes.set(path, node);
    if (segments.length === 1) {
      roots.push(node);
    } else {
      ensureNode(segments.slice(0, -1)).children.push(node);
    }
    return node;
  }

  for (const note of notes) {
    const folder = note.folder.trim();
    if (!folder) {
      rootNotes.push(note);
      continue;
    }
    const segments = folder
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
    if (segments.length === 0) {
      rootNotes.push(note);
      continue;
    }
    ensureNode(segments).notes.push(note);
  }

  const sortTree = (list: FolderTreeNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const node of list) sortTree(node.children);
  };
  sortTree(roots);

  return { rootNotes, tree: roots };
}

function collectFolderPaths(tree: FolderTreeNode[]): string[] {
  const paths: string[] = [];
  const visit = (nodes: FolderTreeNode[]) => {
    for (const node of nodes) {
      paths.push(node.path);
      visit(node.children);
    }
  };
  visit(tree);
  return paths;
}

const WORKSPACE_ICON_BUTTON =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[0.25rem] text-obs-muted transition-colors hover:bg-obs-hover hover:text-obs-text disabled:pointer-events-none disabled:opacity-40';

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
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [view, setView] = useState<'editor' | 'graph'>('editor');
  const [graphOpen, setGraphOpen] = useState(false);
  const [showBacklinks, setShowBacklinks] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [tagsOpen, setTagsOpen] = useState(true);
  const [mobileFilesOpen, setMobileFilesOpen] = useState(() => !selectedNote);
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
      setMobileFilesOpen(false);
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      params.set('note', id);
      router.push(`/notes?${params.toString()}`, { scroll: false });
    },
    [router, search],
  );

  async function handleCreate(folder?: string) {
    if (dirtyRef.current && !window.confirm('You have unsaved changes. Discard them?')) {
      return;
    }
    setCreating(true);
    setError('');
    const result = await createNote({
      folder: folder ?? selectedNote?.folder ?? '',
    });
    setCreating(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    dirtyRef.current = false;
    setView('editor');
    setMobileFilesOpen(false);
    const params = new URLSearchParams();
    if (search.trim()) params.set('q', search.trim());
    params.set('note', result.data);
    router.push(`/notes?${params.toString()}`, { scroll: false });
  }

  function handleDeleted() {
    dirtyRef.current = false;
    setTagFilter(null);
    router.push('/notes', { scroll: false });
    router.refresh();
  }

  function openGraph() {
    if (view === 'graph') {
      setGraphOpen(false);
      setView('editor');
      return;
    }
    setGraphOpen(true);
    setView('graph');
  }

  const folders = useMemo(
    () =>
      Array.from(new Set(allNotes.map((note) => note.folder).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b),
      ),
    [allNotes],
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

  const filteredNotes = useMemo(() => {
    if (tagFilter === null) return notes;
    return notes.filter((note) => note.tags.some((tag) => tag.toLowerCase() === tagFilter));
  }, [notes, tagFilter]);

  const folderTree = useMemo(() => buildFolderTree(filteredNotes), [filteredNotes]);
  const allFolderPaths = useMemo(() => collectFolderPaths(folderTree.tree), [folderTree.tree]);
  const allCollapsed =
    allFolderPaths.length > 0 && allFolderPaths.every((path) => collapsedFolders.has(path));

  function toggleFolder(path: string) {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function toggleAllFolders() {
    setCollapsedFolders(allCollapsed ? new Set() : new Set(allFolderPaths));
  }

  function renderNoteRow(note: NoteSummary, depth: number) {
    const active = selectedNote?.id === note.id && view === 'editor';
    return (
      <button
        key={note.id}
        type="button"
        onClick={() => navigateToNote(note.id)}
        title={`Updated ${formatRelativeTime(note.updated_at)}`}
        style={{ paddingLeft: `${depth * 14 + 10}px` }}
        className={cn(
          'flex h-7 w-full cursor-pointer items-center gap-2 rounded-[0.25rem] pr-2 text-left text-[0.8125rem] transition-colors',
          active
            ? 'bg-[#333333] text-white'
            : 'text-obs-text/85 hover:bg-obs-hover hover:text-obs-text',
        )}
      >
        <FileText
          size={15.4}
          className={cn('shrink-0', active ? 'text-obs-accent' : 'text-obs-faint')}
        />
        <span className="min-w-0 flex-1 truncate">{note.title || 'Untitled'}</span>
        {note.pinned && <Pin size={12.1} className="shrink-0 text-obs-accent" />}
      </button>
    );
  }

  function renderFolder(node: FolderTreeNode, depth: number) {
    const collapsed = collapsedFolders.has(node.path);
    return (
      <div key={node.path}>
        <div className="group flex items-center">
          <button
            type="button"
            onClick={() => toggleFolder(node.path)}
            aria-expanded={!collapsed}
            style={{ paddingLeft: `${depth * 14 + 4}px` }}
            className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[0.25rem] pr-1 text-left text-[0.8125rem] text-obs-muted transition-colors hover:bg-obs-hover hover:text-obs-text"
          >
            {collapsed ? (
              <ChevronRight size={14.3} className="shrink-0 text-obs-faint" />
            ) : (
              <ChevronDown size={14.3} className="shrink-0 text-obs-faint" />
            )}
            {collapsed ? (
              <Folder size={15.4} className="shrink-0 text-obs-muted" />
            ) : (
              <FolderOpen size={15.4} className="shrink-0 text-obs-muted" />
            )}
            <span className="truncate">{node.name}</span>
          </button>
          <button
            type="button"
            title={`New note in ${node.path}`}
            aria-label={`New note in ${node.path}`}
            onClick={() => void handleCreate(node.path)}
            className="mr-1 hidden h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[0.25rem] text-obs-muted hover:bg-obs-hover hover:text-obs-text group-hover:flex"
          >
            <Plus size={14.3} />
          </button>
        </div>
        {!collapsed && (
          <div>
            {node.notes.map((note) => renderNoteRow(note, depth + 1))}
            {node.children.map((child) => renderFolder(child, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  const emptyMessage = query.trim()
    ? `No notes match “${query.trim()}”.`
    : tagFilter
      ? `No notes tagged #${tagFilter}.`
      : allNotes.length === 0
        ? 'No notes yet. Create one to start building your vault.'
        : 'No notes in this filter.';

  return (
    <div className="notes-obsidian flex h-full min-h-0 flex-col overflow-hidden bg-obs-bg text-obs-text md:flex-row">
      <aside
        className={cn(
          'flex w-full shrink-0 flex-col border-b border-obs-border bg-obs-panel md:max-h-none md:w-[17rem] md:border-r md:border-b-0',
          mobileFilesOpen ? 'max-h-[48%]' : 'max-h-10 overflow-hidden md:overflow-visible',
        )}
      >
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-obs-border-light px-2.5">
          <button
            type="button"
            onClick={() => setMobileFilesOpen((open) => !open)}
            aria-expanded={mobileFilesOpen}
            className="flex cursor-pointer items-center gap-1 text-[0.71875rem] font-semibold uppercase tracking-[0.08em] text-obs-muted md:pointer-events-none"
          >
            <span className="md:hidden">
              {mobileFilesOpen ? <ChevronDown size={14.3} /> : <ChevronRight size={14.3} />}
            </span>
            <span>Files</span>
            <span className="ml-1 rounded bg-obs-hover px-1.5 py-px text-[0.625rem] font-normal tabular-nums md:hidden">
              {allNotes.length}
            </span>
          </button>
          <div className="ml-auto flex items-center gap-0.5">
            <button
              type="button"
              title="New note"
              aria-label="New note"
              onClick={() => void handleCreate()}
              disabled={creating}
              className={WORKSPACE_ICON_BUTTON}
            >
              <FilePlus2 size={16.5} />
            </button>
            <button
              type="button"
              title={view === 'graph' ? 'Close graph view' : 'Open graph view'}
              aria-label={view === 'graph' ? 'Close graph view' : 'Open graph view'}
              aria-pressed={view === 'graph'}
              onClick={openGraph}
              className={cn(
                WORKSPACE_ICON_BUTTON,
                view === 'graph' && 'bg-obs-hover text-obs-text',
              )}
            >
              <Network size={16.5} />
            </button>
            <button
              type="button"
              title={allCollapsed ? 'Expand all folders' : 'Collapse all folders'}
              aria-label={allCollapsed ? 'Expand all folders' : 'Collapse all folders'}
              onClick={toggleAllFolders}
              disabled={allFolderPaths.length === 0}
              className={WORKSPACE_ICON_BUTTON}
            >
              <ChevronsDownUp size={16.5} />
            </button>
          </div>
        </div>

        <form
          className="px-2.5 pt-2.5 pb-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            applySearch(search);
          }}
        >
          <label className="flex items-center gap-2 rounded-[0.25rem] border border-obs-border bg-obs-bg px-2 py-1.5 focus-within:border-obs-accent">
            <Search size={14.3} className="shrink-0 text-obs-muted" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search notes…"
              aria-label="Search notes"
              className="min-w-0 flex-1 bg-transparent text-[0.78125rem] text-obs-text placeholder:text-obs-faint focus:outline-none"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  applySearch('');
                }}
                className="cursor-pointer text-obs-muted hover:text-obs-text"
              >
                <X size={13.2} />
              </button>
            )}
          </label>
        </form>

        {tagFilter !== null && (
          <div className="mx-2.5 mb-1.5 flex items-center gap-1.5 rounded-[0.25rem] bg-obs-accent-soft px-2 py-1 text-[0.75rem] text-obs-accent">
            <Hash size={12.1} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{tagFilter}</span>
            <button
              type="button"
              aria-label="Clear tag filter"
              title="Clear tag filter"
              onClick={() => setTagFilter(null)}
              className="shrink-0 cursor-pointer text-obs-accent/80 hover:text-obs-accent"
            >
              <X size={13.2} />
            </button>
          </div>
        )}

        {error && (
          <p className="mx-2.5 mb-1.5 rounded-[0.25rem] border border-obs-danger/30 bg-obs-danger-soft px-2 py-1.5 text-[0.75rem] text-obs-danger">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {filteredNotes.length === 0 ? (
            <p className="px-2 py-3 text-[0.78125rem] leading-relaxed text-obs-muted">
              {emptyMessage}
            </p>
          ) : (
            <div className="flex flex-col gap-0.5 pt-1">
              {folderTree.rootNotes.map((note) => renderNoteRow(note, 0))}
              {folderTree.tree.map((node) => renderFolder(node, 0))}
            </div>
          )}

          <div className="mt-2 border-t border-obs-border-light px-1 pt-2">
            <button
              type="button"
              onClick={() => setTagsOpen((value) => !value)}
              aria-expanded={tagsOpen}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-[0.25rem] px-1.5 py-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-obs-muted transition-colors hover:bg-obs-hover hover:text-obs-text"
            >
              {tagsOpen ? <ChevronDown size={13.2} /> : <ChevronRight size={13.2} />}
              Tags
            </button>
            {tagsOpen &&
              (tagList.length === 0 ? (
                <p className="px-1.5 py-1 text-[0.75rem] text-obs-faint">No tags yet.</p>
              ) : (
                <div className="mt-1 flex flex-col gap-0.5">
                  {tagList.map((tag) => (
                    <button
                      key={tag.key}
                      type="button"
                      onClick={() =>
                        setTagFilter((current) => (current === tag.key ? null : tag.key))
                      }
                      className={cn(
                        'flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-[0.25rem] px-1.5 text-left text-[0.78125rem] transition-colors',
                        tagFilter === tag.key
                          ? 'bg-obs-accent-soft text-obs-accent'
                          : 'text-obs-muted hover:bg-obs-hover hover:text-obs-text',
                      )}
                    >
                      <Hash size={12.1} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{tag.label}</span>
                      <span className="shrink-0 text-[0.6875rem] tabular-nums text-obs-faint">
                        {tag.count}
                      </span>
                    </button>
                  ))}
                </div>
              ))}
          </div>
        </div>
      </aside>

      <section className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-[2.375rem] shrink-0 items-center gap-0 border-b border-obs-border bg-[#181818] pr-2">
          {selectedNote ? (
            <div className="flex h-full min-w-0 max-w-[13.75rem] items-center border-r border-obs-border-light">
              <button
                type="button"
                onClick={() => setView('editor')}
                className={cn(
                  'flex h-full min-w-0 cursor-pointer items-center gap-1.5 px-3 text-[0.78125rem] transition-colors',
                  view === 'editor'
                    ? 'bg-obs-bg text-obs-text'
                    : 'text-obs-muted hover:bg-[#222222] hover:text-obs-text',
                )}
              >
                <FileText
                  size={14.3}
                  className={cn(
                    'shrink-0',
                    view === 'editor' ? 'text-obs-accent' : 'text-obs-faint',
                  )}
                />
                <span className="truncate">{selectedNote.title || 'Untitled'}</span>
              </button>
            </div>
          ) : (
            <div className="flex h-full items-center gap-1.5 border-r border-obs-border-light px-3 text-[0.78125rem] text-obs-faint">
              <FileText size={14.3} /> No note open
            </div>
          )}

          {graphOpen && (
            <div
              className={cn(
                'flex h-full min-w-0 max-w-[12.5rem] items-center border-r border-obs-border-light',
                view === 'graph' && 'bg-obs-bg',
              )}
            >
              <button
                type="button"
                onClick={() => setView('graph')}
                className={cn(
                  'flex h-full min-w-0 cursor-pointer items-center gap-1.5 pr-1 pl-3 text-[0.78125rem] transition-colors',
                  view === 'graph'
                    ? 'text-obs-text'
                    : 'text-obs-muted hover:bg-[#222222] hover:text-obs-text',
                )}
              >
                <Network
                  size={14.3}
                  className={cn(
                    'shrink-0',
                    view === 'graph' ? 'text-obs-accent' : 'text-obs-faint',
                  )}
                />
                <span className="truncate">Graph view</span>
              </button>
              <button
                type="button"
                aria-label="Close graph view"
                title="Close graph view"
                onClick={() => {
                  setGraphOpen(false);
                  setView('editor');
                }}
                className="mx-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[0.1875rem] text-obs-faint transition-colors hover:bg-obs-hover hover:text-obs-text"
              >
                <X size={13.2} />
              </button>
            </div>
          )}

          <button
            type="button"
            title="New note"
            aria-label="New note"
            onClick={() => void handleCreate()}
            disabled={creating}
            className={cn('ml-1', WORKSPACE_ICON_BUTTON)}
          >
            <Plus size={16.5} />
          </button>

          <div className="ml-auto flex h-full items-center gap-1">
            {selectedNote && view === 'editor' && (
              <button
                type="button"
                title={showBacklinks ? 'Hide backlinks' : 'Show backlinks'}
                aria-label={showBacklinks ? 'Hide backlinks' : 'Show backlinks'}
                aria-pressed={showBacklinks}
                onClick={() => setShowBacklinks((value) => !value)}
                className={cn(WORKSPACE_ICON_BUTTON, showBacklinks && 'bg-obs-hover text-obs-text')}
              >
                <PanelRight size={16.5} />
              </button>
            )}
          </div>
        </div>

        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {view === 'graph' ? (
              <div className="min-h-0 flex-1">
                <NoteGraph
                  nodes={graphNodes}
                  edges={graphEdges}
                  selectedId={selectedNote?.id}
                  onOpen={(id) => navigateToNote(id, { force: true })}
                />
              </div>
            ) : selectedNote ? (
              <NoteEditor
                key={selectedNote.id}
                note={selectedNote}
                allNotes={allNotes}
                folders={folders}
                onNavigate={navigateToNote}
                onDirtyChange={handleDirtyChange}
                onDeleted={handleDeleted}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-obs-border bg-obs-panel text-obs-muted">
                  <NotebookPen size={24.2} />
                </div>
                <h2 className="text-lg font-semibold text-obs-text">
                  {query.trim() ? 'No matching notes' : 'Your vault is empty'}
                </h2>
                <p className="max-w-sm text-[0.8125rem] leading-relaxed text-obs-muted">
                  {query.trim()
                    ? 'Try a different search phrase or clear the search field.'
                    : 'Create Markdown notes, link them with [[wiki links]], explore the graph and attach them as context in chat.'}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCreate()}
                  disabled={creating}
                  className="mt-1 flex h-8 cursor-pointer items-center gap-1.5 rounded-[0.3125rem] bg-obs-accent px-3 text-[0.78125rem] font-medium text-[#14121c] transition-colors hover:bg-obs-accent/90 disabled:opacity-50"
                >
                  <Plus size={15.4} /> New note
                </button>
              </div>
            )}
          </div>

          {view === 'editor' && selectedNote && showBacklinks && (
            <aside className="absolute inset-y-0 right-0 z-30 flex w-72 max-w-[85%] flex-col border-l border-obs-border bg-obs-panel shadow-2xl lg:static lg:z-auto lg:max-w-none lg:shadow-none">
              <div className="flex h-10 shrink-0 items-center gap-2 border-b border-obs-border-light px-3">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-obs-muted">
                  Backlinks
                </span>
                <span className="ml-auto text-[0.6875rem] tabular-nums text-obs-faint">
                  {backlinks.length}
                </span>
                <button
                  type="button"
                  aria-label="Hide backlinks"
                  title="Hide backlinks"
                  onClick={() => setShowBacklinks(false)}
                  className={WORKSPACE_ICON_BUTTON}
                >
                  <X size={15.4} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
                <p className="mb-2 text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-obs-faint">
                  Linked mentions
                </p>
                {backlinks.length === 0 ? (
                  <p className="text-[0.78125rem] leading-relaxed text-obs-muted">
                    No backlinks found.
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {backlinks.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => navigateToNote(entry.id)}
                        className="group flex w-full cursor-pointer items-start gap-2 rounded-[0.3125rem] border border-obs-border bg-obs-bg px-2.5 py-2 text-left text-[0.8125rem] text-obs-text transition-colors hover:border-obs-accent/40 hover:bg-obs-hover"
                      >
                        <FileText
                          size={15.4}
                          className="mt-0.5 shrink-0 text-obs-muted transition-colors group-hover:text-obs-accent"
                        />
                        <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      </section>
    </div>
  );
}
