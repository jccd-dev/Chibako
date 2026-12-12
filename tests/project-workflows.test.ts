import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { getDb } from "../src/lib/db";
import { createNote, getNote, updateNote } from "../src/lib/notes";
import { configureProject, enableProject, getProject } from "../src/features/tasks/projects";
import { projectConfigSchema } from "../src/features/tasks/project-config";
import { listTasks } from "../src/features/tasks/tasks";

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
    fields: [{ name: "source", type: "string" }],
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

  const moved = updateNote(task.id, { properties: { task_project_id: research.id, status: "Answered" } })!;
  assert.deepEqual(moved.properties, { ...before!.properties, task_project_id: research.id, status: "Answered" });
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
