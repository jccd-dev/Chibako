"use client";

import type { ReactNode } from "react";
import { Orb, type OrbState } from "@yogesharc/thinking-orbs";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

export function ActivityOrb({ state = "working", size = 20, className }: {
  state?: OrbState;
  size?: number;
  className?: string;
}) {
  return <Orb state={state} size={size} className={cn("shrink-0 text-brand", className)} />;
}

export function LoadingStatus({ children, state, size, className }: {
  children: ReactNode;
  state?: OrbState;
  size?: number;
  className?: string;
}) {
  return (
    <span role="status" className={cn("loader-delayed flex items-center gap-2 text-sm text-muted-foreground", className)}>
      <ActivityOrb state={state} size={size} />
      {children}
    </span>
  );
}

/** Placeholder for content that is still loading; orbs stay for actions and background work. */
export function LoadingSkeleton({ children, rows = 3, shape, className }: {
  children: ReactNode;
  rows?: number;
  shape?: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={cn("loader-delayed flex w-full flex-col gap-2", className)}>
      <span className="sr-only">{children}</span>
      {shape ?? Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn("h-4", rows > 1 && i === rows - 1 ? "w-3/5" : "w-full")} />
      ))}
    </div>
  );
}
