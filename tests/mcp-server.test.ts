import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createFolder, folderTree } from "../src/features/organization/folders";
import { createMcpServer } from "../src/mcp/create-server";
import { getDb } from "../src/lib/db";
import { enableProject, listProjects } from "../src/features/tasks/projects";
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
  assert.ok(!names.includes("update_task"));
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
  assert.ok(!writeNames.includes("list_tasks"));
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
  assert.throws(() => updateNote(original.id, { folder: "Wrong", properties: { task_project_id: original.id } }), /active project/);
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
