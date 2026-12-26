"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  IconCircleCheck,
  IconExternalLink,
  IconLayoutKanban,
  IconLayoutRows,
  IconSelector,
  IconTable,
  IconX,
} from "@tabler/icons-react";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import type { TaskProperty, TaskQuery, TaskResult } from "@/features/tasks/tasks";
import {
  NO_TASK_PAGE,
  projectLabels,
  STATUS_GROUP_LABELS,
  statusFilterOptions,
  statusScope,
  taskStatuses,
  type StatusGroup,
  type TaskStatus,
} from "@/features/tasks/workflow";
import { TaskDrawer } from "@/features/calendar/components/TaskDrawer";
import { ChoiceFilter } from "@/features/calendar/components/ChoiceFilter";
import { NEW_TASK_EVENT, RESET_TASKS_EVENT } from "@/components/layout/MobileNav";
import { FolderPicker } from "@/components/FolderPicker";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { IconPlus } from "@/components/icons";
import { cn } from "@/lib/utils";
import { ChoiceField } from "./TaskFields";
import { CardProperties, useCardProperties, type CardField } from "./CardProperties";
import { TaskBoard } from "./TaskBoard";
import { TaskTable } from "./TaskTable";
import { useTaskResults, type TaskCounts, type TaskParams } from "./useTaskResults";
import { PASTEL_TONE_CLASSES, priorityTone, statusTone, TOOLBAR_CONTROL, TOOLBAR_CONTROL_ACTIVE, type PastelTone } from "./task-tones";
import {
  DEFAULT_GROUP_ORDER_RAW,
  parseGroupOrder,
  parseSavedPrefs,
  readGroupOrderRaw,
  readWorkspacePrefs,
  readWorkspacePrefsRaw,
  reorderList,
  subscribeWorkspaceStorage,
  workspaceStorageKey,
  writeGroupOrder,
  writeWorkspacePrefs,
} from "./workspace-storage";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface WorkspaceFilters {
  folder: string;
  status: string[];
  priority: string[];
  sort: NonNullable<TaskQuery["sort"]>;
  dir: "asc" | "desc";
  layout: "table" | "board";
  showCompleted?: boolean;
}

export interface BoardColumn {
  /** A project status, or a status group outside a project; absent for the catch-all column. */
  column?: string;
  label: string;
  /** Status a task created in this column starts with; none for the catch-all column. */
  createStatus?: string;
  /** Underlying workflow group when known (for semantic styling and icons). */
  group?: StatusGroup | null;
  /** Pastel semantic tone for pills, column count chips, and indicators. */
  tone: PastelTone;
}

export interface OptimisticBoardMove {
  task: TaskResult;
  fromColumn: string | undefined;
  toColumn: string;
  /** Refresh generation that includes the saved server change, or null while PATCH is in flight. */
  settledAtRefresh: number | null;
}

/** What the table and board need from the workspace: workflows, labels, ordering and the shared status change. */
export interface WorkspaceContext {
  cardFields: readonly CardField[];
  /** Added properties switched on for cards. */
  cardProperties: TaskProperty[];
  embedded: boolean;
  params: TaskParams;
  refreshKey: number;
  pending: ReadonlySet<string>;
  optimisticMoves: ReadonlyMap<string, OptimisticBoardMove>;
  statusesOf: (task: TaskResult) => TaskStatus[];
  projectLabel: (id: string | null) => string;
  showProject: boolean;
  showHeaderCounts: boolean;
  showCompleted: boolean;
  columns: BoardColumn[];
  canReorderColumns: boolean;
  reorderingColumns: boolean;
  tableGrouped: boolean;
  counts?: TaskCounts;
  countsLoadedRefresh: number;
  countsError: boolean;
  retryCounts: () => void;
  reorderColumns: (fromIndex: number, toIndex: number) => void;
  open: (id: string) => void;
  setStatus: (task: TaskResult, status: string) => void;
  moveToColumn: (task: TaskResult, column: BoardColumn) => void;
  create: (status?: string) => void;
}

export function tasksPageUrl(
  base: { view: string; project?: string },
  filters: WorkspaceFilters,
  grouped = false,
): string {
  const params = new URLSearchParams();
  if (base.project) params.set("project", base.project);
  else if (base.view !== "all") params.set("view", base.view);
  if (filters.folder) params.set("folder", filters.folder);
  if (filters.status.length) params.set("status", filters.status.join(","));
  if (filters.priority.length) params.set("priority", filters.priority.join(","));
  if (filters.sort !== "title") params.set("sort", filters.sort);
  if (filters.dir !== "asc") params.set("dir", filters.dir);
  if (!base.project && filters.showCompleted) params.set("completed", "1");
  if (filters.layout !== "table") params.set("layout", filters.layout);
  else if (grouped) params.set("grouped", "1");
  const query = params.toString();
  return `/app/tasks${query ? `?${query}` : ""}`;
}

/**
 * Tasks for one scope (a project, Inbox or all tasks) as a sortable table or a board.
 * The Tasks page passes `pageMode` and keeps the URL + localStorage in sync;
 * a project note embeds it with `embedded` and persists its own layout/filter preferences in localStorage.
 */
export function TaskWorkspace({
  base,
  projects,
  defs,
  initial,
  pageMode = false,
  embedded = false,
  explicitLayout = false,
  explicitGrouped = false,
  initialGrouped = false,
  nav,
  title,
  onProjectUpdated,
}: {
  base: { view: TaskQuery["view"]; project?: string };
  projects: ProjectChoice[];
  defs: PropertyDef[];
  initial: WorkspaceFilters;
  pageMode?: boolean;
  embedded?: boolean;
  explicitLayout?: boolean;
  explicitGrouped?: boolean;
  initialGrouped?: boolean;
  nav?: ReactNode;
  title?: ReactNode;
  onProjectUpdated?: (project: ProjectChoice) => void;
}) {
  const router = useRouter();
  const isTasksPage = pageMode || Boolean(nav);
  const supportsCompletedToggle = pageMode && !base.project;
  const storageKey = useMemo(
    () => workspaceStorageKey({ view: base.view, project: base.project, embedded: embedded || !isTasksPage }),
    [base.view, base.project, embedded, isTasksPage],
  );

  const [projectOverrides, setProjectOverrides] = useState<Record<string, ProjectChoice>>({});
  const effectiveProjects = useMemo(
    () => projects.map((p) => {
      const override = projectOverrides[p.id];
      return override && override.revision >= p.revision ? override : p;
    }),
    [projects, projectOverrides],
  );

  const project = useMemo(
    () => effectiveProjects.find((p) => p.id === base.project),
    [effectiveProjects, base.project],
  );
  const inbox = useMemo(() => taskStatuses(null, defs), [defs]);
  const statusesOf = useCallback(
    (task: TaskResult) => taskStatuses(effectiveProjects.find((p) => p.id === task.project_id), defs),
    [effectiveProjects, defs],
  );
  const labels = useMemo(() => projectLabels(effectiveProjects), [effectiveProjects]);
  const projectLabel = useCallback((id: string | null) => id ? labels.get(id) ?? "Unavailable task page" : NO_TASK_PAGE, [labels]);
  const statusOptions = useMemo(() => statusFilterOptions(project, defs, base.view !== "inbox"), [project, defs, base.view]);
  const priorityOptions = useMemo(() => defs.find((d) => d.name === "priority" && d.type === "select")?.options ?? [], [defs]);

  // Read persisted prefs via useSyncExternalStore (hydration-safe, zero setState-in-effect).
  const savedPrefsRaw = useSyncExternalStore(
    subscribeWorkspaceStorage,
    () => readWorkspacePrefsRaw(storageKey),
    () => null,
  );
  const savedPrefs = useMemo(() => parseSavedPrefs(savedPrefsRaw), [savedPrefsRaw]);

  const groupOrderRaw = useSyncExternalStore(
    subscribeWorkspaceStorage,
    readGroupOrderRaw,
    () => DEFAULT_GROUP_ORDER_RAW,
  );
  const groupOrder = useMemo(() => parseGroupOrder(groupOrderRaw), [groupOrderRaw]);

  // Embedded ProjectTasks only mounts client-side after fetch, so it reads saved prefs immediately with zero flash.
  const [localFilters, setLocalFilters] = useState<WorkspaceFilters>(() => {
    if (!embedded) return initial;
    const saved = readWorkspacePrefs(storageKey);
    if (!saved) return initial;
    return {
      ...initial,
      layout: saved.layout,
      status: saved.status ? saved.status.filter((s) => statusOptions.includes(s)) : initial.status,
      priority: saved.priority ? saved.priority.filter((p) => priorityOptions.includes(p)) : initial.priority,
      sort: saved.sort ?? initial.sort,
      dir: saved.dir ?? initial.dir,
    };
  });
  const [localGrouped, setLocalGrouped] = useState<boolean>(() => {
    if (!embedded) return initialGrouped;
    return readWorkspacePrefs(storageKey)?.grouped ?? initialGrouped;
  });

  // Track server-driven URL resets (e.g. clicking "Tasks" sidebar link to reset filters).
  const initialSig = JSON.stringify({
    folder: initial.folder,
    status: initial.status,
    priority: initial.priority,
    sort: initial.sort,
    dir: initial.dir,
    completed: Boolean(initial.showCompleted),
    layout: explicitLayout ? initial.layout : "",
    grouped: explicitGrouped ? initialGrouped : "",
  });
  const [syncedSig, setSyncedSig] = useState(initialSig);
  const [userEdited, setUserEdited] = useState(false);

  if (syncedSig !== initialSig) {
    setSyncedSig(initialSig);
    setLocalFilters(initial);
    setLocalGrouped(initialGrouped);
    setUserEdited(false);
  }

  // Resolve effective layout & grouped state: explicit user interaction or URL param wins; otherwise restore saved pref.
  const effectiveLayout: WorkspaceFilters["layout"] = userEdited || explicitLayout || embedded
    ? localFilters.layout
    : (savedPrefs?.layout ?? localFilters.layout);
  const effectiveGrouped = userEdited || explicitGrouped || embedded
    ? localGrouped
    : (savedPrefs?.grouped ?? localGrouped);
  const filters: WorkspaceFilters = useMemo(
    () => (effectiveLayout === localFilters.layout ? localFilters : { ...localFilters, layout: effectiveLayout }),
    [localFilters, effectiveLayout],
  );

  // Sync URL cleanly in an effect (never inside a setState updater) when restored prefs change the visible layout/grouped mode.
  useEffect(() => {
    if (!isTasksPage) return;
    const expected = tasksPageUrl(base, filters, effectiveGrouped);
    const current = window.location.pathname + window.location.search;
    if (current !== expected) {
      window.history.replaceState(null, "", expected);
    }
  }, [isTasksPage, base, filters, effectiveGrouped]);

  const [reorderingColumns, setReorderingColumns] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshKeyRef = useRef(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [optimisticMoves, setOptimisticMoves] = useState<ReadonlyMap<string, OptimisticBoardMove>>(() => new Map());
  const [drawer, setDrawer] = useState({ key: 0, open: false, noteId: null as string | null, status: undefined as string | undefined });
  const [choice, setChoice] = useState<{ task: TaskResult; label: string; options: string[]; value: string } | null>(null);

  const columns: BoardColumn[] = useMemo(() => {
    if (base.project) {
      const seenByGroup: Record<StatusGroup, number> = { todo: 0, doing: 0, done: 0 };
      const workflowCols: BoardColumn[] = taskStatuses(project, defs).map((s) => {
        const ordinal = s.group ? seenByGroup[s.group]++ : 0;
        return {
          column: s.name,
          label: s.name,
          createStatus: s.name,
          group: s.group,
          tone: statusTone(s.name, s.group, ordinal),
        };
      });
      return [...workflowCols, { label: "Other", group: null, tone: "slate" }];
    }
    const groupCols: BoardColumn[] = groupOrder.map((group) => {
      const label = STATUS_GROUP_LABELS[group];
      return {
        column: group,
        label,
        createStatus: inbox.find((s) => s.group === group)?.name,
        group,
        tone: statusTone(label, group, 0),
      };
    });
    return [...groupCols, { label: "Other", group: null, tone: "slate" }];
  }, [base.project, project, defs, groupOrder, inbox]);

  const effectiveShowCompleted = supportsCompletedToggle ? Boolean(filters.showCompleted) : true;
  const params: TaskParams = useMemo(() => ({
    view: base.view,
    project: base.project,
    folder: filters.folder || undefined,
    sort: filters.sort,
    dir: filters.dir,
    status: filters.layout === "table" && filters.status.length ? filters.status.join(",") : undefined,
    priority: filters.layout === "table" && filters.priority.length ? filters.priority.join(",") : undefined,
    completed: supportsCompletedToggle && !effectiveShowCompleted ? "false" : undefined,
  }), [base.view, base.project, filters.layout, filters.folder, filters.sort, filters.dir, filters.status, filters.priority, supportsCompletedToggle, effectiveShowCompleted]);

  // Single authoritative counts query shared by header summary, board, and table.
  const summary = useTaskResults(params, 1, refreshKey, true);

  const persistPrefs = useCallback((nextFilters: WorkspaceFilters, nextGrouped: boolean) => {
    writeWorkspacePrefs(storageKey, {
      layout: nextFilters.layout,
      grouped: nextGrouped,
      ...(!isTasksPage && {
        status: nextFilters.status,
        priority: nextFilters.priority,
        sort: nextFilters.sort,
        dir: nextFilters.dir,
      }),
    });
  }, [storageKey, isTasksPage]);

  const update = useCallback((next: Partial<WorkspaceFilters>) => {
    const merged: WorkspaceFilters = { ...filters, ...next };
    setUserEdited(true);
    setLocalFilters(merged);
    persistPrefs(merged, effectiveGrouped);
    if (isTasksPage) {
      window.history.replaceState(null, "", tasksPageUrl(base, merged, effectiveGrouped));
    }
  }, [base, effectiveGrouped, filters, isTasksPage, persistPrefs]);

  const toggleTableGrouped = useCallback(() => {
    const nextGrouped = !effectiveGrouped;
    setUserEdited(true);
    setLocalGrouped(nextGrouped);
    persistPrefs(filters, nextGrouped);
    if (isTasksPage) {
      window.history.replaceState(null, "", tasksPageUrl(base, filters, nextGrouped));
    }
  }, [base, effectiveGrouped, filters, isTasksPage, persistPrefs]);

  const create = useCallback((status?: string) => setDrawer((d) => ({ key: d.key + 1, open: true, noteId: null, status })), []);
  const open = useCallback((noteId: string) => setDrawer((d) => ({ key: d.key + 1, open: true, noteId, status: undefined })), []);

  useEffect(() => {
    const onNewTask = () => create();
    window.addEventListener(NEW_TASK_EVENT, onNewTask);
    return () => window.removeEventListener(NEW_TASK_EVENT, onNewTask);
  }, [create]);

  const resetFilters = useCallback(
    () => update({ folder: "", status: [], priority: [], sort: "title", dir: "asc", showCompleted: false }),
    [update],
  );
  const showCompletedRef = useRef(effectiveShowCompleted);
  const updateRef = useRef(update);
  useEffect(() => {
    showCompletedRef.current = effectiveShowCompleted;
    updateRef.current = update;
  }, [effectiveShowCompleted, update]);

  useEffect(() => {
    if (!pageMode || base.project || base.view !== "all") return;
    const onReset = (event: Event) => {
      event.preventDefault();
      resetFilters();
    };
    window.addEventListener(RESET_TASKS_EVENT, onReset);
    return () => window.removeEventListener(RESET_TASKS_EVENT, onReset);
  }, [pageMode, base.project, base.view, resetFilters]);

  const setStatus = useCallback(async (task: TaskResult, status: string) => {
    if (status === task.properties.status) return;
    const fromColumn = base.project
      ? (typeof task.properties.status === "string" ? task.properties.status : undefined)
      : (task.status_group ?? undefined);
    const group = statusesOf(task).find((s) => s.name === status)?.group;
    const toColumn = base.project ? status : group;
    const optimisticTask: TaskResult = {
      ...task,
      properties: { ...task.properties, status },
      status_group: group ?? null,
    };

    setPending((current) => new Set(current).add(task.id));
    if (typeof toColumn === "string" && toColumn !== fromColumn) {
      setOptimisticMoves((current) => {
        const next = new Map(current);
        next.set(task.id, { task: optimisticTask, fromColumn, toColumn, settledAtRefresh: null });
        return next;
      });
    }

    let ok = false;
    try {
      const response = await fetch(`/api/notes/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { status }, expected_revision: task.content_revision }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not change the status.");
      ok = true;
      if (supportsCompletedToggle && !showCompletedRef.current && group === "done") {
        toast(`Marked as ${status}`, {
          action: {
            label: "Show completed",
            onClick: () => updateRef.current({ showCompleted: true }),
          },
        });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change the status.");
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(task.id);
        return next;
      });
      const nextRefresh = refreshKeyRef.current + 1;
      refreshKeyRef.current = nextRefresh;
      setRefreshKey(nextRefresh);
      setOptimisticMoves((current) => {
        if (!current.has(task.id)) return current;
        const next = new Map(current);
        if (!ok) {
          next.delete(task.id);
        } else {
          const entry = next.get(task.id);
          if (entry) next.set(task.id, { ...entry, settledAtRefresh: nextRefresh });
        }
        return next;
      });
    }
  }, [base.project, statusesOf, supportsCompletedToggle]);

  const moveToColumn = useCallback((task: TaskResult, { column, label }: BoardColumn) => {
    if (!column) return;
    if (base.project) return void setStatus(task, column);
    const options = statusesOf(task).filter((s) => s.group === column).map((s) => s.name);
    if (options.includes(String(task.properties.status))) return;
    if (!options.length) return void toast.error(`No status counts as ${label} ${statusScope(task.project_id ? projectLabel(task.project_id) : undefined)}.`);
    if (options.length === 1) return void setStatus(task, options[0]);
    setChoice({ task, label, options, value: options[0] });
  }, [base.project, setStatus, statusesOf, projectLabel]);

  const reorderColumns = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;

    if (!base.project) {
      if (fromIndex >= groupOrder.length || toIndex >= groupOrder.length) return;
      const next = reorderList(groupOrder, fromIndex, toIndex);
      writeGroupOrder(next);
      return;
    }

    if (!project || reorderingColumns) return;
    const currentStatuses = taskStatuses(project, defs);
    if (fromIndex >= currentStatuses.length || toIndex >= currentStatuses.length) return;

    const reordered = reorderList(currentStatuses, fromIndex, toIndex).map((s) => ({
      name: s.name,
      group: (s.group ?? "todo") as StatusGroup,
    }));
    const previousProject = project;
    const optimisticProject: ProjectChoice = { ...project, statuses: reordered };

    setProjectOverrides((current) => ({ ...current, [project.id]: optimisticProject }));
    setReorderingColumns(true);

    void (async () => {
      try {
        const response = await fetch("/api/task-projects", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: project.id,
            revision: project.revision,
            config: { statuses: reordered, fields: project.fields },
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.project) throw new Error(data.error || "Could not save column order.");
        const savedProject = data.project as ProjectChoice;
        setProjectOverrides((current) => ({ ...current, [savedProject.id]: savedProject }));
        onProjectUpdated?.(savedProject);
      } catch (error) {
        setProjectOverrides((current) => ({ ...current, [previousProject.id]: previousProject }));
        toast.error(error instanceof Error ? error.message : "Could not save column order.");
      } finally {
        setReorderingColumns(false);
      }
    })();
  }, [base.project, groupOrder, project, defs, reorderingColumns, onProjectUpdated]);

  const activeOptimisticSummary = useMemo(() => {
    const active: Array<{ fromColumn: string | undefined; toColumn: string }> = [];
    for (const [, move] of optimisticMoves) {
      if (move.settledAtRefresh === null || summary.loadedRefresh < move.settledAtRefresh) {
        active.push({ fromColumn: move.fromColumn, toColumn: move.toColumn });
      }
    }
    return active;
  }, [optimisticMoves, summary.loadedRefresh]);

  const columnCount = useCallback((col: BoardColumn): number | undefined => {
    const counts = summary.counts;
    if (!counts) return undefined;
    const baseCount = col.column === undefined
      ? counts.other
      : Object.hasOwn(counts.columns, col.column)
        ? counts.columns[col.column]
        : 0;
    let delta = 0;
    for (const move of activeOptimisticSummary) {
      if (move.fromColumn === col.column) delta -= 1;
      if (move.toColumn === col.column) delta += 1;
    }
    return Math.max(0, baseCount + delta);
  }, [summary.counts, activeOptimisticSummary]);

  const totalCount = useMemo(() => {
    if (!summary.counts) return undefined;
    return Object.values(summary.counts.columns).reduce((sum, n) => sum + n, summary.counts.other);
  }, [summary.counts]);

  const hasActiveFilters = Boolean(filters.folder || filters.status.length || filters.priority.length);
  const workflowColumns = useMemo(() => columns.filter((col) => col.column !== undefined), [columns]);
  const visibleSummaryColumns = workflowColumns.slice(0, 4);
  const hiddenSummaryCount = Math.max(0, workflowColumns.length - visibleSummaryColumns.length);

  const clearFilters = useCallback(() => {
    update({ folder: "", status: [], priority: [] });
  }, [update]);

  const showHeaderCounts = Boolean(pageMode && !nav && totalCount !== undefined);

  const { fields, toggle } = useCardProperties(storageKey);
  const context: WorkspaceContext = {
    cardFields: fields,
    cardProperties: (summary.properties ?? []).filter(({ name }) => fields.includes(`field:${name}`)),
    embedded,
    params,
    refreshKey,
    pending,
    optimisticMoves,
    statusesOf,
    projectLabel,
    showProject: !base.project && base.view !== "inbox",
    showHeaderCounts,
    showCompleted: effectiveShowCompleted,
    columns,
    canReorderColumns: true,
    reorderingColumns,
    tableGrouped: effectiveGrouped,
    counts: summary.counts,
    countsLoadedRefresh: summary.loadedRefresh,
    countsError: summary.error,
    retryCounts: summary.retry,
    reorderColumns,
    open,
    setStatus: (task, status) => void setStatus(task, status),
    moveToColumn,
    create,
  };

  const newTaskButton = (
    <Button className="h-8 shrink-0 gap-1 rounded-lg px-3 text-xs pointer-coarse:h-11" size="sm" onClick={() => create()}>
      <IconPlus data-icon="inline-start" />
      New task
    </Button>
  );

  const scopeUrl = (queryString: string) => {
    // Always explicit, so the next scope keeps this layout instead of restoring its own saved one.
    const layout = filters.layout === "board" ? "layout=board" : `layout=table&grouped=${effectiveGrouped ? 1 : 0}`;
    const completed = !queryString.startsWith("?project=") && filters.showCompleted ? "&completed=1" : "";
    return `/app/tasks${queryString}${queryString ? "&" : "?"}${layout}${completed}`;
  };

  const statusToneForFilter = useCallback((option: string): PastelTone => {
    const matchingCol = columns.find((col) => col.label.toLowerCase() === option.toLowerCase() || col.column?.toLowerCase() === option.toLowerCase());
    if (matchingCol) return matchingCol.tone;
    const match = project
      ? taskStatuses(project, defs).find((s) => s.name.toLowerCase() === option.toLowerCase())
      : inbox.find((s) => s.name.toLowerCase() === option.toLowerCase());
    return statusTone(option, match?.group ?? null);
  }, [columns, project, defs, inbox]);

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col", isTasksPage ? "h-full bg-background" : "flex-1 bg-transparent")}>
      {nav ?? (pageMode && (
        <header className="border-b border-border/60 bg-background">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-5 pb-3 sm:px-6">
            <div className="mr-auto flex min-w-0 items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-balance text-foreground">Tasks</h1>
              {project && (
                <Link
                  href={`/app/note/${project.id}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground pointer-coarse:min-h-11"
                >
                  <IconExternalLink className="size-3.5" aria-hidden="true" />
                  <span>Open task page</span>
                </Link>
              )}
            </div>

            <div
              role="group"
              aria-label="Task summary"
              className="order-last flex min-h-4 w-full flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:order-none sm:w-auto"
            >
              {totalCount !== undefined && (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span>Total</span>
                    <strong className="font-semibold text-foreground tabular-nums">{totalCount}</strong>
                  </span>
                  {visibleSummaryColumns.map((col) => {
                    const n = columnCount(col);
                    if (n === undefined) return null;
                    return (
                      <span key={col.column} className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className={cn("size-1.5 rounded-full", PASTEL_TONE_CLASSES[col.tone].dot)} />
                        <span>{col.label}</span>
                        <strong className="font-semibold text-foreground tabular-nums">{n}</strong>
                      </span>
                    );
                  })}
                  {hiddenSummaryCount > 0 && (
                    <span className="text-muted-foreground/80">+{hiddenSummaryCount} more</span>
                  )}
                </>
              )}
            </div>
            {newTaskButton}
          </div>
        </header>
      ))}

      <div className={cn("flex flex-col gap-3 pb-3", isTasksPage ? "px-4 pt-3 sm:px-6" : "px-0 pt-1")}>
        <div className="flex flex-wrap items-center gap-2">
          {title}
          <div className={cn("flex flex-wrap items-center gap-2", title && "ml-auto")}>
            <ToggleGroup
              variant="default"
              size="sm"
              aria-label="Layout"
              value={[filters.layout]}
              onValueChange={(next) => {
                if (next[0]) update({ layout: next[0] as WorkspaceFilters["layout"] });
              }}
              spacing={0.5}
              className="h-8 bg-[var(--task-tray)] p-0.5 data-[size=sm]:rounded-lg pointer-coarse:h-11"
            >
              <ToggleGroupItem
                value="table"
                className="h-full gap-1.5 rounded-md pointer-coarse:min-h-0! border-0 px-2.5 text-xs text-muted-foreground hover:text-foreground aria-pressed:bg-[var(--task-surface)] aria-pressed:text-foreground aria-pressed:shadow-xs aria-pressed:hover:bg-[var(--task-surface)]"
              >
                <IconTable className="size-3.5" aria-hidden="true" />
                <span>Table</span>
              </ToggleGroupItem>
              <ToggleGroupItem
                value="board"
                className="h-full gap-1.5 rounded-md pointer-coarse:min-h-0! border-0 px-2.5 text-xs text-muted-foreground hover:text-foreground aria-pressed:bg-[var(--task-surface)] aria-pressed:text-foreground aria-pressed:shadow-xs aria-pressed:hover:bg-[var(--task-surface)]"
              >
                <IconLayoutKanban className="size-3.5" aria-hidden="true" />
                <span>Board</span>
              </ToggleGroupItem>
            </ToggleGroup>

            {pageMode && (projects.length > 0 || base.view === "inbox") && (
              <Select
                items={{ "": "All task pages", inbox: NO_TASK_PAGE, ...Object.fromEntries(labels) }}
                value={project?.id ?? (base.view === "inbox" ? "inbox" : "")}
                onValueChange={(id) => router.push(scopeUrl(id === "inbox" ? "?view=inbox" : id ? `?project=${id}` : ""))}
              >
                <SelectTrigger
                  aria-label="Filter by task page"
                  icon={<IconSelector className="size-3.5 text-muted-foreground" />}
                  className={cn(TOOLBAR_CONTROL, "max-w-56 min-w-0 pr-2 data-[size=default]:h-8 pointer-coarse:data-[size=default]:h-11 pointer-coarse:text-xs! [&_[data-slot=select-icon]]:opacity-100", (project || base.view === "inbox") && TOOLBAR_CONTROL_ACTIVE)}
                >
                  <SelectValue className="truncate" />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} className="max-w-[min(20rem,var(--available-width))] min-w-[max(var(--anchor-width),8rem)] overscroll-contain">
                  <SelectItem value="">All task pages</SelectItem>
                  <SelectItem value="inbox">{NO_TASK_PAGE}</SelectItem>
                  {effectiveProjects.map((p) => <SelectItem key={p.id} value={p.id} className="wrap-anywhere">{labels.get(p.id)}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {pageMode && !project && (
              <FolderPicker
                aria-label="Filter by folder"
                folders={summary.folders ?? []}
                value={filters.folder}
                emptyLabel="All folders"
                onChange={(folder) => update({ folder })}
                className={cn(TOOLBAR_CONTROL, "max-w-56 pr-2", filters.folder && TOOLBAR_CONTROL_ACTIVE)}
              />
            )}

            {supportsCompletedToggle && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={effectiveShowCompleted}
                onClick={() => update({ showCompleted: !effectiveShowCompleted })}
                className={cn(TOOLBAR_CONTROL, effectiveShowCompleted && TOOLBAR_CONTROL_ACTIVE)}
              >
                <IconCircleCheck className="size-3.5" aria-hidden="true" />
                <span>Show completed</span>
              </Button>
            )}
            {filters.layout === "table" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={effectiveGrouped}
                onClick={toggleTableGrouped}
                className={cn(TOOLBAR_CONTROL, effectiveGrouped && TOOLBAR_CONTROL_ACTIVE)}
              >
                <IconLayoutRows className="size-3.5" aria-hidden="true" />
                <span>Group by status</span>
              </Button>
            ) : (
              <CardProperties fields={fields} toggle={toggle} showProject={context.showProject} properties={summary.properties ?? []} />
            )}
            {filters.layout === "board" && filters.folder && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => update({ folder: "" })}
                className="h-8 gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground pointer-coarse:h-11"
              >
                <IconX className="size-3.5" aria-hidden="true" />
                Clear folder
              </Button>
            )}
          </div>

          {(!pageMode || nav) && newTaskButton}
        </div>

        {filters.layout === "table" && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <ChoiceFilter
              label="Status"
              options={statusOptions}
              value={filters.status}
              onChange={(status) => update({ status })}
              getOptionDotClassName={(option) => PASTEL_TONE_CLASSES[statusToneForFilter(option)].dot}
              getOptionClassName={(option) => PASTEL_TONE_CLASSES[statusToneForFilter(option)].filterActive}
            />
            <ChoiceFilter
              label="Priority"
              options={priorityOptions}
              value={filters.priority}
              onChange={(priority) => update({ priority })}
              getOptionDotClassName={(option) => PASTEL_TONE_CLASSES[priorityTone(option)].dot}
              getOptionClassName={(option) => PASTEL_TONE_CLASSES[priorityTone(option)].filterActive}
            />
            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <IconX className="size-3.5" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>

      {filters.layout === "table" ? (
        <TaskTable
          context={context}
          sort={filters.sort}
          dir={filters.dir}
          onSort={(sort, dir) => update({ sort, dir })}
        />
      ) : (
        <TaskBoard context={context} columns={columns} />
      )}

      {drawer.key > 0 && (
        <TaskDrawer
          key={drawer.key}
          open={drawer.open}
          noteId={drawer.noteId}
          date=""
          projectId={base.project ?? ""}
          status={drawer.status}
          onOpenChange={(next) => setDrawer((d) => ({ ...d, open: next }))}
        />
      )}

      <AlertDialog open={Boolean(choice)} onOpenChange={(next) => { if (!next) setChoice(null); }}>
        {choice && (
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Choose a status</AlertDialogTitle>
              <AlertDialogDescription>
                More than one status counts as {choice.label} {statusScope(choice.task.project_id ? projectLabel(choice.task.project_id) : undefined)}. Pick one for &ldquo;{choice.task.title}&rdquo;.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogBody>
              <ChoiceField
                label="New status"
                value={choice.value}
                options={choice.options}
                required
                onChange={(value) => setChoice({ ...choice, value })}
              />
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button onClick={() => { void setStatus(choice.task, choice.value); setChoice(null); }}>Move task</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}
