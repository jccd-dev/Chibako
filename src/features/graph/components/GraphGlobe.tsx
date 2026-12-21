"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { gsap } from "gsap";
import { IconMinus, IconPlus, IconViewfinder } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import type { GalaxyLayout, GraphLayoutLink } from "@/lib/graph-layout";
import type { NoteSummary } from "@/lib/notes";
import { nodeRadius, placementColor } from "../galaxy-style";
import { globePoints, project } from "../globe";

// Dotted meridians keep the orientation visible even in sparse vaults.
const meridians = Array.from({ length: 6 }, (_, i) => {
  const angle = i * Math.PI / 6;
  return Array.from({ length: 72 }, (_, j) => {
    const t = j * Math.PI / 36;
    return { x: Math.cos(t) * Math.cos(angle), y: Math.sin(t), z: Math.cos(t) * Math.sin(angle) };
  });
});

const home = { yaw: 0.54, pitch: -0.22, zoom: 1 };

export function GraphGlobe({ nodes, links, layout, width, height, folder, orphansOnly, labels, neighbors }: {
  nodes: NoteSummary[];
  links: GraphLayoutLink[];
  layout: GalaxyLayout;
  width: number;
  height: number;
  folder: string;
  orphansOnly: boolean;
  labels: boolean;
  neighbors: Map<string, Set<string>>;
}) {
  const router = useRouter();
  const points = useMemo(() => globePoints(layout), [layout]);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; yaw: number; pitch: number } | null>(null);
  const moved = useRef(false);
  const camera = useRef({ ...home });
  const [view, setView] = useState(home);
  const [active, setActive] = useState("");
  const radius = Math.max(1, Math.min(width - 44, height - 154) / 2);

  function move(next: Partial<typeof home>, duration = 0) {
    const target = camera.current;
    gsap.killTweensOf(target);
    const update = () => setView({ yaw: target.yaw, pitch: target.pitch, zoom: target.zoom });
    if (!duration || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      Object.assign(target, next);
      update();
    } else {
      gsap.to(target, { ...next, duration, ease: "power2.out", onUpdate: update });
    }
  }

  function zoom(factor: number) {
    move({ zoom: Math.max(0.5, Math.min(5, camera.current.zoom * factor)) });
  }

  const onWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * 0.002));
  });

  useEffect(() => {
    const el = svg.current!;
    const target = camera.current;
    function wheel(event: WheelEvent) {
      onWheel(event);
    }
    el.addEventListener("wheel", wheel, { passive: false });
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      target.yaw = home.yaw - 0.34;
      move(home, 0.6);
    }
    return () => {
      el.removeEventListener("wheel", wheel);
      gsap.killTweensOf(target);
    };
  }, []);

  const projected = nodes.map(note => {
    const p = project(points.get(note.id)!, view.yaw, view.pitch);
    const degree = layout.degree.get(note.id) ?? 0;
    const matches = (!folder || note.folder === folder) && (!orphansOnly || !degree);
    const related = active === note.id || neighbors.get(active)?.has(note.id);
    const color = degree ? placementColor(layout.placements.get(note.id)) : "var(--graph-cluster-orphan)";
    return {
      note, degree, color, matches, related, depth: p.depth,
      x: width / 2 + p.x * radius * view.zoom,
      y: height / 2 + p.y * radius * view.zoom + 6,
      r: nodeRadius(note.kind, degree) * p.scale * Math.sqrt(view.zoom) * (degree ? 0.88 : 0.68),
    };
  }).sort((a, b) => a.depth - b.depth);
  const byId = new Map(projected.map(p => [p.note.id, p]));
  const selected = byId.get(active);
  const captions: { x: number; y: number; w: number; title: string }[] = [];
  for (let i = projected.length - 1; i >= 0; i--) {
    const { note, x, y, r, degree, matches, related, depth } = projected[i];
    if (!matches || (active ? !related : !labels || depth < -0.2 || (note.kind !== "index" && degree < 5))) continue;
    const title = note.title.length > 24 ? note.title.slice(0, 23) + "…" : note.title;
    const w = title.length * 3.6 + 8;
    const top = y - r - 10;
    if (x < w || x > width - w || top < 62 || top > height - 60) continue;
    if (captions.some(c => Math.abs(c.y - top) < 18 && Math.abs(c.x - x) < c.w + w)) continue;
    captions.push({ x, y: top, w, title });
    if (captions.length >= (width < 520 ? 3 : active ? 16 : 7)) break;
  }

  return <>
    <svg ref={svg} role="group" aria-label="Note globe" tabIndex={0}
      className="absolute inset-0 h-full w-full cursor-grab touch-none select-none outline-offset-[-3px] active:cursor-grabbing"
      onKeyDown={e => {
        const { yaw, pitch } = camera.current;
        switch (e.key) {
          case "ArrowLeft": move({ yaw: yaw - 0.24 }); break;
          case "ArrowRight": move({ yaw: yaw + 0.24 }); break;
          case "ArrowUp": move({ pitch: pitch - 0.24 }); break;
          case "ArrowDown": move({ pitch: pitch + 0.24 }); break;
          case "+": case "=": zoom(1.2); break;
          case "-": zoom(1 / 1.2); break;
          case "Home": move(home, 0.45); break;
          default: return;
        }
        e.preventDefault();
      }}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return;
        gsap.killTweensOf(camera.current);
        moved.current = false;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ...camera.current };
        if (e.pointerType === "mouse") e.preventDefault();
      }}
      onPointerMove={e => {
        const start = drag.current;
        if (!start || start.id !== e.pointerId) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!moved.current && Math.hypot(dx, dy) < 4) return;
        if (!moved.current) e.currentTarget.setPointerCapture(e.pointerId);
        moved.current = true;
        setActive("");
        const speed = 1.6 / Math.max(80, radius * view.zoom);
        move({ yaw: start.yaw + dx * speed, pitch: start.pitch + dy * speed });
      }}
      onPointerLeave={() => { if (!moved.current) drag.current = null; }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onLostPointerCapture={e => { if (e.target === e.currentTarget && drag.current?.id === e.pointerId) drag.current = null; }}
      onClickCapture={e => { if (moved.current && e.detail) e.preventDefault(); }}>
      <circle cx={width / 2} cy={height / 2 + 6} r={radius * view.zoom} fill="none" stroke="currentColor" strokeOpacity=".18" strokeDasharray="1 5" />
      <g pointerEvents="none" fill="none" stroke="currentColor" opacity=".12" strokeDasharray="1 6">
        {meridians.map((ring, i) => <polygon key={i} points={ring.map(point => {
          const p = project(point, view.yaw, view.pitch);
          return `${width / 2 + p.x * radius * view.zoom},${height / 2 + p.y * radius * view.zoom + 6}`;
        }).join(" ")} />)}
      </g>
      <g pointerEvents="none">
        {links.map(({ source, target }, i) => {
          const a = byId.get(source)!, b = byId.get(target)!;
          const lit = active === source || active === target;
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
            stroke={a.color} strokeWidth={lit ? 1.6 : 0.85}
            opacity={lit ? 0.95 : active || !a.matches || !b.matches ? 0.05 : 0.34 + (a.depth + b.depth) * 0.11} />;
        })}
      </g>
      {projected.map(({ note, x, y, r, color, degree, depth, related, matches }) => (
        <g key={note.id} transform={`translate(${x},${y})`} fill={color}
          opacity={related ? 1 : active || !matches ? 0.12 : 0.7 + depth * 0.3}>
        <a href={`/app/note/${note.id}`} aria-label={note.title}
          onClick={e => {
            if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            router.push(`/app/note/${note.id}`);
          }}
          onPointerEnter={e => { if (!drag.current && e.pointerType !== "touch") setActive(note.id); }}
          onPointerLeave={() => setActive("")}
          onFocus={() => setActive(note.id)} onBlur={() => setActive("")}>
          <circle r={Math.max(9, r + 4)} fill="transparent" />
          {(degree >= 5 || note.kind === "index" || active === note.id) &&
            <circle r={r + 4} fillOpacity=".13" stroke={color} strokeOpacity={active === note.id ? 1 : 0.45} />}
          <circle r={r} />
        </a>
        </g>
      ))}
      <g pointerEvents="none" textAnchor="middle" className="fill-foreground stroke-background text-xs font-medium" strokeWidth="3.5" paintOrder="stroke">
        {captions.map(({ x, y, title }) => <text key={x + "/" + y} x={x} y={y}>{title}</text>)}
      </g>
    </svg>
    <div className="pointer-events-none absolute inset-x-4 bottom-16 text-center text-xs text-muted-foreground sm:bottom-5 sm:inset-x-40">
      {selected ? <span className="inline-block max-w-full truncate rounded bg-background px-2 text-foreground">{selected.note.title} · {selected.degree} links</span>
        : <span>Drag to rotate · <span className="hidden sm:inline">Scroll to zoom · </span>Select a note to open</span>}
    </div>
    <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 rounded-lg border bg-popover sm:left-auto sm:right-4 sm:translate-x-0">
      <Button size="icon" variant="ghost" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}><IconMinus /></Button>
      <Button size="icon" variant="ghost" aria-label="Reset view" title="Reset view" onClick={() => move(home, 0.45)}><IconViewfinder /></Button>
      <Button size="icon" variant="ghost" aria-label="Zoom in" onClick={() => zoom(1.25)}><IconPlus /></Button>
    </div>
  </>;
}
