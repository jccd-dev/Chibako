import { getDb } from "../../lib/db";
import { applyFrontmatter, parseFrontmatter, type NoteProperties } from "../../lib/markdown";
import { NoteInputError } from "../../lib/note-errors";
import { isNoteDate } from "../calendar/note-dates";
import { getPropertyDefs } from "../../lib/properties";
import type { ProjectConfigInput } from "./project-config";
import { DEFAULT_TASK_STATUSES, managedTaskFolder, NO_TASK_PAGE, projectFolderForManagedTaskFolder, ROOT_TASK_FOLDER, taskStatuses, type ProjectConfig } from "./workflow";

export interface ProjectChoice extends ProjectConfig {
  id: string;
  title: string;
  folder: string;
  revision: number;
}

interface ProjectRow { id: string; title: string; folder: string; revision: number; config: string }

const PROJECT_SELECT = `SELECT n.id, n.title, n.folder, p.revision, p.config FROM task_projects p
  JOIN notes n ON n.id = p.note_id WHERE n.deleted_at IS NULL`;

function toChoice({ config, ...row }: ProjectRow): ProjectChoice {
  const parsed = JSON.parse(config) as Partial<ProjectConfig>;
  return { ...row, statuses: parsed.statuses ?? [], fields: parsed.fields ?? [] };
}

export function listProjects(): ProjectChoice[] {
  return (getDb().prepare(`${PROJECT_SELECT} ORDER BY n.folder, n.title, n.id`).all() as ProjectRow[]).map(toChoice);
}

export function projectPage(limit = 50, offset = 0) {
  const rows = getDb().prepare(`SELECT n.id, n.title, n.folder FROM task_projects p
    JOIN notes n ON n.id = p.note_id WHERE n.deleted_at IS NULL
    ORDER BY n.folder, n.title, n.id LIMIT ? OFFSET ?`).all(limit + 1, offset);
  return { projects: rows.slice(0, limit), more: rows.length > limit };
}

export function getProject(id: string): ProjectChoice | null {
  const row = getDb().prepare(`${PROJECT_SELECT} AND p.note_id = ?`).get(id) as ProjectRow | undefined;
  return row ? toChoice(row) : null;
}

function projectsInFolder(folder: string): ProjectChoice[] {
  return (getDb().prepare(`${PROJECT_SELECT} AND n.folder = ? ORDER BY n.title, n.id`).all(folder) as ProjectRow[]).map(toChoice);
}

export function projectInFolder(folder: string): ProjectChoice | null {
  return projectsInFolder(folder)[0] ?? null;
}

function projectFolderById(id: string): string | null {
  const row = getDb().prepare(`SELECT n.folder FROM task_projects p JOIN notes n ON n.id = p.note_id WHERE p.note_id = ?`).get(id) as { folder: string } | undefined;
  return row ? row.folder : null;
}

export function relocatedTaskFolder(currentFolder: string, previousProjectId: string | null, nextProjectId: string | null): string | null {
  if (previousProjectId === nextProjectId) return null;
  const prevFolder = previousProjectId ? projectFolderById(previousProjectId) : null;
  const inManagedOrigin = currentFolder === ROOT_TASK_FOLDER
    || (prevFolder !== null && currentFolder === managedTaskFolder({ folder: prevFolder }));
  if (!inManagedOrigin) return null;
  return managedTaskFolder(nextProjectId ? getProject(nextProjectId) : null);
}

export type TaskFolderTarget = { matched: false } | { matched: true; projectId: string | null };

export function taskFolderAssignment(folder: string): TaskFolderTarget {
  if (folder === ROOT_TASK_FOLDER) return { matched: true, projectId: null };
  const parent = projectFolderForManagedTaskFolder(folder);
  if (!parent) return { matched: false };
  const matches = projectsInFolder(parent);
  if (matches.length > 1) {
    throw new NoteInputError("Multiple task pages exist in this folder. Move or remove extra task pages before moving tasks here.", 409);
  }
  return matches[0] ? { matched: true, projectId: matches[0].id } : { matched: false };
}

export function applyTaskFolderAssignment(
  content: string,
  props: NoteProperties,
  targetFolder: string,
): { content: string; props: NoteProperties } | null {
  if (String(props.type).toLowerCase() !== "task") return null;
  const target = taskFolderAssignment(targetFolder);
  if (!target.matched) return null;
  const currentProjectId = typeof props.task_project_id === "string" ? props.task_project_id : null;
  if (currentProjectId === target.projectId) return null;
  const nextContent = applyFrontmatter(content, { task_project_id: target.projectId });
  return { content: nextContent, props: parseFrontmatter(nextContent).props };
}

export function isProject(id: string): boolean {
  return Boolean(getDb().prepare(`SELECT 1 FROM task_projects p JOIN notes n ON n.id = p.note_id
    WHERE p.note_id = ? AND n.deleted_at IS NULL`).get(id));
}

export function enableProject(id: string): void {
  const result = getDb().prepare(`INSERT INTO task_projects(note_id, config)
    SELECT id, ? FROM notes WHERE id = ? AND deleted_at IS NULL AND lower(coalesce(json_extract(properties, '$.type'), '')) <> 'task'
    ON CONFLICT(note_id) DO NOTHING`).run(JSON.stringify({ statuses: DEFAULT_TASK_STATUSES, fields: [] }), id);
  if (!result.changes && !isProject(id)) throw new NoteInputError("Choose an existing non-task note.");
}

/** Replace a project's statuses and fields. Tasks keep their values; removed statuses stay visible until changed. */
export function configureProject(id: string, config: ProjectConfigInput, revision: number): ProjectChoice {
  const result = getDb().prepare(`UPDATE task_projects SET config = ?, revision = revision + 1
    WHERE note_id = ? AND revision = ? AND note_id IN (SELECT id FROM notes WHERE deleted_at IS NULL)`).run(JSON.stringify(config), id, revision);
  if (!result.changes) {
    throw isProject(id)
      ? new NoteInputError("This task page's workflow changed elsewhere. Reload it before saving.", 409)
      : new NoteInputError("Task page not found.", 404);
  }
  return getProject(id)!;
}

export function validateTaskProperties(id: string, next: NoteProperties, previous?: NoteProperties): void {
  const project = next.task_project_id;
  const task = String(next.type).toLowerCase() === "task";
  const moved = project !== previous?.task_project_id;
  if (task && next.type !== previous?.type && isProject(id)) throw new NoteInputError("A task page cannot be a task.");
  if (project !== undefined && (moved || next.type !== previous?.type)) {
    if (!task) throw new NoteInputError(`Move this task to “${NO_TASK_PAGE}” before changing its type.`);
    if (typeof project !== "string" || !isProject(project)) throw new NoteInputError("Choose an active task page for this task.");
  }
  if (!task) return;
  const config = typeof project === "string" ? getProject(project) : null;
  const converting = String(previous?.type).toLowerCase() !== "task";
  const statusChanged = converting || next.status !== previous?.status || (moved && previous?.status !== undefined);
  if ((previous || project) && statusChanged && (next.status !== undefined || (moved && previous?.status !== undefined))) {
    const allowed = taskStatuses(config, getPropertyDefs()).map((s) => s.name);
    if (typeof next.status !== "string" || (allowed.length && !allowed.includes(next.status))) {
      throw new NoteInputError(`Choose a task status${config ? ` for ${config.title}` : ""}: ${allowed.join(", ")}.`);
    }
  }
  for (const def of config?.fields ?? []) {
    const value = next[def.name];
    if (value === undefined || (value === previous?.[def.name] && !moved && !converting)) continue;
    const valid = def.type === "number" ? typeof value === "number"
      : def.type === "checkbox" ? typeof value === "boolean"
      : def.type === "date" ? isNoteDate(value)
      : def.type === "select" ? !Array.isArray(value) && def.options!.includes(String(value))
      : !Array.isArray(value);
    if (!valid) throw new NoteInputError(`Choose a valid ${def.name} for ${config!.title}.`);
  }
}


export function projectStatusCounts(id: string): Array<{ status: string | null; count: number }> {
  if (!isProject(id)) throw new NoteInputError("Task page not found.", 404);
  return getDb().prepare(`SELECT json_extract(properties, '$.status') AS status, count(*) AS count FROM notes
    WHERE deleted_at IS NULL AND lower(json_extract(properties, '$.type')) = 'task'
    AND json_extract(properties, '$.task_project_id') = ? GROUP BY 1`).all(id) as Array<{ status: string | null; count: number }>;
}
