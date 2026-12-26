"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { IconCalendar, IconFlag, IconLayoutKanban, IconGripVertical, IconPlus } from "@tabler/icons-react";
import type { TaskResult } from "@/features/tasks/tasks";
import { PropertyIcon } from "@/components/PropertyIcon";
import { DragOverlay } from "@/components/dnd/DragOverlay";
import { usePointerDrag } from "@/components/dnd/use-pointer-drag";
import { Button } from "@/components/ui/button";
import { ContextMenuTrigger } from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { dateLabel, formatDate } from "./TaskTable";
import { formatLocalIsoDate, isPastDueDate, PASTEL_TONE_CLASSES, priorityTone, statusTone, type PastelTone } from "./task-tones";
import { TaskContextMenu } from "./TaskContextMenu";
import { useTaskResults } from "./useTaskResults";
import type { BoardColumn, WorkspaceContext } from "./TaskWorkspace";

interface DraggedCard {
  task: TaskResult;
  sourceColumn: string | undefined;
  done: boolean;
}

interface BoardDropTarget {
  columnKey: string | undefined;
  droppable: boolean;
}

interface DraggedColumn {
  column: BoardColumn;
  index: number;
  count: number | undefined;
}

type Step = -1 | 1;

function columnAt(x: number, y: number): BoardDropTarget | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.closest("[data-board-no-drop]")) return null;
    const section = el.closest<HTMLElement>("[data-board-column-key]");
    if (!section) continue;
    const rawKey = section.dataset.boardColumnKey;
    return {
      columnKey: rawKey === "__other__" ? undefined : rawKey,
      droppable: section.dataset.boardDroppable === "true",
    };
  }
  return null;
}

function sameBoardTarget(a: BoardDropTarget | null, b: BoardDropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.columnKey === b.columnKey && a.droppable === b.droppable;
}

/** Insertion slot (0 .. reorderable count) for a dragged column, or null once the pointer leaves the board. */
function columnSlotAt(board: HTMLElement | null, x: number, y: number): number | null {
  if (!board) return null;
  const bounds = board.getBoundingClientRect();
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  const sections = Array.from(board.querySelectorAll<HTMLElement>('[data-board-droppable="true"]'));
  const slot = sections.findIndex((section) => {
    const rect = section.getBoundingClientRect();
    return x < rect.left + rect.width / 2;
  });
  return slot === -1 ? sections.length : slot;
}

const textProperty = (task: TaskResult, key: string) => {
  const value = task.properties[key];
  return typeof value === "string" ? value : "";
};

/** Status columns that load cards in pages. Drag cards between columns, or drag a column header to reorder the workflow. */
export function TaskBoard({ context, columns }: { context: WorkspaceContext; columns: BoardColumn[] }) {
  const boardRef = useRef<HTMLDivElement>(null);
  /** Card moved by keyboard; it takes focus back when it mounts in its new column. */
  const focusTaskRef = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [scrolled, setScrolled] = useState(false);
  const todayIso = useMemo(() => formatLocalIsoDate(new Date()), []);

  useEffect(() => {
    setScrolled((boardRef.current?.scrollTop ?? 0) > 0);
  }, [columns, context.refreshKey]);
  const counts = context.counts;
  const reorderableCount = columns.filter((column) => column.column !== undefined).length;

  const activeOptimisticMoves = useMemo(() => {
    const active: Array<{ id: string; fromColumn: string | undefined; toColumn: string }> = [];
    for (const [id, move] of context.optimisticMoves) {
      if (move.settledAtRefresh === null || context.countsLoadedRefresh < move.settledAtRefresh) {
        active.push({ id, fromColumn: move.fromColumn, toColumn: move.toColumn });
      }
    }
    return active;
  }, [context.optimisticMoves, context.countsLoadedRefresh]);

  const count = (column: BoardColumn) => {
    if (!counts) return undefined;
    const base = column.column === undefined
      ? counts.other
      : Object.hasOwn(counts.columns, column.column)
        ? counts.columns[column.column]
        : 0;
    let delta = 0;
    for (const move of activeOptimisticMoves) {
      if (move.fromColumn === column.column) delta -= 1;
      if (move.toColumn === column.column) delta += 1;
    }
    return Math.max(0, base + delta);
  };

  const { drag, start, overlayRef, isDragClick } = usePointerDrag<DraggedCard, BoardDropTarget>({
    resolveTarget: (point) => columnAt(point.x, point.y),
    targetsEqual: sameBoardTarget,
    scrollContainers: () => [boardRef.current],
    cursor: (state) => {
      if (state.target && !state.target.droppable) return "not-allowed";
      return "grabbing";
    },
    onDrop: (state) => {
      const target = state.target;
      if (!target || !target.droppable || target.columnKey === undefined) return;
      if (target.columnKey === state.item.sourceColumn) return;
      const column = columns.find((col) => col.column === target.columnKey);
      if (column) context.moveToColumn(state.item.task, column);
    },
  });

  const { drag: columnDrag, start: startColumnDrag, overlayRef: columnOverlayRef } = usePointerDrag<DraggedColumn, number>({
    resolveTarget: (point) => columnSlotAt(boardRef.current, point.x, point.y),
    scrollContainers: () => [boardRef.current],
    onDrop: ({ item, target }) => {
      if (target === null) return;
      reorderColumn(item.column, item.index, target > item.index ? target - 1 : target);
    },
  });

  function reorderColumn(column: BoardColumn, from: number, to: number) {
    if (from === to || to < 0 || to >= reorderableCount) return;
    context.reorderColumns(from, to);
    setAnnouncement(`${column.label} column, position ${to + 1} of ${reorderableCount}.`);
  }

  function moveByKeyboard(task: TaskResult, columnIndex: number, step: Step) {
    if (context.pending.has(task.id)) return;
    const target = columns[columnIndex + step];
    if (target?.column === undefined) {
      setAnnouncement(`No column to the ${step < 0 ? "left" : "right"} accepts “${task.title}”.`);
      return;
    }
    focusTaskRef.current = task.id;
    setAnnouncement(`Moving “${task.title}” to ${target.label}.`);
    context.moveToColumn(task, target);
  }

  const dropColumn = drag?.target?.droppable && drag.target.columnKey !== drag.item.sourceColumn
    ? columns.find((column) => column.column === drag.target?.columnKey)
    : undefined;
  // The two slots beside the dragged column would leave it in place, so they show no insertion bar.
  const insertSlot = columnDrag && columnDrag.target !== null
    && columnDrag.target !== columnDrag.item.index && columnDrag.target !== columnDrag.item.index + 1
    ? columnDrag.target
    : null;

  return (
    <>
      <p aria-live="polite" className="sr-only">{announcement}</p>
      <div
        ref={boardRef}
        onScroll={(event) => {
          const next = event.currentTarget.scrollTop > 0;
          if (next !== scrolled) setScrolled(next);
        }}
        className={cn(
          "@container min-h-0 scroll-pt-14 overflow-auto overscroll-x-contain pb-3",
          context.embedded ? "-mx-2.5 flex-1 scroll-px-2.5 px-2.5" : "scroll-px-4 px-4 sm:scroll-px-6 sm:px-6",
          !drag && !columnDrag && "snap-x",
        )}
        data-testid="tasks-board"
      >
        {/* Every column stretches to the longest column so sticky headers stay aligned and short drop lanes reach all the way down. */}
        <div className="flex w-fit min-w-full items-stretch gap-4">
          {context.countsError && (
            <Button variant="outline" size="sm" className="mt-1 self-start" onClick={context.retryCounts}>
              Retry loading counts
            </Button>
          )}
          {columns.map((column, index) => {
            if (column.column === undefined && !counts?.other && !context.countsError) return null;
            const columnCount = count(column);
            return (
              <Column
                key={column.column === undefined ? "other" : `column:${column.column}`}
                column={column}
                count={columnCount}
                context={context}
                todayIso={todayIso}
                scrolled={scrolled}
                draggedTaskId={drag?.item.task.id ?? null}
                isDropTarget={dropColumn === column}
                isInvalidHover={Boolean(drag?.target && !drag.target.droppable && column.column === undefined)}
                isColumnDragging={columnDrag?.item.column.column !== undefined && columnDrag.item.column.column === column.column}
                insertEdge={
                  column.column === undefined ? null
                    : insertSlot === index ? "before"
                      : insertSlot === reorderableCount && index === reorderableCount - 1 ? "after"
                        : null
                }
                focusTaskRef={focusTaskRef}
                onStartDrag={(event, task, done) => start(event, { task, sourceColumn: column.column, done })}
                onStartColumnDrag={(event) => startColumnDrag(event, { column, index, count: columnCount }, { ignoreSelector: "[data-no-drag]" })}
                onShiftColumn={(step) => reorderColumn(column, index, index + step)}
                onShiftTask={(task, step) => moveByKeyboard(task, index, step)}
                isDragClick={isDragClick}
              />
            );
          })}
        </div>
      </div>

      <DragOverlay active={Boolean(drag)} overlayRef={overlayRef}>
        {drag && (
          <div
            style={{ width: drag.origin.rect.width || 274 }}
            className="rotate-[0.75deg] rounded-xl border border-primary/45 bg-[var(--task-surface)] p-3 shadow-xl ring-1 ring-primary/25 motion-reduce:rotate-0"
          >
            <CardContent task={drag.item.task} context={context} done={drag.item.done} todayIso={todayIso}>
              <CardTitle task={drag.item.task} done={drag.item.done} />
            </CardContent>
          </div>
        )}
      </DragOverlay>

      <DragOverlay active={Boolean(columnDrag)} overlayRef={columnOverlayRef}>
        {columnDrag && (
          <div
            style={{ width: columnDrag.origin.rect.width || 296 }}
            className="flex items-center gap-1.5 rounded-xl border border-primary/45 bg-[var(--task-surface)] py-2 pr-3 pl-1.5 shadow-xl ring-1 ring-primary/25"
          >
            <span className="grid size-6 shrink-0 place-items-center text-muted-foreground">
              <IconGripVertical className="size-3.5" aria-hidden="true" />
            </span>
            <TonePill tone={columnDrag.item.column.tone}>{columnDrag.item.column.label}</TonePill>
            <span className="px-1 text-xs font-medium text-muted-foreground tabular-nums">{columnDrag.item.count}</span>
          </div>
        )}
      </DragOverlay>
    </>
  );
}

function TonePill({ tone, children }: { tone: PastelTone; children: ReactNode }) {
  return (
    <span className={cn(
      "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
      PASTEL_TONE_CLASSES[tone].pill,
    )}>
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", PASTEL_TONE_CLASSES[tone].dot)} />
      <span className="truncate">{children}</span>
    </span>
  );
}

function PriorityTag({ priority }: { priority: string }) {
  const tone = PASTEL_TONE_CLASSES[priorityTone(priority)];
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        tone.pill,
      )}
    >
      <IconFlag className="size-3 shrink-0 opacity-80" aria-hidden="true" />
      <span className="truncate">{priority}</span>
    </span>
  );
}

function Column({
  column,
  count,
  context,
  todayIso,
  scrolled,
  draggedTaskId,
  isDropTarget,
  isInvalidHover,
  isColumnDragging,
  insertEdge,
  focusTaskRef,
  onStartDrag,
  onStartColumnDrag,
  onShiftColumn,
  onShiftTask,
  isDragClick,
}: {
  column: BoardColumn;
  count: number | undefined;
  context: WorkspaceContext;
  todayIso: string;
  scrolled: boolean;
  draggedTaskId: string | null;
  isDropTarget: boolean;
  isInvalidHover: boolean;
  isColumnDragging: boolean;
  insertEdge: "before" | "after" | null;
  focusTaskRef: RefObject<string | null>;
  onStartDrag: (event: ReactPointerEvent, task: TaskResult, done: boolean) => void;
  onStartColumnDrag: (event: ReactPointerEvent) => void;
  onShiftColumn: (step: Step) => void;
  onShiftTask: (task: TaskResult, step: Step) => void;
  isDragClick: () => boolean;
}) {
  const results = useTaskResults(
    { ...context.params, ...(column.column === undefined ? { other: "1" } : { column: column.column }) },
    20,
    context.refreshKey,
  );
  const droppable = column.column !== undefined;
  const reorderable = droppable && context.canReorderColumns;

  const displayedTasks = useMemo(() => {
    const incoming: TaskResult[] = [];
    const outgoing = new Set<string>();
    for (const [id, move] of context.optimisticMoves) {
      if (move.settledAtRefresh !== null && results.loadedRefresh >= move.settledAtRefresh) continue;
      if (move.fromColumn === column.column && move.toColumn !== column.column) outgoing.add(id);
      if (move.toColumn === column.column && move.fromColumn !== column.column) incoming.push(move.task);
    }
    const base = outgoing.size ? results.tasks.filter((task) => !outgoing.has(task.id)) : results.tasks;
    if (!incoming.length) return base;
    const existingIds = new Set(base.map((task) => task.id));
    const prepended = incoming.filter((task) => !existingIds.has(task.id));
    return prepended.length ? [...prepended, ...base] : base;
  }, [results.tasks, results.loadedRefresh, context.optimisticMoves, column.column]);

  return (
    <section
      aria-label={`${column.label} column`}
      data-board-column-key={column.column ?? "__other__"}
      data-board-column-label={column.label}
      data-board-droppable={droppable ? "true" : "false"}
      data-drop-target={isDropTarget ? "true" : undefined}
      data-dragging={isColumnDragging ? "true" : undefined}
      className={cn(
        "relative flex w-[min(18.5rem,88cqw)] shrink-0 snap-start flex-col transition-opacity duration-150 motion-reduce:transition-none",
        isInvalidHover && "opacity-75",
        isColumnDragging && "rounded-lg opacity-40 ring-1 ring-primary/45",
      )}
    >
      {isDropTarget && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -inset-x-1.5 top-0 -bottom-1.5 z-0 rounded-xl transition-opacity duration-150 motion-reduce:transition-none",
            PASTEL_TONE_CLASSES[column.tone].columnTint,
          )}
        />
      )}
      {isDropTarget && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute -inset-x-1.5 top-0 -bottom-1.5 z-20 rounded-xl ring-1 ring-inset transition-opacity duration-150 motion-reduce:transition-none",
            PASTEL_TONE_CLASSES[column.tone].columnRing,
          )}
        />
      )}
      {insertEdge && (
        <div
          aria-hidden="true"
          data-testid="board-column-drop-indicator"
          className={cn(
            "pointer-events-none absolute inset-y-0 z-20 w-1 rounded-full bg-primary",
            insertEdge === "before" ? "-left-[9px]" : "-right-[9px]",
          )}
        />
      )}
      <div
        data-board-column-header-mask="true"
        className={cn(
          "sticky top-0 z-10 -mx-1.5 px-1.5 pt-1.5 pb-2",
          isDropTarget
            ? cn("rounded-t-xl", PASTEL_TONE_CLASSES[column.tone].columnTint)
            : "bg-background",
          scrolled && !isDropTarget && "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-linear-to-b after:from-background/90 after:to-transparent",
        )}
      >
        <header
          onPointerDown={reorderable && !context.reorderingColumns ? onStartColumnDrag : undefined}
          className={cn(
            "flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--task-tray)] py-1 pr-2",
            reorderable ? "cursor-grab pl-1.5 select-none [-webkit-touch-callout:none]" : "pl-3",
          )}
        >
          {reorderable && (
            <Button
              variant="ghost"
              size="icon-xs"
              // Stays focusable while an order saves, so repeated arrow presses keep their place.
              focusableWhenDisabled
              disabled={context.reorderingColumns}
              aria-label={`Reorder ${column.label} column`}
              aria-keyshortcuts="ArrowLeft ArrowRight"
              title="Drag or use the left and right arrow keys to reorder"
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                onShiftColumn(event.key === "ArrowLeft" ? -1 : 1);
              }}
              className="cursor-grab touch-none text-muted-foreground data-disabled:opacity-50"
            >
              <IconGripVertical className="size-3.5" aria-hidden="true" />
            </Button>
          )}
          <h2 className="flex min-w-0" title={column.label}>
            <TonePill tone={column.tone}>{column.label}</TonePill>
          </h2>
          {count !== undefined && (
            <span className="px-1 text-xs font-medium text-muted-foreground tabular-nums" aria-label={`${count} items`}>{count}</span>
          )}
          {column.createStatus !== undefined && (
            <Button
              variant="ghost"
              size="icon-sm"
              data-no-drag="true"
              className="ml-auto size-7 text-muted-foreground hover:text-foreground"
              aria-label={`New task in ${column.label}`}
              onClick={() => context.create(column.createStatus)}
            >
              <IconPlus aria-hidden="true" />
            </Button>
          )}
        </header>
      </div>
      <div className="relative z-1 flex min-h-16 flex-col gap-2">
        {results.error ? (
          <Button variant="outline" size="sm" onClick={results.retry}>Retry</Button>
        ) : results.loading ? (
          <div className="flex flex-col gap-2.5" aria-hidden="true">
            <div className="h-28 animate-pulse rounded-xl bg-[var(--task-surface)]/70" />
            <div className="h-28 animate-pulse rounded-xl bg-[var(--task-surface)]/50" />
          </div>
        ) : displayedTasks.length ? displayedTasks.map((task) => (
          <Card
            key={task.id}
            task={task}
            context={context}
            todayIso={todayIso}
            // The column's group is right at once after a move; the task's own group follows with the next load.
            done={(column.group ?? task.status_group) === "done"}
            isDragging={draggedTaskId === task.id}
            focusTaskRef={focusTaskRef}
            onStartDrag={onStartDrag}
            onShift={(step) => onShiftTask(task, step)}
            isDragClick={isDragClick}
          />
        )) : (
          <div className={cn("rounded-lg border border-dashed border-border px-2 py-5 text-center text-xs text-muted-foreground", isDropTarget && "invisible")}>
            <p className="font-medium">{!context.showCompleted && column.group === "done" ? "Completed tasks are hidden." : "Nothing here."}</p>
            <p className="mt-0.5">{!context.showCompleted && column.group === "done" ? "Drag a task here to complete." : droppable ? "Drag a task here." : "Tasks with an unlisted status show here."}</p>
          </div>
        )}
        {results.more && <Button variant="outline" size="sm" className="shrink-0" onClick={results.loadMore}>Load more</Button>}
      </div>
      {column.createStatus !== undefined && (
        <div data-board-no-drop="true" className="relative z-1 pt-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Add task to ${column.label}`}
            className="h-9 w-full shrink-0 rounded-lg border-dashed bg-transparent shadow-none text-xs text-muted-foreground hover:text-foreground"
            onClick={() => context.create(column.createStatus)}
          >
            <IconPlus data-icon="inline-start" aria-hidden="true" />
            Add task
          </Button>
        </div>
      )}
      {draggedTaskId && droppable && (
        <div
          aria-hidden="true"
          data-board-column-key={column.column}
          data-board-droppable="true"
          className="relative z-1 flex-1 bg-transparent"
        />
      )}
    </section>
  );
}

function Card({ task, context, todayIso, done, isDragging, focusTaskRef, onStartDrag, onShift, isDragClick }: {
  task: TaskResult;
  context: WorkspaceContext;
  todayIso: string;
  done: boolean;
  isDragging: boolean;
  focusTaskRef: RefObject<string | null>;
  onStartDrag: (event: ReactPointerEvent, task: TaskResult, done: boolean) => void;
  onShift: (step: Step) => void;
  isDragClick: () => boolean;
}) {
  const titleRef = useRef<HTMLButtonElement>(null);
  const isPending = context.pending.has(task.id);

  // A keyboard move unmounts the focused card. Focus follows it, then clears the ref so later remounts never steal focus.
  useEffect(() => {
    if (focusTaskRef.current === task.id && document.activeElement === document.body) {
      titleRef.current?.focus();
      focusTaskRef.current = null;
    }
  }, [focusTaskRef, task.id]);

  function onTitleKeyDown(event: ReactKeyboardEvent) {
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault(); // Alt+Arrow is browser history on Windows and Linux.
    onShift(event.key === "ArrowLeft" ? -1 : 1);
  }

  return (
    <TaskContextMenu task={task} disabled={isPending}>
    <ContextMenuTrigger
      render={<article />}
      data-dragging={isDragging ? "true" : undefined}
      inert={isDragging || undefined}
      // Ctrl+click is a right-click on a Mac, so it opens the menu instead of starting a drag.
      onPointerDown={!isPending ? (event) => { if (!event.ctrlKey) onStartDrag(event, task, done); } : undefined}
      // Touch long-press drags the card; its menu action is in the drawer.
      onTouchStart={(event) => event.preventBaseUIHandler()}
      onContextMenu={(event) => { if ((event.nativeEvent as PointerEvent).pointerType === "touch") event.preventBaseUIHandler(); }}
      onClick={() => { if (!isDragClick()) context.open(task.id); }}
      className={cn(
        "shrink-0 rounded-lg border border-border/80 bg-[var(--task-surface)] p-3 select-none [-webkit-touch-callout:none] transition-[opacity,border-color,background-color] duration-100 motion-reduce:transition-none",
        isPending ? "opacity-65" : "cursor-grab touch-manipulation hover:border-primary/50",
        isDragging && "border-dashed border-primary/55 bg-muted/50 opacity-35",
      )}
    >
      <CardContent task={task} context={context} done={done} todayIso={todayIso}>
        {/* Activating the button bubbles to the card, which opens the task once. */}
        <button
          ref={titleRef}
          type="button"
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
          title={task.title}
          onKeyDown={onTitleKeyDown}
          className="block w-full rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <CardTitle task={task} done={done} />
        </button>
      </CardContent>
    </ContextMenuTrigger>
    </TaskContextMenu>
  );
}

function CardTitle({ task, done }: { task: TaskResult; done: boolean }) {
  return (
    <span className={cn(
      "line-clamp-2 text-sm leading-5 font-semibold wrap-anywhere",
      done ? "text-muted-foreground line-through decoration-muted-foreground/50" : "text-foreground",
    )}>
      {task.title}
    </span>
  );
}

function propertyLabel(task: TaskResult, name: string) {
  const value = task.properties[name];
  if (typeof value === "number") return String(value);
  return typeof value === "boolean" ? (value ? "Yes" : "No") : formatDate(textProperty(task, name));
}

/** Reserve the same title and metadata space for every card, including the drag preview. */
function CardContent({ task, context, done, todayIso, children }: {
  task: TaskResult;
  context: WorkspaceContext;
  done: boolean;
  todayIso: string;
  children: ReactNode;
}) {
  const fields = context.cardFields;
  const status = fields.includes("status") && textProperty(task, "status");
  const tone = status && (context.columns.find((column) => column.label === status)?.tone ?? statusTone(status, task.status_group));
  const priority = fields.includes("priority") && textProperty(task, "priority");
  const date = fields.includes("date") && dateLabel(task);
  const project = fields.includes("project") && context.showProject && context.projectLabel(task.project_id);
  const overdue = !done && isPastDueDate(textProperty(task, "date"), textProperty(task, "end_date"), todayIso);

  return (
    <div className="min-w-0">
      {project && (
        <div className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <IconLayoutKanban size={13} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{project}</span>
        </div>
      )}
      <div className="h-10">{children}</div>
      {(fields.includes("priority") || fields.includes("status")) && (
        <div className="mt-2 flex h-5 items-center gap-1.5">
          {priority && <PriorityTag priority={priority} />}
          {tone && <TonePill tone={tone}>{status}</TonePill>}
        </div>
      )}
      {context.cardProperties.map(({ name, type }) => {
        const value = propertyLabel(task, name);
        return (
          <div key={name} title={value && `${name}: ${value}`} className="mt-1.5 flex h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-3.5">
            {value && <>
              <PropertyIcon label={name} type={type} />
              <span className="max-w-2/5 shrink-0 truncate">{name}</span>
              <span className="truncate text-foreground">{value}</span>
            </>}
          </div>
        );
      })}
      {fields.includes("date") && (
        <div className={cn(
          "-mx-3 mt-3 -mb-3 flex h-9 items-center justify-end px-3 text-xs text-muted-foreground",
          date && "border-t border-border/60",
        )}>
          {date && (
            <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap tabular-nums">
              <IconCalendar size={14} className="shrink-0" aria-hidden="true" />
              {overdue && <span className="sr-only">Overdue: </span>}
              <span className="truncate">{date}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
