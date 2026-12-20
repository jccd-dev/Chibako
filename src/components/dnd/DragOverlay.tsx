"use client";

import type { ReactNode, Ref } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/**
 * Portal-rendered floating drag preview positioned directly via `transform: translate3d(...)`
 * from `usePointerDrag().overlayRef`. Stays non-interactive (`pointer-events-none`) so
 * `document.elementsFromPoint` cleanly hits underlying drop targets.
 */
export function DragOverlay({
  active,
  overlayRef,
  className,
  children,
}: {
  active: boolean;
  overlayRef: Ref<HTMLDivElement>;
  className?: string;
  children: ReactNode;
}) {
  if (!active || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={overlayRef}
      aria-hidden="true"
      data-drag-overlay="true"
      className={cn(
        "pointer-events-none fixed left-0 top-0 z-60 will-change-transform",
        className,
      )}
    >
      <div className="drag-overlay-lift">
        {children}
      </div>
    </div>,
    document.body,
  );
}
