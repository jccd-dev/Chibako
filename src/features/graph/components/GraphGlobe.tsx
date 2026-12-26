"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { gsap } from "gsap";
import { IconMinus, IconPlus, IconViewfinder } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import type { GalaxyLayout, GraphLayoutLink } from "@/lib/graph-layout";
import type { NoteSummary } from "@/lib/notes";
import { nodeRadius, placementColor } from "../galaxy-style";
import { globePoints, project } from "../globe";

const SELECTION_DIM_OPACITY = 0.2;
const FILTER_DIM_NODE = 0.12;
const FILTER_DIM_LINK = 0.05;
const DRAG_THRESHOLD = 4;
const HIT_RADIUS = 10;
const DRAG_LINK_BUDGET = 12000;
const DRAG_HALO_LIMIT = 10000;

// Dotted meridians keep the orientation visible even in sparse vaults.
const meridians = Array.from({ length: 6 }, (_, i) => {
  const angle = i * Math.PI / 6;
  return Array.from({ length: 72 }, (_, j) => {
    const t = j * Math.PI / 36;
    return { x: Math.cos(t) * Math.cos(angle), y: Math.sin(t), z: Math.cos(t) * Math.sin(angle) };
  });
});

const home = { yaw: 0.54, pitch: -0.22, zoom: 1 };

function createGraph(nodes: NoteSummary[], links: GraphLayoutLink[], layout: GalaxyLayout) {
  const points = globePoints(layout);
  const dots = nodes.map(note => {
    const degree = layout.degree.get(note.id) ?? 0;
    return {
      note,
      point: points.get(note.id)!,
      degree,
      token: placementColor(layout.placements.get(note.id)).slice(4, -1),
      radius: nodeRadius(note.kind, degree) * (degree ? 0.88 : 0.68),
      halo: degree >= 5 || note.kind === "index",
      x: 0, y: 0, depth: 0, scale: 1, color: "", matches: true, lit: false,
    };
  });
  const byId = new Map(dots.map(dot => [dot.note.id, dot]));
  const edges = [];
  for (const { source, target } of links) {
    const a = byId.get(source);
    const b = byId.get(target);
    if (a && b) edges.push({ a, b });
  }
  return { dots, edges, byId };
}

export function GraphGlobe({
  nodes,
  links,
  layout,
  width,
  height,
  folder,
  orphansOnly,
  selectedId,
  adjacency,
  onSelect,
  onOpen,
}: {
  nodes: NoteSummary[];
  links: GraphLayoutLink[];
  layout: GalaxyLayout;
  width: number;
  height: number;
  folder: string;
  orphansOnly: boolean;
  selectedId: string | null;
  adjacency: ReadonlyMap<string, { neighbors: Set<string> }>;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cameraRef = useRef({ ...home });
  const dragRef = useRef<{ id: number; x: number; y: number; yaw: number; pitch: number } | null>(null);
  const movedRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const radius = Math.max(1, Math.min(width - 44, height - 154) / 2);

  const graphRef = useRef<ReturnType<typeof createGraph> | null>(null);
  useLayoutEffect(() => {
    graphRef.current = createGraph(nodes, links, layout);
  }, [nodes, links, layout]);

  const drawRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const ratio = Math.min(2, window.devicePixelRatio);
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const { dots, edges, byId } = graphRef.current!;
    const selected = selectedId ? byId.get(selectedId) : undefined;
    const neighbors = selectedId ? adjacency.get(selectedId)?.neighbors : undefined;
    const highlights: typeof dots = [];
    for (const dot of dots) {
      Object.assign(dot, {
        matches: (!folder || folder === dot.note.folder) && (!orphansOnly || !dot.degree),
        lit: dot === selected || !!neighbors?.has(dot.note.id),
      });
      if (dot.lit && dot !== selected) highlights.push(dot);
    }
    const cx = width / 2;
    const cy = height / 2 + 6;
    const dim = selected ? SELECTION_DIM_OPACITY : 1;
    let foreground = "";
    const draw = () => {
      const { yaw, pitch, zoom } = cameraRef.current;
      const size = radius * zoom;
      const sqrtZoom = Math.sqrt(zoom);
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = foreground;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.18;
      ctx.setLineDash([1, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, size, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.12;
      ctx.beginPath();
      for (const ring of meridians) {
        for (let i = 0; i < ring.length; i++) {
          const p = project(ring[i], yaw, pitch);
          const x = cx + p.x * size;
          const y = cy + p.y * size;
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.closePath();
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (const dot of dots) {
        const p = project(dot.point, yaw, pitch);
        dot.x = cx + p.x * size;
        dot.y = cy + p.y * size;
        dot.depth = p.depth;
        dot.scale = p.scale * sqrtZoom;
      }
      ctx.lineWidth = 0.85;
      const moving = movedRef.current && dragRef.current !== null;
      const step = moving ? Math.max(1, edges.length / DRAG_LINK_BUDGET) : 1;
      for (let i = 0; i < edges.length; i += step) {
        const { a, b } = edges[Math.floor(i)];
        ctx.strokeStyle = a.color;
        ctx.globalAlpha = dim * (a.matches && b.matches ? 0.34 + (a.depth + b.depth) * 0.11 : FILTER_DIM_LINK);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      if (selected) {
        ctx.strokeStyle = selected.color;
        ctx.globalAlpha = 0.95;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (const dot of highlights) {
          ctx.moveTo(selected.x, selected.y);
          ctx.lineTo(dot.x, dot.y);
        }
        ctx.stroke();
      }
      const drawDot = (dot: typeof dots[number]) => {
        const r = dot.radius * dot.scale;
        const opacity = dot.lit ? 1 : dim * (dot.matches ? 0.7 + dot.depth * 0.3 : FILTER_DIM_NODE);
        ctx.fillStyle = dot.color;
        if ((dot.halo && (!moving || dots.length < DRAG_HALO_LIMIT || dot.lit)) || dot === selected) {
          ctx.globalAlpha = opacity * 0.13;
          ctx.beginPath();
          ctx.arc(dot.x, dot.y, r + 4 * dot.scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = dot === selected ? foreground : dot.color;
          ctx.globalAlpha = dot === selected ? 1 : opacity * 0.45;
          ctx.stroke();
        }
        ctx.globalAlpha = opacity;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, r, 0, Math.PI * 2);
        ctx.fill();
      };
      for (const dot of dots) if (!dot.lit) drawDot(dot);
      for (const dot of highlights) drawDot(dot);
      if (selected) drawDot(selected);
    };

    const updateColors = () => {
      const style = getComputedStyle(canvas);
      foreground = style.color;
      const colors = new Map<string, string>();
      for (const dot of dots) {
        if (!colors.has(dot.token)) colors.set(dot.token, style.getPropertyValue(dot.token).trim());
        dot.color = colors.get(dot.token)!;
      }
      draw();
    };
    drawRef.current = draw;
    updateColors();
    const observer = new MutationObserver(updateColors);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => observer.disconnect();
  }, [nodes, links, layout, width, height, radius, folder, orphansOnly, selectedId, adjacency]);

  const move = useCallback((next: Partial<typeof home>, duration = 0) => {
    const camera = cameraRef.current;
    gsap.killTweensOf(camera);
    if (duration && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.to(camera, { ...next, duration, ease: "power2.out", onUpdate: () => drawRef.current() });
      return;
    }
    Object.assign(camera, next);
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        drawRef.current();
      });
    }
  }, []);

  function finishDrag() {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (movedRef.current) move({});
  }

  const zoomBy = useCallback((factor: number) => {
    move({ zoom: Math.max(0.5, Math.min(5, cameraRef.current.zoom * factor)) });
  }, [move]);

  function findNodeAt(clientX: number, clientY: number) {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best = Infinity;
    let id: string | null = null;
    for (const dot of graphRef.current!.dots) {
      const dist = (dot.x - x) ** 2 + (dot.y - y) ** 2;
      if (dist <= Math.max(HIT_RADIUS, dot.radius * dot.scale) ** 2 && dist <= best) {
        best = dist;
        id = dot.note.id;
      }
    }
    return id;
  }

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const target = cameraRef.current;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      zoomBy(Math.exp(-event.deltaY * 0.002));
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      target.yaw = home.yaw - 0.34;
      move(home, 0.6);
    }
    return () => {
      el.removeEventListener("wheel", onWheel);
      gsap.killTweensOf(target);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [move, zoomBy]);

  const noteLinks = useMemo(() => nodes.map(note => (
    <a
      key={note.id}
      href={`/app/note/${note.id}`}
      aria-label={note.title}
      onFocus={() => onSelect(note.id)}
      onKeyDown={event => {
        if (event.key === " ") {
          event.preventDefault();
          onSelect(note.id);
        }
      }}
      onClick={event => {
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onOpen(note.id);
      }}
    />
  )), [nodes, onSelect, onOpen]);
  return (
    <>
      <canvas
        ref={canvasRef}
        role="group"
        aria-label="Note globe"
        tabIndex={0}
        className="absolute inset-0 h-full w-full cursor-grab touch-none select-none outline-offset-[-3px] active:cursor-grabbing"
        onKeyDown={(e) => {
          const { yaw, pitch } = cameraRef.current;
          switch (e.key) {
            case "ArrowLeft": move({ yaw: yaw - 0.24 }); break;
            case "ArrowRight": move({ yaw: yaw + 0.24 }); break;
            case "ArrowUp": move({ pitch: pitch - 0.24 }); break;
            case "ArrowDown": move({ pitch: pitch + 0.24 }); break;
            case "+":
            case "=": zoomBy(1.2); break;
            case "-": zoomBy(1 / 1.2); break;
            case "Home": move(home, 0.45); break;
            default: return;
          }
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          gsap.killTweensOf(cameraRef.current);
          movedRef.current = false;
          dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ...cameraRef.current };
          if (e.pointerType === "mouse") e.preventDefault();
        }}
        onPointerMove={(e) => {
          const start = dragRef.current;
          if (!start || start.id !== e.pointerId) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (!movedRef.current && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          if (!movedRef.current) e.currentTarget.setPointerCapture(e.pointerId);
          movedRef.current = true;
          const speed = 1.6 / Math.max(80, radius * cameraRef.current.zoom);
          move({ yaw: start.yaw + dx * speed, pitch: start.pitch + dy * speed });
        }}
        onPointerLeave={() => {
          if (!movedRef.current) dragRef.current = null;
        }}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onClick={(e) => {
          if (movedRef.current && e.detail > 0) {
            movedRef.current = false;
            return;
          }
          movedRef.current = false;
          const id = findNodeAt(e.clientX, e.clientY);
          onSelect(id);
        }}
        onDoubleClick={(e) => {
          const id = findNodeAt(e.clientX, e.clientY);
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          onOpen(id);
        }}
      >
        {noteLinks}
      </canvas>
      {!selectedId && (
        <div className="pointer-events-none absolute inset-x-4 bottom-16 text-center text-xs text-muted-foreground sm:bottom-5 sm:inset-x-44">
          Drag to rotate · <span className="hidden sm:inline">Scroll to zoom · </span>Click to inspect · Double-click to open
        </div>
      )}
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 rounded-lg border border-border bg-popover sm:left-auto sm:right-4 sm:translate-x-0">
        <Button size="icon" variant="ghost" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
          <IconMinus />
        </Button>
        <Button size="icon" variant="ghost" aria-label="Reset view" title="Reset view" onClick={() => move(home, 0.45)}>
          <IconViewfinder />
        </Button>
        <Button size="icon" variant="ghost" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
          <IconPlus />
        </Button>
      </div>
    </>
  );
}
