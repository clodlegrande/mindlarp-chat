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
            'flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem] font-medium transition-colors sm:px-3',
            selected.length > 0 ? 'bg-ink text-paper' : 'text-ink hover:bg-ink/5',
          )}
        >
          <NotebookPen size={15.4} />
          <span className="hidden sm:inline">Notes</span>
          {selected.length > 0 && <span className="tabular-nums">{selected.length}</span>}
        </button>
      )}
    >
      <div>
        <div className="p-1.5">
          <label className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1">
            <Search size={13.2} className="shrink-0 text-muted" />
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
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-well"
              >
                <span
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                    active ? 'border-ink bg-ink text-paper' : 'border-line',
                  )}
                >
                  {active && <Check size={12.1} />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{note.title}</span>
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
