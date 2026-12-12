"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "../projects";
import { ProjectWorkflowDialog } from "./ProjectWorkflowDialog";
import { TaskWorkspace } from "./TaskWorkspace";

type Page = { enabled: false } | { enabled: true; project: ProjectChoice };

/** On a non-task note: "Add task" (which makes the note a project) and "Make task", or the project's tasks once it is a project. */
export function ProjectTasks({ projectId, defs = [], onMakeTask }: { projectId: string; defs?: PropertyDef[]; onMakeTask?: () => void }) {
  const [page, setPage] = useState<Page>();
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const reload = () => setRefresh((n) => n + 1);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/task-projects?project=${projectId}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data: Page = await response.json();
        if (controller.signal.aborted) return;
        setPage(data);
        setFailed(false);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    window.addEventListener("focus", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
    };
  }, [projectId, refresh]);

  async function enable() {
    try {
      const response = await fetch("/api/task-projects", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: projectId }),
      });
      if (!response.ok) throw new Error();
      setCreating(true);
      reload();
    } catch {
      toast.error("Could not add tasks to this note. Check that it still exists and is not a task.");
    }
  }

  if (failed) return <Button size="sm" variant="ghost" onClick={reload}>Retry loading tasks</Button>;
  if (!page) return null;
  if (!page.enabled) {
    return (
      <div className="flex gap-1">
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={enable}>Add task</Button>
        {onMakeTask && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onMakeTask}>Make task</Button>}
      </div>
    );
  }
  return (
    <section aria-label="Project tasks" className="my-3 flex max-h-[36rem] flex-col rounded-lg border">
      <TaskWorkspace
        key={page.project.revision}
        base={{ view: "all", project: projectId }}
        projects={[page.project]}
        defs={defs}
        initial={{ folder: "", status: [], priority: [], sort: "title", dir: "asc", layout: "table" }}
        startCreating={creating}
        title={(
          <>
            <h2 className="text-sm font-semibold">Project tasks</h2>
            <Link className="text-xs hover:underline" href={`/app/tasks?project=${projectId}`}>Open in Tasks</Link>
            <Link className="text-xs hover:underline" href={`/app/calendar?project=${projectId}`}>Open in Calendar</Link>
            <Button size="sm" variant="outline" onClick={() => { setCreating(false); setEditing(true); }}>Workflow</Button>
          </>
        )}
      />
      {editing && (
        <ProjectWorkflowDialog project={page.project} defs={defs} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); reload(); }} />
      )}
    </section>
  );
}
