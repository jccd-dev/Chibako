"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { edgeScrollDelta, type DragPoint, type DragRect } from "./drag-math";

/** Touch and pen wait this long before a drag activates, so a swipe still scrolls. */
export const TOUCH_LONG_PRESS_MS = 250;
export const POINTER_MOVE_SLOP_PX = 5;

export type DragCursor = "grabbing" | "copy" | "ew-resize" | "not-allowed";

export interface DragOrigin {
  rect: DragRect;
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
}

export interface ActiveDrag<TItem, TTarget> {
  item: TItem;
  origin: DragOrigin;
  target: TTarget | null;
  altKey: boolean;
}

export interface UsePointerDragOptions<TItem, TTarget> {
  /** Resolves the drop target under the pointer. Called on move and after edge auto-scroll. */
  resolveTarget: (point: DragPoint, item: TItem, origin: DragOrigin) => TTarget | null;
  /** Structural equality for targets so React only re-renders when the drop target actually changes. */
  targetsEqual?: (a: TTarget | null, b: TTarget | null) => boolean;
  /** Called once on pointerup if the drag was not cancelled. */
  onDrop: (state: ActiveDrag<TItem, TTarget>) => void;
  /** Optional hook fired when drag activates (after slop or long press). */
  onActivate?: (state: ActiveDrag<TItem, TTarget>) => void;
  /** Optional hook fired whenever the active drag ends (commit or cancel). */
  onEnd?: () => void;
  /** Computes the overlay's top-left viewport coordinates from the live pointer position. */
  positionOverlay?: (point: DragPoint, origin: DragOrigin, item: TItem) => DragPoint;
  /** Global cursor shown while the drag is active. */
  cursor?: (state: ActiveDrag<TItem, TTarget>) => DragCursor;
  /** Scrollable containers to gently auto-scroll when dragging near their edges. */
  scrollContainers?: () => Array<HTMLElement | null>;
  /** Distance in pixels a mouse pointer must move before drag activates. */
  moveSlopPx?: number;
  /** Hold duration in milliseconds before a touch/pen drag activates. */
  longPressMs?: number;
  /** When true, tracks Alt/Option changes via keyboard events during the drag. */
  trackAltKey?: boolean;
}

export interface StartDragOptions {
  /** CSS selector for interactive descendants (menus, close buttons, selects) that should not initiate a drag. */
  ignoreSelector?: string;
  /** Override the element measured for the grab rect (defaults to event.currentTarget). */
  sourceElement?: HTMLElement | null;
}

function defaultTargetsEqual<T>(a: T | null, b: T | null): boolean {
  return Object.is(a, b);
}

function setDocumentDragCursor(cursor: DragCursor | null) {
  if (typeof document === "undefined") return;
  if (cursor) document.documentElement.dataset.draggingCursor = cursor;
  else delete document.documentElement.dataset.draggingCursor;
}

/**
 * Shared pointer-driven drag-and-drop hook for mouse, touch, and pen.
 *
 * Moves the floating overlay directly via DOM `transform: translate3d(...)` inside rAF
 * so pointer motion runs at 60/120fps with zero React re-renders per pixel. React state
 * updates only on drag start, drop-target transitions, Alt modifier changes, and end.
 */
export function usePointerDrag<TItem, TTarget>(options: UsePointerDragOptions<TItem, TTarget>) {
  const [drag, setDrag] = useState<ActiveDrag<TItem, TTarget> | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => { optionsRef.current = options; });

  const overlayElRef = useRef<HTMLDivElement | null>(null);
  const livePointRef = useRef<DragPoint>({ x: 0, y: 0 });
  const activeRef = useRef<ActiveDrag<TItem, TTarget> | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const suppressClickUntilRef = useRef(0);

  const applyOverlayPosition = useCallback((point: DragPoint) => {
    const el = overlayElRef.current;
    const active = activeRef.current;
    if (!el || !active) return;
    const pos = optionsRef.current.positionOverlay
      ? optionsRef.current.positionOverlay(point, active.origin, active.item)
      : { x: point.x - active.origin.offsetX, y: point.y - active.origin.offsetY };
    el.style.transform = `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)`;
  }, []);

  /** Ref callback passed to <DragOverlay>; positions the element immediately on mount. */
  const overlayRef = useCallback((node: HTMLDivElement | null) => {
    overlayElRef.current = node;
    if (node && activeRef.current) applyOverlayPosition(livePointRef.current);
  }, [applyOverlayPosition]);

  useEffect(() => () => {
    cleanupRef.current?.();
  }, []);

  const start = useCallback((event: ReactPointerEvent, item: TItem, startOptions?: StartDragOptions) => {
    if (event.button !== 0 || !event.isPrimary) return;
    if (startOptions?.ignoreSelector && event.target instanceof Element && event.target.closest(startOptions.ignoreSelector)) {
      return;
    }
    event.stopPropagation();
    cleanupRef.current?.();

    const sourceEl = startOptions?.sourceElement ?? (event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
    const bounds = sourceEl?.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const rect: DragRect = bounds
      ? { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
      : { left: startX, top: startY, width: 0, height: 0 };
    const origin: DragOrigin = {
      rect,
      offsetX: startX - rect.left,
      offsetY: startY - rect.top,
      startX,
      startY,
    };

    const { pointerId, pointerType } = event;
    const moveSlop = optionsRef.current.moveSlopPx ?? POINTER_MOVE_SLOP_PX;
    const longPress = optionsRef.current.longPressMs ?? TOUCH_LONG_PRESS_MS;
    let altKey = event.altKey;
    let frameId: number | null = null;
    let autoScrollFrameId: number | null = null;
    livePointRef.current = { x: startX, y: startY };

    const updateCursor = (state: ActiveDrag<TItem, TTarget>) => {
      const nextCursor = optionsRef.current.cursor?.(state) ?? (state.altKey ? "copy" : "grabbing");
      setDocumentDragCursor(nextCursor);
    };

    const syncTarget = (point: DragPoint) => {
      const current = activeRef.current;
      if (!current) return;
      const nextTarget = optionsRef.current.resolveTarget(point, current.item, current.origin);
      const equal = optionsRef.current.targetsEqual ?? defaultTargetsEqual;
      if (!equal(current.target, nextTarget) || current.altKey !== altKey) {
        const updated: ActiveDrag<TItem, TTarget> = { ...current, target: nextTarget, altKey };
        activeRef.current = updated;
        updateCursor(updated);
        setDrag(updated);
      }
    };

    const tickAutoScroll = () => {
      autoScrollFrameId = null;
      if (!activeRef.current) return;
      const containers = optionsRef.current.scrollContainers?.() ?? [];
      const point = livePointRef.current;
      let scrolled = false;
      for (const container of containers) {
        if (!container) continue;
        const cRect = container.getBoundingClientRect();
        if (point.x < cRect.left || point.x > cRect.right || point.y < cRect.top || point.y > cRect.bottom) continue;
        const dx = container.scrollWidth > container.clientWidth
          ? edgeScrollDelta(point.x, cRect.left, cRect.right)
          : 0;
        const dy = container.scrollHeight > container.clientHeight
          ? edgeScrollDelta(point.y, cRect.top, cRect.bottom)
          : 0;
        if (dx !== 0) {
          const prev = container.scrollLeft;
          container.scrollLeft += dx;
          if (container.scrollLeft !== prev) scrolled = true;
        }
        if (dy !== 0) {
          const prev = container.scrollTop;
          container.scrollTop += dy;
          if (container.scrollTop !== prev) scrolled = true;
        }
      }
      if (scrolled) {
        syncTarget(point);
        autoScrollFrameId = window.requestAnimationFrame(tickAutoScroll);
      }
    };

    const scheduleFrame = () => {
      if (frameId === null) {
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          applyOverlayPosition(livePointRef.current);
        });
      }
      if (autoScrollFrameId === null && optionsRef.current.scrollContainers) {
        autoScrollFrameId = window.requestAnimationFrame(tickAutoScroll);
      }
    };

    const activate = (point: DragPoint) => {
      if (activeRef.current) return;
      window.getSelection()?.removeAllRanges();
      const target = optionsRef.current.resolveTarget(point, item, origin);
      const initial: ActiveDrag<TItem, TTarget> = { item, origin, target, altKey };
      activeRef.current = initial;
      updateCursor(initial);
      setDrag(initial);
      optionsRef.current.onActivate?.(initial);
      applyOverlayPosition(point);
    };

    const finish = (commit: boolean) => {
      const finalState = activeRef.current;
      cleanupRef.current?.();
      if (!finalState) return;
      // Suppress the synthetic click the browser dispatches on pointerup (including on common ancestors),
      // while releasing immediately on the next pointerdown so rapid follow-up clicks (e.g. dialogs) work.
      suppressClickUntilRef.current = Date.now() + 80;
      const clearClickGuard = () => {
        window.removeEventListener("click", swallowClick, true);
        window.removeEventListener("pointerdown", clearClickGuard, true);
        window.clearTimeout(guardTimer);
      };
      const swallowClick = (clickEvent: MouseEvent) => {
        clickEvent.preventDefault();
        clickEvent.stopPropagation();
        clearClickGuard();
      };
      const guardTimer = window.setTimeout(clearClickGuard, 80);
      window.addEventListener("click", swallowClick, true);
      window.addEventListener("pointerdown", clearClickGuard, true);

      activeRef.current = null;
      setDrag(null);
      optionsRef.current.onEnd?.();
      if (commit) optionsRef.current.onDrop(finalState);
    };

    const timer = pointerType === "mouse"
      ? undefined
      : window.setTimeout(() => activate(livePointRef.current), longPress);

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      altKey = e.altKey;
      const point = { x: e.clientX, y: e.clientY };
      livePointRef.current = point;

      if (!activeRef.current) {
        if (Math.hypot(point.x - startX, point.y - startY) < moveSlop) return;
        // Touch/pen moved before long-press threshold: let the browser scroll.
        if (pointerType !== "mouse") return finish(false);
        activate(point);
      }

      // Immediately update target on the same event so fast/single-step moves (including E2E) commit accurately.
      syncTarget(point);
      applyOverlayPosition(point);
      scheduleFrame();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (activeRef.current) e.preventDefault();
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerId === pointerId) finish(true);
    };

    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === pointerId) finish(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        return finish(false);
      }
      if (optionsRef.current.trackAltKey && activeRef.current) {
        altKey = e.altKey;
        syncTarget(livePointRef.current);
      }
    };

    const onBlur = () => finish(false);
    const onContextMenu = (e: Event) => {
      if (activeRef.current) e.preventDefault();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    window.addEventListener("contextmenu", onContextMenu);

    cleanupRef.current = () => {
      window.clearTimeout(timer);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      if (autoScrollFrameId !== null) window.cancelAnimationFrame(autoScrollFrameId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("contextmenu", onContextMenu);
      setDocumentDragCursor(null);
      cleanupRef.current = null;
    };
  }, [applyOverlayPosition]);

  const isDragClick = useCallback(() => Date.now() < suppressClickUntilRef.current, []);

  return {
    drag,
    start,
    overlayRef,
    isDragClick,
  };
}
