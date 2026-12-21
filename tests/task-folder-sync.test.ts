import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { getDb } from "../src/lib/db";
import { createNote, getNote, getOutlinks, noteRevision, updateNote } from "../src/lib/notes";
import { applyFrontmatter, parseFrontmatter } from "../src/lib/markdown";
import { createFolder, folderTree } from "../src/features/organization/folders";
import { organizeNotes } from "../src/features/organization/note-batch";
import { createEditorSessionController } from "../src/features/notes/editor/editor-session-controller";
import { configureProject, enableProject } from "../src/features/tasks/projects";
import { managedTaskFolder, projectFolderForManagedTaskFolder, ROOT_TASK_FOLDER } from "../src/features/tasks/workflow";
import { listTasks, openTaskPage, saveTask } from "../src/features/tasks/tasks";
import { createMcpServer } from "../src/mcp/create-server";

const vault = mkdtempSync(join(tmpdir(), "chibako-task-folder-sync-"));
process.env.CHIBAKO_DATA_DIR = vault;

async function connect(scopes: string[] | null = ["notes:read", "notes:write"]) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer({ scopes, exposure: "remote" });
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

test("managedTaskFolder derives the direct Tasks/ child of a project's folder or root Tasks/", () => {
  assert.equal(managedTaskFolder(null), ROOT_TASK_FOLDER);
  assert.equal(managedTaskFolder(undefined), ROOT_TASK_FOLDER);
  assert.equal(managedTaskFolder({ folder: "" }), ROOT_TASK_FOLDER);
  assert.equal(managedTaskFolder({ folder: "/" }), ROOT_TASK_FOLDER);
  assert.equal(managedTaskFolder({ folder: "Acme" }), "Acme/Tasks");
  assert.equal(managedTaskFolder({ folder: "Projects/Chibako" }), "Projects/Chibako/Tasks");
  assert.equal(managedTaskFolder({ folder: "/Projects/Chibako/" }), "Projects/Chibako/Tasks");
});

test("Slice 1: create_task places project tasks in their managed folder, unassigned in root Tasks/, and honors explicit folders", async () => {
  const chibakoId = openTaskPage("Projects/Chibako");
  const aparadorId = openTaskPage("Projects/Aparador");
  // Rename the task page to verify resolution uses identity and folder, independent of title.
  updateNote(chibakoId, { title: "Chibako Roadmap" });

  const { client, server } = await connect();
  const call = async (name: string, args: object) => CallToolResultSchema.parse(await client.callTool({ name, arguments: { ...args } }));
  try {
    const tools = await client.listTools();
    const createTool = tools.tools.find((t) => t.name === "create_task");
    assert.ok(createTool?.description?.includes("task page's Tasks/"));

    const projectCreated = await call("create_task", { title: "Ship sync", project_id: chibakoId });
    assert.equal(projectCreated.isError, undefined);
    const projectTask = getNote(String(projectCreated.structuredContent?.id))!;
    assert.equal(projectTask.folder, "Projects/Chibako/Tasks");
    assert.equal(projectTask.properties.task_project_id, chibakoId);
    assert.ok(folderTree().includes("Projects/Chibako/Tasks"));

    const unassigned = await call("create_task", { title: "General errand" });
    assert.equal(unassigned.isError, undefined);
    const unassignedTask = getNote(String(unassigned.structuredContent?.id))!;
    assert.equal(unassignedTask.folder, "Tasks");
    assert.equal(unassignedTask.properties.task_project_id, undefined);

    const nullProject = await call("create_task", { title: "Explicit null project", project_id: null });
    assert.equal(nullProject.isError, undefined);
    assert.equal(getNote(String(nullProject.structuredContent?.id))?.folder, "Tasks");

    // Explicit folder overrides default placement and does not apply reverse assignment on creation.
    const explicitCustom = await call("create_task", { title: "Custom spot", project_id: chibakoId, folder: "Manual/Shelf" });
    assert.equal(explicitCustom.isError, undefined);
    const customTask = getNote(String(explicitCustom.structuredContent?.id))!;
    assert.equal(customTask.folder, "Manual/Shelf");
    assert.equal(customTask.properties.task_project_id, chibakoId);

    const explicitOtherManaged = await call("create_task", {
      title: "Cross-filed on create",
      project_id: chibakoId,
      folder: "Projects/Aparador/Tasks",
    });
    assert.equal(explicitOtherManaged.isError, undefined);
    const crossTask = getNote(String(explicitOtherManaged.structuredContent?.id))!;
    assert.equal(crossTask.folder, "Projects/Aparador/Tasks");
    assert.equal(crossTask.properties.task_project_id, chibakoId);

    const explicitUnassignedInManaged = await call("create_task", {
      title: "Unassigned in managed on create",
      folder: "Projects/Aparador/Tasks",
    });
    assert.equal(explicitUnassignedInManaged.isError, undefined);
    const unassignedCross = getNote(String(explicitUnassignedInManaged.structuredContent?.id))!;
    assert.equal(unassignedCross.folder, "Projects/Aparador/Tasks");
    assert.equal(unassignedCross.properties.task_project_id, undefined);

    const explicitRoot = await call("create_task", { title: "Vault root task", project_id: aparadorId, folder: "" });
    assert.equal(explicitRoot.isError, undefined);
    assert.equal(getNote(String(explicitRoot.structuredContent?.id))?.folder, "");

    // Duplicate title in the managed folder is rejected without overwriting.
    assert.throws(() => saveTask({ title: "Ship sync", project_id: chibakoId }), /already exists/);
    assert.equal(getNote(projectTask.id)?.content_revision, projectTask.content_revision);

    // Ordinary createNote preserves its explicit/default folder.
    const ordinary = createNote({ title: "Ordinary note", folder: "Projects/Chibako/Tasks" });
    assert.equal(ordinary.properties.type, undefined);
    assert.equal(ordinary.properties.task_project_id, undefined);
  } finally {
    await client.close();
    await server.close();
  }
});

test("Slice 2: assignment changes relocate managed and legacy root tasks, preserve manual folders, and roll back on conflicts", async () => {
  const alphaId = openTaskPage("Work/Alpha");
  const betaId = openTaskPage("Work/Beta");
  configureProject(betaId, {
    statuses: [{ name: "Queued", group: "todo" }, { name: "Shipped", group: "done" }],
    fields: [{ name: "channel", type: "select", options: ["Web"] }],
  }, 1);

  const { client, server } = await connect();
  const call = async (name: string, args: object) => CallToolResultSchema.parse(await client.callTool({ name, arguments: { ...args } }));
  try {
    // 1. Post-autosave selection: created unassigned in root Tasks/, then assigned via content frontmatter update.
    const postAutosave = createNote({
      title: "Drafted first",
      folder: "Tasks",
      content: "Body with [[Alpha - Tasks]]",
      properties: { type: "task", status: "Not started", priority: "High" },
    });
    const refNote = createNote({ title: "Referrer", content: "See [[Tasks/Drafted first]]" });
    const assigned = updateNote(postAutosave.id, {
      content: applyFrontmatter(postAutosave.content, { task_project_id: alphaId }),
      expected_revision: postAutosave.content_revision,
    })!;
    assert.equal(assigned.id, postAutosave.id);
    assert.equal(assigned.folder, "Work/Alpha/Tasks");
    assert.equal(assigned.properties.task_project_id, alphaId);
    assert.equal(assigned.properties.priority, "High");
    assert.match(assigned.content, /Body with \[\[Alpha - Tasks\]\]/);
    assert.equal(getOutlinks(assigned.id)[0]?.target_id, alphaId);
    assert.match(getNote(refNote.id)!.content, /\[\[Work\/Alpha\/Tasks\/Drafted first\]\]/);

    // Editor session controller syncs server-relocated folder when no local folder patch is pending.
    const controller = createEditorSessionController(postAutosave, {
      save: async () => assigned,
      onSaved: () => {},
      onError: () => {},
    });
    controller.patch({ content: applyFrontmatter(postAutosave.content, { task_project_id: alphaId }) });
    await controller.persist();
    assert.equal(controller.getSnapshot().folder, "Work/Alpha/Tasks");

    // 2. Project switch via MCP move_task (Alpha -> Beta) and clearing (Beta -> root Tasks/).
    const switched = await call("move_task", {
      id: assigned.id,
      expected_revision: assigned.content_revision,
      project_id: betaId,
      status: "Queued",
    });
    assert.equal(switched.isError, undefined);
    const inBeta = getNote(assigned.id)!;
    assert.equal(inBeta.folder, "Work/Beta/Tasks");
    assert.equal(inBeta.properties.task_project_id, betaId);
    assert.equal(inBeta.properties.status, "Queued");

    const cleared = await call("move_task", {
      id: inBeta.id,
      expected_revision: inBeta.content_revision,
      project_id: null,
      status: "Not started",
    });
    assert.equal(cleared.isError, undefined);
    const backInRoot = getNote(assigned.id)!;
    assert.equal(backInRoot.folder, "Tasks");
    assert.equal(backInRoot.properties.task_project_id, undefined);
    assert.equal(listTasks(null).tasks.filter((t) => t.id === assigned.id).length, 1);

    // 3. Legacy root task: assigned to Alpha but stored in root Tasks/.
    const legacyRoot = createNote({
      title: "Legacy root task",
      folder: "Tasks",
      properties: { type: "task", task_project_id: alphaId, status: "Not started" },
    });
    // Ordinary edit never reorganizes it.
    const editedLegacy = updateNote(legacyRoot.id, { properties: { status: "In progress" } })!;
    assert.equal(editedLegacy.folder, "Tasks");
    // Reassigning to Beta relocates it from root Tasks/ to Work/Beta/Tasks.
    const movedLegacy = await call("move_task", {
      id: legacyRoot.id,
      expected_revision: editedLegacy.content_revision,
      project_id: betaId,
      status: "Queued",
    });
    assert.equal(movedLegacy.isError, undefined);
    assert.equal(getNote(legacyRoot.id)?.folder, "Work/Beta/Tasks");

    // 4. Manually filed notes outside managed folders stay put on assignment changes.
    for (const manualFolder of ["Notes/Manual", "", "Unrelated/Tasks"]) {
      const manual = createNote({
        title: `Manual ${manualFolder || "root"}`,
        folder: manualFolder,
        properties: { type: "task", status: "Not started" },
      });
      const movedManual = await call("move_task", {
        id: manual.id,
        expected_revision: manual.content_revision,
        project_id: alphaId,
      });
      assert.equal(movedManual.isError, undefined);
      assert.equal(getNote(manual.id)?.folder, manualFolder);
      const clearedManual = await call("move_task", {
        id: manual.id,
        expected_revision: getNote(manual.id)!.content_revision,
        project_id: null,
      });
      assert.equal(clearedManual.isError, undefined);
      assert.equal(getNote(manual.id)?.folder, manualFolder);
    }

    // Turning an existing note into a task preserves its location.
    const ordinary = createNote({ title: "Turn me", folder: "Areas/Desk", content: "Details" });
    const converted = updateNote(ordinary.id, { properties: { type: "task", status: "Not started", task_project_id: alphaId } })!;
    assert.equal(converted.folder, "Areas/Desk");

    // 5. Rollback on conflicts: incompatible status, incompatible field, title collision, stale revision.
    const conflictSource = createNote({
      title: "Collide me",
      folder: "Work/Alpha/Tasks",
      properties: { type: "task", task_project_id: alphaId, status: "Not started", channel: "iOS" },
    });
    const beforeConflict = getNote(conflictSource.id)!;

    // Incompatible status
    const badStatus = await call("move_task", {
      id: conflictSource.id,
      expected_revision: beforeConflict.content_revision,
      project_id: betaId,
    });
    assert.equal(badStatus.isError, true);
    assert.deepEqual(getNote(conflictSource.id), beforeConflict);

    // Incompatible destination field
    const badField = await call("move_task", {
      id: conflictSource.id,
      expected_revision: beforeConflict.content_revision,
      project_id: betaId,
      status: "Queued",
    });
    assert.equal(badField.isError, true);
    assert.deepEqual(getNote(conflictSource.id), beforeConflict);

    // Title collision in destination managed folder
    createNote({ title: "Collide me", folder: "Work/Beta/Tasks", content: "Existing blocker" });
    const collided = await call("move_task", {
      id: conflictSource.id,
      expected_revision: beforeConflict.content_revision,
      project_id: betaId,
      status: "Queued",
      fields: { channel: "Web" },
    });
    assert.equal(collided.isError, true);
    assert.deepEqual(getNote(conflictSource.id), beforeConflict);

    // Stale revision
    const stale = await call("move_task", {
      id: conflictSource.id,
      expected_revision: beforeConflict.content_revision + 99,
      project_id: null,
    });
    assert.equal(stale.isError, true);
    assert.deepEqual(getNote(conflictSource.id), beforeConflict);
  } finally {
    await client.close();
    await server.close();
  }
});

test("Slice 3: deliberate note moves apply inverse assignment atomically via sidebar batch move and updateNote/MCP", async () => {
  assert.equal(projectFolderForManagedTaskFolder("Tasks"), null);
  assert.equal(projectFolderForManagedTaskFolder("Projects/Chibako/Tasks"), "Projects/Chibako");
  assert.equal(projectFolderForManagedTaskFolder("Projects/Chibako/Tasks/Sub"), null);
  assert.equal(projectFolderForManagedTaskFolder("Projects/Chibako/MyTasks"), null);

  const chibakoId = openTaskPage("RoundTrip/Chibako");
  const aparadorId = openTaskPage("RoundTrip/Aparador");
  const strictId = openTaskPage("RoundTrip/Strict");
  configureProject(strictId, {
    statuses: [{ name: "Triage", group: "todo" }, { name: "Released", group: "done" }],
    fields: [{ name: "tier", type: "select", options: ["Core"] }],
  }, 1);
  // Rename task pages to verify folder-based resolution ignores page titles.
  updateNote(chibakoId, { title: "Chibako Board" });
  updateNote(aparadorId, { title: "Aparador Board" });

  const { client, server } = await connect();
  const call = async (name: string, args: object) => CallToolResultSchema.parse(await client.callTool({ name, arguments: { ...args } }));
  try {
    // Full round trip: create in Chibako -> drag to Aparador/Tasks -> clear to root Tasks/ -> check global view once.
    const created = await call("create_task", { title: "Roundtrip item", project_id: chibakoId });
    const id = String(created.structuredContent?.id);
    const initial = getNote(id)!;
    assert.equal(initial.folder, "RoundTrip/Chibako/Tasks");
    assert.equal(initial.properties.task_project_id, chibakoId);

    // Drag (batch move) into RoundTrip/Aparador/Tasks commits location + assignment together in one revision bump.
    organizeNotes({ action: "move", ids: [id], folder: "RoundTrip/Aparador/Tasks" });
    const afterDrag = getNote(id)!;
    assert.equal(afterDrag.folder, "RoundTrip/Aparador/Tasks");
    assert.equal(afterDrag.properties.task_project_id, aparadorId);
    assert.equal(afterDrag.content_revision, initial.content_revision + 1);
    assert.equal(listTasks(chibakoId).tasks.some((t) => t.id === id), false);
    assert.equal(listTasks(aparadorId).tasks.some((t) => t.id === id), true);

    // Clear assignment -> returns to root Tasks/.
    const cleared = await call("move_task", {
      id,
      expected_revision: afterDrag.content_revision,
      project_id: null,
    });
    assert.equal(cleared.isError, undefined);
    const inRoot = getNote(id)!;
    assert.equal(inRoot.folder, "Tasks");
    assert.equal(inRoot.properties.task_project_id, undefined);
    assert.equal(listTasks().tasks.filter((t) => t.id === id).length, 1);

    // Repeat reverse move through MCP update_note: root Tasks/ -> RoundTrip/Chibako/Tasks -> root Tasks/.
    const movedByMcp = await call("update_note", {
      id,
      folder: "RoundTrip/Chibako/Tasks",
      expected_revision: noteRevision(inRoot),
    });
    assert.equal(movedByMcp.isError, undefined);
    const mcpAssigned = getNote(id)!;
    assert.equal(mcpAssigned.folder, "RoundTrip/Chibako/Tasks");
    assert.equal(mcpAssigned.properties.task_project_id, chibakoId);

    const movedToRootByMcp = await call("update_note", {
      id,
      folder: "Tasks",
      expected_revision: noteRevision(mcpAssigned),
    });
    assert.equal(movedToRootByMcp.isError, undefined);
    assert.equal(getNote(id)?.folder, "Tasks");
    assert.equal(getNote(id)?.properties.task_project_id, undefined);

    // Moving into an unrelated folder named Tasks or another non-managed folder preserves assignment.
    createFolder("UnrelatedArea/Tasks");
    updateNote(id, { properties: { task_project_id: chibakoId } });
    assert.equal(getNote(id)?.folder, "RoundTrip/Chibako/Tasks");

    organizeNotes({ action: "move", ids: [id], folder: "UnrelatedArea/Tasks" });
    assert.equal(getNote(id)?.folder, "UnrelatedArea/Tasks");
    assert.equal(getNote(id)?.properties.task_project_id, chibakoId);

    updateNote(id, { folder: "RoundTrip/Aparador/Tasks/Nested" });
    assert.equal(getNote(id)?.folder, "RoundTrip/Aparador/Tasks/Nested");
    assert.equal(getNote(id)?.properties.task_project_id, chibakoId);

    // Moving ordinary notes into a project's Tasks/ folder never converts them into tasks.
    const ordinary = createNote({ title: "Meeting notes", folder: "InboxNotes", content: "Just notes" });
    organizeNotes({ action: "move", ids: [ordinary.id], folder: "RoundTrip/Chibako/Tasks" });
    const movedOrdinary = getNote(ordinary.id)!;
    assert.equal(movedOrdinary.folder, "RoundTrip/Chibako/Tasks");
    assert.equal(movedOrdinary.properties.type, undefined);
    assert.equal(movedOrdinary.properties.task_project_id, undefined);

    // Incompatible workflow blocks both batch move (rolling back entire batch) and updateNote.
    const buddy = createNote({ title: "Batch buddy", folder: "InboxNotes", content: "Keep atomic" });
    const incompatibleTask = createNote({
      title: "Incompatible move",
      folder: "RoundTrip/Chibako/Tasks",
      properties: { type: "task", task_project_id: chibakoId, status: "Not started", tier: "Legacy" },
    });
    const beforeIncompatible = getNote(incompatibleTask.id)!;
    assert.throws(
      () => organizeNotes({ action: "move", ids: [buddy.id, incompatibleTask.id], folder: "RoundTrip/Strict/Tasks" }),
      /Choose a task status for Strict - Tasks: Triage, Released/,
    );
    assert.equal(getNote(buddy.id)?.folder, "InboxNotes");
    assert.deepEqual(getNote(incompatibleTask.id), beforeIncompatible);

    // Resolving status alone still rejects incompatible field.
    assert.throws(
      () => updateNote(incompatibleTask.id, { folder: "RoundTrip/Strict/Tasks", properties: { status: "Triage" } }),
      /Choose a valid tier for Strict - Tasks/,
    );
    assert.deepEqual(getNote(incompatibleTask.id), beforeIncompatible);

    // Resolving both status and field succeeds in one atomic write.
    const resolvedMove = updateNote(incompatibleTask.id, {
      folder: "RoundTrip/Strict/Tasks",
      properties: { status: "Triage", tier: "Core" },
    })!;
    assert.equal(resolvedMove.folder, "RoundTrip/Strict/Tasks");
    assert.equal(resolvedMove.properties.task_project_id, strictId);
    assert.equal(resolvedMove.properties.status, "Triage");
    assert.equal(resolvedMove.properties.tier, "Core");

    // Moving back to root Tasks/ with custom status "Triage" is rejected until status is compatible.
    const beforeRootReject = getNote(incompatibleTask.id)!;
    assert.throws(
      () => organizeNotes({ action: "move", ids: [incompatibleTask.id], folder: "Tasks" }),
      /Choose a task status: Not started, In progress, Done/,
    );
    assert.deepEqual(getNote(incompatibleTask.id), beforeRootReject);

    // Duplicate title in destination rejects move without changing folder or assignment.
    createNote({ title: "Dup task", folder: "RoundTrip/Aparador/Tasks", content: "Existing" });
    const dupSource = createNote({
      title: "Dup task",
      folder: "RoundTrip/Chibako/Tasks",
      properties: { type: "task", task_project_id: chibakoId, status: "Not started" },
    });
    const beforeDup = getNote(dupSource.id)!;
    assert.throws(
      () => organizeNotes({ action: "move", ids: [dupSource.id], folder: "RoundTrip/Aparador/Tasks" }),
      /already exists/,
    );
    assert.deepEqual(getNote(dupSource.id), beforeDup);
    assert.throws(
      () => updateNote(dupSource.id, { folder: "RoundTrip/Aparador/Tasks" }),
      /already exists/,
    );
    assert.deepEqual(getNote(dupSource.id), beforeDup);
  } finally {
    await client.close();
    await server.close();
  }
});

test("Review regressions: drawer create collision, ambiguous managed folders, quoted frontmatter round-trip, and redundant echoed fields", async () => {
  const alphaId = openTaskPage("Review/Alpha");
  const betaId = openTaskPage("Review/Beta");

  // 1. Drawer path (createNote) rejects duplicate (folder, title) for tasks with 409 without creating duplicates.
  const first = createNote({
    title: "Unique drawer task",
    folder: "Review/Alpha/Tasks",
    properties: { type: "task", task_project_id: alphaId, status: "Not started" },
  });
  assert.throws(
    () => createNote({
      title: "Unique drawer task",
      folder: "Review/Alpha/Tasks",
      properties: { type: "task", task_project_id: alphaId, status: "Not started" },
    }),
    (error: { status?: number; message?: string }) => error.status === 409 && /already exists/.test(error.message ?? ""),
  );
  assert.equal(listTasks(alphaId).tasks.filter((t) => t.title === "Unique drawer task").length, 1);
  assert.equal(getNote(first.id)?.content_revision, first.content_revision);

  // 2. Ambiguous managed folder (>1 active task page in parent) rejects inverse task moves with 409, while ordinary notes still move.
  const ambigA = createNote({ title: "Zeta page", folder: "Review/Ambig" });
  const ambigB = createNote({ title: "Alpha page", folder: "Review/Ambig" });
  enableProject(ambigA.id);
  enableProject(ambigB.id);
  const ambigTask = createNote({
    title: "Ambiguous drop",
    folder: "Tasks",
    properties: { type: "task", status: "Not started" },
  });
  const beforeAmbig = getNote(ambigTask.id)!;
  assert.throws(
    () => organizeNotes({ action: "move", ids: [ambigTask.id], folder: "Review/Ambig/Tasks" }),
    (error: { status?: number; message?: string }) => error.status === 409 && /Multiple task pages/.test(error.message ?? ""),
  );
  assert.throws(
    () => updateNote(ambigTask.id, { folder: "Review/Ambig/Tasks" }),
    (error: { status?: number; message?: string }) => error.status === 409 && /Multiple task pages/.test(error.message ?? ""),
  );
  assert.deepEqual(getNote(ambigTask.id), beforeAmbig);
  const ambigOrdinary = createNote({ title: "Plain in ambig", folder: "InboxNotes" });
  organizeNotes({ action: "move", ids: [ambigOrdinary.id], folder: "Review/Ambig/Tasks" });
  assert.equal(getNote(ambigOrdinary.id)?.folder, "Review/Ambig/Tasks");

  // 3. Quoted/escaped frontmatter strings round-trip cleanly across single-note and batch inverse moves.
  const tricky = 'He said "hi": today';
  const quotedPath = 'C:\\work\\"docs"';
  const richTask = createNote({
    title: "Quoted props task",
    folder: "Review/Alpha/Tasks",
    properties: { type: "task", task_project_id: alphaId, status: "Not started", note: tricky, path: quotedPath },
  });
  assert.equal(richTask.properties.note, tricky);
  assert.equal(richTask.properties.path, quotedPath);

  organizeNotes({ action: "move", ids: [richTask.id], folder: "Review/Beta/Tasks" });
  const afterBatch = getNote(richTask.id)!;
  assert.equal(afterBatch.properties.task_project_id, betaId);
  assert.equal(afterBatch.properties.note, tricky);
  assert.equal(afterBatch.properties.path, quotedPath);

  const afterSingle = updateNote(richTask.id, { folder: "Review/Alpha/Tasks" })!;
  assert.equal(afterSingle.properties.task_project_id, alphaId);
  assert.equal(afterSingle.properties.note, tricky);
  assert.equal(afterSingle.properties.path, quotedPath);

  // Unrelated frontmatter lines (comments, small decimals, nested YAML) survive inverse moves verbatim.
  const verbatimTask = createNote({
    title: "Verbatim frontmatter task",
    folder: "Review/Alpha/Tasks",
    content: [
      "---",
      "# keep comment",
      "type: task",
      `task_project_id: ${alphaId}`,
      "status: Not started",
      "rate: 0.0000001",
      "nested:",
      "  child: kept",
      "---",
      "Task body",
    ].join("\n"),
  });
  organizeNotes({ action: "move", ids: [verbatimTask.id], folder: "Review/Beta/Tasks" });
  const verbatimBatch = getNote(verbatimTask.id)!;
  assert.equal(verbatimBatch.properties.task_project_id, betaId);
  assert.equal(verbatimBatch.properties.rate, 0.0000001);
  assert.match(verbatimBatch.content, /# keep comment\n/);
  assert.match(verbatimBatch.content, /\nrate: 0\.0000001\n/);
  assert.match(verbatimBatch.content, /\nnested:\n  child: kept\n/);

  const verbatimSingle = updateNote(verbatimTask.id, { folder: "Tasks" })!;
  assert.equal(verbatimSingle.properties.task_project_id, undefined);
  assert.equal(verbatimSingle.properties.rate, 0.0000001);
  assert.match(verbatimSingle.content, /# keep comment\n/);
  assert.match(verbatimSingle.content, /\nrate: 0\.0000001\n/);
  assert.match(verbatimSingle.content, /\nnested:\n  child: kept\n/);

  // Replacing a list property whose items are separated by comments/blank lines removes all old items
  // while preserving comments before subsequent keys.
  const listWithComments = [
    "---",
    "tags:",
    "  - one",
    "  # inner list comment",
    "",
    "  - old",
    "# comment before status",
    "status: Not started",
    "---",
    "Body",
  ].join("\n");
  const replacedList = applyFrontmatter(listWithComments, { tags: ["new"] });
  assert.deepEqual(parseFrontmatter(replacedList).props, { tags: ["new"], status: "Not started" });
  assert.match(replacedList, /# comment before status\nstatus: Not started/);
  assert.doesNotMatch(replacedList, /old/);

  // 4. Redundant unchanged assignment or folder echoes still trigger sync; genuine simultaneous changes honor both.
  const { client, server } = await connect();
  const call = async (name: string, args: object) => CallToolResultSchema.parse(await client.callTool({ name, arguments: { ...args } }));
  try {
    const echoTask = createNote({
      title: "Echo parity task",
      folder: "Review/Alpha/Tasks",
      content: [
        "---",
        "# echo comment",
        "type: task",
        `task_project_id: ${alphaId}`,
        "status: Not started",
        "rate: 0.0000001",
        "nested:",
        "  keep: yes",
        "---",
        "Echo body",
      ].join("\n"),
    });
    // Echoing unchanged task_project_id while moving folder to Review/Beta/Tasks assigns Beta via MCP update_note
    // and preserves unrelated frontmatter lines verbatim.
    const mcpMove = await call("update_note", {
      id: echoTask.id,
      folder: "Review/Beta/Tasks",
      properties: { task_project_id: alphaId },
      expected_revision: noteRevision(echoTask),
    });
    assert.equal(mcpMove.isError, undefined);
    const afterMcpMove = getNote(echoTask.id)!;
    assert.equal(afterMcpMove.folder, "Review/Beta/Tasks");
    assert.equal(afterMcpMove.properties.task_project_id, betaId);
    assert.equal(afterMcpMove.properties.rate, 0.0000001);
    assert.match(afterMcpMove.content, /# echo comment\n/);
    assert.match(afterMcpMove.content, /\nrate: 0\.0000001\n/);
    assert.match(afterMcpMove.content, /\nnested:\n  keep: yes\n/);

    // Echoing unchanged folder while changing task_project_id relocates to the new managed folder.
    const afterEchoFolder = updateNote(echoTask.id, {
      folder: "Review/Beta/Tasks",
      properties: { task_project_id: alphaId },
    })!;
    assert.equal(afterEchoFolder.folder, "Review/Alpha/Tasks");
    assert.equal(afterEchoFolder.properties.task_project_id, alphaId);

    // Genuinely changing both folder and task_project_id honors both explicit values.
    const bothChanged = updateNote(echoTask.id, {
      folder: "Manual/Override",
      properties: { task_project_id: betaId },
    })!;
    assert.equal(bothChanged.folder, "Manual/Override");
    assert.equal(bothChanged.properties.task_project_id, betaId);
  } finally {
    await client.close();
    await server.close();
  }
});
