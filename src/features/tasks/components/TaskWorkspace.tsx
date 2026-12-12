"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import type { TaskQuery, TaskResult } from "@/features/tasks/tasks";
import { STATUS_GROUP_LABELS, taskStatuses, type StatusGroup, type TaskStatus } from "@/features/tasks/workflow";
import { TaskDrawer } from "@/features/calendar/components/TaskDrawer";
import { ChoiceFilter } from "@/features/calendar/components/ChoiceFilter";
import { NEW_TASK_EVENT } from "@/components/layout/MobileNav";
import { FolderPicker } from "@/components/FolderPicker";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { IconPlus } from "@/components/icons";
import { ChoiceField } from "./TaskFields";
import { TaskBoard } from "./TaskBoard";
import { TaskTable } from "./TaskTable";
import type { TaskParams } from "./useTaskResults";
import {
  AlertDialog,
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
}

export interface BoardColumn {
  /** A project status, or a status group outside a project; absent for the catch-all column. */
  column?: string;
  label: string;
  /** Status a task created in this column starts with; none for the catch-all column. */
  createStatus?: string;
}

/** What the table and board need from the workspace: workflows, labels and the shared status change. */
export interface WorkspaceContext {
  params: TaskParams;
  refreshKey: number;
  pending: ReadonlySet<string>;
  statusesOf: (task: TaskResult) => TaskStatus[];
  projectLabel: (id: string | null) => string;
  showProject: boolean;
  open: (id: string) => void;
  setStatus: (task: TaskResult, status: string) => void;
  moveToColumn: (task: TaskResult, column: BoardColumn) => void;
  create: (status?: string) => void;
}

export function tasksPageUrl(base: { view: string; project?: string }, filters: WorkspaceFilters): string {
  const params = new URLSearchParams();
  if (base.project) params.set("project", base.project);
  else if (base.view !== "all") params.set("view", base.view);
  if (filters.folder) params.set("folder", filters.folder);
  if (filters.status.length) params.set("status", filters.status.join(","));
  if (filters.priority.length) params.set("priority", filters.priority.join(","));
  if (filters.sort !== "title") params.set("sort", filters.sort);
  if (filters.dir !== "asc") params.set("dir", filters.dir);
  if (filters.layout !== "table") params.set("layout", filters.layout);
  const query = params.toString();
  return `/app/tasks${query ? `?${query}` : ""}`;
}

/**
 * Tasks for one scope (a project, Inbox, all tasks or all notes) as a sortable table or a board.
 * The Tasks page passes `nav` and `folders` and keeps the URL in sync; a project note embeds it with neither.
 */
export function TaskWorkspace({ base, projects, defs, folders, initial, nav, title, startCreating = false }: {
  base: { view: TaskQuery["view"]; project?: string };
  projects: ProjectChoice[];
  defs: PropertyDef[];
  folders?: string[];
  initial: WorkspaceFilters;
  nav?: ReactNode;
  title?: ReactNode;
  /** Open the new-task form on mount. */
  startCreating?: boolean;
}) {
  const router = useRouter();
  const [filters, setFilters] = useState(initial);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [drawer, setDrawer] = useState({ key: 0, open: startCreating, noteId: null as string | null, status: undefined as string | undefined });
  const [choice, setChoice] = useState<{ task: TaskResult; label: string; options: string[]; value: string } | null>(null);
  const project = projects.find((p) => p.id === base.project);
  const inbox = useMemo(() => taskStatuses(null, defs), [defs]);
  const statusesOf = useCallback((task: TaskResult) => taskStatuses(projects.find((p) => p.id === task.project_id), defs), [projects, defs]);
  const labels = useMemo(() => new Map(projects.map((p) => [p.id, p.folder ? `${p.folder}/${p.title}` : p.title])), [projects]);
  const projectLabel = useCallback((id: string | null) => id ? labels.get(id) ?? "Unavailable project" : "Inbox", [labels]);
  const statusOptions = base.project ? taskStatuses(project, defs).map((s) => s.name) : defs.find((d) => d.name === "status" && d.type === "select")?.options ?? [];
  const priorityOptions = defs.find((d) => d.name === "priority" && d.type === "select")?.options ?? [];

  const columns: BoardColumn[] = base.project
    ? [...taskStatuses(project, defs).map((s) => ({ column: s.name, label: s.name, createStatus: s.name })), { label: "Other" }]
    : [...(Object.entries(STATUS_GROUP_LABELS) as Array<[StatusGroup, string]>).map(([group, label]) => ({
      column: group, label, createStatus: inbox.find((s) => s.group === group)?.name,
    })), { label: "Other" }];

  const params: TaskParams = {
    view: base.view, project: base.project, folder: filters.folder || undefined, sort: filters.sort, dir: filters.dir,
    status: filters.status.length ? filters.status.join(",") : undefined,
    priority: filters.priority.length ? filters.priority.join(",") : undefined,
  };

  function update(next: Partial<WorkspaceFilters>) {
    const merged = { ...filters, ...next };
    setFilters(merged);
    if (nav) router.replace(tasksPageUrl(base, merged), { scroll: false });
  }

  const create = useCallback((status?: string) => setDrawer((d) => ({ key: d.key + 1, open: true, noteId: null, status })), []);
  const open = useCallback((noteId: string) => setDrawer((d) => ({ key: d.key + 1, open: true, noteId, status: undefined })), []);

  useEffect(() => {
    if (!nav) return;
    const onNewTask = () => create();
    window.addEventListener(NEW_TASK_EVENT, onNewTask);
    return () => window.removeEventListener(NEW_TASK_EVENT, onNewTask);
  }, [nav, create]);

  const setStatus = useCallback(async (task: TaskResult, status: string) => {
    if (status === task.properties.status) return;
    setPending((current) => new Set(current).add(task.id));
    try {
      const response = await fetch(`/api/notes/${task.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { status }, expected_revision: task.content_revision }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not change the status.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change the status.");
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(task.id);
        return next;
      });
      setRefreshKey((n) => n + 1);
    }
  }, []);

  const moveToColumn = useCallback((task: TaskResult, { column, label }: BoardColumn) => {
    if (!column) return;
    if (base.project) return void setStatus(task, column);
    const options = statusesOf(task).filter((s) => s.group === column).map((s) => s.name);
    if (options.includes(String(task.properties.status))) return;
    if (!options.length) return void toast.error(`${projectLabel(task.project_id)} has no status counted as ${label}.`);
    if (options.length === 1) return void setStatus(task, options[0]);
    setChoice({ task, label, options, value: options[0] });
  }, [base.project, setStatus, statusesOf, projectLabel]);

  const context: WorkspaceContext = {
    params, refreshKey, pending, statusesOf, projectLabel, showProject: !base.project && base.view !== "inbox",
    open, setStatus: (task, status) => void setStatus(task, status), moveToColumn, create,
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {nav}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 sm:px-6">
        {title}
        <ToggleGroup variant="outline" size="sm" aria-label="Layout" value={[filters.layout]}
          onValueChange={(next) => { if (next[0]) update({ layout: next[0] as WorkspaceFilters["layout"] }); }}>
          <ToggleGroupItem value="table">Table</ToggleGroupItem>
          <ToggleGroupItem value="board">Board</ToggleGroupItem>
        </ToggleGroup>
        {folders && (
          <FolderPicker aria-label="Filter by folder" folders={folders} value={filters.folder} emptyLabel="All folders" onChange={(folder) => update({ folder })} />
        )}
        <Button className="ml-auto" size="sm" onClick={() => create()}>
          <IconPlus data-icon="inline-start" />New task
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-border px-4 py-2 sm:px-6">
        <ChoiceFilter label="Status" options={statusOptions} value={filters.status} onChange={(status) => update({ status })} />
        <ChoiceFilter label="Priority" options={priorityOptions} value={filters.priority} onChange={(priority) => update({ priority })} />
      </div>
      {filters.layout === "table" ? (
        <TaskTable context={context} sort={filters.sort} dir={filters.dir} onSort={(sort, dir) => update({ sort, dir })} />
      ) : (
        <TaskBoard context={context} columns={columns} />
      )}
      {drawer.key > 0 && (
        <TaskDrawer key={drawer.key} open={drawer.open} noteId={drawer.noteId} date="" projectId={base.project ?? ""} status={drawer.status}
          onOpenChange={(next) => setDrawer((d) => ({ ...d, open: next }))} />
      )}
      <AlertDialog open={Boolean(choice)} onOpenChange={(next) => { if (!next) setChoice(null); }}>
        {choice && (
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Choose a status</AlertDialogTitle>
              <AlertDialogDescription>
                {projectLabel(choice.task.project_id)} has more than one status counted as {choice.label}. Pick one for &ldquo;{choice.task.title}&rdquo;.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ChoiceField label="New status" value={choice.value} options={choice.options} required onChange={(value) => setChoice({ ...choice, value })} />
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
