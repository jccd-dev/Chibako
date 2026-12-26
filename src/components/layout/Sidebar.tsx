"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { IconCalendarMonth, IconChartPie, IconChecklist, IconCreditCard, IconDotsVertical, IconFold, IconFolderPlus, IconHistory, IconLayoutDashboard, IconTags, IconUpload, IconWallet } from "@tabler/icons-react";
import type { NoteSummary } from "@/lib/notes";
import { readTabs } from "@/features/notes/note-tabs-state";
import {
  claimDeleteNavigation,
  deleteDestination,
  nextNoteAfterDelete,
  noteIdFromPath,
  releaseDeleteNavigation,
  visibleRange,
  visibleTreeNoteIds,
} from "@/features/notes/note-delete-navigation";
import { useRevealActiveNote } from "./use-reveal-active-note";
import { useTreeFilter } from "./use-tree-filter";
import { SIDEBAR_MAX_WIDTH, useSidebarWidth } from "./use-sidebar-width";
import { LoadingSkeleton, LoadingStatus } from "@/components/LoadingStatus";
import { folderQualifier } from "@/features/notes/search-query";
import { openCommandPalette } from "./CommandPalette";
import { noteTreeCache } from "@/features/notes/note-tree-cache";
import { downloadMarkdown, fetchCurrentNote } from "@/features/notes/note-file-actions";
import { notifyOrganizationChanged as notifyChanged, requestOrganizationChange as request } from "@/features/organization/organization-client";
import type { NoteBatchInput } from "@/features/organization/note-batch";
import type { Bookmark } from "@/lib/bookmarks";
import { ADD_TRANSACTION_EVENT, financeTabs, financeTabLabel, isFinanceTab, type FinanceTab } from "@/features/finance/finance-tabs";
import { cn } from "@/lib/utils";
import { DragOverlay } from "@/components/dnd/DragOverlay";
import { clampOverlayPoint } from "@/components/dnd/drag-math";
import { usePointerDrag } from "@/components/dnd/use-pointer-drag";
import { IconBookmark, IconBot, IconChevron, IconFile, IconFolder, IconGraph, IconHome, IconPlus, IconSearch, IconTrash, IconX } from "@/components/icons";
import { SettingsUpdateLink } from "@/features/updates/components/SettingsUpdateLink";
import { UpdateRailButton } from "@/features/updates/components/UpdateRailButton";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Tip } from "@/components/IconTip";
import { NoteLink } from "@/components/NoteLink";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { railItemClass } from "@/components/layout/rail-item";
import { resetOpenTasks } from "@/components/layout/MobileNav";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuGroup, ContextMenuItem } from "@/components/ui/context-menu";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";

type Item = { type: "note" | "folder"; id: string; name: string; parent: string };
type Action = { mode: "create" | "rename" | "move"; item: Item };
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const nameOf = (path: string) => path.split("/").at(-1)!;
const join = (parent: string, name: string) => parent ? `${parent}/${name}` : name;
const financeTabIcons: Record<FinanceTab, typeof IconWallet> = {
  overview: IconLayoutDashboard,
  activity: IconHistory,
  planning: IconChartPie,
  accounts: IconCreditCard,
  manage: IconTags,
};

export function Sidebar({ collapsed, mobile, mobileOpen, onMobileOpenChange, onExpand }: {
  collapsed: boolean; mobile: boolean; mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void; onExpand: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const sidebarWidth = useSidebarWidth();
  const searchParams = useSearchParams();
  const financeTabParam = searchParams.get("tab");
  const financeTab: FinanceTab = isFinanceTab(financeTabParam) ? financeTabParam : "overview";
  const onFinance = pathname === "/app/finance";
  const onHome = pathname === "/app";
  const onNotePage = pathname === "/app/note" || pathname.startsWith("/app/note/");
  // Only Notes gets a wider tree; Finance and the other pages keep their content width.
  const resizable = onNotePage && !collapsed;

  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [trash, setTrash] = useState<NoteSummary[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [bookmarkDialog, setBookmarkDialog] = useState<{ noteId: string; group: string } | null>(null);
  const [bmNewGroup, setBmNewGroup] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [fileView, setFileView] = useState<"files" | "trash">("files");
  const [filter, setFilter] = useState("");


  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [purgeTarget, setPurgeTarget] = useState<NoteSummary | null>(null);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<Item | null>(null);
  const [deleteNoteTarget, setDeleteNoteTarget] = useState<Item | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveParent, setBulkMoveParent] = useState("");
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkPurgeOpen, setBulkPurgeOpen] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const selectionAnchorRef = useRef<string | null>(null);

  useRevealActiveNote(pathname, notes, setExpanded, treeRef);
  const filterView = useTreeFilter(filter, notes, folders);
  const shownFolder = useCallback((path: string) => !filterView || filterView.showFolder(path), [filterView]);
  const shownNote = useCallback((note: { id: string; folder: string }) => !filterView || filterView.showNote(note), [filterView]);

  const treeCache = useMemo(() => noteTreeCache(async () => {
    const response = await fetch("/api/notes");
    if (!response.ok) throw new Error("Could not load notes");
    return response.json();
  }), []);
  const load = useCallback(() => {
    return Promise.all([treeCache.read(), fetch("/api/trash"), fetch("/api/bookmarks")])
      .then(async ([data, trashed, marks]) => {
        if (!trashed.ok) throw new Error();
        setNotes(data.notes as NoteSummary[]);
        setFolders(data.folders);
        setTrash((await trashed.json()).notes);
        if (marks.ok) setBookmarks((await marks.json()).bookmarks);
      })
      .catch(() => { toast.error("Could not load notes. Try again."); })
      .finally(() => setLoading(false));
  }, [treeCache]);

  // Refresh on focus or an explicit write. Navigation never changes the note
  // tree, so refetching notes/trash/bookmarks on every switch is pure traffic.
  useEffect(() => {
    void load();
    const refresh = () => { void load(); };
    const focus = () => { treeCache.invalidate(); refresh(); };
    window.addEventListener("focus", focus);
    window.addEventListener("chibako:notes-changed", refresh);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("chibako:notes-changed", refresh);
    };
  }, [load, treeCache]);

  // Drop ids that no longer exist (deleted or purged elsewhere) so bulk actions
  // never fire at rows that are gone.
  const [selectionSources, setSelectionSources] = useState({ notes, trash });
  if (selectionSources.notes !== notes || selectionSources.trash !== trash) {
    setSelectionSources({ notes, trash });
    const live = new Set([...notes.map(n => n.id), ...trash.map(n => n.id)]);
    if ([...selected].some(id => !live.has(id))) setSelected(new Set([...selected].filter(id => live.has(id))));
  }

  function activateSearch() {
    // Close the mobile sheet first so the palette is not stacked under it.
    if (mobile && mobileOpen) onMobileOpenChange(false);
    openCommandPalette();
  }

  function start(mode: Action["mode"], item: Item) {
    setAction({ mode, item }); setName(mode === "create" ? "" : item.name);
    setParent(item.parent); setError("");
  }
  function create(type: Item["type"], parent = "") { start("create", { type, parent, id: "", name: "" }); }
  const multiSelect = (e: React.MouseEvent) => e.metaKey || e.ctrlKey || e.altKey;
  function selectRange(e: React.MouseEvent, id: string, orderedIds: string[]) {
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const { ids, anchor } = visibleRange(orderedIds, selectionAnchorRef.current, id);
    selectionAnchorRef.current = anchor;
    setSelected(prev => multiSelect(e) ? new Set([...prev, ...ids]) : new Set(ids));
  }
  function toggleSelected(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function clearSelection(clearAnchor = true) {
    setSelected(prev => (prev.size ? new Set() : prev));
    if (clearAnchor) selectionAnchorRef.current = null;
  }
  function changeFilter(value: string) { setFilter(value); clearSelection(); }
  async function bulk(input: NoteBatchInput, failure = "Could not complete the action.", navigateAway = true) {
    if (!input.ids.length || busy) return false;
    const isDelete = input.action === "delete";
    const activeId = noteIdFromPath(pathname);
    const leavingActive = navigateAway && isDelete && activeId !== null && input.ids.includes(activeId);
    const nextId = leavingActive ? nextNoteAfterDelete(notes, input.ids, activeId, shownNote) : undefined;
    if (leavingActive && activeId) claimDeleteNavigation(activeId);
    setBusy(true);
    try {
      await request("/api/notes/batch", "POST", input);
      clearSelection();
      if (navigateAway) {
        if (leavingActive && nextId !== undefined) router.push(deleteDestination(nextId));
        else if (!isDelete && input.ids.some(id => pathname === `/app/note/${id}`)) router.push("/app");
      }
      return true;
    } catch (e) {
      if (leavingActive && activeId) releaseDeleteNavigation(activeId);
      toast.error(e instanceof Error ? e.message : failure);
      return false;
    } finally { setBusy(false); }
  }
  async function upload(files: FileList | null) {
    const picked = [...(files ?? [])];
    const markdown = picked.filter(f => /\.(md|markdown)$/i.test(f.name));
    if (!markdown.length) { toast.error(picked.length ? "Only Markdown (.md) files can be imported." : "Pick a Markdown file to import."); return; }
    setBusy(true);
    const created: string[] = [];
    const failed: string[] = [];
    try {
      for (const file of markdown) {
        try {
          const data = await request("/api/notes", "POST", { title: file.name.replace(/\.(md|markdown)$/i, ""), content: await file.text(), folder: selectedFolder ?? "" }, true);
          if (!data.note) throw new Error("Could not create Note.");
          created.push(data.note.id);
        } catch { failed.push(file.name); }
      }
      if (created.length) notifyChanged();
      if (failed.length) toast.error(`Could not import: ${failed.join(", ")}`);
      if (created.length === 1) router.push(`/app/note/${created[0]}`);
      else if (created.length) toast.success(`Imported ${created.length} files.`);
    } finally { setBusy(false); }
  }
  async function duplicate(item: Item) {
    setBusy(true);
    try {
      const data = await request(`/api/notes/${item.id}/duplicate`, "POST", { sidebar: true });
      if (!data.note) throw new Error("Could not create Note.");
      router.push(`/app/note/${data.note.id}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not duplicate Note."); }
    finally { setBusy(false); }
  }
  async function openTaskPage(folder: string) {
    setBusy(true);
    try {
      const data = await request("/api/task-projects", "POST", { folder });
      if (!data.note) throw new Error("Could not open the task page.");
      const destination = `/app/note/${data.note.id}`;
      if (pathname === destination) router.refresh();
      else router.push(destination);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not open the task page."); }
    finally { setBusy(false); }
  }
  async function exportNote(item: Item) {
    setBusy(true);
    try {
      const note = await fetchCurrentNote(item.id);
      downloadMarkdown(note.title, note.content);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not export Note."); }
    finally { setBusy(false); }
  }
  async function move(item: Item, destination: string) {
    if (item.parent === destination) return;
    if (item.type === "folder") await request("/api/folders", "PATCH", { from: item.id, to: join(destination, item.name) });
    else await request(`/api/notes/${item.id}`, "PATCH", { folder: destination });
    setExpanded(prev => new Set(prev).add(destination));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!action || busy) return;
    const { mode, item } = action;
    if (mode !== "move" && (!name.trim() || /[\/\\\x00-\x1f]/.test(name) || name === "." || name === "..")) {
      setError("Enter a name without slashes or control characters."); return;
    }
    setBusy(true); setError("");
    try {
      if (mode === "move") await move(item, parent);
      else if (item.type === "folder") {
        await request("/api/folders", mode === "create" ? "POST" : "PATCH",
          mode === "create" ? { path: join(parent, name.trim()) } : { from: item.id, to: join(item.parent, name.trim()) });
      } else {
        const data = await request(mode === "create" ? "/api/notes" : `/api/notes/${item.id}`,
          mode === "create" ? "POST" : "PATCH", mode === "create" ? { title: name.trim(), folder: parent } : { title: name.trim() });
        if (mode === "create") {
          if (!data.note) throw new Error("Could not create Note.");
          router.push(`/app/note/${data.note.id}`);
        }
      }
      setAction(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save changes."); }
    finally { setBusy(false); }
  }
  function isValidDrop(item: Item, path: string) {
    return !busy && item.parent !== path &&
      (item.type !== "folder" || (path !== item.id && !path.startsWith(`${item.id}/`)));
  }

  const {
    drag: fileDrag,
    start: startFileDrag,
    overlayRef: fileOverlayRef,
    isDragClick: isFileDragClick,
  } = usePointerDrag<Item, { path: string; valid: boolean }>({
    resolveTarget: (point, item) => {
      for (const el of document.elementsFromPoint(point.x, point.y)) {
        const zone = el.closest<HTMLElement>("[data-drop-folder]");
        if (!zone || zone.dataset.dropFolder === undefined) continue;
        const path = zone.dataset.dropFolder;
        return { path, valid: isValidDrop(item, path) };
      }
      return null;
    },
    targetsEqual: (a, b) => a?.path === b?.path && a?.valid === b?.valid,
    scrollContainers: () => [navRef.current],
    positionOverlay: (point) => {
      const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
      const vh = typeof window === "undefined" ? 800 : window.innerHeight;
      return clampOverlayPoint(point.x + 12, point.y - 16, 224, 44, vw, vh);
    },
    cursor: (state) => (state.target && !state.target.valid ? "not-allowed" : "grabbing"),
    onDrop: async (state) => {
      if (!state.target?.valid) return;
      const item = state.item;
      const path = state.target.path;
      setBusy(true);
      try {
        const group = item.type === "note" && selected.has(item.id)
          ? notes.filter(n => selected.has(n.id)).map(n => ({ type: "note" as const, id: n.id, name: n.title, parent: n.folder }))
          : [item];
        if (item.type === "note") {
          await request("/api/notes/batch", "POST", { action: "move", ids: group.map(entry => entry.id), folder: path });
          if (path) setExpanded(prev => new Set(prev).add(path));
        } else {
          await move(item, path);
        }
        if (group.length > 1) setSelected(new Set());
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not move item.");
      } finally {
        setBusy(false);
      }
    },
  });

  const dragging = fileDrag?.item ?? null;
  const dropTarget = fileDrag?.target?.valid ? fileDrag.target.path : null;
  const draggedNoteCount = dragging?.type === "note" && selected.has(dragging.id) ? selected.size : 1;

  // Auto-expand collapsed folders when dwelling over them during a file/folder drag.
  useEffect(() => {
    const hoverPath = fileDrag?.target?.valid ? fileDrag.target.path : null;
    if (!hoverPath || expanded.has(hoverPath)) return;
    const timer = window.setTimeout(() => {
      setExpanded(prev => {
        if (prev.has(hoverPath)) return prev;
        const next = new Set(prev);
        next.add(hoverPath);
        return next;
      });
    }, 550);
    return () => window.clearTimeout(timer);
  }, [fileDrag?.target?.path, fileDrag?.target?.valid, expanded]);

  function dropProps(path: string) {
    return {
      "data-drop-folder": path,
      "data-drop-target": dropTarget === path ? "true" : undefined,
    };
  }
  function dragProps(item: Item) {
    return {
      "data-drag-item": "true",
      onPointerDown(e: React.PointerEvent) {
        if (busy) return;
        startFileDrag(e, item, { ignoreSelector: "[data-no-drag]" });
      },
    };
  }
  function actions(item: Item) {
    const mark = item.type === "note" ? bookmarkByNote.get(item.id) : undefined;
    return <ContextMenuGroup>
      {item.type === "folder" && <><ContextMenuItem disabled={busy} onClick={() => create("note", item.id)}>New file</ContextMenuItem><ContextMenuItem disabled={busy} onClick={() => create("folder", item.id)}>New folder</ContextMenuItem><ContextMenuItem disabled={busy} onClick={() => void openTaskPage(item.id)}>Task page</ContextMenuItem><ContextMenuItem onClick={() => router.push(`/app/collections?folder=${encodeURIComponent(item.id)}`)}>Collection</ContextMenuItem><ContextMenuItem onClick={() => changeFilter(folderQualifier(item.id))}>Focus folder</ContextMenuItem></>}
      {item.type === "note" && <ContextMenuItem disabled={busy} onClick={() => openBookmarkDialog(item.id)}>{mark ? "Edit bookmark" : "Bookmark"}</ContextMenuItem>}
      <ContextMenuItem disabled={busy} onClick={() => start("rename", item)}>Rename</ContextMenuItem>
      <ContextMenuItem disabled={busy} onClick={() => start("move", item)}>Move to…</ContextMenuItem>
      {item.type === "note" && <><ContextMenuItem disabled={busy} onClick={() => void duplicate(item)}>Duplicate</ContextMenuItem><ContextMenuItem onClick={() => void exportNote(item)}>Export .md</ContextMenuItem></>}
      {item.type === "folder"
        ? <ContextMenuItem disabled={busy} variant="destructive" onClick={() => setDeleteFolderTarget(item)}>Delete folder</ContextMenuItem>
        : <ContextMenuItem disabled={busy} variant="destructive" onClick={() => { if (selected.size > 1 && selected.has(item.id)) setBulkDeleteOpen(true); else setDeleteNoteTarget(item); }}>Delete</ContextMenuItem>}
    </ContextMenuGroup>;
  }
  function menu(item: Item) {
    return <DropdownMenu>
      <DropdownMenuTrigger render={<Button data-no-drag="true" variant="ghost" size="icon-sm" className="sidebar-row-action" aria-label={`Actions for ${item.name}`} disabled={busy} />}><IconDotsVertical /></DropdownMenuTrigger>
      <DropdownMenuContent align="end">{actions(item)}</DropdownMenuContent>
    </DropdownMenu>;
  }

  // ---- bookmarks ----
  const bookmarkByNote = new Map(bookmarks.map(b => [b.note_id, b]));
  const titleByNoteId = useMemo(() => new Map(notes.map(n => [n.id, n.title])), [notes]);
  const orderedBookmarks = useMemo(() =>
    [...bookmarks].sort((a, b) => a.group_name.localeCompare(b.group_name) || a.sort - b.sort), [bookmarks]);
  const bookmarkGroupNames = useMemo(() =>
    [...new Set(bookmarks.map((b) => b.group_name).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [bookmarks]);
  const flatBookmarks = orderedBookmarks.filter(b => !b.group_name);
  const bookmarkGroups = useMemo(() => {
    const map = new Map<string, Bookmark[]>();
    for (const b of orderedBookmarks) {
      if (!b.group_name) continue;
      const list = map.get(b.group_name) ?? [];
      list.push(b);
      map.set(b.group_name, list);
    }
    return [...map.entries()];
  }, [orderedBookmarks]);

  async function reloadBookmarks() {
    const res = await fetch("/api/bookmarks");
    if (res.ok) setBookmarks((await res.json()).bookmarks);
  }
  function openBookmarkDialog(noteId: string) {
    const existing = bookmarkByNote.get(noteId);
    setBookmarkDialog({ noteId, group: existing?.group_name ?? "" });
    setBmNewGroup("");
  }
  async function submitBookmark(e: React.FormEvent) {
    e.preventDefault();
    if (!bookmarkDialog) return;
    if (busy) return;
    setBusy(true);
    try {
      const existing = bookmarkByNote.get(bookmarkDialog.noteId);
      const group = bookmarkDialog.group === "__new__" ? bmNewGroup.trim() : bookmarkDialog.group;
      const res = await fetch("/api/bookmarks", {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(existing
          ? { id: existing.id, label: "", group_name: group }
          : { note_id: bookmarkDialog.noteId, label: "", group_name: group }),
      });
      if (res.ok) { setBookmarkDialog(null); void reloadBookmarks(); }
      else toast.error("Could not save bookmark.");
    } catch {
      toast.error("Could not update bookmark. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function removeBookmark(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/bookmarks?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) void reloadBookmarks(); else toast.error("Could not remove bookmark.");
    } catch {
      toast.error("Could not update bookmark. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const {
    drag: bookmarkDrag,
    start: startBookmarkDrag,
    overlayRef: bookmarkOverlayRef,
    isDragClick: isBookmarkDragClick,
  } = usePointerDrag<Bookmark, { id: string; position: "before" | "after" }>({
    resolveTarget: (point, item) => {
      for (const el of document.elementsFromPoint(point.x, point.y)) {
        const row = el.closest<HTMLElement>("[data-bookmark-drop]");
        const id = row?.dataset.bookmarkDrop;
        if (!row || !id || id === item.id) continue;
        const rect = row.getBoundingClientRect();
        const position = point.y < rect.top + rect.height / 2 ? "before" : "after";
        return { id, position };
      }
      return null;
    },
    targetsEqual: (a, b) => a?.id === b?.id && a?.position === b?.position,
    scrollContainers: () => [navRef.current],
    positionOverlay: (point) => {
      const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
      const vh = typeof window === "undefined" ? 800 : window.innerHeight;
      return clampOverlayPoint(point.x + 12, point.y - 16, 200, 34, vw, vh);
    },
    onDrop: async (state) => {
      if (!state.target) return;
      const from = state.item.id;
      const { id: targetId, position } = state.target;
      if (from === targetId) return;
      const ordered = orderedBookmarks.map(x => ({ ...x }));
      const fromIdx = ordered.findIndex(x => x.id === from);
      if (fromIdx === -1) return;
      const [moved] = ordered.splice(fromIdx, 1);
      const targetIdx = ordered.findIndex(x => x.id === targetId);
      if (targetIdx === -1) return;
      moved.group_name = ordered[targetIdx].group_name;
      const insertIdx = position === "after" ? targetIdx + 1 : targetIdx;
      ordered.splice(insertIdx, 0, moved);
      const optimistic = ordered.map((x, idx) => ({ ...x, sort: idx }));
      setBookmarks(optimistic);
      try {
        const res = await fetch("/api/bookmarks", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order: optimistic.map(x => ({ id: x.id, group_name: x.group_name })) }),
        });
        if (!res.ok) throw new Error();
        void reloadBookmarks();
      } catch {
        toast.error("Could not reorder bookmarks.");
        void reloadBookmarks();
      }
    },
  });

  function bookmarkRow(b: Bookmark) {
    const title = titleByNoteId.get(b.note_id) ?? "(missing note)";
    const label = b.label || title;
    const isDragging = bookmarkDrag?.item.id === b.id;
    const dropPos = bookmarkDrag?.target?.id === b.id ? bookmarkDrag.target.position : null;
    return <div
      key={b.id}
      data-bookmark-drop={b.id}
      data-dragging={isDragging ? "true" : undefined}
      onPointerDown={(event) => { if (!busy) startBookmarkDrag(event, b, { ignoreSelector: "[data-no-drag]" }); }}
      className={cn(
        "relative flex items-center rounded-md select-none [-webkit-touch-callout:none] transition-opacity duration-100 motion-reduce:transition-none",
        !busy && "cursor-grab",
        isDragging && "opacity-35",
      )}
    >
      {dropPos === "before" && (
        <span
          aria-hidden="true"
          data-testid="bookmark-drop-indicator"
          className="pointer-events-none absolute inset-x-1 -top-px z-20 h-0.5 rounded-full bg-primary before:absolute before:-left-0.5 before:-top-[2px] before:size-1.5 before:rounded-full before:bg-primary"
        />
      )}
      {dropPos === "after" && (
        <span
          aria-hidden="true"
          data-testid="bookmark-drop-indicator"
          className="pointer-events-none absolute inset-x-1 -bottom-px z-20 h-0.5 rounded-full bg-primary before:absolute before:-left-0.5 before:-top-[2px] before:size-1.5 before:rounded-full before:bg-primary"
        />
      )}
      <ContextMenu>
        <ContextMenuTrigger className="flex min-w-0 flex-1">
          <Tip label={title} side="right">
            <NoteLink
              noteId={b.note_id}
              className="tree-item min-w-0 flex-1"
              draggable={false}
              onClick={(event) => { if (isBookmarkDragClick()) event.preventDefault(); }}
            >
              <IconBookmark size={14} /><span className="truncate">{label}</span>
            </NoteLink>
          </Tip>
        </ContextMenuTrigger>
        <ContextMenuContent><ContextMenuGroup>
          <ContextMenuItem onClick={() => openBookmarkDialog(b.note_id)}>Edit bookmark</ContextMenuItem>
          <ContextMenuItem variant="destructive" onClick={() => removeBookmark(b.id)}>Remove bookmark</ContextMenuItem>
        </ContextMenuGroup></ContextMenuContent>
      </ContextMenu>
    </div>;
  }
  function noteRow(note: NoteSummary, inFileTree = false) {
    const item: Item = { type: "note", id: note.id, name: note.title, parent: note.folder };
    const picked = selected.has(note.id);
    const isDragging = dragging?.type === "note" && (dragging.id === note.id || (selected.has(dragging.id) && picked));
    return <div
      key={note.id}
      data-tree-note-id={inFileTree ? note.id : undefined}
      data-accented={picked || undefined}
      data-dragging={isDragging ? "true" : undefined}
      className={cn(
        "group/sidebar-row flex items-center rounded-md select-none [-webkit-touch-callout:none] transition-opacity duration-100 motion-reduce:transition-none",
        picked && "bg-accent ring-1 ring-primary/40",
        isDragging && "opacity-35",
      )}
      {...dragProps(item)}
    >
      <ContextMenu>
        <ContextMenuTrigger className="flex min-w-0 flex-1">
          <Tip label={note.title} side="right">
            <NoteLink noteId={note.id} aria-current={pathname === `/app/note/${note.id}` ? "page" : undefined}
              className={cn("tree-item min-w-0 flex-1", pathname === `/app/note/${note.id}` && "active")} draggable={false}
              onClick={e => {
                if (isFileDragClick()) { e.preventDefault(); return; }
                setSelectedFolder(null);
                if (e.shiftKey && inFileTree) {
                  selectRange(e, note.id, treeRef.current ? visibleTreeNoteIds(treeRef.current) : []);
                } else if (multiSelect(e)) {
                  e.preventDefault();
                  toggleSelected(note.id);
                  if (inFileTree) selectionAnchorRef.current = note.id;
                } else {
                  clearSelection(false);
                  if (inFileTree) selectionAnchorRef.current = note.id;
                }
              }}>
              <IconFile size={14} className="shrink-0" /><span className="truncate">{note.title}</span>
            </NoteLink>
          </Tip>
        </ContextMenuTrigger>
        <ContextMenuContent>{actions(item)}</ContextMenuContent>
      </ContextMenu>{menu(item)}
    </div>;
  }
  const hasItems = (path: string) =>
    folders.some(folder => folder === path || folder.startsWith(`${path}/`)) ||
    notes.some(note => note.folder === path || note.folder.startsWith(`${path}/`));
  /** Folder destination picker, shared by create/rename/move and bulk move. */
  function folderPicker(value: string, onChange: (value: string) => void, exclude?: Item, id?: string) {
    const options = folders.filter(f => !exclude || exclude.type !== "folder" || (f !== exclude.id && !f.startsWith(`${exclude.id}/`)));
    return <Select items={{ "": "Files (root)", ...Object.fromEntries(options.map(f => [f, f])) }} value={value} onValueChange={v => { if (v !== null) onChange(v); }}>
      <SelectTrigger id={id} size="sm" className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="">Files (root)</SelectItem>
        {options.map(f => <SelectItem key={f} value={f}>{f}</SelectItem>)}
      </SelectContent>
    </Select>;
  }
  function folderRow(path: string): React.ReactNode {
    const item: Item = { type: "folder", id: path, name: nameOf(path), parent: parentOf(path) };
    const open = expanded.has(path) || !!filterView?.open.has(path);
    const isDragging = dragging?.type === "folder" && dragging.id === path;
    const isDropHere = dropTarget === path;
    return <div key={path}>
      <div
        data-accented={(isDropHere || selectedFolder === path) || undefined}
        data-dragging={isDragging ? "true" : undefined}
        className={cn(
          "group/sidebar-row flex items-center rounded-md select-none [-webkit-touch-callout:none] transition-[background-color,box-shadow,opacity] duration-100 motion-reduce:transition-none",
          selectedFolder === path && !isDropHere && "bg-accent",
          isDropHere && "bg-primary/12 ring-1 ring-inset ring-primary/65",
          isDragging && "opacity-35",
        )}
        {...dropProps(path)}
        {...dragProps(item)}
      >
        <ContextMenu>
          <ContextMenuTrigger className="flex min-w-0 flex-1">
            <Tip label={path} side="right">
              <button className="tree-item min-w-0 flex-1" aria-expanded={open} aria-pressed={selectedFolder === path} onClick={() => {
                if (isFileDragClick()) return;
                setSelectedFolder(path);
                clearSelection();
                setExpanded(prev => {
                  const next = new Set(prev); if (next.has(path)) next.delete(path); else next.add(path); return next;
                });
              }}>
                <IconChevron size={12} className={cn(open && "rotate-90")} />
                <IconFolder size={14} filled={hasItems(path)} className={cn(hasItems(path) && "text-primary")} />
                <span className="truncate">{item.name}</span>
              </button>
            </Tip>
          </ContextMenuTrigger>
          <ContextMenuContent>{actions(item)}</ContextMenuContent>
        </ContextMenu>{menu(item)}
      </div>
      {open && (
        <div
          {...dropProps(path)}
          className={cn(
            "ml-3 min-h-8 border-l border-border pl-1 transition-[border-color,background-color] duration-100 motion-reduce:transition-none",
            isDropHere && "rounded-r-md border-primary/70 bg-primary/6",
          )}
        >
          {folders.filter(f => parentOf(f) === path && shownFolder(f)).map(folderRow)}
          {notes.filter(n => n.folder === path && shownNote(n)).map(note => noteRow(note, true))}
        </div>
      )}
    </div>;
  }

  const fileTree = (
    <>
      <div className="relative mx-2 mb-1 flex items-center">
        <Input
          aria-label="Filter files"
          placeholder="Filter… (note:, folder:)"
          value={filter}
          onChange={e => changeFilter(e.target.value)}
          onKeyDown={e => { if (e.key === "Escape" && filter) { e.preventDefault(); changeFilter(""); } }}
          className="border-transparent bg-muted/50 pr-8 shadow-none focus-visible:border-border"
        />
        {filter && (
          <Button variant="ghost" size="icon-sm" aria-label="Clear filter" onClick={() => changeFilter("")}
            className="absolute right-0.5 text-muted-foreground">
            <IconX />
          </Button>
        )}
      </div>
      <nav ref={navRef} aria-label="Files and folders" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3">
        {loading && <LoadingSkeleton rows={6} className="px-2 py-3">Loading files…</LoadingSkeleton>}
        {filterView?.busy && <LoadingStatus state="searching" className="px-2 py-3 text-xs">Searching files…</LoadingStatus>}
        {filterView?.error && <p role="alert" className="px-2 py-3 text-xs text-destructive">{filterView.error}</p>}
        {!filterView && bookmarks.length > 0 && (
          <details open className="mb-1">
            <summary className="tree-item"><IconBookmark size={14} />Bookmarks</summary>
            {flatBookmarks.map(bookmarkRow)}
            {bookmarkGroups.map(([group, items]) => (
              <div key={group} className="ml-3 border-l border-border pl-1">
                <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{group}</div>
                {items.map(bookmarkRow)}
              </div>
            ))}
          </details>
        )}
        {!filterView && notes.some(n => n.is_pinned) && <details><summary className="tree-item">Pinned</summary>{notes.filter(n => n.is_pinned).map(note => noteRow(note))}</details>}
        {!filterView && <details><summary className="tree-item">Recent</summary>{[...notes].sort((a,b) => b.updated_at - a.updated_at).slice(0,5).map(note => noteRow(note))}</details>}
        <div ref={treeRef} data-file-tree="true" data-file-tree-filtered={filterView ? "true" : undefined} {...dropProps("")} className={cn("min-h-16 shrink-0 grow rounded-md transition-colors duration-100 motion-reduce:transition-none", dropTarget === "" && "bg-primary/5")} onClick={e => { if (e.target === e.currentTarget) { clearSelection(); setSelectedFolder(null); } }}>
          <div className="group/sidebar-row sticky top-0 z-10 my-1 flex items-center bg-sidebar">
            <button type="button" aria-pressed={selectedFolder === ""} onClick={() => { setSelectedFolder(""); clearSelection(); }}
              className={cn(
                "tree-item min-w-0 flex-1 transition-[background-color,box-shadow] duration-100 motion-reduce:transition-none",
                selectedFolder === "" && dropTarget !== "" && "bg-accent",
                dropTarget === "" && "bg-primary/12 ring-1 ring-inset ring-primary/65",
              )}>
              <IconFolder size={14} />Files
            </button>
            <Tip label="Collapse folders"><Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Collapse folders" onClick={() => setExpanded(new Set())}><IconFold /></Button></Tip>
          </div>
          {folders.filter(f => !parentOf(f) && shownFolder(f)).map(folderRow)}
          {notes.filter(n => !n.folder && shownNote(n)).map(note => noteRow(note, true))}
          {filterView?.empty && <p className="px-2 py-3 text-xs text-muted-foreground">No matching notes.</p>}
        </div>
      </nav>
      {selected.size > 0 && (
        <div className="flex items-center gap-1 border-t border-border px-2 py-1.5">
          <span role="status" aria-live="polite" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{selected.size} selected</span>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setBulkMoveParent(selectedFolder ?? ""); setBulkMoveOpen(true); }}>Move</Button>
          <Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={() => setBulkDeleteOpen(true)}>Delete</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={() => clearSelection()}><IconX /></Button>
        </div>
      )}
      <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{busy ? <LoadingStatus size={16} className="text-xs">Working on files…</LoadingStatus> : `${notes.length} files`}</div>
    </>
  );

  const trashView = (
    <div className="flex min-h-0 flex-1 flex-col">
      {selected.size > 0 && (
        <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{selected.size}</span>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void bulk({ action: "restore", ids: [...selected] }, "Could not restore files.", false)}>Restore</Button>
          <Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={() => setBulkPurgeOpen(true)}>Delete forever</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={() => clearSelection()}><IconX /></Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {loading ? <LoadingSkeleton rows={4} className="px-3 py-6">Loading trash…</LoadingSkeleton> : trash.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">Trash is empty.</div>
        ) : trash.map(n => (
          <div key={n.id} onClick={e => {
            if (e.shiftKey) return selectRange(e, n.id, trash.map(note => note.id));
            selectionAnchorRef.current = n.id;
            if (multiSelect(e)) toggleSelected(n.id);
            else setSelected(new Set([n.id]));
          }}
            className={cn("flex items-center gap-1 rounded-md px-2 ", selected.has(n.id) && "bg-accent ring-1 ring-primary/40")}>
            <Tip label={n.title} side="right"><span className="min-w-0 flex-1 truncate text-xs">{n.title}</span></Tip>
            <Button variant="ghost" size="sm" onClick={async e => {
              e.stopPropagation(); clearSelection();
              setBusy(true);
              try { await request(`/api/notes/${n.id}/restore`, "POST"); router.push(`/app/note/${n.id}`); }
              catch { toast.error("Could not restore file."); }
              finally { setBusy(false); }
            }}>Restore</Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Delete ${n.title} forever`} onClick={e => { e.stopPropagation(); if (selected.size > 1 && selected.has(n.id)) setBulkPurgeOpen(true); else setPurgeTarget(n); }}><IconTrash /></Button>
          </div>
        ))}
      </div>
      {busy && <LoadingStatus size={16} className="px-4 py-2 text-xs">Working on files…</LoadingStatus>}
    </div>
  );

  function addTransaction() {
    if (mobile) onMobileOpenChange(false);
    window.dispatchEvent(new Event(ADD_TRANSACTION_EVENT));
  }

  const financeNav = (<>
    <div className="px-2 pb-2">
      <Button size="lg" className="w-full" onClick={addTransaction}>
        <IconPlus aria-hidden="true" data-icon="inline-start" />
        Add transaction
      </Button>
    </div>
    <nav aria-label="Finance views" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3">
      <div className="px-2 py-1 text-xs font-semibold tracking-wider text-muted-foreground">Finance</div>
      {financeTabs.map((value) => {
        const Icon = financeTabIcons[value];
        const active = financeTab === value;
        return (
          <Link
            key={value}
            href={`/app/finance?tab=${value}`}
            scroll={false}
            aria-current={active ? "page" : undefined}
            className={cn("tree-item w-full", active && "active")}
            onClick={() => { if (mobile) onMobileOpenChange(false); }}
          >
            <Icon size={14} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{financeTabLabel(value)}</span>
          </Link>
        );
      })}
    </nav>
  </>);

  const filePanel = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-3 py-2.5">
        <Link href="/app" className="flex min-w-0 flex-1 items-center gap-2 font-heading text-sm font-semibold">
          <Image src="/logo_main.png" alt="" width={20} height={20} className="h-5 w-5 shrink-0" />
          <span className="truncate">Chibako</span>
        </Link>
        {!onFinance && (
          <>
            <Button variant="ghost" size="icon" aria-label="New file" onClick={() => create("note", selectedFolder ?? "")}><IconPlus /></Button>
            <Button variant="ghost" size="icon" aria-label="New folder" onClick={() => create("folder", selectedFolder ?? "")}><IconFolderPlus /></Button>
            <Button variant="ghost" size="icon" aria-label="Import Markdown files" disabled={busy} onClick={() => uploadRef.current?.click()}><IconUpload /></Button>
            <input ref={uploadRef} type="file" accept=".md,.markdown,text/markdown" multiple className="hidden"
              onChange={e => { void upload(e.target.files); e.target.value = ""; }} />
          </>
        )}
      </div>
      {onFinance ? financeNav : fileView === "trash" ? trashView : fileTree}
    </div>
  );

  // Opens the last open tab, else the empty note page.
  function openFilePage() {
    const ids = new Set(notes.map(note => note.id));
    const tab = readTabs().findLast(tab => ids.has(tab.id));
    router.push(tab ? `/app/note/${encodeURIComponent(tab.id)}` : "/app/note");
  }

  const activityRail = (
    <nav aria-label="Workspace" className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border py-2">
      <Tip label="Home" side="right">
        <Link
          href="/app"
          aria-label="Home"
          className={railItemClass(pathname === "/app")}
        >
          <IconHome size={16} />
        </Link>
      </Tip>
      {/* Files icon: goes back to file list (expands panel if collapsed) */}
      <Tip label="Files" side="right">
        <button
          type="button"
          aria-label="Files"
          className={railItemClass(onNotePage && fileView === "files")}
          onClick={() => {
            setFileView("files");
            clearSelection();
            if (collapsed) onExpand();
            if (!onNotePage) openFilePage();
          }}
        >
          <IconFile size={16} />
        </button>
      </Tip>
      <Tip label="Search notes" side="right">
        <button
          type="button"
          aria-label="Search notes"
          className={railItemClass()}
          onClick={activateSearch}
        >
          <IconSearch size={16} />
        </button>
      </Tip>
      <Tip label="Trash" side="right">
        <button
          type="button"
          aria-label="Trash"
          className={railItemClass(!onFinance && fileView === "trash" && !collapsed)}
          onClick={() => {
            setFileView("trash");
            clearSelection();
            if (collapsed) onExpand();
            // Home and Finance have no file panel to show Trash in.
            if (onFinance || onHome) openFilePage();
          }}
        >
          <IconTrash size={16} />
        </button>
      </Tip>
      <Tip label="Graph" side="right">
        <Link
          href="/app/graph"
          aria-label="Graph"
          className={railItemClass(pathname === "/app/graph")}
        >
          <IconGraph size={16} />
        </Link>
      </Tip>
      <Tip label="Calendar" side="right">
        <Link
          href="/app/calendar"
          aria-label="Calendar"
          className={railItemClass(pathname === "/app/calendar")}
        >
          <IconCalendarMonth size={16} />
        </Link>
      </Tip>
      <Tip label="Tasks" side="right">
        <Link
          href="/app/tasks"
          onNavigate={resetOpenTasks}
          aria-label="Tasks"
          className={railItemClass(pathname === "/app/tasks")}
        >
          <IconChecklist size={16} />
        </Link>
      </Tip>
      <Tip label="Finance" side="right">
        <Link
          href="/app/finance"
          aria-label="Finance"
          aria-current={pathname === "/app/finance" ? "page" : undefined}
          className={railItemClass(pathname === "/app/finance")}
        >
          <IconWallet size={16} />
        </Link>
      </Tip>
      {onFinance && collapsed && (
        <Tip label="Add transaction" side="right">
          <button
            type="button"
            aria-label="Add transaction"
            className={cn(buttonVariants({ size: "icon-sm" }), "[&_svg:not([class*='size-'])]:size-4")}
            onClick={addTransaction}
          >
            <IconPlus size={16} aria-hidden="true" />
          </button>
        </Tip>
      )}
      <div className="mt-auto flex flex-col items-center gap-1">
        <UpdateRailButton />
        <Tip label="Agent access" side="right">
          <Link
            href="/app/agent"
            aria-label="Agent access"
            className={railItemClass(pathname === "/app/agent")}
          >
            <IconBot size={16} />
          </Link>
        </Tip>
        <SettingsUpdateLink active={pathname === "/app/settings"} />
      </div>
    </nav>
  );

  return <>
    {mobile ? (
      !onFinance && (
        <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
          <SheetContent side="left" className="w-72 bg-sidebar p-0">
            <SheetTitle className="sr-only">Files and folders</SheetTitle>
            <div className="flex h-full flex-col pt-8">
              {filePanel}
            </div>
          </SheetContent>
        </Sheet>
      )
    ) : (
      <aside
        id="file-sidebar"
        aria-label="Sidebar"
        style={resizable ? { width: `min(${sidebarWidth.width}px, 50vw, ${SIDEBAR_MAX_WIDTH}px)` } : undefined}
        className={cn(
          "relative hidden shrink-0 border-r border-border bg-sidebar md:flex",
          !sidebarWidth.resizing && "transition-[width] duration-150 ease-out motion-reduce:transition-none",
          collapsed ? "w-11" : !resizable && "w-71"
        )}
      >
        {activityRail}
        {!collapsed && filePanel}
        {resizable && (
          <div
            {...sidebarWidth.separatorProps}
            className={cn(
              "absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:transition-colors hover:after:bg-primary/50 focus-visible:after:w-0.5 focus-visible:after:bg-ring",
              sidebarWidth.resizing && "after:bg-primary"
            )}
          />
        )}
      </aside>
    )}

    <Dialog open={action !== null} onOpenChange={open => { if (!open && !busy) setAction(null); }}>
      <DialogContent size="sm"><form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <DialogHeader><DialogTitle>{action?.mode === "create" ? "New" : action?.mode === "rename" ? "Rename" : "Move"} {action?.item.type === "folder" ? "folder" : "file"}</DialogTitle></DialogHeader>
        <DialogBody>
          <FieldGroup>
            {action?.mode !== "move" && <Field data-invalid={!!error}><FieldLabel htmlFor="item-name">Name</FieldLabel><Input id="item-name" autoFocus value={name} onChange={e => setName(e.target.value)} aria-invalid={!!error} maxLength={120} /></Field>}
            {action?.mode !== "rename" && <Field><FieldLabel htmlFor="item-parent">Folder</FieldLabel>{folderPicker(parent, setParent, action?.mode === "move" ? action.item : undefined, "item-parent")}</Field>}
            {error && <FieldError>{error}</FieldError>}
          </FieldGroup>
        </DialogBody>
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setAction(null)}>Cancel</Button><Button type="submit" loading={busy}>{busy ? "Saving…" : action?.mode === "move" ? "Move" : action?.mode === "rename" ? "Rename" : "Create"}</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>

    <Dialog open={bulkMoveOpen} onOpenChange={open => { if (!open && !busy) setBulkMoveOpen(false); }}>
      <DialogContent size="sm"><form onSubmit={async e => {
        e.preventDefault();
        if (await bulk({ action: "move", ids: [...selected], folder: bulkMoveParent }, "Could not move files.")) setBulkMoveOpen(false);
      }} className="flex min-h-0 flex-1 flex-col">
        <DialogHeader><DialogTitle>Move {selected.size} files</DialogTitle></DialogHeader>
        <DialogBody>
          <FieldGroup><Field><FieldLabel htmlFor="bulk-parent">Folder</FieldLabel>{folderPicker(bulkMoveParent, setBulkMoveParent, undefined, "bulk-parent")}</Field></FieldGroup>
        </DialogBody>
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setBulkMoveOpen(false)}>Cancel</Button><Button type="submit" loading={busy}>{busy ? "Moving…" : "Move"}</Button></DialogFooter>
      </form></DialogContent>
    </Dialog>

    <Dialog open={bookmarkDialog !== null} onOpenChange={open => { if (!open) setBookmarkDialog(null); }}>
      <DialogContent size="sm"><form onSubmit={submitBookmark} className="flex min-h-0 flex-1 flex-col">
        <DialogHeader><DialogTitle>Bookmark</DialogTitle></DialogHeader>
        <DialogBody>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="bm-group">Group</FieldLabel>
              <Select
                items={{ "": "No group", ...Object.fromEntries(bookmarkGroupNames.map((g) => [g, g])), "__new__": "New group…" }}
                value={bookmarkDialog?.group ?? ""}
                onValueChange={(v) => { if (v !== null) setBookmarkDialog(d => d ? { ...d, group: v } : d); }}
              >
                <SelectTrigger size="sm" aria-label="Bookmark group" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">No group</SelectItem>
                  {bookmarkGroupNames.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                  <SelectSeparator />
                  <SelectItem value="__new__">New group…</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {bookmarkDialog?.group === "__new__" && (
              <Field>
                <FieldLabel htmlFor="bm-newgroup">New group name</FieldLabel>
                <Input id="bm-newgroup" value={bmNewGroup} placeholder="e.g. Projects" maxLength={60}
                  onChange={e => setBmNewGroup(e.target.value)} autoFocus />
              </Field>
            )}
          </FieldGroup>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => setBookmarkDialog(null)}>Cancel</Button>
          <Button type="submit" loading={busy}>Save bookmark</Button>
        </DialogFooter>
      </form></DialogContent>
    </Dialog>

    <ConfirmDialog open={purgeTarget !== null} onOpenChange={open => !open && setPurgeTarget(null)} title={`Delete "${purgeTarget?.title}" forever?`} description="This cannot be undone." confirmLabel="Delete forever" destructive onConfirm={async () => {
      if (!purgeTarget) return;
      try { await request(`/api/trash/${purgeTarget.id}`, "DELETE"); setPurgeTarget(null); } catch { toast.error("Could not delete file."); }
    }} />
    <ConfirmDialog open={bulkDeleteOpen} onOpenChange={open => !open && setBulkDeleteOpen(false)} title={`Delete ${selected.size} files?`} description="The files move to Trash. You can restore them from there for 30 days." confirmLabel="Delete" destructive onConfirm={async () => {
      if (await bulk({ action: "delete", ids: [...selected] }, "Could not delete files.")) setBulkDeleteOpen(false);
    }} />
    <ConfirmDialog open={bulkPurgeOpen} onOpenChange={open => !open && setBulkPurgeOpen(false)} title={`Delete ${selected.size} files forever?`} description="This cannot be undone." confirmLabel="Delete forever" destructive onConfirm={async () => {
      if (await bulk({ action: "purge", ids: [...selected] }, "Could not delete files.")) setBulkPurgeOpen(false);
    }} />
    <ConfirmDialog open={deleteFolderTarget !== null} onOpenChange={open => !open && setDeleteFolderTarget(null)} title={`Delete folder "${deleteFolderTarget?.name}"?`} description={deleteFolderTarget ? `Files inside will move up to "${deleteFolderTarget.parent || "Files (root)"}" and keep their subfolders. The folder and its own collection settings are removed. Notes keep their property values.` : ""} confirmLabel="Delete folder" destructive onConfirm={async () => {
      if (!deleteFolderTarget) return;
      try { await request(`/api/folders?path=${encodeURIComponent(deleteFolderTarget.id)}`, "DELETE"); setDeleteFolderTarget(null); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not delete folder."); }
    }} />
    <ConfirmDialog open={deleteNoteTarget !== null} onOpenChange={open => !open && setDeleteNoteTarget(null)} title={`Delete "${deleteNoteTarget?.name}"?`} description="The file moves to Trash. You can restore it from there for 30 days." confirmLabel="Delete" destructive onConfirm={async () => {
      if (!deleteNoteTarget) return;
      const activeId = noteIdFromPath(pathname);
      const leavingActive = activeId === deleteNoteTarget.id;
      const nextId = leavingActive ? nextNoteAfterDelete(notes, [deleteNoteTarget.id], activeId, shownNote) : undefined;
      if (leavingActive && activeId) claimDeleteNavigation(activeId);
      try {
        await request(`/api/notes/${deleteNoteTarget.id}`, "DELETE");
        if (leavingActive && nextId !== undefined) router.push(deleteDestination(nextId));
        setDeleteNoteTarget(null);
      } catch (e) {
        if (leavingActive && activeId) releaseDeleteNavigation(activeId);
        toast.error(e instanceof Error ? e.message : "Could not delete file.");
      }
    }} />

    <DragOverlay active={Boolean(fileDrag)} overlayRef={fileOverlayRef}>
      {fileDrag && (
        <div className="flex max-w-56 flex-col gap-0.5 rounded-md border border-primary/45 bg-popover/95 px-2.5 py-1.5 text-xs shadow-lg ring-1 ring-primary/20 backdrop-blur-xs">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            {fileDrag.item.type === "folder" ? <IconFolder size={14} className="shrink-0 text-primary" /> : <IconFile size={14} className="shrink-0 text-primary" />}
            <span className="min-w-0 flex-1 truncate">{draggedNoteCount > 1 ? `${draggedNoteCount} files` : fileDrag.item.name}</span>
          </div>
          {fileDrag.target?.valid && (
            <div className="flex items-center gap-1 pl-5 text-[11px] font-medium text-primary">
              <span aria-hidden="true">→</span>
              <span className="truncate">{fileDrag.target.path || "Files (root)"}</span>
            </div>
          )}
        </div>
      )}
    </DragOverlay>

    <DragOverlay active={Boolean(bookmarkDrag)} overlayRef={bookmarkOverlayRef}>
      {bookmarkDrag && (
        <div className="flex max-w-52 items-center gap-1.5 rounded-md border border-primary/45 bg-popover/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-lg ring-1 ring-primary/20 backdrop-blur-xs">
          <IconBookmark size={14} className="shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">{bookmarkDrag.item.label || titleByNoteId.get(bookmarkDrag.item.note_id) || "(missing note)"}</span>
        </div>
      )}
    </DragOverlay>
  </>;
}

export function relTime(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ts * 1000).toLocaleDateString();
}
