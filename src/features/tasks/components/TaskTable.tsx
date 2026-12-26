"use client";

import { useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  IconArrowDown,
  IconArrowUp,
  IconArrowsSort,
  IconCalendar,
  IconChevronDown,
  IconChevronRight,
  IconFlag,
  IconFolder,
  IconGripVertical,
  IconPlus,
} from "@tabler/icons-react";
import type { TaskQuery, TaskResult } from "@/features/tasks/tasks";
import { isNoteDate, noteDateToDate } from "@/features/calendar/note-dates";
import { DragOverlay } from "@/components/dnd/DragOverlay";
import { usePointerDrag } from "@/components/dnd/use-pointer-drag";
import { Button } from "@/components/ui/button";
import { ContextMenuTrigger } from "@/components/ui/context-menu";
import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { TaskContextMenu } from "./TaskContextMenu";
import { TaskStatusSelect } from "./TaskStatusSelect";
import { useTaskResults } from "./useTaskResults";
import { formatLocalIsoDate, isPastDueDate, PASTEL_TONE_CLASSES, priorityTone } from "./task-tones";
import type { BoardColumn, WorkspaceContext } from "./TaskWorkspace";

type Sort = NonNullable<TaskQuery["sort"]>;

const text = (task: TaskResult, key: string) => {
  const value = task.properties[key];
  return Array.isArray(value) ? value.join(", ") : String(value ?? "");
};

const DATE_FORMATTER = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

export function formatDate(value: string) {
  return isNoteDate(value) ? DATE_FORMATTER.format(noteDateToDate(value)) : value;
}

export function dateLabel(task: TaskResult) {
  const date = text(task, "date");
  const end = text(task, "end_date");
  if (!date) return "";
  return end && end > date ? `${formatDate(date)} – ${formatDate(end)}` : formatDate(date);
}

interface GroupDragItem {
  columnIndex: number;
  column: BoardColumn;
  count: number;
}

interface GroupDropTarget {
  /** Insertion slot index (0 .. reorderableCount). */
  slotIndex: number;
  targetColumnIndex: number;
  edge: "before" | "after";
}

function groupTargetAt(x: number, y: number): GroupDropTarget | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const groupEl = el.closest<HTMLElement>("[data-table-group-index]");
    if (!groupEl) continue;
    const idx = Number(groupEl.dataset.tableGroupIndex);
    if (!Number.isInteger(idx)) continue;
    const rect = groupEl.getBoundingClientRect();
    const edge: "before" | "after" = y < rect.top + rect.height / 2 ? "before" : "after";
    return {
      slotIndex: edge === "before" ? idx : idx + 1,
      targetColumnIndex: idx,
      edge,
    };
  }
  return null;
}

function sameGroupTarget(a: GroupDropTarget | null, b: GroupDropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.slotIndex === b.slotIndex && a.targetColumnIndex === b.targetColumnIndex && a.edge === b.edge;
}

function columnKeyForTask(task: TaskResult, columns: BoardColumn[], isProjectScope: boolean): string | undefined {
  if (isProjectScope) {
    const status = typeof task.properties.status === "string" ? task.properties.status : undefined;
    return columns.some((c) => c.column !== undefined && c.column === status) ? status : undefined;
  }
  const group = task.status_group ?? undefined;
  return columns.some((c) => c.column !== undefined && c.column === group) ? group : undefined;
}

export function TaskTable({ context, sort, dir, onSort }: {
  context: WorkspaceContext;
  sort: Sort;
  dir: "asc" | "desc";
  onSort: (sort: Sort, dir: "asc" | "desc") => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const results = useTaskResults(context.params, 50, context.refreshKey, false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState("");
  const todayIso = useMemo(() => formatLocalIsoDate(new Date()), []);
  const counts = context.counts;
  const total = counts && Object.values(counts.columns).reduce((sum, n) => sum + n, counts.other);
  const isProjectScope = Boolean(context.params.project);

  const reorderableCount = useMemo(
    () => context.columns.filter((c) => c.column !== undefined).length,
    [context.columns],
  );

  function reorderGroup(col: BoardColumn, from: number, to: number) {
    if (to === from || to < 0 || to >= reorderableCount) return;
    context.reorderColumns(from, to);
    setAnnouncement(`${col.label} group, position ${to + 1} of ${reorderableCount}.`);
  }

  const { drag: groupDrag, start: startGroupDrag, overlayRef: groupOverlayRef } = usePointerDrag<GroupDragItem, GroupDropTarget>({
    resolveTarget: (point) => groupTargetAt(point.x, point.y),
    targetsEqual: sameGroupTarget,
    scrollContainers: () => (scrollRef.current ? [scrollRef.current] : []),
    positionOverlay: (point, origin) => ({ x: origin.rect.left, y: point.y - origin.offsetY }),
    onDrop: (state) => {
      const target = state.target;
      if (!target) return;
      const from = state.item.columnIndex;
      const rawTo = target.slotIndex;
      const to = rawTo > from ? rawTo - 1 : rawTo;
      reorderGroup(state.item.column, from, to);
    },
  });

  const groupedSections = useMemo(() => {
    if (!context.tableGrouped) return [];
    const buckets = new Map<string, TaskResult[]>();
    for (const col of context.columns) {
      buckets.set(col.column ?? "__other__", []);
    }
    for (const task of results.tasks) {
      const key = columnKeyForTask(task, context.columns, isProjectScope) ?? "__other__";
      const bucket = buckets.get(key);
      if (bucket) bucket.push(task);
      else buckets.get("__other__")?.push(task);
    }
    return context.columns
      .map((col, index) => {
        const tasks = buckets.get(col.column ?? "__other__") ?? [];
        const serverCount = counts
          ? col.column === undefined
            ? counts.other
            : Object.hasOwn(counts.columns, col.column)
              ? counts.columns[col.column]
              : 0
          : tasks.length;
        return {
          col,
          index,
          key: col.column ?? "__other__",
          tasks,
          totalCount: serverCount,
          reorderable: col.column !== undefined,
        };
      })
      .filter((section) => section.col.column !== undefined || section.tasks.length > 0);
  }, [context.tableGrouped, context.columns, results.tasks, isProjectScope, counts]);

  function toggleGroup(key: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleGroupReorderKey(event: ReactKeyboardEvent, col: BoardColumn, index: number) {
    if (event.key === "ArrowUp" && index > 0) {
      event.preventDefault();
      reorderGroup(col, index, index - 1);
    } else if (event.key === "ArrowDown" && index < reorderableCount - 1) {
      event.preventDefault();
      reorderGroup(col, index, index + 1);
    }
  }

  function header(key: Sort, label: string, className?: string) {
    const active = sort === key;
    return (
      <TableHead
        className={cn("h-9 px-3 text-xs font-medium text-muted-foreground", className)}
        aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
      >
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            active && "text-foreground",
          )}
          onClick={() => onSort(key, active && dir === "asc" ? "desc" : "asc")}
        >
          <span>{label}</span>
          {active ? (
            dir === "asc"
              ? <IconArrowUp className="size-3.5 text-primary" aria-hidden="true" />
              : <IconArrowDown className="size-3.5 text-primary" aria-hidden="true" />
          ) : (
            <IconArrowsSort className="size-3 opacity-45" aria-hidden="true" />
          )}
        </button>
      </TableHead>
    );
  }

  function renderTaskRow(task: TaskResult) {
    const done = task.status_group === "done";
    const priority = text(task, "priority");
    const date = text(task, "date");
    const endDate = text(task, "end_date");
    const formattedDate = dateLabel(task);
    const overdue = Boolean(date && !done && isPastDueDate(date, endDate, todayIso));
    const priorityStyles = priority ? PASTEL_TONE_CLASSES[priorityTone(priority)] : null;

    return (
      <TaskContextMenu key={task.id} task={task} disabled={context.pending.has(task.id)}>
      <ContextMenuTrigger render={<TableRow className="border-b border-border/60 transition-colors hover:bg-primary/5" />}>
        <TableCell className="px-3 py-2">
          <button
            type="button"
            onClick={() => context.open(task.id)}
            className={cn(
              "block w-full truncate text-left text-sm font-medium transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              done ? "text-muted-foreground line-through decoration-muted-foreground/50" : "text-foreground",
            )}
          >
            {task.title}
          </button>
          {context.showProject && (
            <span className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
              <IconFolder className="size-3 shrink-0 opacity-75" aria-hidden="true" />
              <span className="truncate">{task.folder || "Vault root"}</span>
            </span>
          )}
        </TableCell>
        <TableCell className="px-3 py-2">
          <TaskStatusSelect task={task} context={context} />
        </TableCell>
        <TableCell className="px-3 py-2">
          {priority && priorityStyles ? (
            <span
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                priorityStyles.pill,
              )}
            >
              <IconFlag className="size-3 shrink-0 opacity-80" aria-hidden="true" />
              <span className="truncate">{priority}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground" aria-label="No priority">—</span>
          )}
        </TableCell>
        <TableCell className="px-3 py-2 tabular-nums">
          {formattedDate ? (
            <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
              <IconCalendar className="size-3.5 shrink-0" aria-hidden="true" />
              {overdue && <span className="sr-only">Overdue: </span>}
              <span className="truncate">{formattedDate}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground" aria-label="No date">—</span>
          )}
        </TableCell>
        <TableCell className="px-3 py-2">
          <span className="inline-flex max-w-full items-center gap-1.5 truncate rounded-md bg-[var(--task-tray)] px-2 py-0.5 text-xs text-muted-foreground">
            <span className="truncate">
              {context.showProject ? context.projectLabel(task.project_id) : task.folder || "Vault root"}
            </span>
          </span>
        </TableCell>
      </ContextMenuTrigger>
      </TaskContextMenu>
    );
  }

  return (
    <div ref={scrollRef} className={cn("min-h-0 flex-1 overflow-auto pb-4", !context.embedded && "px-4 sm:px-6")} data-testid="tasks-table">
      <p aria-live="polite" className="sr-only">{announcement}</p>
      {!context.showHeaderCounts && total !== undefined && (
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground tabular-nums">
            {total} item{total === 1 ? "" : "s"}
          </p>
        </div>
      )}

      {results.error ? (
        <Button variant="outline" size="sm" onClick={results.retry}>Retry loading tasks</Button>
      ) : results.loading ? (
        <LoadingSkeleton rows={5}>Loading tasks…</LoadingSkeleton>
      ) : results.tasks.length ? (
        context.tableGrouped ? (
          <div className="flex flex-col gap-3.5">
            {groupedSections.map((section) => {
              const isCollapsed = collapsed.has(section.key);
              const tone = PASTEL_TONE_CLASSES[section.col.tone];
              const isDragging = groupDrag?.item.columnIndex === section.index;
              const showBeforeIndicator = Boolean(
                groupDrag &&
                section.reorderable &&
                groupDrag.target?.targetColumnIndex === section.index &&
                groupDrag.target.edge === "before" &&
                groupDrag.item.columnIndex !== section.index &&
                groupDrag.item.columnIndex + 1 !== section.index,
              );
              const showAfterIndicator = Boolean(
                groupDrag &&
                section.reorderable &&
                groupDrag.target?.targetColumnIndex === section.index &&
                groupDrag.target.edge === "after" &&
                groupDrag.item.columnIndex !== section.index &&
                groupDrag.item.columnIndex - 1 !== section.index,
              );

              return (
                <div
                  key={section.key}
                  data-table-group-index={section.reorderable ? section.index : undefined}
                  className="relative"
                >
                  {showBeforeIndicator && (
                    <div
                      aria-hidden="true"
                      data-testid="table-group-drop-indicator"
                      className="mb-2 h-1 rounded-full bg-primary"
                    />
                  )}
                  <section
                    aria-label={`${section.col.label} group`}
                    className={cn(
                      "overflow-hidden rounded-lg border border-border/75 bg-[var(--task-tray)]/60 transition-opacity duration-150 motion-reduce:transition-none",
                      isDragging && "border border-dashed border-primary/55 opacity-40",
                    )}
                  >
                    <header className="flex items-center gap-2 px-3 py-2">
                      {section.reorderable && context.canReorderColumns && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          focusableWhenDisabled
                          disabled={context.reorderingColumns}
                          aria-label={`Reorder ${section.col.label} status group`}
                          aria-keyshortcuts="ArrowUp ArrowDown"
                          title="Drag or use the up and down arrow keys to reorder"
                          onPointerDown={(event) => startGroupDrag(event, {
                            columnIndex: section.index,
                            column: section.col,
                            count: section.totalCount,
                          })}
                          onKeyDown={(event) => handleGroupReorderKey(event, section.col, section.index)}
                          className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing data-disabled:opacity-50"
                        >
                          <IconGripVertical className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroup(section.key)}
                        className="inline-flex items-center gap-2 rounded-md py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        {isCollapsed
                          ? <IconChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                          : <IconChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />}
                        <span className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone.pill)}>
                          <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} />
                          <span>{section.col.label}</span>
                        </span>
                        <span className="text-xs font-medium text-muted-foreground tabular-nums">
                          {results.more && section.totalCount > section.tasks.length
                            ? `${section.tasks.length} / ${section.totalCount}`
                            : section.totalCount}
                        </span>
                      </button>
                      {section.col.createStatus !== undefined && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="ml-auto size-7 text-muted-foreground hover:text-foreground"
                          aria-label={`New task in ${section.col.label}`}
                          onClick={() => context.create(section.col.createStatus)}
                        >
                          <IconPlus className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </header>

                    {!isCollapsed && (
                      section.tasks.length ? (
                        <div className="overflow-hidden border-t border-border/60 bg-[var(--task-surface)]">
                          <Table className="min-w-[52rem] table-fixed [&_tr>*+*]:border-l [&_tr>*+*]:border-border/50">
                            <TableHeader className="[&_tr]:border-b [&_tr]:border-border/45">
                              <TableRow className="bg-muted/25 hover:bg-muted/25">
                                {header("title", "Title", "w-[28%]")}
                                {header("status", "Status", "w-[17%]")}
                                {header("priority", "Priority", "w-[13%]")}
                                {header("date", "Date", "w-[26%]")}
                                {context.showProject
                                  ? <TableHead className="h-9 w-[16%] px-3 text-xs font-medium text-muted-foreground">Task page</TableHead>
                                  : header("folder", "Folder", "w-[16%]")}
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {section.tasks.map((task) => renderTaskRow(task))}
                            </TableBody>
                          </Table>
                        </div>
                      ) : (
                        <p className="px-4 pb-3 text-xs text-muted-foreground">No tasks in {section.col.label}.</p>
                      )
                    )}
                  </section>
                  {showAfterIndicator && (
                    <div
                      aria-hidden="true"
                      data-testid="table-group-drop-indicator"
                      className="mt-2 h-1 rounded-full bg-primary"
                    />
                  )}
                </div>
              );
            })}
            {results.more && (
              <div className="flex justify-start">
                <Button variant="outline" size="sm" onClick={results.loadMore}>Load more</Button>
              </div>
            )}
            <DragOverlay active={Boolean(groupDrag)} overlayRef={groupOverlayRef}>
              {groupDrag && (
                <div
                  style={{ width: Math.min(groupDrag.origin.rect.width || 360, 420) }}
                  className="flex items-center gap-2 rounded-xl border border-primary/45 bg-[var(--task-surface)] px-3 py-2 shadow-xl ring-1 ring-primary/25"
                >
                  <IconGripVertical className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                    PASTEL_TONE_CLASSES[groupDrag.item.column.tone].pill,
                  )}>
                    <span aria-hidden="true" className={cn("size-1.5 rounded-full", PASTEL_TONE_CLASSES[groupDrag.item.column.tone].dot)} />
                    <span>{groupDrag.item.column.label}</span>
                  </span>
                  <span className="ml-auto text-xs font-medium text-muted-foreground tabular-nums">
                    {groupDrag.item.count}
                  </span>
                </div>
              )}
            </DragOverlay>
          </div>
        ) : (
          <>
            <div className="overflow-hidden rounded-lg border border-border/80 bg-[var(--task-surface)]">
              <Table className="min-w-[52rem] table-fixed [&_tr>*+*]:border-l [&_tr>*+*]:border-border/50">
                <TableHeader className="[&_tr]:border-b [&_tr]:border-border/50">
                  <TableRow className="bg-[var(--task-tray)]/75 hover:bg-[var(--task-tray)]/75">
                    {header("title", "Title", "w-[28%]")}
                    {header("status", "Status", "w-[17%]")}
                    {header("priority", "Priority", "w-[13%]")}
                    {header("date", "Date", "w-[26%]")}
                    {context.showProject
                      ? <TableHead className="h-9 w-[16%] px-3 text-xs font-medium text-muted-foreground">Task page</TableHead>
                      : header("folder", "Folder", "w-[16%]")}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.tasks.map((task) => renderTaskRow(task))}
                </TableBody>
              </Table>
            </div>
            {results.more && (
              <Button className="mt-3" variant="outline" size="sm" onClick={results.loadMore}>Load more</Button>
            )}
          </>
        )
      ) : (
        <div className="grid min-h-48 place-items-center rounded-xl bg-[var(--task-tray)] p-6 text-center">
          <div>
            <p className="text-sm font-medium text-foreground">No tasks match these filters</p>
            <p className="mt-1 text-xs text-muted-foreground">{context.showCompleted ? "Create a task or adjust your active filters." : "Create a task, adjust your filters, or show completed tasks."}</p>
          </div>
        </div>
      )}
    </div>
  );
}
