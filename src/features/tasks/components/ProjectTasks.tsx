"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TaskDrawer } from "@/features/calendar/components/TaskDrawer";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "../projects";
import type { listTasks } from "../tasks";
import { ProjectWorkflowDialog } from "./ProjectWorkflowDialog";

type Page = { enabled: false } | ({ enabled: true; project: ProjectChoice | null } & ReturnType<typeof listTasks>);

export function ProjectTasks({ projectId, defs = [], onMakeTask }: { projectId: string | null; defs?: PropertyDef[]; onMakeTask?: () => void }) {
  const [page, setPage] = useState<Page>();
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [drawer, setDrawer] = useState<{ id: string | null }>();
  const [editing, setEditing] = useState(false);
  const reload = () => setRefresh((n) => n + 1);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/task-projects?project=${projectId ?? "inbox"}&offset=${offset}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data: Page = await response.json();
        if (controller.signal.aborted) return;
        if (data.enabled && !data.tasks.length && offset) setOffset(offset - 50);
        else setPage(data);
        setFailed(false);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    window.addEventListener("focus", reload);
    window.addEventListener("chibako:notes-changed", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
      window.removeEventListener("chibako:notes-changed", reload);
    };
  }, [projectId, offset, refresh]);

  async function enable() {
    try {
      const response = await fetch("/api/task-projects", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: projectId }),
      });
      if (!response.ok) throw new Error();
      reload();
    } catch {
      toast.error("Could not enable this project. Check that the note still exists and is not a task.");
    }
  }

  return (
    <>
      {failed ? <Button size="sm" variant="ghost" onClick={reload}>Retry loading tasks</Button> : page && (
        !page.enabled ? (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={enable}>Use as project</Button>
            {onMakeTask && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onMakeTask}>Make task</Button>}
          </div>
        ) : (
          <section aria-label={projectId ? "Project tasks" : "Inbox"} className="my-3 rounded-lg border">
            <div className="flex items-center gap-3 px-3 py-2">
              <h2 className="mr-auto text-sm font-semibold">{projectId ? "Project tasks" : "Inbox"}</h2>
              <Link className="text-xs hover:underline" href="/app/tasks">All tasks</Link>
              {page.project && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Workflow</Button>}
              <Button size="sm" onClick={() => setDrawer({ id: null })}>New task</Button>
            </div>
            {page.tasks.length ? (
              <Table>
                <TableHeader><TableRow><TableHead>Task</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>
                  {page.tasks.map((task) => (
                    <TableRow key={task.id}>
                      <TableCell>
                        <button className="block max-w-xs truncate text-left font-medium hover:underline" onClick={() => setDrawer({ id: task.id })}>{task.title}</button>
                        <span className="text-xs text-muted-foreground">{task.folder}</span>
                      </TableCell>
                      <TableCell>{task.status || "No status"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : <p className="p-3 text-sm text-muted-foreground">{projectId ? "No tasks in this project yet." : "No unassigned tasks."}</p>}
            {(offset > 0 || page.more) && (
              <div className="flex justify-end gap-2 p-2">
                <Button size="sm" variant="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>Previous</Button>
                <Button size="sm" variant="outline" disabled={!page.more} onClick={() => setOffset(offset + 50)}>Next</Button>
              </div>
            )}
          </section>
        )
      )}
      {editing && page?.enabled && page.project && (
        <ProjectWorkflowDialog project={page.project} defs={defs} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); reload(); }} />
      )}
      {drawer && <TaskDrawer open noteId={drawer.id} projectId={projectId ?? ""} date="" onOpenChange={(open) => { if (!open) setDrawer(undefined); }} />}
    </>
  );
}
