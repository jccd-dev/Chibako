import { getDb } from "../../lib/db";
import type { NoteProperties } from "../../lib/markdown";
import { createNote, getNote, getNoteByPath, NOTE_SUMMARY_COLUMNS, toSummary, updateNote } from "../../lib/notes";
import { NoteInputError } from "../../lib/note-errors";
import { getPropertyDefs } from "../../lib/properties";
import type { PropertyType } from "../../lib/property-types";
import { datedNotes, isNoteDate, type DatedNote } from "../calendar/note-dates";
import { folderChoices, isTask } from "../calendar/task-folder";
import { normalizeFolder } from "../organization/folders";
import { enableProject, getProject, listProjects, projectInFolder } from "./projects";
import { STATUS_GROUP_LABELS, TASK_KEYS, defaultStatusGroup, statusGroup, taskStatuses, type StatusGroup, type TaskStatus } from "./workflow";

export const TASK_VIEWS = ["all", "inbox", "notes"] as const;
export const TASK_SORTS = ["title", "status", "priority", "date", "folder", "updated"] as const;

type Fields = Record<string, string | boolean | number | null>;

interface TaskFilters {
  exactStatus?: string;
  group?: StatusGroup;
  completed?: boolean;
  from?: string;
  to?: string;
  fields?: Fields;
}

export interface TaskQuery extends TaskFilters {
  /** All tasks, unassigned tasks or every note. Ignored when `project` is set. */
  view: (typeof TASK_VIEWS)[number];
  project?: string;
  folder?: string;
  status?: string[];
  priority?: string[];
  /** A board column: a project status in a project, a status group elsewhere. */
  column?: string;
  /** The catch-all column: no status, or one outside the columns. */
  other?: boolean;
  sort?: (typeof TASK_SORTS)[number];
  dir?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface TaskResult {
  id: string;
  title: string;
  folder: string;
  properties: NoteProperties;
  project_id: string | null;
  status_group: StatusGroup | null;
  content_revision: number;
  updated_at: number;
}

const TASK = "lower(json_extract(properties, '$.type')) = 'task'";
const PROJECT = "json_extract(properties, '$.task_project_id')";
const STATUS = "json_extract(properties, '$.status')";
/** The workflow key a row resolves to: its active project, else the vault statuses. */
const WORKFLOW_KEY = `CASE WHEN ${PROJECT} IN (SELECT key FROM json_each(:workflows)) THEN ${PROJECT} ELSE 'inbox' END`;
/** True when the row's status is one of the statuses listed for its workflow in the named parameter. */
const statusIn = (param: string) => `EXISTS (SELECT 1 FROM json_each(:${param}) w, json_each(w.value) s WHERE w.key = ${WORKFLOW_KEY} AND s.value = ${STATUS})`;

const prop = (key: string) => `json_extract(properties, '$.${key}')`;

const DATE = prop("date"), END = prop("end_date");
const LAST_DAY = `max(${DATE}, CASE WHEN date(${END}) = ${END} THEN ${END} ELSE ${DATE} END)`;

type Workflows = Map<string, TaskStatus[]>;

function workflows() {
  const defs = getPropertyDefs();
  const map: Workflows = new Map(listProjects().filter((p) => p.statuses.length).map((p) => [p.id, p.statuses]));
  map.set("inbox", taskStatuses(null, defs));
  return { map, defs, of: (projectId: unknown) => map.get(typeof projectId === "string" && map.has(projectId) ? projectId : "inbox")! };
}

/** Status names per workflow key that pass `keep`; only the project's own workflow inside a project. */
function statusesWhere(map: Workflows, query: TaskQuery, keep: (status: TaskStatus) => boolean): string {
  const entries: Array<[string, TaskStatus[]]> = query.project ? [[map.has(query.project) ? query.project : "inbox", map.get(query.project) ?? map.get("inbox")!]] : [...map];
  return JSON.stringify(Object.fromEntries(entries.map(([key, statuses]) => [key, statuses.filter(keep).map((s) => s.name)])));
}

function matchesGroup(map: Workflows, query: TaskQuery, args: Record<string, unknown>, group: StatusGroup) {
  args[group] = statusesWhere(map, query, (s) => s.group === group);
  args[group + "Label"] = STATUS_GROUP_LABELS[group].toLowerCase();
  return `CASE WHEN ${WORKFLOW_KEY} = 'inbox' THEN lower(coalesce(${STATUS}, '')) = :${group}Label ELSE ${statusIn(group)} END`;
}

/** Filters shared by pages and counts. Outside a project, a status filter that names a group label matches the whole group. */
function scope(query: TaskQuery, map: Workflows) {
  const where = ["deleted_at IS NULL", "json_valid(properties)"];
  const args: Record<string, unknown> = { workflows: JSON.stringify(Object.fromEntries(map)) };
  if (query.project) {
    where.push(TASK, `${PROJECT} = :project`);
    args.project = query.project;
  }
  else if (query.view === "inbox") where.push(TASK, `${PROJECT} IS NULL`);
  else if (query.view === "all") where.push(TASK);
  if (query.folder) {
    where.push("(folder = :folder OR substr(folder, 1, length(:folder) + 1) = :folder || '/')");
    args.folder = query.folder;
  }
  if (query.status?.length) {
    const wanted = new Set(query.status.map((v) => v.toLowerCase()));
    where.push(`(lower(coalesce(${STATUS}, '')) IN (SELECT lower(value) FROM json_each(:status)) OR ${statusIn("statusGroups")})`);
    args.status = JSON.stringify(query.status);
    args.statusGroups = statusesWhere(map, query, (s) => !query.project && s.group !== null && wanted.has(STATUS_GROUP_LABELS[s.group].toLowerCase()));
  }
  if (query.priority?.length) {
    where.push(`lower(${prop("priority")}) IN (SELECT lower(value) FROM json_each(:priority))`);
    args.priority = JSON.stringify(query.priority);
  }
  if (query.exactStatus) {
    where.push(`${STATUS} = :exactStatus`);
    args.exactStatus = query.exactStatus;
  }
  if (query.group || query.completed !== undefined) {
    const group = query.group ?? "done";
    const matches = matchesGroup(map, query, args, group);
    where.push(!query.group && !query.completed ? `NOT ${matches}` : matches);
    if (query.group && query.completed !== undefined && query.completed !== (query.group === "done")) where.push("0");
  }
  if (query.from || query.to) {
    where.push(`date(${DATE}) = ${DATE}`);
    if (query.from) {
      where.push(`${LAST_DAY} >= :from`);
      args.from = query.from;
    }
    if (query.to) {
      where.push(`${DATE} <= :to`);
      args.to = query.to;
    }
  }
  if (query.fields) {
    where.push(`NOT EXISTS (SELECT 1 FROM json_each(:fields) f WHERE NOT EXISTS
      (SELECT 1 FROM json_each(notes.properties) p WHERE p.key = f.key AND p.value = f.value
       AND (p.type = f.type OR (p.type IN ('integer','real') AND f.type IN ('integer','real')))))`);
    args.fields = JSON.stringify(query.fields);
  }
  return { where, args };
}

function order(query: TaskQuery, priorities: string[]) {
  const dir = query.dir === "desc" ? "DESC" : "ASC";
  const expr = {
    title: "title COLLATE NOCASE",
    status: `nullif(${STATUS}, '') COLLATE NOCASE`,
    priority: `(SELECT key FROM json_each(:priorities) WHERE lower(value) = lower(${prop("priority")}))`,
    date: `nullif(${prop("date")}, '')`,
    folder: "folder COLLATE NOCASE",
    updated: "updated_at",
  }[query.sort ?? "title"];
  return { sql: `ORDER BY ${expr} IS NULL, ${expr} ${dir}, title COLLATE NOCASE, id`, priorities: JSON.stringify(priorities) };
}

/** One page of tasks (or notes) filtered, sorted and paginated in SQLite, with a deterministic order. */
export function queryTasks(query: TaskQuery, context = workflows()): { tasks: TaskResult[]; more: boolean } {
  const { map, defs, of } = context;
  const { where, args } = scope(query, map);
  if (query.other) {
    where.push(`NOT ${statusIn("column")}`);
    args.column = statusesWhere(map, query, (s) => Boolean(query.project) || s.group !== null);
  } else if (query.column) {
    where.push(statusIn("column"));
    args.column = statusesWhere(map, query, (s) => query.project ? s.name === query.column : s.group === query.column);
  }
  const limit = query.limit ?? 50;
  const sort = order(query, defs.find((d) => d.name === "priority" && d.type === "select")?.options ?? []);
  const rows = getDb().prepare(`SELECT id, title, folder, properties, content_revision, updated_at FROM notes
    WHERE ${where.join(" AND ")} ${sort.sql} LIMIT :limit OFFSET :offset`).all({
    ...args, priorities: sort.priorities, limit: limit + 1, offset: query.offset ?? 0,
  }) as Array<Omit<TaskResult, "properties" | "project_id" | "status_group"> & { properties: string }>;
  const tasks = rows.slice(0, limit).map((row) => {
    const properties = JSON.parse(row.properties) as NoteProperties;
    const projectId = typeof properties.task_project_id === "string" ? properties.task_project_id : null;
    return { ...row, properties, project_id: projectId, status_group: statusGroup(of(projectId), properties.status) };
  });
  return { tasks, more: rows.length > limit };
}

/** Item counts per board column under the same filters, ignoring pagination and the column itself. */
export function countTaskColumns(query: TaskQuery): { columns: Record<string, number>; other: number } {
  const { map, of } = workflows();
  const { where, args } = scope(query, map);
  const rows = getDb().prepare(`SELECT ${PROJECT} AS project_id, ${STATUS} AS status, count(*) AS n FROM notes
    WHERE ${where.join(" AND ")} GROUP BY 1, 2`).all(args) as Array<{ project_id: unknown; status: unknown; n: number }>;
  const columns = new Map<string, number>();
  let other = 0;
  for (const row of rows) {
    const statuses = of(row.project_id);
    const key = query.project ? statuses.find((s) => s.name === row.status)?.name : statusGroup(statuses, row.status);
    if (key) columns.set(key, (columns.get(key) ?? 0) + row.n);
    else other += row.n;
  }
  return { columns: Object.fromEntries(columns), other };
}

/** Folders holding the view's tasks, with their parents, whatever else is filtered. */
export function taskFolders({ view, project }: TaskQuery): string[] {
  const { where, args } = scope({ view, project }, new Map());
  const rows = getDb().prepare(`SELECT DISTINCT folder FROM notes WHERE ${where.join(" AND ")}`).all(args) as Array<{ folder: string }>;
  return folderChoices(rows.map((row) => row.folder));
}

/** A property beyond the built-in task ones, offered on board cards. */
export interface TaskProperty { name: string; type: PropertyType }

/** Properties the view's tasks have beyond the built-in ones, whatever else is filtered; a project's own fields come first. */
export function taskProperties({ view, project }: TaskQuery): TaskProperty[] {
  const { where, args } = scope({ view, project }, new Map());
  // With max(), SQLite takes the other columns from the same row, so `json` is the type of `value`.
  const rows = getDb().prepare(`SELECT p.key AS name, p.type AS json, max(p.value) AS value FROM notes, json_each(notes.properties) p
    WHERE ${where.join(" AND ")} AND p.value NOT IN ('', '[]') GROUP BY p.key ORDER BY p.key COLLATE NOCASE`).all(args) as Array<{ name: string; json: string; value: unknown }>;
  const types = new Map<string, PropertyType>((project ? getProject(project)?.fields : undefined)?.map((field) => [field.name, field.type]));
  for (const { name, json, value } of rows) {
    if (TASK_KEYS.includes(name) || types.has(name)) continue;
    types.set(name, json === "array" ? "list" : json === "true" || json === "false" ? "checkbox"
      : json === "integer" || json === "real" ? "number" : isNoteDate(value) ? "date" : "string");
  }
  return [...types].map(([name, type]) => ({ name, type }));
}

const CALENDAR_LIMIT = 2000;

/** Dated notes under the same filters whose date or range overlaps `from`..`to` (inclusive), capped. */
export function queryDatedNotes(query: TaskQuery, from: string, to: string): { notes: DatedNote[]; more: boolean } {
  const { map } = workflows();
  const { where, args } = scope({ ...query, from, to }, map);
  const rows = getDb().prepare(`SELECT ${NOTE_SUMMARY_COLUMNS} FROM notes WHERE ${where.join(" AND ")}
    ORDER BY ${DATE}, id LIMIT :limit`).all({ ...args, limit: CALENDAR_LIMIT + 1 }) as Array<Record<string, unknown>>;
  return { notes: datedNotes(rows.slice(0, CALENDAR_LIMIT).map(toSummary)), more: rows.length > CALENDAR_LIMIT };
}

interface AgentFilters extends TaskFilters {
  project_id?: string | null;
  priority?: string;
}

function taskQuery({ project_id, priority, ...filters }: AgentFilters): TaskQuery {
  if (filters.from && filters.to && filters.from > filters.to) throw new NoteInputError("Invalid date range.");
  return { ...filters, view: project_id === null ? "inbox" : "all", project: project_id ?? undefined, priority: priority ? [priority] : undefined };
}

export function listTasks(projectId?: string | null, limit = 50, offset = 0, filters: Omit<AgentFilters, "project_id"> = {}) {
  const context = workflows();
  const { tasks, more } = queryTasks({ ...taskQuery({ ...filters, project_id: projectId }), limit, offset }, context);
  return {
    tasks: tasks.map(({ id, title, folder, properties, project_id, content_revision, status_group }) => ({
      id, title, folder, status: typeof properties.status === "string" ? properties.status : null, project_id, content_revision,
      status_group: project_id && context.map.has(project_id) ? status_group : defaultStatusGroup(properties.status),
      ...(properties.priority !== undefined && { priority: properties.priority }),
      ...(properties.date !== undefined && { date: properties.date }),
      ...(properties.end_date !== undefined && { end_date: properties.end_date }),
    })),
    more,
  };
}

export function taskOverview(filters: AgentFilters, today: string) {
  const { map } = workflows();
  const query = taskQuery(filters);
  const { where, args } = scope(query, map);
  const done = matchesGroup(map, query, args, "done");
  return getDb().prepare(`WITH matches AS MATERIALIZED (
    SELECT ${done} AS done, ${DATE} AS start, ${LAST_DAY} AS last
    FROM notes WHERE ${where.join(" AND ")})
    SELECT count(*) AS total, count(*) FILTER (WHERE done) AS completed,
      count(*) FILTER (WHERE NOT done) AS unfinished,
      count(*) FILTER (WHERE NOT done AND date(start) = start AND last < :today) AS overdue,
      count(*) FILTER (WHERE NOT done AND date(start) = start AND :today BETWEEN start AND last) AS due_today,
      count(*) FILTER (WHERE NOT done AND date(start) = start AND start > :today AND start <= date(:today, '+6 days')) AS upcoming
    FROM matches`).get({ ...args, today }) as Record<string, number>;
}

function requireTask(id: string) {
  const note = getNote(id);
  if (!note || !isTask(note)) throw new NoteInputError("Task not found.", 404);
  return note;
}

export function getTask(id: string) {
  const { title, folder, content_revision, properties } = requireTask(id);
  const project_id = typeof properties.task_project_id === "string" ? properties.task_project_id : null;
  const statuses = project_id ? getProject(project_id)?.statuses : undefined;
  const status_group = statuses?.length ? statusGroup(statuses, properties.status) : defaultStatusGroup(properties.status);
  return { id, title, folder, content_revision, project_id, properties, status_group };
}

interface TaskPatch {
  project_id?: string | null;
  status?: string;
  priority?: string | null;
  date?: string | null;
  end_date?: string | null;
  fields?: Fields;
}

export function saveTask(input: TaskPatch & ({ id: string; expected_revision: number } | { title: string; folder?: string })) {
  return getDb().transaction(() => {
    const existing = "id" in input ? requireTask(input.id) : null;
    const { project_id, fields } = input;
    const projectId = project_id === undefined ? existing?.properties.task_project_id : project_id;
    const project = typeof projectId === "string" ? getProject(projectId) : null;
    if (project_id && !project) throw new NoteInputError("Choose an active task page for this task.");
    const properties: Fields = { ...fields };
    for (const name of Object.keys(properties)) {
      if (!project?.fields.some((field) => field.name === name)) throw new NoteInputError("Choose a field defined by the task page.");
    }
    if (project_id !== undefined) properties.task_project_id = project_id;
    for (const key of ["status", "priority", "date", "end_date"] as const) {
      if (input[key] !== undefined) properties[key] = input[key];
    }
    if (input.date !== undefined || input.end_date !== undefined) {
      const start = input.date === undefined ? existing?.properties.date : input.date;
      const end = input.end_date === undefined ? existing?.properties.end_date : input.end_date;
      if (end != null && (!isNoteDate(start) || !isNoteDate(end) || end < start)) throw new NoteInputError("Choose a start date on or before the end date.");
    }
    if (input.priority) {
      const priority = getPropertyDefs().find((def) => def.name === "priority");
      if (priority?.type === "select" && priority.options?.length && !priority.options.includes(input.priority)) {
        throw new NoteInputError(`Choose a priority: ${priority.options.join(", ")}.`);
      }
    }
    if ("id" in input) {
      if (!Object.keys(properties).length) throw new NoteInputError("Choose a task change.");
      const result = updateNote(input.id, { properties, expected_revision: input.expected_revision })!;
      return { id: result.id, status: input.status, content_revision: result.content_revision };
    }
    const statuses = taskStatuses(project, getPropertyDefs());
    if (!project && input.status && statuses.length && !statuses.some((s) => s.name === input.status)) {
      throw new NoteInputError(`Choose a task status: ${statuses.map((s) => s.name).join(", ")}.`);
    }
    const path = normalizeFolder(input.folder ?? "Tasks");
    if (getNoteByPath(path, input.title)) throw new NoteInputError("A note with this name already exists in that folder.", 409);
    properties.type = "task";
    properties.status = input.status ?? statuses[0]?.name ?? null;
    const result = createNote({ title: input.title, folder: path, properties });
    return { id: result.id, content_revision: result.content_revision };
  }).immediate();
}

export function openTaskPage(folder: string): string {
  return getDb().transaction(() => {
    const path = normalizeFolder(folder);
    if (!path) throw new NoteInputError("Choose a folder for the task page.");
    const existing = projectInFolder(path);
    if (existing) return existing.id;
    const title = `${path.split("/").pop()} - Tasks`;
    const id = getNoteByPath(path, title)?.id ?? createNote({ title, folder }).id;
    enableProject(id);
    return id;
  }).immediate();
}
