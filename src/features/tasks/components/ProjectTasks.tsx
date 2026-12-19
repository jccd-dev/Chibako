"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { IconAdjustmentsHorizontal, IconCalendar, IconExternalLink } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "../projects";
import { ProjectWorkflowDialog } from "./ProjectWorkflowDialog";
import { TaskWorkspace, type WorkspaceFilters } from "./TaskWorkspace";

type Page = { enabled: false } | { enabled: true; project: ProjectChoice };

const EMBEDDED_INITIAL: WorkspaceFilters = {
  folder: "",
  status: [],
  priority: [],
  sort: "title",
  dir: "asc",
  layout: "table",
};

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

  if (failed) {
    return (
      <div role="alert" className="my-4 flex items-center gap-3 border-t border-border/50 pt-3 text-xs text-muted-foreground">
        <span>Could not load project tasks.</span>
        <Button size="sm" variant="outline" onClick={reload}>Retry loading tasks</Button>
      </div>
    );
  }
  if (!page?.enabled) return null;

  return (
    <section
      aria-label="Project tasks"
      className="my-5 flex min-w-0 flex-col border-t border-border/50 pt-4"
    >
      <TaskWorkspace
        base={{ view: "all", project: projectId }}
        projects={[page.project]}
        defs={defs}
        embedded
        initial={EMBEDDED_INITIAL}
        onProjectUpdated={(updated) => setPage({ enabled: true, project: updated })}
        title={(
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">Project tasks</h2>
            <Link
              className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline"
              href={`/app/tasks?project=${projectId}`}
            >
              <IconExternalLink className="size-3.5" aria-hidden="true" />
              Open in Tasks
            </Link>
            <Link
              className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline"
              href={`/app/calendar?project=${projectId}`}
            >
              <IconCalendar className="size-3.5" aria-hidden="true" />
              Open in Calendar
            </Link>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 rounded-lg bg-[var(--task-tray)] px-2.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setEditing(true)}
            >
              <IconAdjustmentsHorizontal className="size-3.5" aria-hidden="true" />
              Workflow
            </Button>
          </div>
        )}
      />
      {editing && (
        <ProjectWorkflowDialog
          project={page.project}
          defs={defs}
          onClose={() => setEditing(false)}
          onSaved={(updated) => {
            setEditing(false);
            setPage({ enabled: true, project: updated });
            reload();
          }}
        />
      )}
    </section>
  );
}
