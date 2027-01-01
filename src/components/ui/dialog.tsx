'use client';

import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
  panelClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
  panelClassName?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        'glass-strong m-auto w-[calc(100%-1.5rem)] rounded-2xl p-0 text-ink backdrop:bg-black/45 open:animate-[rise-in_0.18s_ease-out] sm:w-[calc(100%-2rem)]',
        !/\bmax-w-/.test(panelClassName ?? '') && (wide ? 'max-w-2xl' : 'max-w-md'),
        panelClassName,
      )}
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="cursor-pointer rounded-md p-1 text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <X size={17.6} />
        </button>
      </div>
      <div className="max-h-[75vh] overflow-y-auto px-5 py-4">{children}</div>
    </dialog>
  );
}
