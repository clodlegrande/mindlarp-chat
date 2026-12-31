'use client';

import { Eye, Folder, Pencil, Pin, PinOff, Save, Tag, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { Markdown } from '@/components/chat/markdown';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/misc';
import { createNote, deleteNote, toggleNotePin, updateNote } from '@/lib/actions/notes';
import { noteTitleKey } from '@/lib/notes';
import type { Note, NoteSummary } from '@/lib/types';
import { cn, formatRelativeTime } from '@/lib/utils';

function parseTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim().replace(/^#+/, ''))
    .filter(Boolean);
}

export function NoteEditor({
  note,
  allNotes,
  folders,
  backlinks,
  onNavigate,
  onDirtyChange,
  onDeleted,
}: {
  note: Note;
  allNotes: NoteSummary[];
  folders: string[];
  backlinks: { id: string; title: string }[];
  onNavigate: (id: string, options?: { force?: boolean }) => void;
  onDirtyChange: (dirty: boolean) => void;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [folder, setFolder] = useState(note.folder);
  const [tagsInput, setTagsInput] = useState(note.tags.join(', '));
  const [pinned, setPinned] = useState(note.pinned);
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [creatingLink, setCreatingLink] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const existingTitles = useMemo(() => allNotes.map((entry) => entry.title), [allNotes]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const markDirty = useCallback(() => {
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    const cleanTitle = title.trim() || 'Untitled';
    const cleanFolder = folder.trim();
    const tags = parseTags(tagsInput);
    const result = await updateNote(note.id, {
      title: cleanTitle,
      content,
      folder: cleanFolder,
      tags,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTitle(cleanTitle);
    setFolder(cleanFolder);
    setTagsInput(tags.join(', '));
    setDirty(false);
    router.refresh();
  }, [content, folder, note.id, router, saving, tagsInput, title]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [save]);

  async function handlePin() {
    const next = !pinned;
    setPinned(next);
    setError('');
    const result = await toggleNotePin(note.id, next);
    if (!result.ok) {
      setPinned(!next);
      setError(result.error);
      return;
    }
    router.refresh();
  }

  async function handleDelete() {
    setDeleting(true);
    setError('');
    const result = await deleteNote(note.id);
    setDeleting(false);
    if (!result.ok) {
      setError(result.error);
      setConfirmDelete(false);
      return;
    }
    setDirty(false);
    onDirtyChange(false);
    setConfirmDelete(false);
    onDeleted();
  }

  async function handleWikiLink(linkTitle: string) {
    const key = noteTitleKey(linkTitle);
    const existing = allNotes.find((entry) => noteTitleKey(entry.title) === key);
    if (existing) {
      onNavigate(existing.id);
      return;
    }
    if (dirty && !window.confirm(`Create "${linkTitle}" and discard unsaved changes?`)) {
      return;
    }
    setCreatingLink(true);
    setError('');
    const result = await createNote({ title: linkTitle, folder });
    setCreatingLink(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDirtyChange(false);
    setDirty(false);
    onNavigate(result.data, { force: true });
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="border-b border-line bg-surface px-4 py-3 md:px-6">
        <div className="flex items-start gap-2">
          <input
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              markDirty();
            }}
            maxLength={200}
            placeholder="Untitled note"
            aria-label="Note title"
            className="min-w-0 flex-1 bg-transparent font-display text-2xl leading-tight text-ink placeholder:text-muted/50 focus:outline-none"
          />
          <Button
            size="icon-sm"
            variant="ghost"
            title={pinned ? 'Unpin note' : 'Pin note'}
            aria-label={pinned ? 'Unpin note' : 'Pin note'}
            onClick={() => void handlePin()}
            className={cn('mt-1', pinned && 'text-accent')}
          >
            {pinned ? <PinOff size={15} /> : <Pin size={15} />}
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void save()}
            disabled={!dirty || saving}
            className="mt-0.5"
          >
            {saving ? <Spinner className="border-paper/40 border-t-paper" /> : <Save size={13} />}
            Save
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            title="Delete note"
            aria-label="Delete note"
            onClick={() => setConfirmDelete(true)}
            className="mt-1 text-danger"
          >
            <Trash2 size={15} />
          </Button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 text-xs text-muted focus-within:border-accent">
            <Folder size={12} className="shrink-0" />
            <input
              list="note-folders"
              value={folder}
              onChange={(event) => {
                setFolder(event.target.value);
                markDirty();
              }}
              placeholder="No folder"
              aria-label="Folder"
              maxLength={120}
              className="w-28 bg-transparent text-ink outline-none placeholder:text-muted/70 sm:w-36"
            />
          </label>
          <datalist id="note-folders">
            {folders.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          <label className="flex min-w-0 items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 text-xs text-muted focus-within:border-accent">
            <Tag size={12} className="shrink-0" />
            <input
              value={tagsInput}
              onChange={(event) => {
                setTagsInput(event.target.value);
                markDirty();
              }}
              placeholder="tags, comma separated"
              aria-label="Tags"
              className="w-44 min-w-0 bg-transparent text-ink outline-none placeholder:text-muted/70"
            />
          </label>

          <span className="ml-auto text-[0.6875rem] text-muted">
            Updated {formatRelativeTime(note.updated_at)}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper px-4 py-2 md:px-6">
        <div className="flex items-center gap-0.5 rounded-md border border-line bg-raised p-0.5">
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1 rounded-[5px] px-2 text-xs font-medium transition-colors',
              mode === 'edit' ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink',
            )}
          >
            <Pencil size={12} /> Edit
          </button>
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1 rounded-[5px] px-2 text-xs font-medium transition-colors',
              mode === 'preview' ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink',
            )}
          >
            <Eye size={12} /> Preview
          </button>
        </div>
        {dirty && <span className="text-xs text-muted">Unsaved changes</span>}
        {creatingLink && <span className="text-xs text-muted">Creating note…</span>}
        {error && <span className="text-xs text-danger">{error}</span>}
        <span className="ml-auto hidden text-[0.6875rem] text-muted sm:inline">
          Ctrl/⌘ + S to save
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {mode === 'edit' ? (
          <textarea
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              markDirty();
            }}
            maxLength={100_000}
            placeholder="Write Markdown… Link another note with [[Note title]]."
            aria-label="Note content"
            className="h-full w-full resize-none overflow-y-auto bg-transparent px-4 py-4 font-mono text-[0.875rem] leading-relaxed text-ink placeholder:text-muted/60 focus:outline-none md:px-6"
          />
        ) : (
          <div className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-4 py-5 md:px-6">
              {content.trim() ? (
                <Markdown
                  text={content}
                  onWikiLink={(linkTitle) => void handleWikiLink(linkTitle)}
                  existingTitles={existingTitles}
                />
              ) : (
                <p className="text-sm text-muted">This note is empty.</p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="max-h-36 shrink-0 overflow-y-auto border-t border-line bg-surface px-4 py-2.5 md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="label">Backlinks ({backlinks.length})</span>
          {backlinks.length === 0 ? (
            <span className="text-xs text-muted">No notes link here yet.</span>
          ) : (
            backlinks.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => onNavigate(entry.id)}
                className="cursor-pointer rounded-md border border-line bg-raised px-2 py-0.5 text-xs transition-colors hover:border-accent/40 hover:text-accent"
              >
                {entry.title}
              </button>
            ))
          )}
        </div>
      </div>

      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete note?">
        <p className="text-sm text-muted">
          “{note.title}” will be removed permanently. Links from other notes to it will stay
          unresolved.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={deleting} onClick={() => void handleDelete()}>
            {deleting && <Spinner className="border-danger/40 border-t-danger" />}
            Delete
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
