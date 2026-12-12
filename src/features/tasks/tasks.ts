import { getDb } from "../../lib/db";
import { getNote, updateNote } from "../../lib/notes";
import { NoteInputError } from "../../lib/note-errors";
import { getPropertyDefs } from "../../lib/properties";
import { isTask } from "../calendar/task-folder";
import { listProjects } from "./projects";
import { statusGroup, taskStatuses, type StatusGroup } from "./workflow";

interface TaskRow {
  id: string;
  title: string;
  folder: string;
  status: string | null;
  project_id: string | null;
  content_revision: number;
  status_group: StatusGroup | null;
}

export function listTasks(projectId: string | null | undefined, limit = 50, offset = 0): { tasks: TaskRow[]; more: boolean } {
  const filter = projectId === undefined ? "" : "AND json_extract(properties, '$.task_project_id') IS ?";
  const rows = getDb().prepare(`SELECT id, title, folder, content_revision,
    json_extract(properties, '$.status') AS status, json_extract(properties, '$.task_project_id') AS project_id
    FROM notes WHERE deleted_at IS NULL AND json_valid(properties) AND lower(json_extract(properties, '$.type')) = 'task' ${filter}
    ORDER BY title, id LIMIT ? OFFSET ?`).all(...(projectId === undefined ? [] : [projectId]), limit + 1, offset) as Omit<TaskRow, "status_group">[];
  const defs = getPropertyDefs();
  const workflows = new Map(listProjects().map((p) => [p.id, taskStatuses(p, defs)]));
  const inbox = taskStatuses(null, defs);
  const tasks = rows.slice(0, limit).map((row) => ({
    ...row, status_group: statusGroup((row.project_id && workflows.get(row.project_id)) || inbox, row.status),
  }));
  return { tasks, more: rows.length > limit };
}

export function updateTaskStatus(id: string, status: string, revision: number): { id: string; status: string; content_revision: number } {
  return getDb().transaction(() => {
    const note = getNote(id);
    if (!note || !isTask(note)) throw new NoteInputError("Task not found.", 404);
    const updated = updateNote(id, { properties: { status }, expected_revision: revision })!;
    return { id, status, content_revision: updated.content_revision };
  }).immediate();
}
