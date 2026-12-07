"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { useHydrated } from "@/lib/use-hydrated";

const STORAGE_KEY = "chibako_sidebar_width";
/** The original fixed width (17.75rem) is both the default and the floor. */
export const SIDEBAR_MIN_WIDTH = 284;
/** Past this the content column gets too narrow for Finance and Notes at common laptop widths. */
export const SIDEBAR_MAX_WIDTH = 480;
const KEY_STEP = 16;

export function clampSidebarWidth(width: number, viewport: number) {
  return Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(width, viewport / 2, SIDEBAR_MAX_WIDTH)));
}

/** Desktop sidebar width with a drag/keyboard separator; never wider than half the window or the cap. */
export function useSidebarWidth() {
  const [width, setWidth] = useState(SIDEBAR_MIN_WIDTH);
  const [resizing, setResizing] = useState(false);
  const hydrated = useHydrated();
  const [loaded, setLoaded] = useState(false);
  if (hydrated && !loaded) {
    setLoaded(true);
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if (saved) setWidth(clampSidebarWidth(saved, innerWidth));
    } catch {}
  }

  function commit(next: number) {
    const value = clampSidebarWidth(next, innerWidth);
    setWidth(value);
    try { localStorage.setItem(STORAGE_KEY, String(value)); } catch {}
  }

  const maxWidth = hydrated ? clampSidebarWidth(Infinity, innerWidth) : width;
  const shown = Math.min(width, maxWidth);
  const separatorProps = {
    role: "separator",
    "aria-orientation": "vertical",
    "aria-label": "Resize sidebar",
    "aria-controls": "file-sidebar",
    "aria-valuemin": SIDEBAR_MIN_WIDTH,
    "aria-valuemax": maxWidth,
    "aria-valuenow": shown,
    tabIndex: 0,
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0) return;
      event.preventDefault();
      const handle = event.currentTarget;
      const left = handle.parentElement?.getBoundingClientRect().left ?? 0;
      handle.setPointerCapture(event.pointerId);
      setResizing(true);
      const move = (e: globalThis.PointerEvent) => commit(e.clientX - left);
      const stop = () => {
        setResizing(false);
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", stop);
        handle.removeEventListener("pointercancel", stop);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
    },
    onDoubleClick: () => commit(SIDEBAR_MIN_WIDTH),
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      const current = clampSidebarWidth(width, innerWidth);
      const next = { ArrowLeft: current - KEY_STEP, ArrowRight: current + KEY_STEP, Home: SIDEBAR_MIN_WIDTH, End: innerWidth }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      commit(next);
    },
  } as const;

  return { width, resizing, separatorProps };
}
