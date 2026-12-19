"use client";

import { useCallback, type PointerEvent as ReactPointerEvent } from "react";
import { clampOverlayPoint } from "@/components/dnd/drag-math";
import { usePointerDrag, type DragOrigin } from "@/components/dnd/use-pointer-drag";
import { rescheduleRange, type DatedNote, type DragMode, type NoteDateRange } from "./note-dates";

export interface RangeDrag {
  note: DatedNote;
  mode: DragMode;
  from: string;
  /** Currently targeted day under the pointer, or null when outside the calendar grid. */
  over: string | null;
  /** Alt/Option held on a move: drop a copy and leave the original. */
  copy: boolean;
  /** Resulting range if dropped now, or null when outside the grid. */
  preview: NoteDateRange | null;
  origin: DragOrigin;
}

interface RangeDragItem {
  note: DatedNote;
  mode: DragMode;
  from: string;
}

/** Day under a point, from the `data-note-date` attribute on calendar day cells. */
function dayAt(x: number, y: number): string | null {
  for (const element of document.elementsFromPoint(x, y)) {
    const direct = element.getAttribute("data-note-date");
    if (direct) return direct;
    const ancestor = element.closest<HTMLElement>("[data-note-date]");
    if (ancestor?.dataset.noteDate) return ancestor.dataset.noteDate;
  }
  return null;
}

/**
 * Pointer-event drag for calendar ranges: mouse, touch and pen share one path.
 * Mouse starts after a small move; touch and pen after a long press. Escape cancels.
 * With `canCopy`, holding Alt/Option during a move drops a copy instead.
 */
export function useRangeDrag(onDrop: (id: string, range: NoteDateRange, copy: boolean) => void, canCopy = false) {
  const { drag: raw, start: startRaw, overlayRef, isDragClick } = usePointerDrag<RangeDragItem, string>({
    trackAltKey: canCopy,
    resolveTarget: (point) => dayAt(point.x, point.y),
    positionOverlay: (point, _origin, item) => {
      const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
      const vh = typeof window === "undefined" ? 800 : window.innerHeight;
      if (item.mode !== "move") {
        return clampOverlayPoint(point.x + 12, point.y - 34, 176, 30, vw, vh);
      }
      // Anchor near the cursor's left edge so the floating card aligns with the cursor-targeted start cell.
      return clampOverlayPoint(point.x - 18, point.y - 18, 220, 44, vw, vh);
    },
    cursor: (state) => {
      if (state.item.mode !== "move") return "ew-resize";
      if (!state.target) return "not-allowed";
      return canCopy && state.altKey ? "copy" : "grabbing";
    },
    onDrop: (state) => {
      if (!state.target) return;
      const { note, mode, from } = state.item;
      const copy = canCopy && mode === "move" && state.altKey;
      const next = rescheduleRange(note, mode, from, state.target);
      if (copy || next.date !== note.date || (next.end_date ?? next.date) !== note.endDate) {
        onDrop(note.id, next, copy);
      }
    },
  });

  const start = useCallback((event: ReactPointerEvent, note: DatedNote, mode: DragMode) => {
    const pointerDay = dayAt(event.clientX, event.clientY);
    if (!pointerDay) return;
    // Moves anchor the range's start date to the hovered cell rather than preserving an offset inside the span width.
    const from = mode === "move" ? note.date : pointerDay;
    startRaw(event, { note, mode, from });
  }, [startRaw]);

  const drag: RangeDrag | null = raw
    ? (() => {
        const copy = canCopy && raw.item.mode === "move" && raw.altKey;
        const preview = raw.target ? rescheduleRange(raw.item.note, raw.item.mode, raw.item.from, raw.target) : null;
        return {
          note: raw.item.note,
          mode: raw.item.mode,
          from: raw.item.from,
          over: raw.target,
          copy,
          preview,
          origin: raw.origin,
        };
      })()
    : null;

  return {
    drag,
    start,
    overlayRef,
    /** True when a click is the tail of a drag and should be ignored. */
    isDragClick,
  };
}
