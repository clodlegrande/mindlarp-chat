'use client';

import {
  BookOpen,
  Check,
  Folder,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Save,
  Tag,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Markdown } from '@/components/chat/markdown';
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

const ICON_BUTTON =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[0.25rem] text-obs-muted transition-colors hover:bg-obs-hover hover:text-obs-text disabled:pointer-events-none disabled:opacity-40';

export function NoteEditor({
  note,
  allNotes,
  folders,
  onNavigate,
  onDirtyChange,
  onDeleted,
}: {
  note: Note;
  allNotes: NoteSummary[];
  folders: string[];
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const existingTitles = useMemo(() => allNotes.map((entry) => entry.title), [allNotes]);
  const words = useMemo(() => {
    const trimmed = content.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [content]);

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

  useEffect(() => {
    if (!confirmDelete) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) setConfirmDelete(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDelete, deleting]);

  const markDirty = useCallback(() => {
    setDirty(true);
  }, []);

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 280)}px`;
  }, []);

  useEffect(() => {
    if (mode === 'edit') resizeTextarea();
  }, [content, mode, resizeTextarea]);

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
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-obs-bg">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-obs-border-light px-3">
        <div className="flex items-center gap-0.5 rounded-[0.3125rem] border border-obs-border bg-obs-bg p-0.5">
          <button
            type="button"
            onClick={() => setMode('edit')}
            aria-pressed={mode === 'edit'}
            title="Editing view"
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1.5 rounded-[0.25rem] px-2 text-[0.75rem] font-medium transition-colors',
              mode === 'edit' ? 'bg-obs-hover text-obs-text' : 'text-obs-muted hover:text-obs-text',
            )}
          >
            <Pencil size={13.2} />
            <span className="hidden sm:inline">Editing</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('preview')}
            aria-pressed={mode === 'preview'}
            title="Reading view"
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1.5 rounded-[0.25rem] px-2 text-[0.75rem] font-medium transition-colors',
              mode === 'preview'
                ? 'bg-obs-hover text-obs-text'
                : 'text-obs-muted hover:text-obs-text',
            )}
          >
            <BookOpen size={13.2} />
            <span className="hidden sm:inline">Reading</span>
          </button>
        </div>

        {folder && (
          <span className="hidden min-w-0 items-center gap-1.5 text-[0.75rem] text-obs-faint md:flex">
            <Folder size={13.2} className="shrink-0" />
            <span className="truncate">{folder}</span>
          </span>
        )}

        <div className="ml-auto flex items-center gap-1">
          {creatingLink && (
            <span className="mr-1 hidden items-center gap-1 text-[0.71875rem] text-obs-muted sm:flex">
              <Loader2 size={12.1} className="animate-spin" />
              Creating note…
            </span>
          )}
          <span
            className={cn(
              'mr-1 hidden text-[0.71875rem] sm:inline',
              dirty ? 'text-obs-accent' : 'text-obs-faint',
            )}
          >
            {dirty ? 'Unsaved changes' : 'Saved'}
          </span>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!dirty || saving}
            title="Save note (Ctrl/⌘+S)"
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1.5 rounded-[0.25rem] px-2 text-[0.75rem] font-medium transition-colors disabled:cursor-default',
              dirty && !saving
                ? 'bg-obs-accent text-[#14121c] hover:bg-obs-accent/90'
                : 'text-obs-faint opacity-70',
            )}
          >
            {saving ? (
              <Loader2 size={14.3} className="animate-spin" />
            ) : dirty ? (
              <Save size={14.3} />
            ) : (
              <Check size={14.3} />
            )}
            <span className="hidden sm:inline">Save</span>
          </button>
          <button
            type="button"
            title={pinned ? 'Unpin note' : 'Pin note'}
            aria-label={pinned ? 'Unpin note' : 'Pin note'}
            aria-pressed={pinned}
            onClick={() => void handlePin()}
            className={cn(ICON_BUTTON, pinned && 'text-obs-accent')}
          >
            {pinned ? <PinOff size={16.5} /> : <Pin size={16.5} />}
          </button>
          <button
            type="button"
            title="Delete note"
            aria-label="Delete note"
            onClick={() => setConfirmDelete(true)}
            className={cn(ICON_BUTTON, 'hover:text-obs-danger')}
          >
            <Trash2 size={16.5} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[46rem] flex-col px-6 py-7 md:px-10 md:py-9">
          <input
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              markDirty();
            }}
            maxLength={200}
            placeholder="Untitled note"
            aria-label="Note title"
            className="w-full bg-transparent text-[1.8rem] font-bold leading-[1.25] tracking-[-0.02em] text-[#e8e8e8] placeholder:text-obs-faint focus:outline-none"
          />

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-[0.25rem] border border-obs-border bg-obs-panel px-2 py-1 text-[0.75rem] text-obs-muted focus-within:border-obs-accent">
              <Folder size={13.2} className="shrink-0" />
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
                className="w-24 bg-transparent text-[0.75rem] text-obs-text outline-none placeholder:text-obs-faint sm:w-32"
              />
            </label>
            <datalist id="note-folders">
              {folders.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>

            <label className="flex min-w-0 items-center gap-1.5 rounded-[0.25rem] border border-obs-border bg-obs-panel px-2 py-1 text-[0.75rem] text-obs-muted focus-within:border-obs-accent">
              <Tag size={13.2} className="shrink-0" />
              <input
                value={tagsInput}
                onChange={(event) => {
                  setTagsInput(event.target.value);
                  markDirty();
                }}
                placeholder="tags, separated by commas"
                aria-label="Tags"
                className="w-44 min-w-0 bg-transparent text-[0.75rem] text-obs-text outline-none placeholder:text-obs-faint"
              />
            </label>

            <span className="ml-auto text-[0.71875rem] text-obs-faint">
              Updated {formatRelativeTime(note.updated_at)}
            </span>
          </div>

          {error && (
            <p className="mt-4 rounded-[0.25rem] border border-obs-danger/30 bg-obs-danger-soft px-3 py-2 text-[0.78125rem] text-obs-danger">
              {error}
            </p>
          )}

          <div className="mt-6 min-h-0 flex-1">
            {mode === 'edit' ? (
              <textarea
                ref={textareaRef}
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  markDirty();
                }}
                rows={1}
                maxLength={100_000}
                placeholder="Write Markdown… Link another note with [[Note title]]."
                aria-label="Note content"
                className="notes-editor-textarea min-h-[38vh] w-full resize-none overflow-hidden bg-transparent p-0 font-sans text-[1rem] leading-[1.75] tracking-[0.005em] text-obs-text caret-[var(--obs-accent)] placeholder:text-obs-faint focus:outline-none"
              />
            ) : (
              <div className="notes-prose">
                {content.trim() ? (
                  <Markdown
                    text={content}
                    onWikiLink={(linkTitle) => void handleWikiLink(linkTitle)}
                    existingTitles={existingTitles}
                  />
                ) : (
                  <p className="notes-prose-placeholder text-[0.8125rem]">This note is empty.</p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex h-6 shrink-0 items-center gap-3 border-t border-obs-border-light bg-obs-bg px-3 text-[0.6875rem] text-obs-faint">
        <span className={cn(dirty && 'text-obs-accent')}>
          {dirty ? 'Unsaved changes' : 'Saved'}
        </span>
        <span className="ml-auto tabular-nums">
          {words} {words === 1 ? 'word' : 'words'}
        </span>
        <span className="tabular-nums">
          {content.length} {content.length === 1 ? 'character' : 'characters'}
        </span>
        <span className="hidden sm:inline">Ctrl/⌘+S to save</span>
      </div>

      {confirmDelete && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deleting) {
              setConfirmDelete(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-note-title"
            className="w-full max-w-md rounded-lg border border-obs-border bg-obs-panel p-5 shadow-2xl"
          >
            <h2 id="delete-note-title" className="text-[0.9375rem] font-semibold text-obs-text">
              Delete note?
            </h2>
            <p className="mt-2 text-[0.8125rem] leading-relaxed text-obs-muted">
              “{note.title}” will be removed permanently. Links from other notes to it will stay
              unresolved.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="h-8 cursor-pointer rounded-[0.25rem] border border-obs-border px-3 text-[0.78125rem] text-obs-text transition-colors hover:bg-obs-hover disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[0.25rem] bg-obs-danger px-3 text-[0.78125rem] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {deleting && <Loader2 size={13.2} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
