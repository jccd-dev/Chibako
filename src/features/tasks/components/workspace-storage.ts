import type { TaskQuery } from "@/features/tasks/tasks";
import type { StatusGroup } from "@/features/tasks/workflow";

export type TaskLayout = "table" | "board";
export type TaskSort = NonNullable<TaskQuery["sort"]>;
export type SortDir = "asc" | "desc";

export interface SavedWorkspacePrefs {
  layout: TaskLayout;
  grouped?: boolean;
  folder?: string;
  status?: string[];
  priority?: string[];
  sort?: TaskSort;
  dir?: SortDir;
}

const PREFS_PREFIX = "chibako:task-workspace:v1:";
const GROUP_ORDER_KEY = "chibako:task-board-group-order:v1";
const PREFS_CHANGE_EVENT = "chibako:task-workspace-prefs";
const VALID_GROUPS: readonly StatusGroup[] = ["todo", "doing", "done"];
const VALID_SORTS: readonly TaskSort[] = ["title", "status", "priority", "date", "folder", "updated"];

export const DEFAULT_GROUP_ORDER_RAW = JSON.stringify(VALID_GROUPS);

export function workspaceStorageKey(scope: { view: TaskQuery["view"]; project?: string; embedded?: boolean }): string {
  const kind = scope.embedded ? "project-note" : "tasks";
  const target = scope.project ? `project:${scope.project}` : `view:${scope.view}`;
  return `${PREFS_PREFIX}${kind}:${target}`;
}

export function parseSavedPrefs(raw: string | null): SavedWorkspacePrefs | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const layout: TaskLayout = parsed.layout === "board" ? "board" : "table";
    const prefs: SavedWorkspacePrefs = { layout };
    if (typeof parsed.grouped === "boolean") prefs.grouped = parsed.grouped;
    if (typeof parsed.folder === "string") prefs.folder = parsed.folder;
    if (Array.isArray(parsed.status)) prefs.status = parsed.status.filter((s): s is string => typeof s === "string");
    if (Array.isArray(parsed.priority)) prefs.priority = parsed.priority.filter((p): p is string => typeof p === "string");
    if (typeof parsed.sort === "string" && (VALID_SORTS as readonly string[]).includes(parsed.sort)) {
      prefs.sort = parsed.sort as TaskSort;
    }
    if (parsed.dir === "asc" || parsed.dir === "desc") prefs.dir = parsed.dir;
    return prefs;
  } catch {
    return null;
  }
}

export function readWorkspacePrefsRaw(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readWorkspacePrefs(key: string): SavedWorkspacePrefs | null {
  return parseSavedPrefs(readWorkspacePrefsRaw(key));
}

export function writeWorkspacePrefs(key: string, prefs: SavedWorkspacePrefs): void {
  writeWorkspaceSetting(key, prefs);
}

export function writeWorkspaceSetting(key: string, value: SavedWorkspacePrefs | readonly string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event(PREFS_CHANGE_EVENT));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function parseGroupOrder(raw: string | null): StatusGroup[] {
  if (!raw) return [...VALID_GROUPS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...VALID_GROUPS];
    const unique = parsed.filter(
      (item, idx): item is StatusGroup =>
        typeof item === "string" &&
        (VALID_GROUPS as readonly string[]).includes(item) &&
        parsed.indexOf(item) === idx,
    );
    for (const group of VALID_GROUPS) {
      if (!unique.includes(group)) unique.push(group);
    }
    return unique;
  } catch {
    return [...VALID_GROUPS];
  }
}

export function readGroupOrderRaw(): string {
  if (typeof window === "undefined") return DEFAULT_GROUP_ORDER_RAW;
  try {
    return window.localStorage.getItem(GROUP_ORDER_KEY) ?? DEFAULT_GROUP_ORDER_RAW;
  } catch {
    return DEFAULT_GROUP_ORDER_RAW;
  }
}

export function readGroupOrder(): StatusGroup[] {
  return parseGroupOrder(readGroupOrderRaw());
}

export function writeGroupOrder(order: readonly StatusGroup[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GROUP_ORDER_KEY, JSON.stringify(order));
    window.dispatchEvent(new Event(PREFS_CHANGE_EVENT));
  } catch {
    // Ignore storage errors.
  }
}

export function subscribeWorkspaceStorage(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(PREFS_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(PREFS_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

/** Moves the element at `fromIndex` to `toIndex`, returning a new array (or the input if unchanged/out of bounds). */
export function reorderList<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
