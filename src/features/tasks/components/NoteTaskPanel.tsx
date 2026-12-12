"use client";

import { useEffect, useState } from "react";
import { TASK_KEYS } from "@/features/tasks/workflow";
import { toast } from "sonner";
import type { NoteProperties } from "@/lib/markdown";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { defaultStatus, isTaskProps, TaskFields, type PropsPatch } from "./TaskFields";
import { ProjectTasks } from "./ProjectTasks";

/** On the full note page: task fields for a task, or the project table and "Make task" for any other note. */
export function NoteTaskPanel({ noteId, props, defs, onChange, onKeys }: {
  /** Reports the property keys these controls own, so the generic editor can leave them out. */
  onKeys: (keys: string[]) => void;
  noteId: string;
  props: NoteProperties;
  defs: PropertyDef[];
  onChange: (patch: PropsPatch) => void;
}) {
  const task = isTaskProps(props);
  const [projects, setProjects] = useState<ProjectChoice[]>();

  useEffect(() => {
    if (!task) return;
    const controller = new AbortController();
    fetch("/api/task-projects", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error()))
      .then((data: { projects: ProjectChoice[] }) => setProjects(data.projects))
      .catch(() => { if (!controller.signal.aborted) toast.error("Could not load projects."); });
    return () => controller.abort();
  }, [task]);

  const fields = projects?.find((p) => p.id === props.task_project_id)?.fields.map((f) => f.name).join("\n") ?? "";
  useEffect(() => onKeys(task ? [...TASK_KEYS, ...fields.split("\n").filter(Boolean)] : []), [task, fields, onKeys]);

  if (!task) {
    const makeTask = () => onChange({ type: "task", ...(props.status === undefined && { status: defaultStatus({ projects: [], defs }, "") || null }) });
    return <ProjectTasks projectId={noteId} defs={defs} onMakeTask={makeTask} />;
  }
  return projects ? (
    <section aria-label="Task properties" className="my-3 rounded-lg border p-3">
      <TaskFields props={props} definitions={{ projects, defs }} onChange={onChange} />
    </section>
  ) : null;
}
