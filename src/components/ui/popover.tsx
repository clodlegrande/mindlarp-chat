'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

function findClippingAncestor(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent);
    if (/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

export function Popover({
  trigger,
  children,
  align = 'start',
  side = 'top',
  solid = false,
  className,
  panelClassName,
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => React.ReactNode;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  solid?: boolean;
  className?: string;
  panelClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [shiftX, setShiftX] = useState(0);
  const [effectiveSide, setEffectiveSide] = useState<'top' | 'bottom'>(side);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Keep popovers inside both the viewport and any scrollable clipping container.
  useLayoutEffect(() => {
    if (!open || !panelRef.current || !rootRef.current) return;
    const panel = panelRef.current;
    const root = rootRef.current;

    const measure = () => {
      panel.style.translate = '0px 0px';
      const rect = panel.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const clipper = findClippingAncestor(root);
      const bounds = clipper
        ? clipper.getBoundingClientRect()
        : { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };

      const minLeft = Math.max(8, bounds.left + 6);
      const maxRight = Math.min(window.innerWidth - 8, bounds.right - 6);

      let nextX = 0;
      if (rect.right > maxRight) {
        nextX = maxRight - rect.right;
      }
      if (rect.left + nextX < minLeft) {
        nextX = minLeft - rect.left;
      }
      const rounded = Math.round(nextX);
      setShiftX(rounded);
      panel.style.translate = rounded ? `${rounded}px 0px` : '';

      if (
        side === 'bottom' &&
        rect.bottom > Math.min(window.innerHeight - 8, bounds.bottom - 4) &&
        rootRect.top - bounds.top > rect.height + 12
      ) {
        setEffectiveSide('top');
      }
    };

    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, side]);

  const hasCustomWidth = /\b(w-|inset-x-)/.test(panelClassName ?? '');

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      {trigger({
        open,
        toggle: () => {
          setShiftX(0);
          setEffectiveSide(side);
          setOpen((value) => !value);
        },
      })}
      {open && (
        <div
          ref={panelRef}
          style={shiftX ? { translate: `${shiftX}px 0px` } : undefined}
          className={cn(
            'rise-in absolute z-40 max-h-96 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl p-1.5',
            !hasCustomWidth && 'w-72',
            solid ? 'surface-card shadow-(--shadow-pop)' : 'glass-strong',
            effectiveSide === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
            align === 'end' ? 'right-0' : 'left-0',
            panelClassName,
          )}
        >
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}
