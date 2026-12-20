"use client";

import { useEffect, useState, type ReactNode } from "react";
import { TASK_KEYS } from "@/features/tasks/workflow";
import { toast } from "sonner";
import type { NoteProperties } from "@/lib/markdown";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { MoveTask, TaskFields, type PropsPatch } from "./TaskFields";

export function NoteTaskPanel({ props, defs, onChange, onKeys, children }: {
  /** Renders the note's other properties below the task ones, with `move` beside Add property. */
  children: (move: ReactNode) => ReactNode;
  /** Reports the property keys these controls own, so the generic editor can leave them out. */
  onKeys: (keys: string[]) => void;
  props: NoteProperties;
  defs: PropertyDef[];
  onChange: (patch: PropsPatch) => void;
}) {
  const [projects, setProjects] = useState<ProjectChoice[]>();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/task-projects", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error()))
      .then((data: { projects: ProjectChoice[] }) => setProjects(data.projects))
      .catch(() => { if (!controller.signal.aborted) toast.error("Could not load task pages."); });
    return () => controller.abort();
  }, []);

  const fields = projects?.find((p) => p.id === props.task_project_id)?.fields.map((f) => f.name).join("\n") ?? "";
  useEffect(() => onKeys([...TASK_KEYS, ...fields.split("\n").filter(Boolean)]), [fields, onKeys]);

  return projects ? (
    <section aria-label="Task properties" className="mb-3 border-b border-border/70 pb-2">
      <TaskFields props={props} definitions={{ projects, defs }} onChange={onChange} />
      {children(<MoveTask props={props} definitions={{ projects, defs }} onChange={onChange} />)}
    </section>
  ) : null;
}
