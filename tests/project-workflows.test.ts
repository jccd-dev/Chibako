import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { getDb } from "../src/lib/db";
import { createNote, getNote, updateNote } from "../src/lib/notes";
import { configureProject, enableProject, getProject, projectInFolder, projectStatusCounts } from "../src/features/tasks/projects";
import { setPropertyDefs, getPropertyDefs } from "../src/lib/properties";
import { projectConfigSchema } from "../src/features/tasks/project-config";
import { listTasks, openTaskPage } from "../src/features/tasks/tasks";

const vault = mkdtempSync(join(tmpdir(), "chibako-project-workflows-"));
process.env.CHIBAKO_DATA_DIR = vault;

after(() => {
  getDb().close();
  rmSync(vault, { recursive: true, force: true });
});

function project(title: string, config: unknown) {
  const note = createNote({ title });
  enableProject(note.id);
  return configureProject(note.id, projectConfigSchema.parse(config), 1);
}

test("project workflows group custom statuses and guard reassignment", () => {
  const release = project("Release", {
    statuses: [{ name: "Planned", group: "todo" }, { name: "Building", group: "doing" }, { name: "Shipped", group: "done" }],
    fields: [{ name: "estimate", type: "number" }, { name: "channel", type: "select", options: ["Web", "iOS"] }],
  });
  const research = project("Research", {
    statuses: [{ name: "Question", group: "todo" }, { name: "Answered", group: "done" }],
    fields: [{ name: "source", type: "string" }, { name: "channel", type: "select", options: ["Web"] }],
  });
  const task = createNote({
    title: "Launch", folder: "Anywhere",
    properties: { type: "task", task_project_id: release.id, status: "Shipped", estimate: 3, channel: "iOS", date: "2026-12-01", end_date: "2026-12-03" },
  });
  assert.deepEqual(listTasks(release.id).tasks.map((t) => [t.status, t.status_group]), [["Shipped", "done"]]);
  assert.throws(() => updateNote(task.id, { properties: { status: "Done" } }), /Release: Planned, Building, Shipped/);

  for (const properties of [{ estimate: "abc" }, { channel: "Android" }] as Array<Record<string, string>>) {
    assert.throws(() => updateNote(task.id, { properties }), /valid/);
  }
  updateNote(task.id, { content: getNote(task.id)!.content.replace("estimate: 3", "estimate: 3\nlegacy: x") });

  const before = getNote(task.id);
  assert.throws(() => updateNote(task.id, { properties: { task_project_id: research.id } }), /Research: Question, Answered/);
  assert.throws(() => updateNote(task.id, { properties: { task_project_id: research.id, status: null as unknown as string } }), /Research/);
  assert.deepEqual(getNote(task.id), before);

  assert.throws(() => updateNote(task.id, { properties: { task_project_id: research.id, status: "Answered" } }), /valid channel/);
  const moved = updateNote(task.id, { properties: { task_project_id: research.id, status: "Answered", channel: "Web" } })!;
  assert.deepEqual(moved.properties, { ...before!.properties, task_project_id: research.id, status: "Answered", channel: "Web" });
  assert.equal(listTasks(research.id).tasks[0].status_group, "done");
  assert.throws(() => updateNote(task.id, { properties: { task_project_id: null as unknown as string } }), /status: Not started, In progress, Done/);
});

test("workflow edits are validated and reject stale revisions", () => {
  const note = createNote({ title: "Config" });
  enableProject(note.id);
  for (const config of [
    { statuses: [], fields: [] },
    { statuses: [{ name: "A", group: "todo" }, { name: "A", group: "done" }], fields: [] },
    { statuses: [{ name: "A", group: "todo" }], fields: [{ name: "status", type: "string" }] },
    { statuses: [{ name: "A", group: "todo" }], fields: [{ name: "pick", type: "select" }] },
    { statuses: [{ name: 'QA: "Ready"', group: "todo" }], fields: [] },
  ]) assert.equal(projectConfigSchema.safeParse(config).success, false);
  const config = projectConfigSchema.parse({ statuses: [{ name: "A", group: "todo" }], fields: [] });
  assert.equal(configureProject(note.id, config, 1).revision, 2);
  assert.throws(() => configureProject(note.id, config, 1), (error: { status?: number }) => error.status === 409);
  assert.equal(getProject(note.id)?.revision, 2);
});

test("a folder gets one task database: reused when present, otherwise a named task page", () => {
  const upper = createNote({ title: "ACME - TASKS", folder: "Clients/Acme" });
  const id = openTaskPage("/Clients/Acme/");
  assert.notEqual(id, upper.id);
  assert.deepEqual([getNote(id)?.title, getNote(id)?.folder], ["Acme - Tasks", "Clients/Acme"]);
  assert.equal(openTaskPage("Clients/Acme"), id);
  assert.equal(getProject(upper.id), null);
  assert.equal(projectInFolder("Clients/Acme")?.id, id);

  const brief = createNote({ title: "Brief", folder: "Clients/Beta" });
  enableProject(brief.id);
  assert.equal(openTaskPage("Clients/Beta"), brief.id);
  assert.equal(openTaskPage("/ Spaced /"), openTaskPage("/ Spaced /"));
  const named = createNote({ title: "Gamma - Tasks", folder: "Gamma", content: "Kept" });
  assert.equal(openTaskPage("Gamma"), named.id);
  assert.equal(getNote(named.id)?.content, "Kept");

  createNote({ title: "Solo - Tasks", folder: "Solo", properties: { type: "task" } });
  assert.throws(() => openTaskPage("Solo"), /non-task note/);
  assert.throws(() => openTaskPage("/"), /Choose a folder/);
  assert.throws(() => openTaskPage("../x"), /Invalid folder/);
});


test("new projects get independent defaults while legacy workflows retain global choices", () => {
  const before = getPropertyDefs();
  try {
    setPropertyDefs([{ name: "status", type: "select", options: ["Draft", "Active", "Done"] }]);
    const first = openTaskPage("Independent");
    assert.deepEqual(getProject(first)?.statuses.map((s) => s.name), ["Not started", "In progress", "Done"]);
    assert.equal(openTaskPage("Independent"), first);
    const legacy = createNote({ title: "Legacy workflow" });
    getDb().prepare("INSERT INTO task_projects(note_id) VALUES (?)").run(legacy.id);
    assert.deepEqual(getProject(legacy.id)?.statuses, []);
    enableProject(legacy.id);
    assert.deepEqual(getProject(legacy.id)?.statuses, []);
    const task = createNote({ title: "Legacy draft", properties: { type: "task", task_project_id: legacy.id, status: "Draft" } });
    assert.throws(() => updateNote(task.id, { properties: { task_project_id: first } }), /Choose a task status/);
    updateNote(task.id, { properties: { task_project_id: first, status: "Done" }, folder: "Elsewhere" });
    assert.equal(listTasks(first).tasks.find((n) => n.id === task.id)?.status_group, "done");
  } finally { setPropertyDefs(before); }
});

test("converting a note with an incompatible status requires a task status", () => {
  const note = createNote({ title: "Converted draft", properties: { status: "Draft" } });
  assert.throws(() => updateNote(note.id, { properties: { type: "task" } }), /Choose a task status/);
  assert.equal(getNote(note.id)?.properties.type, undefined);
  updateNote(note.id, { properties: { type: "task", status: "Not started" } });
  assert.equal(getNote(note.id)?.properties.status, "Not started");
});


test("resetting defaults preserves off-list tasks and reports an exact preview", () => {
  const release = project("Reset preview", { statuses: [{ name: "Shipped", group: "done" }], fields: [] });
  const task = createNote({ title: "Previously shipped", properties: { type: "task", task_project_id: release.id, status: "Shipped" } });
  assert.deepEqual(projectStatusCounts(release.id), [{ status: "Shipped", count: 1 }]);
  const reset = configureProject(release.id, projectConfigSchema.parse({ statuses: [
    { name: "Not started", group: "todo" }, { name: "In progress", group: "doing" }, { name: "Done", group: "done" },
  ], fields: [] }), release.revision);
  assert.equal(getNote(task.id)?.properties.status, "Shipped");
  assert.equal(listTasks(reset.id).tasks[0].status_group, null);
  assert.throws(() => configureProject(reset.id, projectConfigSchema.parse({ statuses: reset.statuses, fields: reset.fields }), release.revision));
});
