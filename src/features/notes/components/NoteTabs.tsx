"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { IconPlus, IconX } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ActivityOrb } from "@/components/LoadingStatus";
import { DragOverlay } from "@/components/dnd/DragOverlay";
import { clampOverlayPoint, reorderBySlot } from "@/components/dnd/drag-math";
import { usePointerDrag } from "@/components/dnd/use-pointer-drag";
import { cn } from "@/lib/utils";
import { noteTreeCache } from "@/features/notes/note-tree-cache";
import { readTabs, restoreNoteTabs, saveTabs, type NoteTab } from "@/features/notes/note-tabs-state";
import { isDeleteNavigationClaimed, noteIdFromPath, releaseDeleteNavigation } from "@/features/notes/note-delete-navigation";


type NoteTabEvent = { id: string; title: string };

export function NoteTabs() {
  const pathname = usePathname();
  const router = useRouter();
  const activeId = noteIdFromPath(pathname);
  const [tabs, setTabs] = useState<NoteTab[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [, startNavigation] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const treeCache = useMemo(() => noteTreeCache(async () => {
    const response = await fetch("/api/notes");
    if (!response.ok) throw new Error("Could not load notes");
    return response.json();
  }), []);

  const activeIdRef = useRef(activeId);
  const tabsRef = useRef(tabs);
  useEffect(() => {
    if (activeIdRef.current && activeIdRef.current !== activeId) releaseDeleteNavigation(activeIdRef.current);
    activeIdRef.current = activeId;
    tabsRef.current = tabs;
  });

  const hydrated = useHydrated();
  if (hydrated && !loaded) {
    setTabs(restoreNoteTabs(readTabs(), tabs));
    setLoaded(true);
  }

  useEffect(() => {
    // Prune tabs for notes that no longer exist (deleted to trash or purged).
    const onNotesChanged = () => {
      void treeCache.read()
        .then(({ notes }) => {
          const ids = new Set(notes.map((note) => note.id));
          setTabs((current) => {
            const next = current.filter((tab) => tab.id === "new" || ids.has(tab.id));
            return next.length === current.length ? current : next;
          });
          // The open note was deleted elsewhere (e.g. over MCP): leave its page.
          const active = activeIdRef.current;
          if (active && active !== "new" && ids.size > 0 && !ids.has(active) && !isDeleteNavigationClaimed(active)) {
            const rest = tabsRef.current.filter((tab) => tab.id === "new" || ids.has(tab.id));
            const index = tabsRef.current.findIndex((tab) => tab.id === active);
            const fallback = rest[Math.min(Math.max(index - 1, 0), rest.length - 1)];
            router.push(fallback ? `/app/note/${fallback.id}` : "/app/note");
          }
        })
        .catch(() => { /* transient fetch failure — keep current tabs */ });
    };

    const onTab = (event: Event) => {
      const detail = (event as CustomEvent<NoteTabEvent>).detail;
      if (!detail?.id || typeof detail.title !== "string") return;
      setTabs((current) => {
        const title = detail.title.trim() || "Untitled";
        const index = current.findIndex((tab) => tab.id === detail.id);
        if (index < 0) return [...current, { id: detail.id, title }];
        if (current[index].title === title) return current;
        const next = [...current];
        next[index] = { id: detail.id, title };
        return next;
      });
    };
    // Notes can change outside this browser tab (MCP, REST, another window);
    // refresh every note consumer when the user comes back.
    const onFocus = () => window.dispatchEvent(new Event("chibako:notes-changed"));
    window.addEventListener("chibako:note-tab", onTab);
    window.addEventListener("chibako:notes-changed", onNotesChanged);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("chibako:note-tab", onTab);
      window.removeEventListener("chibako:notes-changed", onNotesChanged);
      window.removeEventListener("focus", onFocus);
    };
  }, [treeCache, router]);

  useEffect(() => {
    if (!loaded) return;
    saveTabs(tabs);
  }, [loaded, tabs]);

  const [previousActiveId, setPreviousActiveId] = useState<string | null>(null);
  // Track null too, so reopening the same note after leaving the last tab adds it back.
  if (loaded && previousActiveId !== activeId) {
    setPreviousActiveId(activeId);
    if (activeId) {
      const withoutDraft = activeId === "new" ? tabs : tabs.filter((tab) => tab.id !== "new");
      const next = withoutDraft.some((tab) => tab.id === activeId)
        ? withoutDraft
        : [...withoutDraft, { id: activeId, title: activeId === "new" ? "Untitled" : "Loading…" }];
      if (next !== tabs) setTabs(next);
    }
  }

  // Pointer-driven tab reorder: zero React re-renders per pixel; dropped order persists via saveTabs.
  const { drag, start: startTabDrag, overlayRef, isDragClick } = usePointerDrag<NoteTab, number>({
    resolveTarget: (point, item) => {
      const container = listRef.current;
      if (!container) return null;
      const barRect = container.getBoundingClientRect();
      // Generous vertical tolerance so dragging slightly off the tab strip stays smooth.
      if (point.y < barRect.top - 72 || point.y > barRect.bottom + 72) return null;
      const nodes = Array.from(container.querySelectorAll<HTMLElement>("[data-note-tab-index]"));
      if (!nodes.length) return null;
      const fromIndex = tabsRef.current.findIndex((tab) => tab.id === item.id);
      if (fromIndex < 0) return null;

      let slot = nodes.length;
      for (let i = 0; i < nodes.length; i += 1) {
        const rect = nodes[i].getBoundingClientRect();
        if (point.x < rect.left + rect.width / 2) {
          slot = i;
          break;
        }
      }
      if (slot === fromIndex || slot === fromIndex + 1) return null;
      return slot;
    },
    positionOverlay: (point, origin) => {
      const container = listRef.current;
      const barRect = container?.getBoundingClientRect();
      const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
      const vh = typeof window === "undefined" ? 800 : window.innerHeight;
      const minX = barRect ? barRect.left : 8;
      const maxX = barRect ? Math.max(minX, barRect.right - origin.rect.width) : vw - origin.rect.width - 8;
      const clampedX = Math.min(Math.max(point.x - origin.offsetX, minX), maxX);
      return clampOverlayPoint(clampedX, origin.rect.top, origin.rect.width, origin.rect.height, vw, vh, 0);
    },
    onDrop: (state) => {
      if (state.target === null) return;
      setTabs((current) => {
        const fromIndex = current.findIndex((tab) => tab.id === state.item.id);
        return reorderBySlot(current, fromIndex, state.target!) ?? current;
      });
    },
  });

  const dragId = drag?.item.id ?? null;
  const draggedIndex = tabs.findIndex((tab) => tab.id === dragId);
  const dragIndex = draggedIndex < 0 ? null : draggedIndex;
  const dropIndex = drag?.target ?? null;

  function closeTab(id: string) {
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const next = tabs.filter((tab) => tab.id !== id);
    setTabs(next);
    if (id === activeId) {
      const fallback = tabs[index - 1] ?? tabs[index + 1];
      startNavigation(() => router.push(fallback ? `/app/note/${fallback.id}` : "/app/note"));
    }
  }

  async function createNoteTab() {
    if (creating) return;
    setCreating(true);
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Untitled", content: "", kind: "note" }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: unknown;
        note?: { id?: unknown; title?: unknown };
      } | null;
      const id = data?.note?.id;
      if (!response.ok || typeof id !== "string" || !id) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "Could not create note.",
        );
      }

      const created = {
        id,
        title:
          typeof data?.note?.title === "string" ? data.note.title : "Untitled",
      };
      setTabs((current) => [
        ...current.filter((tab) => tab.id !== "new" && tab.id !== created.id),
        { id: created.id, title: created.title || "Untitled" },
      ]);
      window.dispatchEvent(new Event("chibako:notes-changed"));
      router.push(`/app/note/${created.id}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not create note.",
      );
    } finally {
      setCreating(false);
    }
  }

  if (!activeId) return null;

  return (
    <div
      className="flex h-full min-w-0 flex-1 items-center gap-1"
      role="tablist"
      aria-label="Open notes"
    >
      <div
        ref={listRef}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const isDragging = dragIndex === index;
          const showBefore = dragIndex !== null && dropIndex === index;
          const showAfter = dragIndex !== null && dropIndex === index + 1;
          return (
            <div
              key={tab.id}
              data-note-tab-index={index}
              data-dragging={isDragging ? "true" : undefined}
              onPointerDown={(event) => startTabDrag(event, tab, { ignoreSelector: "[data-no-drag]" })}
              className={cn(
                "group relative flex h-9 min-w-0 max-w-48 pointer-coarse:h-11 flex-1 items-center rounded-md select-none [-webkit-touch-callout:none] transition-[opacity,background-color] duration-100 motion-reduce:transition-none",
                active
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/60",
                tabs.length > 1 && "cursor-grab",
                isDragging && "opacity-30 outline-1 outline-dashed outline-primary/60",
              )}
            >
              {showBefore && (
                <span
                  aria-hidden="true"
                  data-testid="tab-drop-indicator"
                  className="pointer-events-none absolute -left-0.5 inset-y-1 z-20 w-0.5 rounded-full bg-primary before:absolute before:-top-0.5 before:-left-[2px] before:size-1.5 before:rounded-full before:bg-primary after:absolute after:-bottom-0.5 after:-left-[2px] after:size-1.5 after:rounded-full after:bg-primary"
                />
              )}
              {showAfter && (
                <span
                  aria-hidden="true"
                  data-testid="tab-drop-indicator"
                  className="pointer-events-none absolute -right-0.5 inset-y-1 z-20 w-0.5 rounded-full bg-primary before:absolute before:-top-0.5 before:-left-[2px] before:size-1.5 before:rounded-full before:bg-primary after:absolute after:-bottom-0.5 after:-left-[2px] after:size-1.5 after:rounded-full after:bg-primary"
                />
              )}
              {index > 0 && dragIndex === null && !active && tabs[index - 1].id !== activeId && (
                <span aria-hidden="true" className="pointer-events-none absolute -left-0.5 top-1/2 h-4 w-px -translate-y-1/2 rounded-full bg-border" />
              )}
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={tab.title}
                className="min-w-0 flex-1 truncate rounded-md px-3 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                onClick={() => {
                  if (isDragClick()) return;
                  startNavigation(() => router.push(`/app/note/${tab.id}`));
                }}
              >
                {tab.title === "Loading…" && <ActivityOrb size={16} className="mr-1 inline-block align-middle" />}{tab.title}
              </button>
              <button
                type="button"
                data-no-drag="true"
                aria-label={`Close ${tab.title} tab`}
                className={cn(
                  "mr-1 rounded p-1 text-muted-foreground transition pointer-coarse:px-2.5 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50",
                  active ? "opacity-100" : "opacity-0 group-hover:opacity-100 pointer-coarse:hidden",
                )}
                onClick={() => closeTab(tab.id)}
              >
                <IconX size={13} />
              </button>
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="icon"
          aria-label="New note tab"
          aria-busy={creating}
          disabled={creating}
          loading={creating}
          className="mr-2 rounded-md bg-muted/60 hover:bg-muted"
          onClick={() => void createNoteTab()}
        >
          {!creating && <IconPlus />}
        </Button>
      </div>

      <DragOverlay active={Boolean(drag)} overlayRef={overlayRef}>
        {drag && (
          <div
            style={{ width: drag.origin.rect.width || 160, height: drag.origin.rect.height || 36 }}
            className="flex items-center rounded-md border border-primary/45 bg-popover/95 px-3 text-[13px] font-medium text-foreground shadow-lg ring-1 ring-primary/20 backdrop-blur-xs"
          >
            <span className="min-w-0 flex-1 truncate">{drag.item.title}</span>
          </div>
        )}
      </DragOverlay>
    </div>
  );
}
