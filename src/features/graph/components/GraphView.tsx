"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { gsap } from "gsap";
import { IconAdjustmentsHorizontal, IconFileText, IconLink, IconX } from "@tabler/icons-react";
import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Skeleton } from "@/components/ui/skeleton";
import {
  forceSimulation,
  forceLink,
  forceCollide,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type { NoteSummary } from "@/lib/notes";
import { cn } from "@/lib/utils";
import type { GalaxyLayout } from "@/lib/graph-layout";
import { radialLayout } from "@/lib/graph-radial-layout";
import { nodeRadius, placementColor } from "@/features/graph/galaxy-style";
import { useGraphPattern } from "@/features/graph/use-graph-pattern";
import { GraphGlobe } from "./GraphGlobe";
import { GraphLegend } from "@/features/graph/components/GraphLegend";
import { GraphPatternSwitch } from "@/features/graph/components/GraphPatternSwitch";
import { useGraphViewport, type GraphBounds } from "@/features/graph/use-graph-viewport";
import { FolderPicker } from "@/components/FolderPicker";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";

interface GraphNode extends SimulationNodeDatum {
  id: string;
  title: string;
  kind: string;
  folder: string;
}

type GraphLink = Omit<SimulationLinkDatum<GraphNode>, "source" | "target"> & {
  source: string | GraphNode;
  target: string | GraphNode;
};

interface ResolvedLink {
  source: GraphNode;
  target: GraphNode;
}

interface GraphData {
  nodes: NoteSummary[];
  links: { source: string; target: string }[];
}

const SVG_NS = "http://www.w3.org/2000/svg";
const ORPHAN_OPACITY = 0.15;
const SELECTION_DIM_OPACITY = 0.2;
const LINK_OPACITY = 0.32;
// Links between radial clusters would otherwise drown the pattern.
const CROSS_GROUP_OPACITY = 0.3;
const SLOT_STRENGTH = 0.6;
const LINK_STRENGTH = 0.04;
const DRAG_THRESHOLD = 3;

function endpoints(link: GraphLink): [string, string] {
  return [
    typeof link.source === "object" ? link.source.id : link.source,
    typeof link.target === "object" ? link.target.id : link.target,
  ];
}

function seedSlots(nodes: GraphNode[], placements: GalaxyLayout["placements"]) {
  for (const node of nodes) {
    const slot = placements.get(node.id);
    node.x = slot?.x ?? 0;
    node.y = slot?.y ?? 0;
    node.vx = 0;
    node.vy = 0;
    node.fx = null;
    node.fy = null;
  }
}

export function GraphView() {
  const router = useRouter();
  const routerRef = useRef(router);
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const baseGroupRef = useRef<SVGGElement>(null);
  const baseLinksRef = useRef<SVGGElement>(null);
  const baseNodesRef = useRef<SVGGElement>(null);
  const highlightGroupRef = useRef<SVGGElement>(null);
  const selectedCardRef = useRef<HTMLDivElement>(null);
  const simulationRef = useRef<Simulation<GraphNode, GraphLink> | null>(null);
  const baseLineElsRef = useRef<Array<{ el: SVGLineElement; source: GraphNode; target: GraphNode }>>([]);
  const baseNodeElsRef = useRef<Array<{ el: SVGCircleElement; node: GraphNode }>>([]);
  const highlightRef = useRef<{
    lines: Array<{ el: SVGLineElement; source: GraphNode; target: GraphNode }>;
    circles: Array<{ el: SVGCircleElement; node: GraphNode }>;
  }>({ lines: [], circles: [] });

  const [data, setData] = useState<GraphData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [orphansOnly, setOrphansOnly] = useState(false);
  const [folder, setFolder] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [choice, setPattern] = useGraphPattern();
  const globe = choice === "globe";
  const [controlsOpen, setControlsOpen] = useState(false);

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    let current = true;
    fetch("/api/graph")
      .then((r) => {
        if (!r.ok) throw new Error("Could not load the graph. Reload to try again.");
        return r.json();
      })
      .then((payload: GraphData) => { if (current) setData(payload); })
      .catch(() => { if (current) setLoadError("Could not load the graph. Reload to try again."); });
    return () => { current = false; };
  }, []);

  const nodes = useMemo<GraphNode[]>(
    () => (data?.nodes ?? []).map((n) => ({ id: n.id, title: n.title, kind: n.kind, folder: n.folder })),
    [data],
  );
  const links = useMemo<GraphLink[]>(
    () => (data?.links ?? []).map((l) => ({ source: l.source, target: l.target })),
    [data],
  );
  const folders = useMemo(() => [...new Set(nodes.map((n) => n.folder).filter(Boolean))].sort(), [nodes]);

  const layout = useMemo(() => radialLayout(nodes, data?.links ?? []), [nodes, data]);
  const degree = layout.degree;
  const bounds = useMemo<GraphBounds | null>(() => {
    const circle = layout.galaxies[0];
    if (globe || !circle) return null;
    const { x, y, radius } = circle;
    return { minX: x - radius, maxX: x + radius, minY: y - radius, maxY: y + radius };
  }, [globe, layout]);

  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const adjacency = useMemo(() => {
    const map = new Map<string, { neighbors: Set<string>; links: ResolvedLink[] }>();
    const seenPairs = new Set<string>();
    const ensure = (id: string) => {
      let entry = map.get(id);
      if (!entry) {
        entry = { neighbors: new Set(), links: [] };
        map.set(id, entry);
      }
      return entry;
    };
    for (const l of links) {
      const [s, t] = endpoints(l);
      const source = nodesById.get(s);
      const target = nodesById.get(t);
      if (!source || !target) continue;
      const pairKey = s < t ? `${s}\0${t}` : `${t}\0${s}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      const resolved: ResolvedLink = { source, target };
      const se = ensure(s);
      se.neighbors.add(t);
      se.links.push(resolved);
      if (t !== s) {
        const te = ensure(t);
        te.neighbors.add(s);
        te.links.push(resolved);
      }
    }
    return map;
  }, [links, nodesById]);

  const nodeColors = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of nodes) map.set(n.id, placementColor(layout.placements.get(n.id)));
    return map;
  }, [nodes, layout]);

  const orphanCount = useMemo(() => nodes.filter((n) => !(degree.get(n.id) ?? 0)).length, [nodes, degree]);
  const selectedNode = selectedId ? nodesById.get(selectedId) ?? null : null;

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setSize((current) => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const clearSelection = useCallback(() => setSelectedId(null), []);
  const openNote = useCallback((id: string) => routerRef.current.push(`/app/note/${id}`), []);
  const { transformRef, fit } = useGraphViewport(svgRef, gRef, size, bounds, clearSelection);

  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId]);

  useEffect(() => {
    if (globe || !nodes.length || !svgRef.current || !baseLinksRef.current || !baseNodesRef.current) return;
    const svg = svgRef.current;
    const linksGroup = baseLinksRef.current;
    const nodesGroup = baseNodesRef.current;
    const highlightGroup = highlightGroupRef.current;
    const radiusFor = (node: GraphNode) => nodeRadius(node.kind, degree.get(node.id) ?? 0);

    seedSlots(nodes, layout.placements);
    const slotX = (node: GraphNode) => layout.placements.get(node.id)?.x ?? 0;
    const slotY = (node: GraphNode) => layout.placements.get(node.id)?.y ?? 0;

    const sim = forceSimulation(nodes)
      .force("link", forceLink<GraphNode, GraphLink>(links).id((node) => node.id).distance(30).strength((link) => {
        const [s, t] = endpoints(link);
        return LINK_STRENGTH / Math.max(1, degree.get(s) ?? 1, degree.get(t) ?? 1);
      }))
      .force("collide", forceCollide<GraphNode>((node) => radiusFor(node) + 2.5))
      .force("slotX", forceX<GraphNode>(slotX).strength(SLOT_STRENGTH))
      .force("slotY", forceY<GraphNode>(slotY).strength(SLOT_STRENGTH))
      .alpha(nodes.length >= 400 ? 0.12 : 0.25)
      .alphaDecay(nodes.length >= 400 ? 0.09 : 0.0228);
    simulationRef.current = sim;

    const linkFrag = document.createDocumentFragment();
    const linkEls: Array<{ el: SVGLineElement; source: GraphNode; target: GraphNode }> = [];
    for (const link of links) {
      const source = typeof link.source === "object" ? link.source : nodesById.get(link.source);
      const target = typeof link.target === "object" ? link.target : nodesById.get(link.target);
      if (!source || !target) continue;
      const el = document.createElementNS(SVG_NS, "line");
      el.setAttribute("class", "link");
      el.setAttribute("stroke-width", "0.5");
      el.setAttribute("x1", String(source.x ?? 0));
      el.setAttribute("y1", String(source.y ?? 0));
      el.setAttribute("x2", String(target.x ?? 0));
      el.setAttribute("y2", String(target.y ?? 0));
      linkFrag.appendChild(el);
      linkEls.push({ el, source, target });
    }
    linksGroup.replaceChildren(linkFrag);
    baseLineElsRef.current = linkEls;

    const nodeFrag = document.createDocumentFragment();
    const nodeEls: Array<{ el: SVGCircleElement; node: GraphNode }> = [];
    for (const node of nodes) {
      const el = document.createElementNS(SVG_NS, "circle");
      el.setAttribute("class", "node");
      el.setAttribute("data-node-id", node.id);
      el.setAttribute("role", "link");
      el.setAttribute("aria-label", node.title);
      el.setAttribute("tabindex", "0");
      el.setAttribute("r", String(radiusFor(node)));
      el.setAttribute("cx", String(node.x ?? 0));
      el.setAttribute("cy", String(node.y ?? 0));
      el.setAttribute("cursor", "grab");
      nodeFrag.appendChild(el);
      nodeEls.push({ el, node });
    }
    nodesGroup.replaceChildren(nodeFrag);
    baseNodeElsRef.current = nodeEls;

    let dragNode: GraphNode | null = null;
    let moved = false;
    let sx = 0;
    let sy = 0;

    function onNodeDown(event: MouseEvent) {
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target.closest("circle[data-node-id]") : null;
      if (!target) return;
      const node = nodesById.get(target.getAttribute("data-node-id") ?? "");
      if (!node) return;
      event.stopPropagation();
      event.preventDefault();
      dragNode = node;
      moved = false;
      sx = event.clientX;
      sy = event.clientY;
    }

    function onNodeDoubleClick(event: MouseEvent) {
      const target = event.target instanceof Element ? event.target.closest("circle[data-node-id]") : null;
      if (!target) return;
      const id = target.getAttribute("data-node-id");
      if (!id) return;
      event.stopPropagation();
      event.preventDefault();
      openNote(id);
    }

    function toGraph(clientX: number, clientY: number) {
      const rect = svg.getBoundingClientRect();
      const { x, y, k } = transformRef.current;
      return { x: (clientX - rect.left - x) / k, y: (clientY - rect.top - y) / k };
    }
    function onDragMove(e: MouseEvent) {
      if (!dragNode) return;
      if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) > DRAG_THRESHOLD) {
        moved = true;
        document.body.style.cursor = "grabbing";
        sim.alphaTarget(0.3).restart();
      }
      if (!moved) return;
      const p = toGraph(e.clientX, e.clientY);
      dragNode.fx = p.x;
      dragNode.fy = p.y;
    }
    function onDragEnd() {
      if (!dragNode) return;
      const target = dragNode;
      dragNode = null;
      if (moved) {
        target.fx = null;
        target.fy = null;
        document.body.style.cursor = "";
        sim.alphaTarget(0);
      } else {
        setSelectedId(target.id);
      }
    }
    nodesGroup.addEventListener("mousedown", onNodeDown);
    nodesGroup.addEventListener("dblclick", onNodeDoubleClick);
    window.addEventListener("mousemove", onDragMove);
    window.addEventListener("mouseup", onDragEnd);
    window.addEventListener("mouseleave", onDragEnd);

    sim.on("tick", () => {
      for (let i = 0; i < linkEls.length; i += 1) {
        const { el, source, target } = linkEls[i];
        el.setAttribute("x1", String(source.x ?? 0));
        el.setAttribute("y1", String(source.y ?? 0));
        el.setAttribute("x2", String(target.x ?? 0));
        el.setAttribute("y2", String(target.y ?? 0));
      }
      for (let i = 0; i < nodeEls.length; i += 1) {
        const { el, node } = nodeEls[i];
        el.setAttribute("cx", String(node.x ?? 0));
        el.setAttribute("cy", String(node.y ?? 0));
      }
      const highlight = highlightRef.current;
      for (let i = 0; i < highlight.lines.length; i += 1) {
        const { el, source, target } = highlight.lines[i];
        el.setAttribute("x1", String(source.x ?? 0));
        el.setAttribute("y1", String(source.y ?? 0));
        el.setAttribute("x2", String(target.x ?? 0));
        el.setAttribute("y2", String(target.y ?? 0));
      }
      for (let i = 0; i < highlight.circles.length; i += 1) {
        const { el, node } = highlight.circles[i];
        el.setAttribute("cx", String(node.x ?? 0));
        el.setAttribute("cy", String(node.y ?? 0));
      }
    });

    return () => {
      sim.stop();
      if (simulationRef.current === sim) simulationRef.current = null;
      document.body.style.cursor = "";
      nodesGroup.removeEventListener("mousedown", onNodeDown);
      nodesGroup.removeEventListener("dblclick", onNodeDoubleClick);
      window.removeEventListener("mousemove", onDragMove);
      window.removeEventListener("mouseup", onDragEnd);
      window.removeEventListener("mouseleave", onDragEnd);
      linksGroup.replaceChildren();
      nodesGroup.replaceChildren();
      highlightGroup?.replaceChildren();
      highlightRef.current = { lines: [], circles: [] };
      baseLineElsRef.current = [];
      baseNodeElsRef.current = [];
    };
  }, [globe, layout, nodes, links, degree, nodesById, openNote, transformRef]);

  function resetView() {
    seedSlots(nodes, layout.placements);
    simulationRef.current?.alpha(0.3).restart();
    if (bounds) fit(bounds);
  }

  useEffect(() => {
    if (globe) return;
    const nodeEls = baseNodeElsRef.current;
    const lineEls = baseLineElsRef.current;
    if (!nodeEls.length) return;

    const baseOpacity = (d: GraphNode) => {
      let o = 1;
      if (orphansOnly && degree.get(d.id)) o = ORPHAN_OPACITY;
      if (folder && d.folder !== folder) o = Math.min(o, ORPHAN_OPACITY);
      return o;
    };

    const nodeOpacities = new Map<string, number>();
    for (let i = 0; i < nodeEls.length; i += 1) {
      const { el, node } = nodeEls[i];
      const o = baseOpacity(node);
      nodeOpacities.set(node.id, o);
      el.setAttribute("fill", nodeColors.get(node.id) ?? "var(--graph-cluster-orphan)");
      el.setAttribute("opacity", String(o));
    }
    for (let i = 0; i < lineEls.length; i += 1) {
      const { el, source, target } = lineEls[i];
      const a = layout.placements.get(source.id);
      const b = layout.placements.get(target.id);
      const inGroup = a && b && a.galaxy === b.galaxy && a.cluster === b.cluster;
      const base =
        Math.min(nodeOpacities.get(source.id) ?? ORPHAN_OPACITY, nodeOpacities.get(target.id) ?? ORPHAN_OPACITY) *
        LINK_OPACITY *
        (inGroup ? 1 : CROSS_GROUP_OPACITY);
      el.setAttribute("stroke", nodeColors.get(source.id) ?? "var(--graph-cluster-orphan)");
      el.setAttribute("stroke-opacity", String(base));
    }
  }, [globe, orphansOnly, folder, nodes, links, degree, layout, nodeColors]);

  useLayoutEffect(() => {
    const baseGroup = baseGroupRef.current;
    const highlightGroup = highlightGroupRef.current;
    if (!globe && baseGroup && highlightGroup) {
      if (!selectedNode) {
        baseGroup.style.opacity = "1";
        highlightGroup.replaceChildren();
        highlightRef.current = { lines: [], circles: [] };
      } else {
        baseGroup.style.opacity = String(SELECTION_DIM_OPACITY);
        const entry = adjacency.get(selectedNode.id);
        const frag = document.createDocumentFragment();
        const lines: Array<{ el: SVGLineElement; source: GraphNode; target: GraphNode }> = [];
        const circles: Array<{ el: SVGCircleElement; node: GraphNode }> = [];

        for (const link of entry?.links ?? []) {
          const el = document.createElementNS(SVG_NS, "line");
          el.setAttribute("x1", String(link.source.x ?? 0));
          el.setAttribute("y1", String(link.source.y ?? 0));
          el.setAttribute("x2", String(link.target.x ?? 0));
          el.setAttribute("y2", String(link.target.y ?? 0));
          el.setAttribute("stroke", nodeColors.get(link.source.id) ?? "var(--graph-cluster-orphan)");
          el.setAttribute("stroke-opacity", "0.95");
          el.setAttribute("stroke-width", "1.1");
          frag.appendChild(el);
          lines.push({ el, source: link.source, target: link.target });
        }

        const highlightedIds = new Set<string>([selectedNode.id, ...(entry?.neighbors ?? [])]);
        for (const id of highlightedIds) {
          const node = nodesById.get(id);
          if (!node) continue;
          const r = nodeRadius(node.kind, degree.get(node.id) ?? 0);
          const el = document.createElementNS(SVG_NS, "circle");
          el.setAttribute("r", String(id === selectedNode.id ? r + 1.5 : r));
          el.setAttribute("cx", String(node.x ?? 0));
          el.setAttribute("cy", String(node.y ?? 0));
          el.setAttribute("fill", nodeColors.get(node.id) ?? "var(--graph-cluster-orphan)");
          el.setAttribute("opacity", "1");
          if (id === selectedNode.id) {
            el.setAttribute("stroke", "var(--foreground)");
            el.setAttribute("stroke-width", "1.5");
          }
          frag.appendChild(el);
          circles.push({ el, node });
        }

        highlightGroup.replaceChildren(frag);
        highlightRef.current = { lines, circles };
      }
    }

    if (!selectedNode || !selectedCardRef.current) return;
    const mm = gsap.matchMedia();
    mm.add({ reduceMotion: "(prefers-reduced-motion: reduce)" }, (context) => {
      const reduced = Boolean(context.conditions?.reduceMotion);
      if (selectedCardRef.current) {
        gsap.fromTo(
          selectedCardRef.current,
          { autoAlpha: 0, y: reduced ? 0 : 6 },
          { autoAlpha: 1, y: 0, duration: reduced ? 0 : 0.16, ease: "power2.out", overwrite: "auto" },
        );
      }
    });
    return () => mm.revert();
  }, [globe, selectedNode, adjacency, nodesById, degree, nodeColors]);

  const selectedDegree = selectedNode ? (degree.get(selectedNode.id) ?? 0) : 0;

  return (
    <div
      ref={wrapRef}
      className="@container relative h-full w-full overflow-hidden bg-background"
      onKeyDown={(event) => {
        if (!(event.target instanceof SVGCircleElement)) return;
        const id = event.target.dataset.nodeId;
        if (!id || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        if (event.key === "Enter") openNote(id);
        else setSelectedId(id);
      }}
    >
      <div className="pointer-events-none absolute left-4 top-4 z-10">
        <h1 className="text-lg font-semibold leading-tight tracking-tight">Graph view</h1>
        {data && <p className="text-xs text-muted-foreground">{nodes.length} notes · {links.length} links</p>}
      </div>
      <div className="absolute right-4 top-4 z-10 flex flex-col items-end gap-2 @4xl:flex-row @4xl:items-center">
        <Button
          variant="outline"
          className="bg-popover text-muted-foreground @4xl:hidden dark:bg-popover"
          onClick={() => setControlsOpen((v) => !v)}
          aria-expanded={controlsOpen}
          aria-controls="graph-controls"
        >
          <IconAdjustmentsHorizontal data-icon="inline-start" aria-hidden="true" />
          {controlsOpen ? "Hide controls" : "Controls"}
        </Button>
        <div
          id="graph-controls"
          className={cn(
            "w-56 flex-col items-stretch gap-2 rounded-lg bg-popover p-2 shadow-lg @4xl:flex @4xl:w-auto @4xl:flex-row @4xl:items-center @4xl:bg-transparent @4xl:p-0 @4xl:shadow-none",
            controlsOpen ? "flex" : "hidden",
          )}
        >
          <GraphPatternSwitch
            value={choice}
            onChange={(next) => {
              setPattern(next);
              setControlsOpen(false);
            }}
          />
          <FolderPicker
            aria-label="Filter by folder"
            folders={folders}
            value={folder}
            emptyLabel="All folders"
            onChange={setFolder}
            className="bg-popover dark:bg-popover dark:hover:bg-popover"
          />
          <Toggle
            variant="outline"
            className="bg-popover"
            pressed={orphansOnly}
            onPressedChange={setOrphansOnly}
            title="Highlight notes with no links"
          >
            Orphans ({orphanCount})
          </Toggle>
          {!globe && (
            <Button
              variant="outline"
              className="bg-popover text-muted-foreground dark:bg-popover"
              onClick={resetView}
              title="Reset zoom, pan, and layout"
            >
              Reset view
            </Button>
          )}
        </div>
      </div>
      {loadError ? (
        <p role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-sm text-destructive">{loadError}</p>
      ) : !data ? (
        <LoadingSkeleton className="absolute inset-0 p-6" shape={<Skeleton className="h-full w-full rounded-xl" />}>Loading graph…</LoadingSkeleton>
      ) : !nodes.length && (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
          No notes yet — create a note to start the graph.
        </div>
      )}
      <svg
        ref={svgRef}
        aria-label="Knowledge graph"
        style={{ display: globe ? "none" : undefined }}
        className="h-full w-full cursor-grab select-none active:cursor-grabbing fade-in"
      >
        <g ref={gRef}>
          <g className="graph-root">
            <g ref={baseGroupRef} className="graph-base">
              <g ref={baseLinksRef} pointerEvents="none" />
              <g ref={baseNodesRef} />
            </g>
            <g ref={highlightGroupRef} className="graph-highlight" pointerEvents="none" />
          </g>
        </g>
      </svg>
      {globe && data && nodes.length > 0 && size.width > 0 && (
        <GraphGlobe
          nodes={data.nodes}
          links={data.links}
          layout={layout}
          {...size}
          folder={folder}
          orphansOnly={orphansOnly}
          selectedId={selectedId}
          adjacency={adjacency}
          onSelect={setSelectedId}
          onOpen={openNote}
        />
      )}
      {!globe && nodes.length > 0 && <GraphLegend />}
      {selectedNode && (
        <div
          ref={selectedCardRef}
          role="status"
          aria-live="polite"
          data-testid="graph-selected-card"
          className={cn(
            "absolute left-1/2 z-10 flex w-max max-w-[min(23rem,calc(100%-1.5rem))] -translate-x-1/2 items-center gap-2 rounded-xl border border-border bg-popover py-2.5 pr-2 pl-3.5 shadow-lg @2xl:bottom-4 @2xl:left-4 @2xl:translate-x-0",
            globe ? "bottom-16" : "bottom-14",
          )}
        >
          <IconFileText
            aria-hidden="true"
            className="size-5 shrink-0"
            style={{ color: nodeColors.get(selectedNode.id) }}
          />
          <div className="min-w-0 pr-2">
            <div
              data-testid="graph-selected-title"
              title={selectedNode.title}
              className="line-clamp-2 text-sm leading-5 font-semibold wrap-anywhere text-foreground"
            >
              {selectedNode.title}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs leading-4 text-muted-foreground">
              <span className="capitalize">{selectedNode.kind}</span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <IconLink aria-hidden="true" className="size-3.5" />
                {selectedDegree === 0 ? "No links" : `${selectedDegree} ${selectedDegree === 1 ? "link" : "links"}`}
              </span>
            </div>
          </div>
          <Button
            size="sm"
            className="ml-1 px-3 transition-colors focus-visible:ring-ring disabled:opacity-50"
            onClick={() => openNote(selectedNode.id)}
          >
            Open
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Clear selection"
            className="text-muted-foreground transition-colors focus-visible:ring-ring disabled:opacity-50"
            onClick={() => setSelectedId(null)}
          >
            <IconX className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
