"use client";

import { useRef, useState } from "react";
import type { TaskResult } from "@/features/tasks/tasks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/icons";
import { cn } from "@/lib/utils";
import { dateLabel } from "./TaskTable";
import { TaskStatusSelect } from "./TaskStatusSelect";
import { useTaskResults } from "./useTaskResults";
import type { BoardColumn, WorkspaceContext } from "./TaskWorkspace";

/** Status columns that load cards in pages. Drag a card to move it, or use its status menu. */
export function TaskBoard({ context, columns }: { context: WorkspaceContext; columns: BoardColumn[] }) {
  const summary = useTaskResults(context.params, 1, context.refreshKey, true);
  const counts = summary.counts;
  const count = (column: BoardColumn) => !counts ? undefined
    : column.column === undefined ? counts.other : Object.hasOwn(counts.columns, column.column) ? counts.columns[column.column] : 0;
  const dragged = useRef<TaskResult | null>(null);
  return (
    <div className="flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto p-3 sm:p-6" data-testid="tasks-board">
      {summary.error && <Button variant="outline" size="sm" className="self-start" onClick={summary.retry}>Retry loading counts</Button>}
      {columns.filter(column => column.column !== undefined || counts?.other !== 0).map((column) => (
        <Column key={column.column === undefined ? "other" : `column:${column.column}`} column={column} count={count(column)} context={context}
          dragging={() => Boolean(dragged.current)}
          onDrag={(task) => { dragged.current = task; }}
          onDrop={() => {
            if (dragged.current) context.moveToColumn(dragged.current, column);
            dragged.current = null;
          }} />
      ))}
    </div>
  );
}

function Column({ column, count, context, dragging, onDrag, onDrop }: {
  column: BoardColumn;
  count: number | undefined;
  context: WorkspaceContext;
  dragging: () => boolean;
  onDrag: (task: TaskResult | null) => void;
  onDrop: () => void;
}) {
  const results = useTaskResults({ ...context.params, ...(column.column === undefined ? { other: "1" } : { column: column.column }) }, 20, context.refreshKey);
  const [over, setOver] = useState(false);
  const droppable = column.column !== undefined;
  return (
    <section aria-label={`${column.label} column`}
      className={cn("flex w-72 shrink-0 snap-start flex-col rounded-lg bg-muted/40", over && "ring-2 ring-ring/50")}
      onDragOver={(e) => { if (droppable && dragging()) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop();
      }}>
      <header className="flex items-center gap-2 px-3 py-2">
        <h2 className="text-sm font-semibold">{column.label}</h2>
        {count !== undefined && <span className="text-xs text-muted-foreground" aria-label={`${count} items`}>{count}</span>}
        {column.createStatus !== undefined && (
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={`New task in ${column.label}`} onClick={() => context.create(column.createStatus)}>
            <IconPlus />
          </Button>
        )}
      </header>
      <div className="flex min-h-16 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {results.error ? (
          <Button variant="outline" size="sm" onClick={results.retry}>Retry</Button>
        ) : results.tasks.length ? results.tasks.map((task) => (
          <article key={task.id} draggable={!context.pending.has(task.id)}
            onDragStart={(e) => { onDrag(task); e.dataTransfer.setData("text/plain", task.id); e.dataTransfer.effectAllowed = "move"; }}
            onDragEnd={() => onDrag(null)}
            className={cn("rounded-md border bg-background p-2 shadow-xs", context.pending.has(task.id) && "opacity-60")}>
            <button type="button" onClick={() => context.open(task.id)} className="block w-full text-left text-sm font-medium hover:underline">{task.title}</button>
            <div className="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
              {typeof task.properties.priority === "string" && <Badge variant="outline">{task.properties.priority}</Badge>}
              {dateLabel(task) && <span>{dateLabel(task)}</span>}
              {context.showProject && <span className="truncate">{context.projectLabel(task.project_id)}</span>}
            </div>
            <div className="mt-2"><TaskStatusSelect task={task} context={context} /></div>
          </article>
        )) : !results.loading && <p className="px-1 py-3 text-xs text-muted-foreground">Nothing here.</p>}
        {results.more && <Button variant="outline" size="sm" onClick={results.loadMore}>Load more</Button>}
      </div>
    </section>
  );
}
