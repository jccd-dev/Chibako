import type { PropertyDef } from "../../lib/property-types";

export type StatusGroup = "todo" | "doing" | "done";

export const STATUS_GROUP_LABELS: Record<StatusGroup, string> = { todo: "Not started", doing: "In progress", done: "Done" };

export const DEFAULT_TASK_STATUSES: TaskStatus[] = [
  { name: "Not started", group: "todo" },
  { name: "In progress", group: "doing" },
  { name: "Done", group: "done" },
];

export interface TaskStatus {
  name: string;
  group: StatusGroup | null;
}

export interface ProjectConfig {
  statuses: TaskStatus[];
  fields: PropertyDef[];
}

/** What the app calls tasks without a project. A project is a "task page" in the UI. */
export const NO_TASK_PAGE = "No task page";

export const ROOT_TASK_FOLDER = "Tasks";

export function managedTaskFolder(project: { folder?: string | null } | null | undefined): string {
  const folder = project?.folder?.trim().replace(/^\/+|\/+$/g, "");
  return folder ? `${folder}/${ROOT_TASK_FOLDER}` : ROOT_TASK_FOLDER;
}

export function projectFolderForManagedTaskFolder(folder: string): string | null {
  const normalized = folder.trim().replace(/^\/+|\/+$/g, "");
  const suffix = `/${ROOT_TASK_FOLDER}`;
  if (!normalized.endsWith(suffix)) return null;
  return normalized.slice(0, -suffix.length) || null;
}

/** Where a status applies, to end a sentence. */
export function statusScope(pageTitle: string | undefined): string {
  return pageTitle ? `in ${pageTitle}` : "for tasks with no task page";
}

export function projectLabels(projects: Array<{ id: string; title: string; folder: string }>): Map<string, string> {
  const counts = new Map<string, number>([[NO_TASK_PAGE.toLowerCase(), 1]]);
  for (const p of projects) counts.set(p.title.toLowerCase(), (counts.get(p.title.toLowerCase()) ?? 0) + 1);
  return new Map(projects.map((p) => [p.id, counts.get(p.title.toLowerCase())! > 1 && p.folder ? `${p.folder}/${p.title}` : p.title]));
}

export const TASK_KEYS = ["type", "status", "priority", "date", "end_date", "task_project_id"];

const GROUP_BY_LABEL = new Map(Object.entries(STATUS_GROUP_LABELS).map(([group, label]) => [label.toLowerCase(), group as StatusGroup]));

export function defaultStatusGroup(status: unknown): StatusGroup | null {
  return typeof status === "string" ? GROUP_BY_LABEL.get(status.toLowerCase()) ?? null : null;
}

/** A project's own statuses, or the vault status options when it defines none. */
export function taskStatuses(config: ProjectConfig | null | undefined, defs: PropertyDef[]): TaskStatus[] {
  if (config?.statuses.length) return config.statuses;
  const options = defs.find((def) => def.name === "status" && def.type === "select")?.options ?? [];
  return options.map((name) => ({ name, group: defaultStatusGroup(name) }));
}

export function statusGroup(statuses: TaskStatus[], status: unknown): StatusGroup | null {
  return statuses.find((s) => s.name === status)?.group ?? null;
}


export function taskConversionStatus(status: unknown, project: ProjectConfig | null | undefined, defs: PropertyDef[]) {
  const options = taskStatuses(project, defs).map((s) => s.name);
  const valid = typeof status === "string" && options.includes(status);
  return { options, initial: valid ? status : options[0] ?? "", needsChoice: status !== undefined && !valid && options.length > 0 };
}

export function statusFilterOptions(project: ProjectConfig | undefined, defs: PropertyDef[], includeGroups: boolean) {
  const names = taskStatuses(project, defs).map(status=>status.name);
  if (!project && includeGroups) {
    for (const group of Object.values(STATUS_GROUP_LABELS)) {
      if (!names.some(name=>name.toLowerCase()===group.toLowerCase())) names.push(group);
    }
  }
  return names;
}
