import type { PropertyDef } from "../../lib/property-types";

export type StatusGroup = "todo" | "doing" | "done";

export const STATUS_GROUP_LABELS: Record<StatusGroup, string> = { todo: "Not started", doing: "In progress", done: "Done" };

export interface TaskStatus {
  name: string;
  group: StatusGroup | null;
}

export interface ProjectConfig {
  statuses: TaskStatus[];
  fields: PropertyDef[];
}

export const TASK_KEYS = ["type", "status", "priority", "date", "end_date", "task_project_id"];

const GROUP_BY_LABEL = new Map(Object.entries(STATUS_GROUP_LABELS).map(([group, label]) => [label.toLowerCase(), group as StatusGroup]));

/** A project's own statuses, or the vault status options when it defines none. */
export function taskStatuses(config: ProjectConfig | null | undefined, defs: PropertyDef[]): TaskStatus[] {
  if (config?.statuses.length) return config.statuses;
  const options = defs.find((def) => def.name === "status" && def.type === "select")?.options ?? [];
  return options.map((name) => ({ name, group: GROUP_BY_LABEL.get(name.toLowerCase()) ?? null }));
}

export function statusGroup(statuses: TaskStatus[], status: unknown): StatusGroup | null {
  return statuses.find((s) => s.name === status)?.group ?? null;
}
