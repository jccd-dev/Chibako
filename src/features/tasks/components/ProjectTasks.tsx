"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "../projects";
import { ProjectWorkflowDialog } from "./ProjectWorkflowDialog";
import { TaskWorkspace } from "./TaskWorkspace";

type Page = { enabled: false } | { enabled: true; project: ProjectChoice };

export function ProjectTasks({ projectId, defs = [] }: { projectId: string; defs?: PropertyDef[] }) {
  const [page, setPage] = useState<Page>();
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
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
    window.addEventListener("chibako:organized", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
      window.removeEventListener("chibako:organized", reload);
    };
  }, [projectId, refresh]);

  if (failed) return <Button size="sm" variant="ghost" onClick={reload}>Retry loading tasks</Button>;
  if (!page?.enabled) return null;
  return (
    <section aria-label="Project tasks" className="my-3 flex max-h-[36rem] flex-col">
      <TaskWorkspace
        key={page.project.revision}
        base={{ view: "all", project: projectId }}
        projects={[page.project]}
        defs={defs}
        initial={{ folder: "", status: [], priority: [], sort: "title", dir: "asc", layout: "table" }}
        title={(
          <>
            <h2 className="text-sm font-semibold">Project tasks</h2>
            <Link className="text-xs hover:underline" href={`/app/tasks?project=${projectId}`}>Open in Tasks</Link>
            <Link className="text-xs hover:underline" href={`/app/calendar?project=${projectId}`}>Open in Calendar</Link>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Workflow</Button>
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
