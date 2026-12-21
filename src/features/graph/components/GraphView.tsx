"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { IconAdjustmentsHorizontal } from "@tabler/icons-react";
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
import { select } from "d3-selection";
import type { NoteSummary } from "@/lib/notes";
import { cn } from "@/lib/utils";
import type { GalaxyLayout } from "@/lib/graph-layout";
import { radialLayout } from "@/lib/graph-radial-layout";
import { nodeRadius, placementColor } from "@/features/graph/galaxy-style";
import { useGraphPattern } from "@/features/graph/use-graph-pattern";
import { useGraphLabels } from "@/features/graph/use-graph-labels";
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

interface GraphData {
  nodes: NoteSummary[];
  links: { source: string; target: string }[];
}

const ORPHAN_OPACITY = 0.15;
const HOVER_DIM = 0.25;
const LINK_OPACITY = 0.32;
// Links between galaxies (or radial clusters) would otherwise drown the pattern.
const CROSS_GROUP_OPACITY = 0.3;
const SLOT_STRENGTH = 0.6;
const LINK_STRENGTH = 0.04;

function endpoints(link: GraphLink): [string, string] {
  return [typeof link.source === "object" ? link.source.id : link.source, typeof link.target === "object" ? link.target.id : link.target];
}

// Snap notes back to their layout slots and clear motion/pins (d3 mutates its node objects).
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
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const simulationRef = useRef<Simulation<GraphNode, GraphLink> | null>(null);
  const [data, setData] = useState<GraphData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [hovered, setHovered] = useState<GraphNode | null>(null);
  const [orphansOnly, setOrphansOnly] = useState(false);
  const [folder, setFolder] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [choice, setPattern] = useGraphPattern();
  const globe = choice === "globe";
  const [labels, setLabels] = useGraphLabels();
  const [controlsOpen, setControlsOpen] = useState(false);

  useEffect(() => {
    let current = true;
    fetch("/api/graph")
      .then((r) => {
        if (!r.ok) throw new Error("Could not load the graph. Reload to try again.");
        return r.json();
      })
      .then((data: GraphData) => { if (current) setData(data); })
      .catch(() => { if (current) setLoadError("Could not load the graph. Reload to try again."); });
    return () => { current = false; };
  }, []);

  const nodes = useMemo<GraphNode[]>(
    () => (data?.nodes ?? []).map((n) => ({ id: n.id, title: n.title, kind: n.kind, folder: n.folder })),
    [data]
  );
  const links = useMemo<GraphLink[]>(() => (data?.links ?? []).map((l) => ({ source: l.source, target: l.target })), [data]);
  const folders = useMemo(() => [...new Set(nodes.map((n) => n.folder).filter(Boolean))].sort(), [nodes]);

  const layout = useMemo(() => radialLayout(nodes, data?.links ?? []), [nodes, data]);
  const degree = layout.degree;
  const bounds = useMemo<GraphBounds | null>(() => {
    const circle = layout.galaxies[0];
    if (globe || !circle) return null;
    const { x, y, radius } = circle;
    return { minX: x - radius, maxX: x + radius, minY: y - radius, maxY: y + radius };
  }, [globe, layout]);

  // Adjacency map: node id -> connected node ids (drives hover highlighting)
  const neighbors = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (a: string, b: string) => {
      let s = m.get(a);
      if (!s) { s = new Set(); m.set(a, s); }
      s.add(b);
    };
    for (const l of links) {
      const [s, t] = endpoints(l);
      add(s, t);
      add(t, s);
    }
    return m;
  }, [links]);
  const orphanCount = useMemo(() => nodes.filter((n) => !(degree.get(n.id) ?? 0)).length, [nodes, degree]);
  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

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

  const { transformRef, fit } = useGraphViewport(svgRef, gRef, size, bounds);

  // Filters and hover never rebuild the simulation, so they dim the graph in
  // place instead of scattering every node with a fresh simulation pulse.
  useEffect(() => {
    if (globe || !nodes.length || !svgRef.current) return;
    const svg = svgRef.current;
    const radiusFor = (node: GraphNode) => nodeRadius(node.kind, degree.get(node.id) ?? 0);

    // Start every note in its slot so loading never explodes the layout.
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
      .alpha(0.25);
    simulationRef.current = sim;

    const root = select(svg).select<SVGGElement>("g.graph-root");
    const linkSel = root
      .append("g")
      .selectAll<SVGLineElement, GraphLink>("line")
      .data(links)
      .join("line")
      .attr("class", "link");

    const nodeSel = root
      .append("g")
      .selectAll<SVGCircleElement, GraphNode>("circle")
      .data(nodes)
      .join("circle")
      .attr("class", "node")
      .attr("r", radiusFor)
      .attr("cursor", "grab")
      .on("mousedown", (event, d) => {
        event.stopPropagation();
        event.preventDefault();
        dragNode = d;
        moved = false;
        sx = event.clientX;
        sy = event.clientY;
        document.body.style.cursor = "grabbing";
        sim.alphaTarget(0.3).restart();
      })
      .on("mouseover", (_event, d) => { if (!dragNode) setHovered(d); })
      .on("mouseout", () => { if (!dragNode) setHovered(null); });

    // Labels stay hidden until the visual-state effect reveals index notes or a hover neighborhood.
    const labelSel = root
      .append("g")
      .selectAll<SVGTextElement, GraphNode>("text")
      .data(nodes)
      .join("text")
      .attr("class", "label")
      .attr("text-anchor", "middle")
      .attr("dy", (d) => -(radiusFor(d) + 5))
      .attr("pointer-events", "none")
      .text((d) => d.title);

    // Drag a node: pin it under the cursor (fx/fy) while the simulation keeps
    // running, so linked nodes trail with a springy follow. On release the pin
    // is lifted and the node springs back into its slot. A press that never
    // moved is treated as a click and opens the note.
    let dragNode: GraphNode | null = null;
    let moved = false;
    let sx = 0;
    let sy = 0;

    function toGraph(clientX: number, clientY: number) {
      const rect = svg.getBoundingClientRect();
      const { x, y, k } = transformRef.current;
      return { x: (clientX - rect.left - x) / k, y: (clientY - rect.top - y) / k };
    }
    function onDragMove(e: MouseEvent) {
      if (!dragNode) return;
      if (Math.hypot(e.clientX - sx, e.clientY - sy) > 3) moved = true;
      const p = toGraph(e.clientX, e.clientY);
      dragNode.fx = p.x;
      dragNode.fy = p.y;
    }
    function onDragEnd() {
      if (!dragNode) return;
      if (!moved) router.push(`/app/note/${dragNode.id}`);
      dragNode.fx = null;
      dragNode.fy = null;
      dragNode = null;
      document.body.style.cursor = "";
      sim.alphaTarget(0);
    }
    window.addEventListener("mousemove", onDragMove);
    window.addEventListener("mouseup", onDragEnd);
    window.addEventListener("mouseleave", onDragEnd);

    sim.on("tick", () => {
      linkSel
        .attr("x1", (link) => (typeof link.source === "string" ? nodesById.get(link.source)?.x : link.source.x) ?? 0)
        .attr("y1", (link) => (typeof link.source === "string" ? nodesById.get(link.source)?.y : link.source.y) ?? 0)
        .attr("x2", (link) => (typeof link.target === "string" ? nodesById.get(link.target)?.x : link.target.x) ?? 0)
        .attr("y2", (link) => (typeof link.target === "string" ? nodesById.get(link.target)?.y : link.target.y) ?? 0);
      nodeSel.attr("cx", (node) => node.x ?? 0).attr("cy", (node) => node.y ?? 0);
      labelSel.attr("x", (node) => node.x ?? 0).attr("y", (node) => node.y ?? 0);
    });

    return () => {
      sim.stop();
      if (simulationRef.current === sim) simulationRef.current = null;
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onDragMove);
      window.removeEventListener("mouseup", onDragEnd);
      window.removeEventListener("mouseleave", onDragEnd);
      root.selectAll("*").remove();
    };
  }, [globe, layout, nodes, links, degree, nodesById, router, transformRef]);

  function resetView() {
    seedSlots(nodes, layout.placements);
    simulationRef.current?.alpha(0.3).restart();
    if (bounds) fit(bounds);
  }

  // Visual state: orphan/folder filtering + hover neighborhood highlighting,
  // applied as style updates on the existing DOM (no simulation restarts).
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const root = select(svg).select<SVGGElement>("g.graph-root");

    const baseOpacity = (d: GraphNode) => {
      let o = 1;
      if (orphansOnly && degree.get(d.id)) o = ORPHAN_OPACITY;
      if (folder && d.folder !== folder) o = Math.min(o, ORPHAN_OPACITY);
      return o;
    };
    const related = (id: string) => hovered && (id === hovered.id || neighbors.get(hovered.id)?.has(id));
    const touchesHovered = (d: GraphLink) => {
      const [s, t] = endpoints(d);
      return !!hovered && (s === hovered.id || t === hovered.id);
    };

    const nodeOpacity = (d: GraphNode) => {
      const base = baseOpacity(d);
      if (!hovered) return base;
      return related(d.id) ? Math.max(base, 0.95) : Math.min(base, HOVER_DIM);
    };
    // Labels: index notes unless toggled off, everyone else only inside the hovered neighborhood.
    const labelOpacity = (d: GraphNode) => {
      if (hovered) return related(d.id) ? nodeOpacity(d) : 0;
      return labels && d.kind === "index" ? baseOpacity(d) : 0;
    };

    root.selectAll<SVGCircleElement, GraphNode>("circle.node")
      .attr("fill", (d) => placementColor(layout.placements.get(d.id)))
      .attr("opacity", nodeOpacity);
    root.selectAll<SVGTextElement, GraphNode>("text.label")
      .attr("opacity", labelOpacity)
      .attr("font-weight", (d) => (related(d.id) ? 600 : 400));

    root.selectAll<SVGLineElement, GraphLink>("line.link")
      .attr("stroke", (d) => placementColor(layout.placements.get(endpoints(d)[0])))
      .attr("stroke-opacity", (d) => {
        const [s, t] = endpoints(d);
        const so = nodesById.get(s);
        const to = nodesById.get(t);
        const a = layout.placements.get(s);
        const b = layout.placements.get(t);
        const inGroup = a && b && a.galaxy === b.galaxy && a.cluster === b.cluster;
        const base =
          Math.min(so ? baseOpacity(so) : ORPHAN_OPACITY, to ? baseOpacity(to) : ORPHAN_OPACITY) *
          LINK_OPACITY *
          (inGroup ? 1 : CROSS_GROUP_OPACITY);
        if (!hovered) return base;
        return touchesHovered(d) ? 0.95 : Math.min(base, 0.05);
      })
      .attr("stroke-width", (d) => (touchesHovered(d) ? 0.9 : 0.5));
  }, [globe, hovered, orphansOnly, folder, nodes, links, neighbors, degree, nodesById, layout, labels]);

  return (
    <div ref={wrapRef} className="@container relative h-full w-full overflow-hidden bg-background">
      <div className="absolute left-4 top-4 z-10 pointer-events-none">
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
        <div id="graph-controls" className={cn("w-56 flex-col items-stretch gap-2 rounded-lg bg-popover p-2 shadow-lg @4xl:flex @4xl:w-auto @4xl:flex-row @4xl:items-center @4xl:bg-transparent @4xl:p-0 @4xl:shadow-none", controlsOpen ? "flex" : "hidden")}>
        <GraphPatternSwitch value={choice} onChange={next => {
          setHovered(null);
          setPattern(next);
          setControlsOpen(false);
        }} />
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
        <Toggle
          variant="outline"
          className="bg-popover"
          pressed={labels}
          onPressedChange={setLabels}
          title={globe ? "Show hub and index labels" : "Show index note labels"}
        >
          Labels
        </Toggle>
        {!globe && <Button
          variant="outline"
          className="bg-popover text-muted-foreground dark:bg-popover"
          onClick={resetView}
          title="Reset zoom, pan, and layout"
        >
          Reset view
        </Button>}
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
      <svg ref={svgRef} style={{ display: globe ? "none" : undefined }} className="h-full w-full cursor-grab select-none active:cursor-grabbing fade-in">
        <g ref={gRef}>
          <g className="graph-root" />
        </g>
      </svg>
      {globe && data && nodes.length > 0 && size.width > 0 && (
        <GraphGlobe nodes={data.nodes} links={data.links} layout={layout} {...size}
          folder={folder} orphansOnly={orphansOnly} labels={labels} neighbors={neighbors} />
      )}
      {!globe && nodes.length > 0 && <GraphLegend />}
      {hovered && (
        <div className="pointer-events-none absolute bottom-4 left-4 rounded-lg border border-border bg-popover px-3 py-1.5 text-xs shadow-lg fade-in">
          <span className="font-medium">{hovered.title}</span>
          <span className="ml-2 capitalize text-muted-foreground">{hovered.kind}</span>
          {(degree.get(hovered.id) ?? 0) === 0 && <span className="ml-2 text-muted-foreground">· orphan</span>}
        </div>
      )}
    </div>
  );
}
