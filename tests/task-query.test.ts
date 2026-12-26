import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { getDb } from "../src/lib/db";
import { createNote, updateNote } from "../src/lib/notes";
import { configureProject, enableProject } from "../src/features/tasks/projects";
import { countTaskColumns, queryDatedNotes, queryTasks, taskFolders, taskProperties, type TaskQuery } from "../src/features/tasks/tasks";
import { taskFilterSchema } from "../src/features/tasks/task-query-schema";

const vault = mkdtempSync(join(tmpdir(), "chibako-task-query-"));
process.env.CHIBAKO_DATA_DIR = vault;

after(() => {
  getDb().close();
  rmSync(vault, { recursive: true, force: true });
});

const titles = (query: TaskQuery) => queryTasks(query).tasks.map((t) => t.title);

test("task views filter, sort, page and count in SQLite", () => {
  const release = createNote({ title: "Release" });
  const other = createNote({ title: "Other" });
  enableProject(release.id);
  enableProject(other.id);
  createNote({ title: "c legacy", folder: "Work", properties: { type: "task", task_project_id: release.id, status: "Not started" } });
  configureProject(release.id, {
    statuses: [{ name: "Planned", group: "todo" }, { name: "Shipped", group: "done" }, { name: "Live", group: "done" }], fields: [],
  }, 1);
  const task = (title: string, properties: Record<string, string>, folder = "Work") =>
    createNote({ title, folder, properties: { type: "task", ...properties } });
  task("a ship", { task_project_id: release.id, status: "Shipped", priority: "Low" });
  task("b plan", { task_project_id: release.id, status: "Planned", priority: "High", date: "2026-02-01" }, "Workshop");
  task("d inbox", { status: "Done", date: "2026-01-01" });
  task("e other", { task_project_id: other.id, status: "In progress" });
  createNote({ title: "f note", folder: "Work/Sub", properties: { status: "Done" } });

  assert.deepEqual(titles({ view: "all" }), ["a ship", "b plan", "c legacy", "d inbox", "e other"]);
  assert.deepEqual(titles({ view: "inbox" }), ["d inbox"]);
  assert.deepEqual(titles({ view: "notes", folder: "Work" }), ["a ship", "c legacy", "d inbox", "e other", "f note"]);
  assert.deepEqual(titles({ view: "all", project: release.id }), ["a ship", "b plan", "c legacy"]);
  assert.deepEqual(titles({ view: "all", project: other.id }), ["e other"]);

  assert.deepEqual(titles({ view: "all", column: "done" }), ["a ship", "d inbox"]);
  assert.deepEqual(titles({ view: "all", other: true }), ["c legacy"]);
  assert.deepEqual(titles({ view: "all", project: release.id, column: "Planned" }), ["b plan"]);
  assert.deepEqual(titles({ view: "all", project: release.id, other: true }), ["c legacy"]);
  assert.deepEqual(countTaskColumns({ view: "all" }), { columns: { done: 2, todo: 1, doing: 1 }, other: 1 });
  assert.deepEqual(countTaskColumns({ view: "all", project: release.id }), { columns: { Shipped: 1, Planned: 1 }, other: 1 });
  assert.deepEqual(countTaskColumns({ view: "all", status: ["done"] }), { columns: { done: 2 }, other: 0 });

  assert.deepEqual(titles({ view: "all", sort: "priority", dir: "desc" }), ["b plan", "a ship", "c legacy", "d inbox", "e other"]);
  assert.deepEqual(titles({ view: "all", sort: "date" }), ["d inbox", "b plan", "a ship", "c legacy", "e other"]);
  assert.deepEqual(titles({ view: "all", status: ["Done"] }), ["a ship", "d inbox"]);
  assert.deepEqual(titles({ view: "all", project: release.id, status: ["shipped"] }), ["a ship"]);
  assert.deepEqual(titles({ view: "all", project: release.id, status: ["Done"] }), []);

  createNote({ title: "Stray", folder: "Empty of tasks" });
  task("g nested", { task_project_id: other.id, status: "Done" }, "Clients/Acme/Tasks");
  assert.deepEqual(taskFolders({ view: "all", folder: "Work" }), ["Clients", "Clients/Acme", "Clients/Acme/Tasks", "Work", "Workshop"]);
  assert.deepEqual(taskFolders({ view: "inbox" }), ["Work"]);
  getDb().prepare("DELETE FROM notes WHERE title IN ('Stray', 'g nested')").run();

  const pages = [0, 2, 4].flatMap((offset) => titles({ view: "notes", sort: "updated", limit: 2, offset }));
  assert.deepEqual(new Set(pages).size, pages.length);
  assert.equal(queryTasks({ view: "notes", limit: 7 }).more, true);
  assert.equal(queryTasks({ view: "notes", limit: 8 }).more, false);
  assert.deepEqual(queryTasks({ view: "all", column: "done" }).tasks.map((t) => t.status_group), ["done", "done"]);
});

test("calendar ranges overlap the period, keep ordinary notes and follow moved tasks", () => {
  const project = createNote({ title: "Calendar project" });
  enableProject(project.id);
  const span = createNote({ title: "Span", folder: "A", properties: { type: "task", task_project_id: project.id, date: "2026-03-28", end_date: "2026-04-02" } });
  createNote({ title: "Meeting", folder: "B", properties: { date: "2026-04-10" } });
  createNote({ title: "Undated task", folder: "A", properties: { type: "task", task_project_id: project.id } });
  createNote({ title: "Bad date", properties: { date: "2026-02-31" } });
  createNote({ title: "Bad end", properties: { date: "2026-01-01", end_date: "2026-02-31" } });
  createNote({ title: "Later", properties: { date: "2026-05-01" } });
  const dated = (query: TaskQuery, from = "2026-04-01", to = "2026-04-30") =>
    queryDatedNotes(query, from, to).notes.map((n) => `${n.title} ${n.date}..${n.endDate}`);

  assert.deepEqual(dated({ view: "notes" }), ["Span 2026-03-28..2026-04-02", "Meeting 2026-04-10..2026-04-10"]);
  assert.deepEqual(dated({ view: "all", project: project.id }), ["Span 2026-03-28..2026-04-02"]);
  assert.deepEqual(dated({ view: "notes" }, "2026-02-15", "2026-03-05"), []);
  updateNote(span.id, { folder: "Moved/Deep" });
  assert.deepEqual(dated({ view: "all", project: project.id, folder: "Moved" }), ["Span 2026-03-28..2026-04-02"]);
  assert.deepEqual(dated({ view: "notes", folder: "A" }), []);
});

test("card properties list what tasks in scope hold, project fields first", () => {
  const project = createNote({ title: "Card fields" });
  enableProject(project.id);
  configureProject(project.id, { statuses: [{ name: "Not started", group: "todo" }], fields: [{ name: "estimate", type: "number" }] }, 1);
  const task = (title: string, properties: Record<string, string | number | boolean | string[]>) =>
    createNote({ title, folder: "Cards", properties: { type: "task", task_project_id: project.id, ...properties } });
  task("card one", { status: "Not started", priority: "High", "Due date": "2026-12-20", zed: ["a"], blank: "", none: [] });
  task("card two", { "Año": "x", done: true, effort: 2.5, estimate: 3 });
  createNote({ title: "card note", folder: "Cards", properties: { outside: "note" } });
  createNote({ title: "card inbox", folder: "Cards", properties: { type: "task", elsewhere: "x" } });
  assert.deepEqual(taskProperties({ view: "all", project: project.id, folder: "Nowhere" }), [
    { name: "estimate", type: "number" }, { name: "Año", type: "string" }, { name: "done", type: "checkbox" },
    { name: "Due date", type: "date" }, { name: "effort", type: "number" }, { name: "zed", type: "list" },
  ]);
  assert.deepEqual(taskProperties({ view: "inbox" }).map((p) => p.name), ["elsewhere"]);
});

test("completed filter keeps unknown and undated open tasks and validates REST schema", () => {
  const project = createNote({ title: "Completion project" });
  enableProject(project.id);
  const task = (title: string, properties: Record<string, string>) =>
    createNote({ title, folder: "Completion", properties: { type: "task", ...properties } });
  task("c-unknown-proj", { task_project_id: project.id, status: "Not started" });
  configureProject(project.id, {
    statuses: [
      { name: "Backlog", group: "todo" },
      { name: "Shipped", group: "done" },
    ],
    fields: [],
  }, 1);
  task("c-open-inbox", { status: "Not started" });
  task("c-done-inbox", { status: "Done" });
  task("c-unknown-inbox", { status: "Waiting vendor" });
  task("c-undated-missing", {});
  task("c-open-proj", { task_project_id: project.id, status: "Backlog" });
  task("c-done-proj", { task_project_id: project.id, status: "Shipped" });

  assert.deepEqual(
    titles({ view: "all", folder: "Completion", completed: false }),
    ["c-open-inbox", "c-open-proj", "c-undated-missing", "c-unknown-inbox", "c-unknown-proj"],
  );
  assert.deepEqual(
    titles({ view: "all", folder: "Completion", completed: true }),
    ["c-done-inbox", "c-done-proj"],
  );
  assert.deepEqual(
    countTaskColumns({ view: "all", folder: "Completion", completed: false }),
    { columns: { todo: 2 }, other: 3 },
  );
  assert.deepEqual(
    countTaskColumns({ view: "all", folder: "Completion", completed: true }),
    { columns: { done: 2 }, other: 0 },
  );

  assert.equal(taskFilterSchema.parse({ completed: "false" }).completed, false);
  assert.equal(taskFilterSchema.parse({ completed: "true" }).completed, true);
  assert.equal(taskFilterSchema.parse({}).completed, undefined);
  assert.equal(taskFilterSchema.safeParse({ completed: "maybe" }).success, false);
});
