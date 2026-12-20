import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { saveCollection, saveLocalFields } from "../src/features/collections/collections";
import { createFolder, folderTree } from "../src/features/organization/folders";
import { createMcpServer } from "../src/mcp/create-server";
import { getDb } from "../src/lib/db";
import { summarizeHome } from "../src/features/home/home-summary";
import { configureProject, enableProject, listProjects } from "../src/features/tasks/projects";
import { listTasks } from "../src/features/tasks/tasks";
import { createNote, deleteNote, getNote, getOutlinks, restoreNote, searchNotes, updateNote } from "../src/lib/notes";

const vault = mkdtempSync(join(tmpdir(), "chibako-mcp-server-test-"));
process.env.CHIBAKO_DATA_DIR = vault;

async function connect(scopes: string[] | null, exposure: "local" | "remote") {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer({ scopes, exposure });
  const client = new Client({ name: "test", version: "1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server };
}

before(() => getDb());
after(() => {
  getDb().close();
  rmSync(vault, { recursive: true, force: true });
});

test("remote catalogs are scope-filtered and exclude embedding maintenance", async () => {
  createNote({ title: "Graph B", folder: "Pagination", content: "target" });
  createNote({ title: "Graph A", folder: "Pagination", content: "[[Graph B]]" });
  const readOnly = await connect(["notes:read", "search:read", "schema:read"], "remote");
  const tools = await readOnly.client.listTools();
  const names = tools.tools.map((tool) => tool.name);

  assert.ok(names.includes("list_notes"));
  assert.ok(names.includes("list_tasks"));
  for (const name of ["create_task", "move_task", "update_task"]) assert.ok(!names.includes(name));
  assert.ok(names.includes("get_knowledge_schema"));
  assert.ok(names.includes("embedding_status"));
  assert.ok(!names.includes("create_note"));
  assert.ok(!names.includes("purge_note"));
  assert.ok(!names.includes("index_embeddings"));
  assert.equal(tools.tools.find((tool) => tool.name === "list_notes")?.annotations?.readOnlyHint, true);
  const graph = await readOnly.client.callTool({ name: "get_graph", arguments: { folder: "Pagination", limit: 1, offset: 0 } });
  assert.deepEqual(graph.structuredContent, {
    node_count: 1,
    link_count: 1,
    notes: [{ id: (graph.structuredContent as { notes: Array<{ id: string }> }).notes[0].id, title: "Graph A", folder: "Pagination", kind: "note" }],
    links: [{ source: "Graph A", target: "Graph B" }],
    total_nodes: 2,
  });

  await readOnly.client.close();
  await readOnly.server.close();
});

test("purge requires its own scope and local MCP retains embedding indexing", async () => {
  const writeOnly = await connect(["notes:write"], "remote");
  const writeNames = (await writeOnly.client.listTools()).tools.map((tool) => tool.name);
  assert.ok(writeNames.includes("create_note"));
  assert.ok(writeNames.includes("update_task"));
  for (const name of ["list_tasks", "get_task", "get_task_overview", "list_projects", "get_project"]) assert.ok(!writeNames.includes(name));
  assert.ok(!writeNames.includes("purge_note"));
  assert.equal((await writeOnly.client.listTools()).tools.find((tool) => tool.name === "delete_note")?.annotations?.destructiveHint, false);
  const created = await writeOnly.client.callTool({ name: "create_note", arguments: { title: "Remote", content: "# Remote" } });
  assert.equal(created.isError, undefined);
  assert.deepEqual(JSON.parse((created.content as Array<{ text: string }>)[0].text), created.structuredContent);
  await writeOnly.client.close();
  await writeOnly.server.close();

  const purge = await connect(["notes:purge"], "remote");
  const purgeTool = (await purge.client.listTools()).tools.find((tool) => tool.name === "purge_note");
  assert.equal(purgeTool?.annotations?.destructiveHint, true);
  await purge.client.close();
  await purge.server.close();

  const local = await connect(null, "local");
  assert.ok((await local.client.listTools()).tools.some((tool) => tool.name === "index_embeddings"));
  await local.client.close();
  await local.server.close();
});

test("delete_folder needs notes:write and refuses folders with live notes", async () => {
  const reader = await connect(["notes:read"], "remote");
  assert.ok(!(await reader.client.listTools()).tools.some((tool) => tool.name === "delete_folder"));
  await reader.client.close();
  await reader.server.close();

  const writer = await connect(["notes:write"], "remote");
  await writer.client.callTool({ name: "create_note", arguments: { title: "Folder resident", folder: "Tool/Busy", content: "kept" } });
  const refused = await writer.client.callTool({ name: "delete_folder", arguments: { path: "Tool/Busy" } });
  assert.equal(refused.isError, true);
  assert.match((refused.content as Array<{ text: string }>)[0].text, /live notes/);

  createFolder("Tool/Empty");
  const deleted = await writer.client.callTool({ name: "delete_folder", arguments: { path: "Tool/Empty" } });
  assert.equal(deleted.isError, undefined);
  assert.deepEqual(deleted.structuredContent, { deleted: "Tool/Empty", parent: "Tool" });
  assert.ok(!folderTree().includes("Tool/Empty"));
  await writer.client.close();
  await writer.server.close();
});

test("project membership follows note IDs and status writes reject stale revisions", async () => {
  const first = createNote({ title: "First project", content: "Project brief" });
  const second = createNote({ title: "Second project" });
  const original = createNote({ title: "Inbox item", folder: "Elsewhere", content: "Keep this [[Second project]]", properties: { type: "task", status: "Not started", custom: "keep" } });
  enableProject(first.id);
  enableProject(second.id);
  assert.equal(getNote(first.id)?.content, "Project brief");
  assert.deepEqual(listTasks(null).tasks.map((task) => task.id), [original.id]);
  assert.throws(() => updateNote(original.id, { folder: "Wrong", properties: { task_project_id: original.id } }), /active task page/);
  assert.deepEqual(getNote(original.id), original);
  updateNote(original.id, { properties: { task_project_id: first.id } });
  updateNote(first.id, { title: "Renamed", folder: "Moved" });
  const task = updateNote(original.id, { title: "Moved task", folder: "Another" })!;
  assert.equal(listTasks(null).tasks.length, 0);
  assert.equal(listTasks(second.id).tasks.length, 0);
  assert.equal(listProjects().find((p) => p.id === first.id)?.title, "Renamed");
  const { client, server } = await connect(["notes:read", "notes:write"], "remote");
  try {
    const result = await client.callTool({ name: "list_tasks", arguments: { project_id: first.id } });
    assert.deepEqual(result.structuredContent, { tasks: [{
      id: task.id, title: "Moved task", folder: "Another", project_id: first.id, status: "Not started", content_revision: task.content_revision, status_group: "todo",
    }], more: false });
    const args = { id: task.id, expected_revision: task.content_revision };
    const change = (status: string) => client.callTool({ name: "update_task", arguments: { ...args, status } });
    assert.equal((await change("Unknown")).isError, true);
    assert.equal((await change("Done")).isError, undefined);
    assert.equal((await change("In progress")).isError, true);
    assert.throws(() => updateNote(task.id, { content: task.content + " draft", expected_revision: task.content_revision }), /changed elsewhere/);
    const saved = getNote(task.id)!;
    assert.deepEqual(saved.properties, { ...task.properties, status: "Done" });
    assert.ok(saved.content.endsWith("Keep this [[Second project]]"));
    assert.equal(getOutlinks(task.id)[0].target_id, second.id);
    assert.equal(searchNotes("Moved task")[0].id, task.id);
    deleteNote(first.id);
    assert.ok(!listProjects().some((p) => p.id === first.id));
    assert.deepEqual(getNote(task.id), saved);
    restoreNote(first.id);
    assert.equal(listTasks(first.id).tasks[0].id, task.id);
  } finally {
    await client.close();
    await server.close();
  }
});


test("contextual property definitions share collection choices and require note read access", async () => {
  createFolder("MCP collection");
  saveCollection("MCP collection", 0, { enabled: true, fields: [{ name: "stage", type: "select", options: ["Idea", "Published"] }], views: [] });
  const note = createNote({ title: "Collection member", folder: "MCP collection" });
  saveLocalFields(note.id, 0, [{ name: "reviewer", type: "string" }]);
  const schema = await connect(["schema:read"], "remote");
  const reader = await connect(["notes:read"], "remote");
  try {
    const global = await schema.client.callTool({ name: "get_property_defs", arguments: {} });
    assert.equal(global.isError, undefined);
    assert.equal((global.structuredContent as { properties: Array<{ name: string }> }).properties.some((d) => d.name === "stage"), false);
    const denied = await schema.client.callTool({ name: "get_property_defs", arguments: { note_id: note.id } });
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent, undefined);
    const read = async (context: { note_id?: string; folder?: string }) => reader.client.callTool({ name: "get_property_defs", arguments: context });
    const effective = (await read({ note_id: note.id })).structuredContent as { properties: Array<{ name: string; source: string; options?: string[] }> };
    assert.deepEqual(effective.properties.find((d) => d.name === "stage"), { name: "stage", type: "select", options: ["Idea", "Published"], source: "collection" });
    assert.equal(effective.properties.find((d) => d.name === "reviewer")?.source, "note");
    const folder = (await read({ folder: "MCP collection" })).structuredContent as typeof effective;
    assert.equal(folder.properties.some((d) => d.name === "stage"), true);
    assert.equal(folder.properties.some((d) => d.name === "reviewer"), false);
    for (const context of [{ note_id: note.id, folder: "MCP collection" }, { note_id: "" }, { folder: "" }, { note_id: "missing" }]) {
      assert.equal((await read(context)).isError, true);
    }
  } finally {
    await schema.client.close(); await schema.server.close();
    await reader.client.close(); await reader.server.close();
  }
});

test("generic MCP note writes reject invalid task statuses without partial changes", async () => {
  const note = createNote({ title: "MCP conversion", properties: { status: "Draft" } });
  const writer = await connect(["notes:write"], "remote");
  try {
    for (const name of ["update_note", "set_properties"]) {
      const result = await writer.client.callTool({ name, arguments: { id: note.id, properties: { type: "task" } } });
      assert.equal(result.isError, true);
      assert.match((result.content as Array<{ text: string }>)[0].text, /Choose a task status/);
      assert.equal(getNote(note.id)?.properties.type, undefined);
    }
    const project = createNote({title:"MCP project"});
    enableProject(project.id);
    const created = await writer.client.callTool({ name: "create_note", arguments: { title: "Invalid task", content: "", properties: { type: "task", task_project_id: project.id, status: "Draft" } } });
    assert.equal(created.isError, true);
    assert.equal(searchNotes("Invalid task").length, 0);
  } finally { await writer.client.close(); await writer.server.close(); }
});

test("task tools share workflow, field, date and completion rules with Home", async () => {
  const project = createNote({ title: "Delivery" });
  enableProject(project.id);
  const config = configureProject(project.id, {
    statuses: [{ name: "Queued", group: "todo" }, { name: "Shipped", group: "done" }],
    fields: [{ name: "points", type: "number" }, { name: "ready", type: "checkbox" }],
  }, 1);
  const { client, server } = await connect(["notes:read", "notes:write"], "remote");
  const call = async (name: string, args: object) => CallToolResultSchema.parse(await client.callTool({ name, arguments: { ...args } }));
  const project_id = project.id;
  try {
    const source = createNote({ title: "Unestimated", properties: { type: "task", points: "unknown" } });
    const transfer = { id: source.id, expected_revision: source.content_revision, project_id, status: "Queued" };
    assert.equal((await call("move_task", transfer)).isError, true);
    assert.equal((await call("move_task", { ...transfer, fields: { points: null } })).isError, undefined);
    assert.deepEqual(getNote(source.id)?.properties, { type: "task", task_project_id: project_id, status: "Queued" });
    deleteNote(source.id);
    assert.equal((await call("list_projects", { limit: 1 })).structuredContent?.more, true);
    assert.deepEqual((await call("get_project", { id: project_id })).structuredContent, config);
    const created = await call("create_task", { title: "Package", project_id, date: "2026-12-10", end_date: "2026-12-12",
      priority: "High", fields: { points: 1, ready: true } });
    assert.ok(created.structuredContent);
    const { id, content_revision } = created.structuredContent;
    assert.equal(typeof id, "string");
    const original = getNote(String(id))!;
    assert.equal(original.properties.status, "Queued");
    const patch = { id, expected_revision: content_revision };
    for (const change of [{ date: "2026-02-30" }, { end_date: "2026-12-01" }, { fields: { points: "bad" } },
      { fields: { type: "note" } }, { priority: "invalid" }, {}]) {
      assert.equal((await call("update_task", { ...patch, ...change })).isError, true);
    }
    const move = { ...patch, project_id: null };
    assert.match(JSON.stringify((await call("move_task", move)).content), /Not started/);
    assert.deepEqual(getNote(original.id), original);
    const today = "2026-12-19";
    const fixtures = [original, ...["2026-12-19", "2026-12-25", "2026-12-26", undefined].map((date, i) =>
      createNote({ title: "Delivery " + i, properties: { type: "task", task_project_id: project_id, ...(date && { date }) } }))];
    const home = summarizeHome(fixtures, today, { projects: [config], statusOptions: [], bookmarks: [], memoryFolder: null, bookkeepingIds: [] });
    assert.deepEqual((await call("get_task_overview", { project_id, today })).structuredContent, {
      total: 5, completed: 0, unfinished: home.openTasks, overdue: home.overdue.length, due_today: home.dueToday, upcoming: home.upcoming.length,
    });
    const filters = { project_id, priority: "High", status: "Queued", status_group: "todo", completed: false,
      from: "2026-12-12", to: "2026-12-13", fields: { points: 1, ready: true } };
    const tasks = async (args: object) => (await call("list_tasks", args)).structuredContent?.tasks;
    assert.deepEqual(await tasks(filters), [{ id, folder: "Tasks", title: "Package", status: "Queued", status_group: "todo",
      content_revision, project_id, date: "2026-12-10", end_date: "2026-12-12", priority: "High" }]);
    assert.deepEqual(await tasks({ ...filters, fields: { ready: 1 } }), []);
    assert.deepEqual(await tasks({ ...filters, from: "2026-12-13" }), []);
    assert.equal((await call("list_tasks", { from: today, to: "2026-12-12" })).isError, true);
    const done = await call("update_task", { ...patch, status: "Shipped", fields: { points: 2 } });
    assert.equal(done.isError, undefined);
    assert.equal((await call("get_task_overview", { project_id, today, completed: true })).structuredContent?.total, 1);
    assert.deepEqual(await tasks({ project_id, status: "Done" }), []);
    assert.equal((await call("get_task", { id })).structuredContent?.status_group, "done");
    const moved = await call("move_task", { ...move, expected_revision: done.structuredContent?.content_revision, status: "Done" });
    assert.equal(moved.isError, undefined);
    const saved = getNote(original.id)!;
    assert.equal(saved.folder, "Tasks");
    assert.deepEqual(saved.properties, { type: "task", status: "Done", points: 2, ready: true, priority: "High", date: "2026-12-10", end_date: "2026-12-12" });
  } finally {
    await client.close();
    await server.close();
  }
});

test("legacy Inbox status groups agree with completed filters and task details", async () => {
  const note = createNote({ title: "Legacy Inbox", properties: { type: "task", status: "done" } });
  const { client, server } = await connect(null, "local");
  try {
    const result = await client.callTool({ name: "list_tasks", arguments: { project_id: null, status_group: "done", status: "done" } });
    assert.deepEqual(result.structuredContent, { more: false, tasks: [{
      id: note.id, title: note.title, folder: "", status: "done", project_id: null, content_revision: 1, status_group: "done",
    }] });
    const task = await client.callTool({ name: "get_task", arguments: { id: note.id } });
    assert.equal(CallToolResultSchema.parse(task).structuredContent?.status_group, "done");
  } finally {
    await client.close();
    await server.close();
  }
});
