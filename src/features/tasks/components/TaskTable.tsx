"use client";

import type { TaskQuery, TaskResult } from "@/features/tasks/tasks";
import { isNoteDate, noteDateToDate } from "@/features/calendar/note-dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { TaskStatusSelect } from "./TaskStatusSelect";
import { useTaskResults } from "./useTaskResults";
import type { WorkspaceContext } from "./TaskWorkspace";

type Sort = NonNullable<TaskQuery["sort"]>;

const text = (task: TaskResult, key: string) => {
  const value = task.properties[key];
  return Array.isArray(value) ? value.join(", ") : String(value ?? "");
};

function formatDate(value: string) {
  return isNoteDate(value) ? noteDateToDate(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : value;
}

export function dateLabel(task: TaskResult) {
  const date = text(task, "date");
  const end = text(task, "end_date");
  if (!date) return "";
  return end && end > date ? `${formatDate(date)} – ${formatDate(end)}` : formatDate(date);
}

export function TaskTable({ context, sort, dir, onSort }: {
  context: WorkspaceContext;
  sort: Sort;
  dir: "asc" | "desc";
  onSort: (sort: Sort, dir: "asc" | "desc") => void;
}) {
  const results = useTaskResults(context.params, 50, context.refreshKey, true);
  const counts = results.counts;
  const total = counts && Object.values(counts.columns).reduce((sum, n) => sum + n, counts.other);

  function header(key: Sort, label: string, className?: string) {
    const active = sort === key;
    return (
      <TableHead className={className} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
        <button type="button" className="inline-flex items-center gap-1 font-medium hover:underline"
          onClick={() => onSort(key, active && dir === "asc" ? "desc" : "asc")}>
          {label}{active && <span aria-hidden>{dir === "asc" ? "↑" : "↓"}</span>}
        </button>
      </TableHead>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-6" data-testid="tasks-table">
      {total !== undefined && <p className="mb-2 px-2 text-xs text-muted-foreground">{total} item{total === 1 ? "" : "s"}</p>}
      {results.error ? (
        <Button variant="outline" size="sm" onClick={results.retry}>Retry loading tasks</Button>
      ) : results.loading ? (
        <LoadingSkeleton rows={5}>Loading tasks…</LoadingSkeleton>
      ) : results.tasks.length ? (
        <>
          <Table className="min-w-[44rem] table-fixed">
            <TableHeader>
              <TableRow>
                {header("title", "Title", "w-[34%]")}
                {header("status", "Status", "w-[18%]")}
                {header("priority", "Priority", "w-[10%]")}
                {header("date", "Date", "w-[16%]")}
                {context.showProject ? <TableHead className="w-[22%]">Project</TableHead> : header("folder", "Folder", "w-[22%]")}
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.tasks.map((task) => {
                const done = task.status_group === "done";
                return (
                  <TableRow key={task.id} className={cn(done && "opacity-60")}>
                    <TableCell>
                      <button type="button" onClick={() => context.open(task.id)}
                        className={cn("block w-full truncate text-left text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50", done && "line-through")}>
                        {task.title}
                      </button>
                      {context.showProject && <span className="block truncate text-xs text-muted-foreground">{task.folder || "Vault root"}</span>}
                    </TableCell>
                    <TableCell><TaskStatusSelect task={task} context={context} /></TableCell>
                    <TableCell>{text(task, "priority") && <Badge variant="outline">{text(task, "priority")}</Badge>}</TableCell>
                    <TableCell className="truncate text-muted-foreground">{dateLabel(task) || "—"}</TableCell>
                    <TableCell className="truncate text-muted-foreground">
                      {context.showProject ? context.projectLabel(task.project_id) : task.folder || "Vault root"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {results.more && <Button className="mt-3" variant="outline" size="sm" onClick={results.loadMore}>Load more</Button>}
        </>
      ) : (
        <div className="grid min-h-40 place-items-center text-center">
          <div>
            <p className="text-sm font-medium">No Notes match these filters</p>
            <p className="mt-1 text-xs text-muted-foreground">Create a task or change the filters.</p>
          </div>
        </div>
      )}
    </div>
  );
}
