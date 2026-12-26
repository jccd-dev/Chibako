"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

export interface GraphBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface GraphTransform {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
const FIT_PADDING = 48;
const MAX_FIT_ZOOM = 1.6;
const PAN_THRESHOLD = 3;

/**
 * Pan/zoom for the graph SVG: wheel zoom, background drag pan, and fit-to-bounds.
 * Mutates the transform group directly so pan/zoom never triggers React re-renders.
 */
export function useGraphViewport(
  svgRef: RefObject<SVGSVGElement | null>,
  groupRef: RefObject<SVGGElement | null>,
  size: { width: number; height: number },
  bounds: GraphBounds | null,
  onBlankClick: () => void,
) {
  const transformRef = useRef<GraphTransform>({ x: 0, y: 0, k: 1 });
  const sizeRef = useRef(size);

  const applyTransform = useCallback((next: GraphTransform) => {
    transformRef.current = next;
    const g = groupRef.current;
    if (g) g.setAttribute("transform", `translate(${next.x},${next.y}) scale(${next.k})`);
  }, [groupRef]);

  const fit = useCallback((b: GraphBounds) => {
    const { width, height } = sizeRef.current;
    if (!width || !height) return;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    const k = Math.min(
      MAX_FIT_ZOOM,
      Math.max(MIN_ZOOM, Math.min((width - FIT_PADDING * 2) / bw, (height - FIT_PADDING * 2) / bh)),
    );
    applyTransform({
      k,
      x: width / 2 - ((b.minX + b.maxX) / 2) * k,
      y: height / 2 - ((b.minY + b.maxY) / 2) * k,
    });
  }, [applyTransform]);

  const sized = size.width > 0 && size.height > 0;
  useEffect(() => {
    sizeRef.current = size;
  }, [size]);
  useEffect(() => {
    if (sized && bounds) fit(bounds);
  }, [bounds, sized, fit]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      const el = svgRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const prev = transformRef.current;
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      const s = k / prev.k;
      applyTransform({ k, x: mx - (mx - prev.x) * s, y: my - (my - prev.y) * s });
    }
    let dragging = false;
    let moved = false;
    let sx = 0;
    let sy = 0;
    let lx = 0;
    let ly = 0;
    function onDown(e: MouseEvent) {
      if (e.button !== 0 || (e.target as Element).tagName === "circle") return;
      dragging = true;
      moved = false;
      sx = e.clientX;
      sy = e.clientY;
      lx = e.clientX;
      ly = e.clientY;
    }
    function onMove(e: MouseEvent) {
      if (!dragging) return;
      if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) > PAN_THRESHOLD) moved = true;
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      const prev = transformRef.current;
      applyTransform({ k: prev.k, x: prev.x + dx, y: prev.y + dy });
    }
    function onUp() {
      if (!dragging) return;
      dragging = false;
      if (!moved) onBlankClick();
    }
    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      svg.removeEventListener("wheel", onWheel);
      svg.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [svgRef, applyTransform, onBlankClick]);

  return { transformRef, fit };
}
