'use client';

import { Check, NotebookPen, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Popover } from '@/components/ui/popover';
import type { NoteSummary } from '@/lib/types';
import { cn } from '@/lib/utils';

export type NoteOption = Pick<NoteSummary, 'id' | 'title' | 'folder'>;

export function NotesPicker({
  notes,
  selected,
  onToggle,
}: {
  notes: NoteOption[];
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return notes;
    return notes.filter(
      (note) =>
        note.title.toLowerCase().includes(needle) || note.folder.toLowerCase().includes(needle),
    );
  }, [notes, query]);

  return (
    <Popover
      align="start"
      panelClassName="w-72"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          title="Attach notes as context"
          className={cn(
            'flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors',
            selected.length > 0
              ? 'border-accent/30 bg-accent-soft text-accent'
              : 'border-transparent bg-transparent text-muted hover:bg-raised hover:text-ink',
          )}
        >
          <NotebookPen size={13} />
          <span className="hidden sm:inline">Notes</span>
          {selected.length > 0 && <span className="tabular-nums">{selected.length}</span>}
        </button>
      )}
    >
      <div>
        <div className="p-1.5">
          <label className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1">
            <Search size={12} className="shrink-0 text-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search notes…"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted/70"
            />
          </label>
        </div>
        {notes.length === 0 ? (
          <p className="px-2.5 py-3 text-xs leading-relaxed text-muted">
            No notes yet.{' '}
            <Link href="/notes" className="text-accent underline">
              Create your first note
            </Link>{' '}
            in the Notes tab.
          </p>
        ) : filtered.length === 0 ? (
          <p className="px-2.5 py-3 text-xs text-muted">No matching notes.</p>
        ) : (
          filtered.map((note) => {
            const active = selected.includes(note.id);
            return (
              <button
                key={note.id}
                type="button"
                onClick={() => onToggle(note.id)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-surface"
              >
                <span
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border',
                    active ? 'border-accent bg-accent text-white' : 'border-line',
                  )}
                >
                  {active && <Check size={11} />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[0.8125rem] font-medium">{note.title}</span>
                  {note.folder && (
                    <span className="block truncate text-[0.6875rem] text-muted">
                      {note.folder}
                    </span>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>
    </Popover>
  );
}
