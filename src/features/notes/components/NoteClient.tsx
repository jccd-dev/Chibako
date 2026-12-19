"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Note, NoteKind, NoteSummary } from "@/lib/notes";
import type { Bookmark } from "@/lib/bookmarks";
import { ProjectTasks } from "@/features/tasks/components/ProjectTasks";
import { NoteTaskPanel } from "@/features/tasks/components/NoteTaskPanel";
import { ChoiceField } from "@/features/tasks/components/TaskFields";
import { taskConversionStatus } from "@/features/tasks/workflow";
import { applyFrontmatter, parseFrontmatter, serializeFrontmatter, type PropValue } from "@/lib/markdown";
import { usePropertyContext } from "@/features/collections/usePropertyContext";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { PROPERTY_TYPES, selectChoices, type PropertyType } from "@/lib/property-types";
import { PropDateInput } from "@/features/notes/components/PropDateInput";
import { MarkdownPreview } from "@/features/notes/components/MarkdownPreview";
import { RichTextEditor } from "@/features/notes/components/editor/RichTextEditor";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { IconTip } from "@/components/IconTip";
import { IconBookmark, IconCheck, IconChevron, IconEye, IconHome, IconPencil, IconPin, IconPlus, IconTrash, IconX } from "@/components/icons";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, DropdownMenuLabel } from "@/components/ui/dropdown-menu";
import { IconChecklist, IconDotsVertical } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { useHydrated } from "@/lib/use-hydrated";
import { LoadingStatus } from "@/components/LoadingStatus";
import { useNoteEditorSession } from "@/features/notes/editor/useNoteEditorSession";
import { createNoteDetailClient, type MentionInfo } from "@/features/notes/note-detail-client";
import { noteTreeCache } from "@/features/notes/note-tree-cache";
import { noteSaveRefreshChanges } from "@/features/notes/note-save-refresh";
import { isNoteDate } from "@/features/calendar/note-dates";
import { DatedNotesCalendar } from "@/features/calendar/components/DatedNotesCalendar";

export type ViewMode = "write" | "edit" | "split" | "preview";
/** Select sentinel for the "create a new bookmark group" option. */
const NEW_GROUP_VALUE = "__new__";

/** How long a save waits before its tree/sidebar refresh is worth the traffic. */
const POST_SAVE_REFRESH_MS = 1500;

// Kind colors match the graph view so a note reads as the same entity in both.
const KIND_COLOR: Record<NoteKind, string> = {
  note: "var(--primary)",
  wiki: "var(--graph-wiki)",
  index: "var(--graph-index)",
};

interface LinkInfo {
  outlinks: Array<{ target: string; target_id: string | null; resolved: boolean }>;
  backlinks: Array<{ id: string; title: string; folder: string; snippet: string }>;
}
const VIEW_MODES: readonly ViewMode[] = ["write", "edit", "split", "preview"];

function readLegacyView(): ViewMode | null {
  try {
    const value = localStorage.getItem("chibako_view");
    return VIEW_MODES.includes(value as ViewMode) ? (value as ViewMode) : null;
  } catch {
    return null;
  }
}

function persistView(mode: ViewMode) {
  try {
    document.cookie = `chibako_view=${mode}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    // private mode — server falls back to split
  }
}

/**
 * Uncontrolled property value input. Commits on blur/Enter (Enter blurs).
 * Being uncontrolled means a trailing separator comma stays visible while the
 * user is typing — a controlled input bound to the parsed value would swallow
 * it on every keystroke. `defaultValue` comes from the note's current value;
 * remounting (keyed by note id) keeps it fresh across notes.
 */
function PropTextEditor({ initial, onCommit, placeholder, type, ariaLabel }: {
  initial: string;
  onCommit: (raw: string) => void;
  placeholder?: string;
  type: "text" | "number";
  ariaLabel: string;
}) {
  return (
    <Input
      type={type}
      defaultValue={initial}
      className="min-w-0 flex-1 border-transparent bg-transparent shadow-none hover:bg-accent/50 focus-visible:border-border dark:bg-transparent"
      placeholder={placeholder}
      aria-label={ariaLabel}
      onBlur={(e) => { if (e.target.value !== initial) onCommit(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.currentTarget.value = initial;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function NoteClient({ initial, allNotes: initialAll, draftDate, initialView, opening = false }: {
  initial: Note | null;
  opening?: boolean;
  /** Optional server-provided tree; the client cache fetches one when absent. */
  allNotes?: NoteSummary[];
  draftDate?: string;
  initialView?: ViewMode;
}) {
  const router = useRouter();

  const [allNotes, setAllNotes] = useState<NoteSummary[]>(initialAll ?? []);
  const [bookmark, setBookmark] = useState<Bookmark | null>(null);
  const [bookmarkOpen, setBookmarkOpen] = useState(false);
  const [bmGroups, setBmGroups] = useState<string[]>([]);
  const [bmGroup, setBmGroup] = useState("");
  const [bmNewGroup, setBmNewGroup] = useState("");
  const [bmBusy, setBmBusy] = useState(false);
  const [noteAction, setNoteAction] = useState<string | null>(null);
  const [taskConversion, setTaskConversion] = useState<{ id: string; status: string; options: string[] } | null>(null);
  // Single-scroll panes: the typed-properties block collapses under this toggle.
  const [fullWidth, setFullWidth] = useState(false);
  const [widthNoteId, setWidthNoteId] = useState<string>();
  function toggleFullWidth() {
    if (!note) return;
    setFullWidth(!fullWidth);
    try {
      if (fullWidth) localStorage.removeItem(`chibako_full_width:${note.id}`);
      else localStorage.setItem(`chibako_full_width:${note.id}`, "1");
    } catch {}
  }
  const [showProps, setShowProps] = useState(true);
  function setPropsAndRemember(next: boolean) {
    setShowProps(next);
    try {
      localStorage.setItem("chibako_props", next ? "show" : "hide");
    } catch {
      // private mode — ignore
    }
  }
  // View preference is mirrored to a cookie so the server renders the same
  // mode the client will resolve to (no first-paint mode swap on navigation).
  const [view, setView] = useState<ViewMode>(initialView ?? "split");
  const hydrated = useHydrated();
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  if (hydrated && !preferencesLoaded) {
    setPreferencesLoaded(true);
    try { setShowProps(localStorage.getItem("chibako_props") !== "hide"); } catch {}
    const wide = window.innerWidth >= 1024;
    const stored = readLegacyView();
    setView(stored === "split" ? (wide ? "split" : "edit") : stored ?? (wide ? "write" : "edit"));
  }
  useEffect(() => { if (preferencesLoaded) persistView(view); }, [preferencesLoaded, view]);
  const [links, setLinks] = useState<LinkInfo | null>(null);
  const [mentions, setMentions] = useState<MentionInfo[]>([]);
  const [showLinks, setShowLinks] = useState(false);
  const [wideLinks, setWideLinks] = useState(true);
  // TopBar owns the dedicated note details toggle;
  // these events bridge the button and this panel's state across components.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("chibako:links-open", { detail: showLinks }));
  }, [showLinks]);
  useEffect(() => {
    const toggle = () => {
      setShowLinks(!showLinks);
      // Only the docked panel is remembered; on narrow screens it is a sheet opened on demand.
      if (wideLinks) try { localStorage.setItem("chibako_note_details", showLinks ? "hide" : "show"); } catch {}
    };
    window.addEventListener("chibako:toggle-links", toggle);
    return () => window.removeEventListener("chibako:toggle-links", toggle);
  }, [showLinks, wideLinks]);
  const [createModal, setCreateModal] = useState<string | null>(null);
  const [createFolder, setCreateFolder] = useState("");
  const [addingProp, setAddingProp] = useState(false);
  const [scope, setScope] = useState<"note"|"collection"|"vault">("note");
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropType, setNewPropType] = useState<PropertyType>("string");
  const [newPropOptions, setNewPropOptions] = useState("");

  const [treeCache] = useState(() => noteTreeCache(async () => {
    const response = await fetch("/api/notes");
    return response.ok ? await response.json() : null;
  }));

  const refreshAllNotes = useCallback(() => treeCache.read().then(data => {
    setAllNotes(data.notes as NoteSummary[]);
  }), [treeCache]);

  // The tree no longer rides along on every navigation; it is fetched once per
  // tab and refreshed whenever something in the vault actually changes.
  const [receivedNotes, setReceivedNotes] = useState(initialAll);
  if (receivedNotes !== initialAll) {
    setReceivedNotes(initialAll);
    if (initialAll) setAllNotes(initialAll);
  }
  useEffect(() => { if (!initialAll) void refreshAllNotes(); }, [initialAll, refreshAllNotes]);

  // The detail cache survives note switches within this editor.
  const [detailClient] = useState(() => createNoteDetailClient(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not load note details");
    return response.json();
  }));

  /** Show the detail panel for `noteId` as soon as it has data (cached or not). */
  const currentNoteIdRef = useRef<string | null>(null);

  const refreshLinks = useCallback(async (noteId?: string) => {
    const id = noteId ?? currentNoteIdRef.current;
    if (!id) return;
    const data = await detailClient.load(id);
    if (currentNoteIdRef.current !== id) return; // the user moved on mid-flight
    setLinks(data.links);
    setMentions(data.mentions);
  }, [detailClient]);

  const savedNotesRef = useRef(new Map<string, Note>());
  useEffect(() => {
    if (initial && !savedNotesRef.current.has(initial.id)) savedNotesRef.current.set(initial.id, initial);
  }, [initial]);
  const postSaveRefreshTimer = useRef<number | null>(null);
  const pendingRefresh = useRef({ tree: false, details: false });
  const flushPostSaveRefresh = useCallback(() => {
    const pending = pendingRefresh.current;
    pendingRefresh.current = { tree: false, details: false };
    if (pending.tree) {
      window.dispatchEvent(new Event("chibako:notes-changed"));
      void refreshAllNotes();
    }
    if (pending.details) void refreshLinks();
  }, [refreshAllNotes, refreshLinks]);
  const schedulePostSaveRefresh = useCallback((savedNote: Note, created: boolean) => {
    const previous = created ? null : savedNotesRef.current.get(savedNote.id) ?? null;
    const changes = noteSaveRefreshChanges(previous, savedNote);
    savedNotesRef.current.set(savedNote.id, savedNote);
    if (changes.invalidateDetails) detailClient.invalidate();
    pendingRefresh.current.tree ||= changes.tree;
    pendingRefresh.current.details ||= changes.details;
    if (!pendingRefresh.current.tree && !pendingRefresh.current.details) return;
    if (postSaveRefreshTimer.current !== null) window.clearTimeout(postSaveRefreshTimer.current);
    postSaveRefreshTimer.current = window.setTimeout(() => {
      postSaveRefreshTimer.current = null;
      flushPostSaveRefresh();
    }, POST_SAVE_REFRESH_MS);
  }, [detailClient, flushPostSaveRefresh]);
  useEffect(() => () => {
    if (postSaveRefreshTimer.current !== null) {
      window.clearTimeout(postSaveRefreshTimer.current);
      postSaveRefreshTimer.current = null;
      // Metadata changes still need to reach the sidebar when this page leaves.
      if (pendingRefresh.current.tree) window.dispatchEvent(new Event("chibako:notes-changed"));
      pendingRefresh.current = { tree: false, details: false };
    }
  }, []);

  const session = useNoteEditorSession(initial, {
    onSaved: (savedNote, created, switching) => {
      schedulePostSaveRefresh(savedNote, created);
      if (created && !switching) router.replace(`/app/note/${savedNote.id}`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Save failed"),
    onSwitchBlocked: (unsavedNote) => {
      // A draft has no id to navigate to, so the URL stays where it is.
      if (unsavedNote.id) {
        router.replace(`/app/note/${unsavedNote.id}`);
        router.refresh();
      }
      toast.error(`“${unsavedNote.title}” has unsaved changes that could not be saved. They are still here — retry the save before switching.`);
    },
    onOrganized: () => {
      void refreshAllNotes();
      // The panel was just rewritten server-side, so its cached copy is stale.
      detailClient.invalidate();
      void refreshLinks();
    },
    onOrganizationError: () => toast.error("Could not refresh the organized note."),
  }, !initial && isNoteDate(draftDate) ? { content: applyFrontmatter("", { date: draftDate }) } : undefined);
  const { note, title, folder, content, kind, pinned, saveState, persist, patch } = session;
  if (hydrated && note && widthNoteId !== note.id) {
    setWidthNoteId(note.id);
    try { setFullWidth(localStorage.getItem(`chibako_full_width:${note.id}`) === "1"); } catch {}
  }
  const activityLabel = noteAction ?? (bmBusy ? "Updating bookmark…" : opening ? "Opening note…" : saveState === "saving" ? "Saving…" : null);
  const latestContent = useRef(content);
  useLayoutEffect(() => {
    currentNoteIdRef.current = note?.id ?? null;
    latestContent.current = content;
  }, [note?.id, content]);

  useEffect(() => {
    const id = note?.id ?? (!initial ? "new" : null);
    // The session swaps documents asynchronously; don't re-announce the previous note mid-switch.
    if (!id || (initial && id !== initial.id)) return;
    window.dispatchEvent(new CustomEvent("chibako:note-tab", {
      detail: { id, title: title.trim() || "Untitled" },
    }));
  }, [initial, note?.id, title]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editWrapRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);

  // ---- [[wikilink autocomplete ----
  const [suggest, setSuggest] = useState<{ prefix: string; top: number; left: number } | null>(null);
  const [suggestIdx, setSuggestIdx] = useState(0);

  const suggestions = useMemo(() => {
    if (!suggest) return [];
    const p = suggest.prefix.toLowerCase();
    const pool = allNotes.filter((n) => n.id !== note?.id && !n.deleted_at);
    const starts: NoteSummary[] = [];
    const contains: NoteSummary[] = [];
    for (const n of pool) {
      const t = n.title.toLowerCase();
      if (t.startsWith(p)) starts.push(n);
      else if (t.includes(p)) contains.push(n);
    }
    const sortByTitle = (a: NoteSummary, b: NoteSummary) => a.title.localeCompare(b.title);
    return [...starts.sort(sortByTitle), ...contains.sort(sortByTitle)].slice(0, 8);
  }, [suggest, allNotes, note?.id]);

  /** Caret coordinates relative to the edit wrapper, via a hidden mirror div. */
  const measureCaret = useCallback((ta: HTMLTextAreaElement, text: string, cursor: number) => {
    const wrap = editWrapRef.current;
    if (!wrap) return null;
    let mirror = mirrorRef.current;
    if (!mirror) {
      mirror = document.createElement("div");
      mirrorRef.current = mirror;
      mirror.setAttribute("aria-hidden", "true");
      mirror.style.cssText =
        "position:absolute;visibility:hidden;pointer-events:none;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;";
      wrap.appendChild(mirror);
    }
    const cs = window.getComputedStyle(ta);
    mirror.style.font = cs.font;
    mirror.style.lineHeight = cs.lineHeight;
    mirror.style.width = `${ta.clientWidth}px`;
    mirror.style.left = `${ta.offsetLeft}px`;
    mirror.style.top = `${ta.offsetTop}px`;
    const before = text.slice(0, cursor).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
    mirror.innerHTML = `${before}<span id="chibako-caret">\u200b</span>`;
    const marker = mirror.querySelector("#chibako-caret") as HTMLElement | null;
    if (!marker) return null;
    return {
      top: mirror.offsetTop + marker.offsetTop - ta.scrollTop + parseFloat(cs.lineHeight || "26"),
      left: mirror.offsetLeft + marker.offsetLeft - ta.scrollLeft,
    };
  }, []);

  const updateSuggest = useCallback((ta: HTMLTextAreaElement, text: string) => {
    const cursor = ta.selectionStart ?? 0;
    const m = text.slice(0, cursor).match(/\[\[([^\[\]\n]*)$/);
    if (!m) {
      setSuggest(null);
      return;
    }
    const pos = measureCaret(ta, text, cursor);
    if (!pos) {
      setSuggest(null);
      return;
    }
    const wrap = editWrapRef.current;
    const maxLeft = Math.max(0, (wrap?.clientWidth ?? 300) - 280);
    setSuggest({ prefix: m[1], top: pos.top, left: Math.min(Math.max(0, pos.left), maxLeft) });
    setSuggestIdx(0);
  }, [measureCaret]);

  function insertSuggestion(target: string) {
    const ta = textareaRef.current;
    if (!ta || !suggest) return;
    const cursor = ta.selectionStart ?? content.length;
    const start = cursor - (suggest.prefix.length + 2);
    replaceSelection(start, cursor, `[[${target}]]`);
    setSuggest(null);
  }

  const homeNote = useMemo(() => allNotes.find((n) => n.kind === "index" && !n.deleted_at), [allNotes]);
  const crumbs = useMemo(() => folder.split("/").filter(Boolean), [folder]);
  const indexNoteFor = useCallback(
    (path: string) => allNotes.find((n) => !n.deleted_at && n.kind === "index" && n.folder === path),
    [allNotes]
  );
  function goHome() {
    router.push(homeNote && homeNote.id !== note?.id ? `/app/note/${homeNote.id}` : "/app");
  }

  const fm = useMemo(() => parseFrontmatter(content), [content]);
  const isTaskNote = String(fm.props.type).toLowerCase() === "task";
  const {context, busy: savingField, saveDefinition} = usePropertyContext(note?.id, note?.folder ?? folder, String(note?.properties.type).toLowerCase() === "task");
  const globalDefs = context?.global ?? [];
  const propDefs = context?.properties ?? [];
  const defFor = (key: string) => propDefs.find((d) => d.name === key);
  const [taskKeys, setTaskKeys] = useState<string[]>([]);
  const projectTasks = note && !isTaskNote && <ProjectTasks key={note.id} projectId={note.id} defs={globalDefs} />;
  const taskPanel = note && (
    <NoteTaskPanel key={note.id} noteId={note.id} props={fm.props} defs={globalDefs} onKeys={setTaskKeys}
      onChange={(next) => handleChangeContent(applyFrontmatter(content, next))} />
  );
  const propKeys = [...new Set([
    ...propDefs.filter(d => d.source === "note" || d.source === "collection" || Object.hasOwn(fm.props,d.name)).map(d=>d.name),
    ...Object.keys(fm.props),
  ])];
  const editablePropKeys = propKeys.filter((key) => !taskKeys.includes(key));

  /** Type for a property: dictionary wins; otherwise inferred from the value shape. */
  function propType(key: string): PropertyType {
    const def = defFor(key);
    const value = fm.props[key];
    if (def?.type === "number" && value !== undefined && value !== "" && typeof value !== "number") return "string";
    if (def?.type === "checkbox" && value !== undefined && typeof value !== "boolean") return "string";
    if (def) return def.type === "date" && typeof value === "string" && value !== "" && !isNoteDate(value) ? "string" : def.type;
    if (Array.isArray(value)) return "tags";
    if (typeof value === "boolean") return "checkbox";
    if (typeof value === "number") return "number";
    if (isNoteDate(value)) return "date";
    return "string";
  }

  function writeProps(mutate: (props: Record<string, PropValue>) => void) {
    const { props, body } = parseFrontmatter(content);
    const next = { ...props };
    mutate(next);
    handleChangeContent(serializeFrontmatter(next) + body);
  }

  function setPropText(key: string, raw: string) {
    if (key === "type" && raw.toLowerCase() === "task" && note && !isTaskNote) return void turnIntoTask();
    const type = propType(key);
    let value: PropValue = raw;
    if (type === "list" || type === "tags") value = raw.split(",").map((s) => s.trim()).filter(Boolean);
    else if (type === "number") value = raw.trim() === "" ? "" : Number(raw);
    writeProps((props) => { props[key] = value; });
  }

  function setPropCheck(key: string, checked: boolean) {
    writeProps((props) => { props[key] = checked; });
  }

  function removeProp(key: string) {
    writeProps((props) => { delete props[key]; });
  }

  function cancelAddProp() {
    setAddingProp(false);
    setScope("note");
    setNewPropKey("");
    setNewPropType("string");
    setNewPropOptions("");
  }

  function handleNewPropKey(v: string) {
    setNewPropKey(v);
    const d = defFor(v);
    if (d) {
      setNewPropType(d.type);
      setNewPropOptions((d.options ?? []).join(", "));
    }
  }

  async function addProp() {
    const name = newPropKey.trim();
    if (!name || !context || savingField) return;
    if (taskKeys.includes(name)) return void toast.error("Edit this field in Task properties.");
    const type = newPropType;
    const options = newPropOptions.split(",").map(s=>s.trim()).filter(Boolean);
    const existing = defFor(name);
    const unchanged = existing && existing.type === type &&
      (type !== "select" || JSON.stringify(options) === JSON.stringify(existing.options));
    const target = scope;
    if (unchanged && existing.source === "vault" && target !== "collection") {
      if (Object.hasOwn(fm.props,name)) return void toast.error("This note already has that property.");
    } else {
      if (target === "note" && !note) {
        patch({title});
        try { await persist(); } catch { return; }
        if (!currentNoteIdRef.current) return;
      }
      const success = await saveDefinition(target, {name,type,...(type==="select" && {options})}, false, currentNoteIdRef.current ?? undefined);
      if (!success || (note && currentNoteIdRef.current !== note.id)) return;
      if (target !== "vault") return cancelAddProp();
    }
    const initial: PropValue = type==="checkbox" ? false : type==="list" || type==="tags" ? [] : "";
    if (!Object.hasOwn(parseFrontmatter(latestContent.current).props,name)) handleChangeContent(applyFrontmatter(latestContent.current, { [name]: initial }));
    cancelAddProp();
  }

  const wordCount = useMemo(() => {
    const w = fm.body.trim().split(/\s+/).filter(Boolean);
    return fm.body.trim() ? w.length : 0;
  }, [fm.body]);

  function setViewAndRemember(m: ViewMode) {
    setView(m);
    persistView(m);
  }
  const duplicateTitle = useMemo(() => {
    const t = title.trim().toLowerCase();
    if (!t) return false;
    return allNotes.some((n) => n.id !== note?.id && !n.deleted_at && n.title.toLowerCase() === t);
  }, [title, allNotes, note?.id]);

  const noteIdByTitle = useCallback(() => {
    const m = new Map<string, string>();
    for (const n of allNotes) m.set(n.title.toLowerCase(), n.id);
    return m;
  }, [allNotes]);

  // Switching notes must not tear the editors down: the textarea is a
  // controlled input over the session document, and the rich editor is driven
  // by its markdown prop. Clearing the suggestion list is the only reset a
  // switch needs.
  const [suggestNoteId, setSuggestNoteId] = useState(initial?.id);
  if (suggestNoteId !== initial?.id) {
    setSuggestNoteId(initial?.id);
    setSuggest(null);
  }

  async function linkMentionFrom(sourceId: string) {
    if (!note) return;
    const res = await fetch(`/api/notes/${note.id}/mentions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_id: sourceId }),
    });
    if (res.ok) {
      toast.success("Linked", { description: `[[${note.title}]] added.` });
      detailClient.invalidate(note.id);
      void refreshLinks(note.id);
      void refreshAllNotes();
    } else {
      toast.error("Could not link that mention.");
    }
  }

  const [detailNoteId, setDetailNoteId] = useState(note?.id);
  if (detailNoteId !== note?.id) {
    setDetailNoteId(note?.id);
    if (!note) {
      setLinks(null);
      setMentions([]);
      setBookmark(null);
    }
  }

  useEffect(() => {
    const id = note?.id;
    if (!id) return;
    // A cached note resolves without a request; a first visit keeps showing the
    // previous note's panel until the new data lands, rather than blanking it.
    void refreshLinks(id);
  }, [note?.id, refreshLinks]);

  // ---- bookmarks ----
  useEffect(() => {
    const id = note?.id;
    if (!id) return;
    let cancelled = false;
    fetch("/api/bookmarks")
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const list = (d.bookmarks ?? []) as Bookmark[];
        setBmGroups([...new Set(list.map((b) => b.group_name).filter(Boolean))]);
        setBookmark(list.find((x) => x.note_id === id) ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [note?.id]);

  function openBookmarkDialog() {
    if (!note) return;
    setBmGroup(bookmark?.group_name ?? "");
    setBmNewGroup("");
    setBookmarkOpen(true);
  }

  async function submitBookmark(e: React.FormEvent) {
    e.preventDefault();
    if (!note || bmBusy) return;
    setBmBusy(true);
    try {
      const group = bmGroup === NEW_GROUP_VALUE ? bmNewGroup.trim() : bmGroup;
      const res = await fetch("/api/bookmarks", {
        method: bookmark ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          bookmark
            ? { id: bookmark.id, label: "", group_name: group }
            : { note_id: note.id, label: "", group_name: group }
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save bookmark.");
      setBookmark(data.bookmark ?? bookmark);
      if (group) setBmGroups((prev) => (prev.includes(group) ? prev : [...prev, group]));
      setBookmarkOpen(false);
      toast(bookmark ? "Bookmark updated." : "Bookmarked");
      window.dispatchEvent(new Event("chibako:notes-changed"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save bookmark.");
    } finally {
      setBmBusy(false);
    }
  }

  async function removeBookmark() {
    if (!bookmark) return;
    if (bmBusy) return;
    setBmBusy(true);
    try {
      const res = await fetch(`/api/bookmarks?id=${encodeURIComponent(bookmark.id)}`, { method: "DELETE" });
      if (res.ok) {
        setBookmark(null);
        setBookmarkOpen(false);
        toast("Bookmark removed.");
        window.dispatchEvent(new Event("chibako:notes-changed"));
      } else {
        toast.error("Could not remove bookmark.");
      }
    } catch {
      toast.error("Could not remove bookmark. Try again.");
    } finally {
      setBmBusy(false);
    }
  }

  function handleChangeTitle(v: string) {
    patch({ title: v });
  }
  function handleChangeKind(k: NoteKind) {
    patch({ kind: k });
  }
  function togglePinned() {
    patch({ is_pinned: pinned ? 0 : 1 });
  }
  async function turnIntoTask() {
    const id = note!.id;
    const page = await fetch(`/api/task-projects?project=${id}`).then((r) => r.ok ? r.json() : null).catch(() => null);
    if (currentNoteIdRef.current !== id) return;
    if (!page) return void toast.error("Could not check the task page. Try again.");
    if (page.enabled !== false) return void toast.error("A task page can't become a task.");
    const conversion = taskConversionStatus(parseFrontmatter(latestContent.current).props.status, null, globalDefs);
    if (conversion.needsChoice) return setTaskConversion({ id, status: conversion.initial, options: conversion.options });
    handleChangeContent(applyFrontmatter(latestContent.current, { type: "task", status: conversion.initial || null }));
  }
  function handleChangeContent(v: string) {
    patch({ content: v });
  }

  /** WYSIWYG editor edits only the body; frontmatter is preserved as-is. */
  function handleWriteBody(md: string) {
    const { props } = parseFrontmatter(content);
    handleChangeContent(serializeFrontmatter(props) + md);
  }

  function handleEditorKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod) {
      const k = e.key.toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (k === "z" || (k === "y" && !e.shiftKey)) return run(() => {
        document.execCommand(k === "y" || e.shiftKey ? "redo" : "undo");
        handleChangeContent(e.currentTarget.value);
        setSuggest(null);
      });
      if (!e.shiftKey && k === "b") return run(() => insertAtCursor("**", "**", "bold"));
      if (!e.shiftKey && k === "i") return run(() => insertAtCursor("*", "*", "italic"));
      if (!e.shiftKey && k === "j") return run(() => insertAtCursor("`", "`", "code"));
      if (!e.shiftKey && k === "1") return run(() => setViewAndRemember("write"));
      if (!e.shiftKey && k === "2") return run(() => setViewAndRemember("edit"));
      if (!e.shiftKey && k === "3") return run(() => setViewAndRemember("split"));
      if (!e.shiftKey && k === "4") return run(() => setViewAndRemember("preview"));
      if (!e.shiftKey && k === "/") return run(() => window.dispatchEvent(new Event("chibako:open-shortcuts")));
      if (e.shiftKey && k === "x") return run(() => insertAtCursor("~~", "~~", "struck"));
      if (e.shiftKey && k === "j") return run(() => insertAtCursor("```\n", "\n```", "code"));
      if (e.shiftKey && k === "l") return run(() => insertAtCursor("[", "](https://)", "text"));
      if (e.shiftKey && k === "k") return run(() => insertAtCursor("[[", "]]", "Note title"));
      if (e.shiftKey && k === "t") return run(() => insertAtCursor("- [ ] ", "", "task"));
      if (e.shiftKey && k === "b") return run(() => insertAtCursor("- ", "", "item"));
      return; // let Cmd+S / Cmd+N bubble to the parent handler
    }
    if (suggest && suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSuggestIdx((i) => (i + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSuggestIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertSuggestion(suggestions[suggestIdx]?.title ?? suggestions[0].title);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSuggest(null);
        return;
      }
    }
    handleTab(e);
  }

  function navigateTo(target: string) {
    const id = noteIdByTitle().get(target.toLowerCase());
    if (id) {
      router.push(`/app/note/${id}`);
    } else {
      setCreateModal(target);
      setCreateFolder(note?.folder ?? "");
    }
  }

  async function createMissing() {
    if (!createModal) return;
    if (noteAction) return;
    setNoteAction("Creating note…");
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: createModal, folder: createFolder, content: `# ${createModal}\n` }),
      });
      if (!res.ok) throw new Error("Could not create note.");
      if (res.ok) {
        const { note: created } = await res.json();
        setCreateModal(null);
        router.push(`/app/note/${created.id}`);
      }
    } catch {
      toast.error("Could not complete the note action. Try again.");
    } finally {
      setNoteAction(null);
    }
  }

  async function handleDelete() {
    if (!note) return;
    if (noteAction) return;
    setNoteAction("Moving note to Trash…");
    try {
      const res = await fetch(`/api/notes/${note.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Could not move note to Trash.");
        return;
      }
      const trashedId = note.id;
      const trashedTitle = note.title;
      window.dispatchEvent(new Event("chibako:notes-changed"));
      const home = allNotes.find((n) => n.kind === "index");
      router.push(home && home.id !== note.id ? `/app/note/${home.id}` : "/app");
      router.refresh();
      toast("Moved to Trash", {
        description: `"${trashedTitle}" will be purged after 30 days.`,
        action: {
          label: "Undo",
          onClick: async () => {
            const r = await fetch(`/api/notes/${trashedId}/restore`, { method: "POST" });
            if (r.ok) {
              window.dispatchEvent(new Event("chibako:notes-changed"));
              router.push(`/app/note/${trashedId}`);
              toast.success("Note restored.");
            } else {
              toast.error("Could not restore note.");
            }
          },
        },
      });
    } catch {
      toast.error("Could not complete the note action. Try again.");
    } finally {
      setNoteAction(null);
    }
  }

  async function newNote() {
    router.push("/app/note/new");
  }

  // insertText preserves the browser undo stack for toolbar and autocomplete edits.
  function replaceSelection(start: number, end: number, text: string, selectStart = start + text.length, selectEnd = selectStart) {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(start, end);
    if (!document.execCommand("insertText", false, text)) {
      toast.error("This browser could not insert text. You can type Markdown directly.");
      return;
    }
    handleChangeContent(ta.value);
    ta.setSelectionRange(selectStart, selectEnd);
  }

  function insertAtCursor(before: string, after: string, placeholder: string) {
    const ta = textareaRef.current;
    if (!ta) return;
    const { selectionStart: start, selectionEnd: end } = ta;
    const selected = content.slice(start, end) || placeholder;
    replaceSelection(start, end, before + selected + after, start + before.length, start + before.length + selected.length);
  }

  function handleTab(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Keep Shift+Tab available to leave the editor with the keyboard.
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      replaceSelection(e.currentTarget.selectionStart, e.currentTarget.selectionEnd, "  ");
    }
  }

  function handleKeys(e: React.KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void persist().catch(() => {});
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
      e.preventDefault();
      newNote();
    }
  }

  const showWrite = view === "write";
  const showEdit = view === "edit" || view === "split";
  const showPreview = view === "preview" || view === "split";
  // The header toggle only owns the two single-pane modes; split shows both.
  const reading = view === "preview";

  useEffect(() => {
    const media = matchMedia("(min-width: 1024px)");
    const update = () => {
      setWideLinks(media.matches);
      let hidden = false;
      try { hidden = localStorage.getItem("chibako_note_details") === "hide"; } catch {}
      setShowLinks(media.matches && !hidden);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Single-scroll source pane: the textarea grows with the content instead of
  // showing its own scrollbar.
  useEffect(() => {
    if (!showEdit) return;
    const ta = textareaRef.current;
    if (!ta) return;
    if ("fieldSizing" in ta) return;
    const next = `${ta.scrollHeight}px`;
    if (ta.style.height !== next) ta.style.height = next;
  }, [content, view, showEdit, showProps, note?.id]);

  /** Collapsible "Properties" row shown above both editors. */
  function propsToggleJSX() {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setPropsAndRemember(!showProps)}
        aria-expanded={showProps}
        aria-label={showProps ? "Hide properties" : "Show properties"}
        className="mb-1 text-muted-foreground"
      >
        <IconChevron className={cn("transition-transform", showProps && "rotate-90")} />
        Properties{editablePropKeys.length > 0 && ` (${editablePropKeys.length})`}
      </Button>
    );
  }

  function titleInputJSX() {
    return (
      <div className="flex items-center gap-3 pb-3 pt-5">
        <input
          className="min-w-0 flex-1 bg-transparent font-note-heading text-2xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground"
          value={title}
          placeholder="Untitled"
          onChange={(e) => handleChangeTitle(e.target.value)}
          aria-label="Note title"
        />
      </div>
    );
  }

  /** Shared typed-properties editor shown above both the source and rich editors. */
  function renderPropertyEditor() {
    return (editablePropKeys.length > 0 || addingProp) ? (
      <div key={`${note?.id ?? "new"}-props`} className="mb-3 rounded-lg border border-border bg-muted/40 px-3 py-2" data-testid="properties">
        {editablePropKeys.map((key) => {
          const type = propType(key);
          const def = defFor(key);
          const value = fm.props[key];
          const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
          return (
            <div key={key} className="flex items-center gap-2 border-b border-border/60 py-1 last:border-0">
              <label className="w-24 shrink-0 truncate text-xs font-medium text-muted-foreground" title={`${key} · ${type}`}>{key}</label>
              {type === "checkbox" ? (
                <span className="flex h-9 flex-1 items-center px-3">
                  <Checkbox
                    checked={Boolean(value)}
                    onCheckedChange={(checked) => setPropCheck(key, checked)}
                    aria-label={`Property ${key}`}
                  />
                </span>
              ) : type === "select" && def?.options?.length ? (
                <Select
                  items={{ "": "—", ...Object.fromEntries(selectChoices(def.options, text).map((o) => [o, o])) }}
                  value={text}
                  onValueChange={(v) => { if (v !== null) setPropText(key, v); }}
                >
                  <SelectTrigger
                    aria-label={`Property ${key}`}
                    className="min-w-32 flex-1 border-transparent bg-transparent shadow-none hover:bg-accent/50 focus-visible:border-border dark:bg-transparent"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">—</SelectItem>
                    {selectChoices(def.options, text).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : type === "date" ? (
                <PropDateInput value={text} ariaLabel={`Property ${key}`} onCommit={(raw) => setPropText(key, raw)} />
              ) : (
                <PropTextEditor
                  initial={text}
                  type={type === "number" ? "number" : "text"}
                  placeholder={type === "list" || type === "tags" ? "comma, separated" : "—"}
                  ariaLabel={`Property ${key}`}
                  onCommit={(raw) => setPropText(key, raw)}
                />
              )}
              {def?.source === "note" ? (
                <Button variant="ghost" size="sm" aria-label={`Reset local definition ${key}`} disabled={savingField}
                  onClick={() => void saveDefinition("note",{name:key,type:def.type},true)}>Reset</Button>
              ) : null}
              <span className="shrink-0 text-right text-[10px] uppercase tracking-wide text-muted-foreground">{def?.source ?? type}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => removeProp(key)}
                disabled={value === undefined}
                aria-label={`Remove property ${key}`}
              >
                <IconX />
              </Button>
            </div>
          );
        })}
        {addingProp ? (
          <div className="flex flex-wrap items-center gap-2 py-1">
            <Input
              autoFocus
              className="w-32 shrink-0"
              value={newPropKey}
              placeholder="name"
              aria-label="New property name"
              list="chibako-prop-suggestions"
              onChange={(e) => handleNewPropKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); addProp(); }
                if (e.key === "Escape") cancelAddProp();
              }}
            />
            <datalist id="chibako-prop-suggestions">
              {propDefs.map((d) => <option key={d.name} value={d.name} />)}
            </datalist>
            <Select
              items={Object.fromEntries(PROPERTY_TYPES.map((t) => [t, t]))}
              value={newPropType}
              onValueChange={(v) => { if (v !== null) setNewPropType(v as PropertyType); }}
            >
              <SelectTrigger
                aria-label="New property type"
                className="w-32"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROPERTY_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
            {newPropType === "select" && (
              <Input
                className="min-w-0 flex-1"
                value={newPropOptions}
                placeholder="allowed values, comma separated"
                aria-label="Allowed values"
                onChange={(e) => setNewPropOptions(e.target.value)}
              />
            )}
            <NativeSelect aria-label="Property scope" value={scope} onChange={e=>setScope(e.target.value as typeof scope)}>
              <NativeSelectOption value="note">This note</NativeSelectOption>
              {context?.collection && note && <NativeSelectOption value="collection">Collection</NativeSelectOption>}
              <NativeSelectOption value="vault">Vault</NativeSelectOption>
            </NativeSelect>
            <Button
              disabled={!context || savingField}
              onMouseDown={(e) => e.preventDefault()}
              onClick={addProp}
            >
              Add
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground"
              onClick={cancelAddProp}
              aria-label="Cancel adding property"
            >
              <IconX />
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 text-muted-foreground"
            onClick={() => setAddingProp(true)}
          >
            <IconPlus /> Add property
          </Button>
        )}
      </div>
    ) : (
      <Button
        variant="ghost"
        size="sm"
        className="mb-3 text-muted-foreground"
        onClick={() => setAddingProp(true)}
      >
        <IconPlus /> Add property
      </Button>
    );
  }

  function noteDetailsPanel() {
    if (!note) return null;
    const noteDate = fm.props.date;
    return <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-2 pb-4">
        {isNoteDate(noteDate) && (
          <div>
            <DatedNotesCalendar
              notes={allNotes}
              selected={noteDate}
              selectedEnd={isNoteDate(fm.props.end_date) ? fm.props.end_date : undefined}
              onSelect={(date) => router.push(`/app/calendar?date=${date}`)}
              compact
            />
          </div>
        )}
        <div>
          <h4 className="px-2 text-xs font-medium text-muted-foreground">Backlinks ({links?.backlinks.length ?? 0})</h4>
          {links?.backlinks.length ? <ul className="mt-1 flex flex-col">
            {links.backlinks.map((b) => <li key={b.id}><button className="min-h-6 w-full rounded-md px-2 py-0.5 text-left transition hover:bg-muted" onClick={() => router.push(`/app/note/${b.id}`)}><span className="block text-[13px] font-medium text-primary">{b.title}</span><span className="block truncate text-xs text-muted-foreground">{b.snippet}</span></button></li>)}
          </ul> : <p className="mt-1 px-1.5 text-xs text-muted-foreground">Nothing links here yet. Add <code>[[{note.title}]]</code> elsewhere.</p>}
        </div>
        <div>
          <h4 className="px-2 text-xs font-medium text-muted-foreground">Linked to ({links?.outlinks.length ?? 0})</h4>
          {links?.outlinks.length ? <ul className="mt-1 flex flex-col">
            {links.outlinks.map((o) => <li key={o.target}><button className={cn("min-h-6 w-full rounded-md px-2 py-0.5 text-left text-[13px] transition hover:bg-muted", o.resolved ? "text-primary" : "text-muted-foreground italic")} onClick={() => navigateTo(o.target)}>{o.target}</button></li>)}
          </ul> : <p className="mt-1 px-1.5 text-xs text-muted-foreground">No outgoing links.</p>}
        </div>
        {mentions.length > 0 && <div>
          <h4 className="px-1 text-xs font-medium text-muted-foreground">Mentioned in ({mentions.length})</h4>
          <ul className="mt-1 flex flex-col gap-0.5">{mentions.map((m) => <li key={m.id} className="rounded-md px-1.5 py-1 transition hover:bg-muted"><button className="block w-full text-left" onClick={() => router.push(`/app/note/${m.id}`)} title="Open note"><span className="block text-[13px] font-medium">{m.title}</span><span className="block truncate text-xs text-muted-foreground">{m.snippet}</span></button><button className="mt-0.5 text-[11px] font-medium text-primary hover:underline" onClick={() => linkMentionFrom(m.id)}>Link first mention</button></li>)}</ul>
        </div>}
      </div>
      <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
        {wordCount} word{wordCount === 1 ? "" : "s"}
      </div>
    </>;
  }

  return (
    <div className="flex h-full" onKeyDown={handleKeys}>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* header */}
        <div className="flex flex-col gap-0.5 p-2">
          {/* context row: where am I · what is this · document actions */}
          <div className="flex items-center gap-0.5">
            <nav aria-label="Location" className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-xs text-muted-foreground">
              <button
                type="button"
                onClick={goHome}
                title="Go to home index"
                className="flex shrink-0 items-center gap-1 rounded px-0.5 py-0.5 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <IconHome size={12} />
                Home
              </button>
              {crumbs.map((seg, i) => {
                const path = crumbs.slice(0, i + 1).join("/");
                const indexNote = indexNoteFor(path);
                return (
                  <span key={path} className="flex min-w-0 items-center gap-1">
                    <span aria-hidden className="shrink-0 select-none opacity-50">/</span>
                    {indexNote ? (
                      <button
                        type="button"
                        onClick={() => router.push(`/app/note/${indexNote.id}`)}
                        title={`Open "${indexNote.title}"`}
                        className="max-w-44 truncate rounded px-0.5 py-0.5 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        {seg}
                      </button>
                    ) : (
                      <span className="max-w-44 truncate">{seg}</span>
                    )}
                  </span>
                );
              })}
            </nav>
            {/* Zero-width slot: the status overlays the gap so the toolbar never shifts. */}
            <span className="relative self-stretch">
              {activityLabel && (
                <LoadingStatus state={noteAction || opening || bmBusy ? "working" : "background"} size={16} className="absolute top-1/2 right-1 -translate-y-1/2 whitespace-nowrap bg-background pl-2 text-xs">
                  <span className="sr-only sm:not-sr-only">{activityLabel}</span>
                </LoadingStatus>
              )}
            </span>
            {/* Write/Read toggle — the other view modes live in the menu below */}
            <IconTip
              label={reading ? "Write" : "Read"}
              onClick={() => setViewAndRemember(reading ? "write" : "preview")}
              active={reading}
              className="bg-transparent text-muted-foreground hover:bg-accent"
            >
              {reading ? <IconPencil size={16} /> : <IconEye size={16} />}
            </IconTip>
            {saveState === "error" && <span role="status" className="text-xs text-destructive">Save failed</span>}
            {/* Vertical-dot actions dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label="Note actions" />}>
                <IconDotsVertical size={16} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {/* View mode */}
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">View</DropdownMenuLabel>
                  {(["edit", "split"] as const).map((v) => (
                    <DropdownMenuItem key={v} onClick={() => setViewAndRemember(v)}>
                      <span className={cn("flex w-full items-center justify-between", view === v && "font-medium")}>
                        {{ edit: "Markdown", split: "Split" }[v]}
                        {view === v && <span className="text-primary">✓</span>}
                      </span>
                    </DropdownMenuItem>
                  ))}
                  {note && (
                    <DropdownMenuItem onClick={toggleFullWidth}>
                      <span className={cn("flex w-full items-center justify-between", fullWidth && "font-medium")}>
                        Full width
                        {fullWidth && <span className="text-primary">✓</span>}
                      </span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                {/* Kind */}
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Kind</DropdownMenuLabel>
                  {(["note", "wiki", "index"] as const).map((k) => (
                    <DropdownMenuItem key={k} onClick={() => handleChangeKind(k)}>
                      <span className={cn("flex w-full items-center gap-2", kind === k && "font-medium")}>
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: KIND_COLOR[k] }} />
                        {k}
                        {kind === k && <span className="ml-auto text-primary">✓</span>}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                {note && <DropdownMenuSeparator />}
                {/* Bookmark */}
                {note && (
                  <DropdownMenuItem onClick={() => { if (bookmark) void removeBookmark(); else openBookmarkDialog(); }}>
                    <IconBookmark size={14} className={cn("mr-2", bookmark && "text-warning")} filled={!!bookmark} />
                    {bookmark ? "Remove bookmark" : "Bookmark"}
                  </DropdownMenuItem>
                )}
                {/* Pin */}
                {note && (
                  <DropdownMenuItem onClick={togglePinned}>
                    <IconPin size={14} className={cn("mr-2", pinned && "text-primary")} />
                    {pinned ? "Unpin" : "Pin to sidebar"}
                  </DropdownMenuItem>
                )}
                {note && !isTaskNote && (
                  <DropdownMenuItem disabled={!context} onClick={() => void turnIntoTask()}>
                    <IconChecklist size={14} className="mr-2" />
                    Turn into task
                  </DropdownMenuItem>
                )}
                {note && <DropdownMenuSeparator />}
                {/* Delete */}
                {note && (
                  <DropdownMenuItem variant="destructive" onClick={handleDelete}>
                    <IconTrash size={14} className="mr-2" />
                    Move to Trash
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* duplicate title warning */}
        {duplicateTitle && (
          <p className="mx-6 mt-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-1.5 text-xs text-warning">
            Another note already uses this title — [[links]] to &ldquo;{title.trim()}&rdquo; resolve to the first match.
          </p>
        )}

        {/* body */}
        <div className={cn("flex min-h-0 flex-1", showEdit && showPreview && "flex-col md:flex-row")}>
          {showWrite && (
            <div className="w-full overflow-y-auto px-6 py-2">
              <div className={cn("mx-auto w-full", !fullWidth && "max-w-[88ch]")}>
                {titleInputJSX()}
                {propsToggleJSX()}
                {showProps && renderPropertyEditor()}
                {taskPanel}
                <RichTextEditor
                  noteId={note?.id ?? "new"}
                  markdown={fm.body}
                  selfTitle={title}
                  allNotes={allNotes}
                  onBodyChange={handleWriteBody}
                  onNavigate={navigateTo}
                  onViewShortcut={setViewAndRemember}
                />
              </div>
            </div>
          )}
          {showEdit && (
            <div
              ref={editWrapRef}
              onScroll={() => setSuggest(null)}
              className={cn("relative min-h-0 overflow-y-auto px-6 py-2", showPreview ? "h-1/2 w-full border-b border-border md:h-auto md:w-1/2 md:border-b-0 md:border-r" : "w-full")}
            >
              <div className={cn("mx-auto w-full", !fullWidth && "max-w-[88ch]")}>
                {titleInputJSX()}
                {propsToggleJSX()}
                {showProps && renderPropertyEditor()}
                {taskPanel}
                <textarea
                ref={textareaRef}
                className="editor"
                value={content}
                placeholder={"Start writing…\n\nLink notes with [[Another Note]]."}
                onChange={(e) => {
                  handleChangeContent(e.target.value);
                  updateSuggest(e.target, e.target.value);
                }}
                onClick={(e) => updateSuggest(e.currentTarget, content)}
                onKeyUp={(e) => {
                  if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) {
                    updateSuggest(e.currentTarget, content);
                  }
                }}
                onKeyDown={handleEditorKey}
                aria-label="Note content"
                aria-autocomplete="list"
                spellCheck={false}
                />
              </div>
              {suggest && suggestions.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Link suggestions"
                  className="absolute z-40 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-xl fade-in"
                  style={{ top: suggest.top, left: suggest.left }}
                >
                  {suggestions.map((s, i) => (
                    <button
                      key={s.id}
                      role="option"
                      aria-selected={i === suggestIdx}
                      className={cn(
                        "block w-full rounded-lg px-3 py-1.5 text-left transition",
                        i === suggestIdx && "bg-muted"
                      )}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        insertSuggestion(s.title);
                      }}
                      onMouseEnter={() => setSuggestIdx(i)}
                    >
                      <span className="block truncate text-sm font-medium">{s.title}</span>
                      {s.folder && (
                        <span className="block truncate text-[11px] text-muted-foreground">{s.folder}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {showPreview && (
            <div className={cn("min-h-0 overflow-y-auto px-6 py-4", showEdit ? "h-1/2 w-full md:h-auto md:w-1/2" : "w-full")}>
              <div className={cn("mx-auto w-full", !fullWidth && "max-w-[88ch]")}>
                {!showEdit && titleInputJSX()}
                {!showEdit && projectTasks}
                {propKeys.length > 0 && (
                <div className="mb-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-[13px]">
                  {propKeys.map((key) => {
                    const value = fm.props[key];
                    const text = typeof value === "boolean"
                      ? (value ? "✓" : "—")
                      : Array.isArray(value) ? value.join(", ") : String(value ?? "");
                    return (
                      <div key={key} className="contents">
                        <span className="font-medium text-muted-foreground">{key}</span>
                        <span className="truncate">{text || "—"}</span>
                      </div>
                    );
                  })}
                </div>
              )}
                {fm.body.trim() ? (
                  <MarkdownPreview content={fm.body} onNavigate={navigateTo} />
                ) : (
                  <p className="text-sm text-muted-foreground">Preview is empty.</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* right note details panel */}
      {note && showLinks && wideLinks && <aside aria-label="Note details" className="flex w-64 shrink-0 flex-col overflow-hidden border-l border-border bg-background">{noteDetailsPanel()}</aside>}
      {note && !wideLinks && <Sheet open={showLinks} onOpenChange={setShowLinks}><SheetContent side="right" className="w-72 bg-background p-0" showCloseButton={false}><SheetTitle className="sr-only">Note details</SheetTitle>{noteDetailsPanel()}</SheetContent></Sheet>}

      {/* create missing note dialog */}
      <Dialog open={!!taskConversion && taskConversion.id === note?.id} onOpenChange={(open) => { if (!open) setTaskConversion(null); }}>
        {taskConversion && taskConversion.id === note?.id && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Choose a task status</DialogTitle>
              <DialogDescription>The current note status is outside the task workflow. Choose a status before converting this note.</DialogDescription>
            </DialogHeader>
            <ChoiceField label="New status" value={taskConversion.status} options={taskConversion.options} required onChange={(status) => setTaskConversion({ ...taskConversion, status })} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setTaskConversion(null)}>Cancel</Button>
              <Button onClick={() => {
                handleChangeContent(applyFrontmatter(content, { type: "task", status: taskConversion.status }));
                setTaskConversion(null);
              }}>Turn into task</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={createModal !== null} onOpenChange={(o) => !o && setCreateModal(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create “{createModal}”?</DialogTitle>
            <DialogDescription>This note doesn’t exist yet. Create it now?</DialogDescription>
          </DialogHeader>
          <div>
            <Field>
              <FieldLabel htmlFor="chibako-new-folder">Folder</FieldLabel>
              <Input
                id="chibako-new-folder"
                value={createFolder}
                onChange={(e) => setCreateFolder(e.target.value)}
                placeholder="folder"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateModal(null)}>
              Cancel
            </Button>
            <Button onClick={createMissing} loading={!!noteAction}>
              <IconCheck size={14} data-icon="inline-start" /> Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* bookmark dialog */}
      <Dialog open={bookmarkOpen} onOpenChange={setBookmarkOpen}>
        <DialogContent>
          <form onSubmit={submitBookmark} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{bookmark ? "Edit bookmark" : "Bookmark note"}</DialogTitle>
              <DialogDescription>
                {bookmark ? "Choose a group to organize this bookmark." : "Pick a group — or leave it in the default Bookmarks list."}
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="chibako-bm-group">Group</FieldLabel>
              <Select
                items={{ "": "No group", ...Object.fromEntries(bmGroups.map((g) => [g, g])), [NEW_GROUP_VALUE]: "New group…" }}
                value={bmGroup}
                onValueChange={(v) => { if (v !== null) setBmGroup(v); }}
              >
                <SelectTrigger size="sm" aria-label="Bookmark group" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">No group</SelectItem>
                  {bmGroups.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                  <SelectSeparator />
                  <SelectItem value={NEW_GROUP_VALUE}>New group…</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {bmGroup === NEW_GROUP_VALUE && (
              <Field>
                <FieldLabel htmlFor="chibako-bm-newgroup">New group name</FieldLabel>
                <Input
                  id="chibako-bm-newgroup"
                  value={bmNewGroup}
                  onChange={(e) => setBmNewGroup(e.target.value)}
                  placeholder="e.g. Projects"
                  maxLength={60}
                  autoFocus
                />
              </Field>
            )}
            <DialogFooter className="flex items-center justify-between">
              {bookmark ? (
                <Button type="button" variant="outline" onClick={removeBookmark}>Remove bookmark</Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button variant="outline" type="button" onClick={() => setBookmarkOpen(false)}>Cancel</Button>
                <Button type="submit" loading={bmBusy}>{bookmark ? "Save" : "Bookmark"}</Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* keyboard shortcuts live in the TopBar (⌘/ or the keyboard icon) */}
    </div>
  );
}
