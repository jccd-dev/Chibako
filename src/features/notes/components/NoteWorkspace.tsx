"use client";

import { createContext, useContext, useLayoutEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { Note } from "@/lib/notes";
import { NoteClient, type ViewMode } from "@/features/notes/components/NoteClient";
import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Skeleton } from "@/components/ui/skeleton";

interface NoteRouteData {
  initial: Note | null;
  taskPage?: boolean;
  draftDate?: string;
  initialView?: ViewMode;
}

const NoteRouteContext = createContext<{
  setRoute: Dispatch<SetStateAction<NoteRouteData | null>>;
  setOpening: Dispatch<SetStateAction<boolean>>;
  hasDocument: boolean;
} | null>(null);

/** Owned by the static note layout, outside the changing [id] page segment. */
export function NoteWorkspace({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<NoteRouteData | null>(null);
  const [opening, setOpening] = useState(false);
  return (
    <NoteRouteContext.Provider value={{ setRoute, setOpening, hasDocument: route !== null }}>
      {children}
      {route && <NoteClient initial={route.initial} taskPage={route.taskPage} draftDate={route.draftDate} initialView={route.initialView} opening={opening} />}
    </NoteRouteContext.Provider>
  );
}

/** The server page supplies only the selected document, never editor ownership. */
export function NoteRoute({ initial, taskPage, draftDate, initialView }: NoteRouteData) {
  const workspace = useContext(NoteRouteContext);
  if (!workspace) throw new Error("NoteRoute requires NoteWorkspace");
  const { setRoute } = workspace;
  useLayoutEffect(() => {
    setRoute({ initial, taskPage, draftDate, initialView });
  }, [setRoute, initial, taskPage, draftDate, initialView]);
  return null;
}

/** The note index has no document: drop the editor left by the previous note. */
export function NoNoteRoute() {
  const workspace = useContext(NoteRouteContext);
  if (!workspace) throw new Error("NoNoteRoute requires NoteWorkspace");
  const { setRoute } = workspace;
  useLayoutEffect(() => {
    setRoute(null);
  }, [setRoute]);
  return null;
}

export function NoteRouteLoading() {
  const workspace = useContext(NoteRouteContext);
  if (!workspace) throw new Error("NoteRouteLoading requires NoteWorkspace");
  const { setOpening, hasDocument } = workspace;
  useLayoutEffect(() => {
    setOpening(true);
    return () => setOpening(false);
  }, [setOpening]);
  return hasDocument ? null : (
    <LoadingSkeleton className="mx-auto max-w-[88ch] gap-3 px-6 pt-14" shape={<>
      <Skeleton className="h-9 w-1/2" />
      <Skeleton className="mt-4 h-4 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
    </>}>
      Opening note…
    </LoadingSkeleton>
  );
}
