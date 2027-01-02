'use client';

import { useMemo, useRef, useState } from 'react';

import type { NoteGraphEdge, NoteGraphNode } from '@/lib/types';

const WIDTH = 900;
const HEIGHT = 620;
const PALETTE = [
  'var(--obs-accent)',
  '#7aa2f7',
  '#7dcfff',
  '#9ece6a',
  '#e0af68',
  '#f7768e',
  '#bb9af7',
  '#73daca',
];

interface Point {
  x: number;
  y: number;
}

const EMPTY_OVERRIDES: Record<string, Point> = {};

interface SimPoint extends Point {
  vx: number;
  vy: number;
}

function computeLayout(nodes: NoteGraphNode[], edges: NoteGraphEdge[]) {
  const positions = new Map<string, SimPoint>();
  const count = nodes.length;
  if (count === 0) return positions;

  const maxRadius = Math.min(WIDTH, HEIGHT) * 0.34;
  nodes.forEach((node, index) => {
    const angle = (index / count) * Math.PI * 2;
    const radius = maxRadius * Math.sqrt((index + 1) / Math.max(count, 1));
    positions.set(node.id, {
      x: WIDTH / 2 + Math.cos(angle) * radius + ((index % 3) - 1) * 8,
      y: HEIGHT / 2 + Math.sin(angle) * radius + ((index % 5) - 2) * 6,
      vx: 0,
      vy: 0,
    });
  });

  const validEdges = edges.filter(
    (edge) =>
      edge.source !== edge.target && positions.has(edge.source) && positions.has(edge.target),
  );
  const iterations = count > 300 ? 36 : count > 160 ? 60 : 90;
  const springLength = count > 150 ? 62 : count > 60 ? 82 : 100;
  const repulsion = count > 150 ? 2600 : 4800;
  const cutoff = count > 150 ? 90_000 : 180_000;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const alpha = 1 - iteration / iterations;

    for (let i = 0; i < count; i += 1) {
      const a = positions.get(nodes[i].id)!;
      for (let j = i + 1; j < count; j += 1) {
        const b = positions.get(nodes[j].id)!;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dist2 = dx * dx + dy * dy;
        if (dist2 < 1) {
          dx = 0.1;
          dy = 0.1;
          dist2 = 0.02;
        }
        if (dist2 > cutoff) continue;
        const dist = Math.sqrt(dist2);
        const force = (repulsion * alpha) / dist2;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    for (const edge of validEdges) {
      const a = positions.get(edge.source)!;
      const b = positions.get(edge.target)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const force = (dist - springLength) * 0.022 * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    for (const node of nodes) {
      const point = positions.get(node.id)!;
      point.vx += (WIDTH / 2 - point.x) * 0.004 * alpha;
      point.vy += (HEIGHT / 2 - point.y) * 0.004 * alpha;
      point.vx *= 0.82;
      point.vy *= 0.82;
      point.x = Math.max(42, Math.min(WIDTH - 42, point.x + point.vx));
      point.y = Math.max(42, Math.min(HEIGHT - 42, point.y + point.vy));
    }
  }

  return positions;
}

function folderColor(folder: string, folders: string[]) {
  if (!folder) return 'var(--obs-accent)';
  const index = Math.max(0, folders.indexOf(folder));
  return PALETTE[index % PALETTE.length];
}

export function NoteGraph({
  nodes,
  edges,
  selectedId,
  onOpen,
}: {
  nodes: NoteGraphNode[];
  edges: NoteGraphEdge[];
  selectedId?: string | null;
  onOpen: (id: string) => void;
}) {
  const layout = useMemo(() => computeLayout(nodes, edges), [nodes, edges]);
  const [dragState, setDragState] = useState<{
    layout: Map<string, SimPoint>;
    overrides: Record<string, Point>;
  }>({ layout, overrides: EMPTY_OVERRIDES });
  const overrides = dragState.layout === layout ? dragState.overrides : EMPTY_OVERRIDES;
  const positions = useMemo(() => {
    const next: Record<string, Point> = {};
    for (const [id, point] of layout) {
      next[id] = overrides[id] ?? { x: point.x, y: point.y };
    }
    return next;
  }, [layout, overrides]);
  const [hovered, setHovered] = useState<string | null>(null);
  const hoveredId = hovered && layout.has(hovered) ? hovered : null;
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragRef = useRef<{
    id: string;
    moved: boolean;
    startX: number;
    startY: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const node of nodes) if (node.folder) set.add(node.folder);
    return Array.from(set).sort();
  }, [nodes]);

  const degrees = useMemo(() => {
    const map = new Map<string, number>();
    for (const edge of edges) {
      if (edge.source === edge.target) continue;
      map.set(edge.source, (map.get(edge.source) ?? 0) + 1);
      map.set(edge.target, (map.get(edge.target) ?? 0) + 1);
    }
    return map;
  }, [edges]);

  const validEdges = useMemo(
    () =>
      edges.filter(
        (edge) => edge.source !== edge.target && positions[edge.source] && positions[edge.target],
      ),
    [edges, positions],
  );

  const neighbors = useMemo(() => {
    if (!hoveredId) return null;
    const set = new Set<string>([hoveredId]);
    for (const edge of validEdges) {
      if (edge.source === hoveredId) set.add(edge.target);
      if (edge.target === hoveredId) set.add(edge.source);
    }
    return set;
  }, [hoveredId, validEdges]);

  const showAllLabels = nodes.length <= 90;

  function toSvgPoint(clientX: number, clientY: number): Point {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * WIDTH,
      y: ((clientY - rect.top) / rect.height) * HEIGHT,
    };
  }

  function startDrag(event: React.PointerEvent<SVGGElement>, id: string) {
    event.preventDefault();
    dragRef.current = {
      id,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
    };
    setDraggingId(id);
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4) {
      drag.moved = true;
    }
    const point = toSvgPoint(event.clientX, event.clientY);
    setDragState((current) => ({
      layout,
      overrides: {
        ...(current.layout === layout ? current.overrides : EMPTY_OVERRIDES),
        [drag.id]: {
          x: Math.max(32, Math.min(WIDTH - 32, point.x)),
          y: Math.max(32, Math.min(HEIGHT - 32, point.y)),
        },
      },
    }));
  }

  function endDrag() {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraggingId(null);
    if (drag && !drag.moved) onOpen(drag.id);
  }

  if (nodes.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <p className="max-w-sm text-[0.8125rem] leading-relaxed text-obs-muted">
          The graph appears once you have notes. Create notes and link them with{' '}
          <code className="rounded-[0.25rem] bg-obs-raised px-1 py-0.5 font-mono text-[0.75rem] text-obs-text">
            [[Note title]]
          </code>
          .
        </p>
      </div>
    );
  }

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        background: 'radial-gradient(circle at 50% 45%, var(--obs-panel) 0%, var(--obs-bg) 72%)',
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full touch-none select-none"
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={endDrag}
      >
        <g>
          {validEdges.map((edge, index) => {
            const a = positions[edge.source];
            const b = positions[edge.target];
            if (!a || !b) return null;
            const active = !hoveredId || edge.source === hoveredId || edge.target === hoveredId;
            return (
              <line
                key={`${edge.source}-${edge.target}-${index}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={
                  active && hoveredId ? 'rgba(205, 205, 205, 0.55)' : 'rgba(180, 180, 180, 0.24)'
                }
                strokeWidth={active && hoveredId ? 1.3 : 0.9}
                opacity={active ? 0.9 : 0.25}
              />
            );
          })}
        </g>
        <g>
          {nodes.map((node) => {
            const point = positions[node.id];
            if (!point) return null;
            const degree = degrees.get(node.id) ?? 0;
            const radius = 5 + Math.min(degree, 7) * 1.25;
            const dimmed = neighbors !== null && !neighbors.has(node.id);
            const selected = selectedId === node.id;
            const active = hoveredId === node.id || selected;
            const showLabel = showAllLabels || active || (neighbors?.has(node.id) ?? false);
            const label = node.title.length > 26 ? `${node.title.slice(0, 25)}…` : node.title;
            return (
              <g
                key={node.id}
                transform={`translate(${point.x} ${point.y})`}
                onPointerDown={(event) => startDrag(event, node.id)}
                onPointerEnter={() => setHovered(node.id)}
                onPointerLeave={() =>
                  setHovered((current) => (current === node.id ? null : current))
                }
                style={{
                  cursor: draggingId === node.id ? 'grabbing' : 'pointer',
                  opacity: dimmed ? 0.28 : 1,
                  transition: 'opacity 120ms ease',
                }}
              >
                <title>{node.title}</title>
                <circle
                  r={radius}
                  fill={folderColor(node.folder, folders)}
                  stroke={selected ? 'var(--obs-text)' : 'var(--obs-bg)'}
                  strokeWidth={selected ? 2.4 : 1.4}
                  opacity={active ? 1 : 0.9}
                />
                {showLabel && (
                  <text
                    y={radius + 13}
                    textAnchor="middle"
                    fill={selected || active ? 'var(--obs-text)' : 'var(--obs-muted)'}
                    fontSize={10.5}
                    fontWeight={selected || active ? 600 : 400}
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'var(--obs-bg)',
                      strokeWidth: 3,
                      pointerEvents: 'none',
                    }}
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {folders.length > 0 && (
        <div className="pointer-events-none absolute top-3 left-3 flex max-w-[60%] flex-wrap gap-x-3 gap-y-1 rounded-md border border-obs-border bg-obs-panel/95 px-2.5 py-1.5 text-[0.6875rem] text-obs-muted shadow-lg backdrop-blur">
          {folders.map((folder) => (
            <span key={folder} className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: folderColor(folder, folders) }}
              />
              {folder}
            </span>
          ))}
        </div>
      )}
      <p className="pointer-events-none absolute right-3 bottom-3 rounded-md border border-obs-border/70 bg-obs-panel/90 px-2.5 py-1 text-[0.6875rem] text-obs-muted backdrop-blur">
        {nodes.length} {nodes.length === 1 ? 'note' : 'notes'} · {validEdges.length}{' '}
        {validEdges.length === 1 ? 'link' : 'links'} · drag nodes, click to open
      </p>
    </div>
  );
}
