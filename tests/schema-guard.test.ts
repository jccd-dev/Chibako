import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Test decision: add, integration — a downgrade or maintenance bypass would silently corrupt or lose user data.

test("a vault from a newer schema is refused before any write", async () => {
  const vault = mkdtempSync(join(tmpdir(), "chibako-schema-guard-"));
  process.env.CHIBAKO_DATA_DIR = vault;
  const file = join(vault, "brain.db");
  const seed = new Database(file);
  seed.exec("CREATE TABLE future_only (id INTEGER); PRAGMA user_version = 99");
  seed.close();
  const before = createHash("sha256").update(readFileSync(file)).digest("hex");
  const { getDb, checkDatabase, SchemaTooNewError } = await import("../src/lib/db");
  try {
    assert.throws(() => getDb(), SchemaTooNewError);
    assert.throws(() => checkDatabase(), SchemaTooNewError);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), before, "database bytes untouched");
    assert.deepEqual(readdirSync(vault), ["brain.db"], "no WAL/SHM created and no tables migrated");
  } finally {
    rmSync(vault, { recursive: true, force: true });
  }
});

test("a fresh vault is stamped, and the maintenance marker fences everything but health", async () => {
  const vault = mkdtempSync(join(tmpdir(), "chibako-maintenance-"));
  process.env.CHIBAKO_DATA_DIR = vault;
  const { getDb, checkDatabase, maintenanceMarkerPath, MaintenanceError, SCHEMA_VERSION } = await import("../src/lib/db");
  try {
    const db = getDb();
    assert.equal(db.pragma("user_version", { simple: true }), SCHEMA_VERSION);

    writeFileSync(maintenanceMarkerPath(), "operation");
    assert.throws(() => getDb(), MaintenanceError, "a long-lived writer is fenced even with the connection already open");
    assert.doesNotThrow(() => checkDatabase(), "health still reaches the database so migrations can validate the new image");

    rmSync(maintenanceMarkerPath());
    assert.doesNotThrow(() => getDb().prepare("SELECT 1").get());
    assert.ok(!existsSync(maintenanceMarkerPath()));
  } finally {
    getDb().close();
    rmSync(vault, { recursive: true, force: true });
  }
});

test("a long-lived process picks up a replaced or newer database even if it never saw the maintenance marker", async () => {
  const vault = mkdtempSync(join(tmpdir(), "chibako-generation-"));
  process.env.CHIBAKO_DATA_DIR = vault;
  const { getDb, SchemaTooNewError } = await import("../src/lib/db");
  try {
    const first = getDb();
    first.prepare("INSERT INTO folders(path) VALUES ('before-restore')").run();
    assert.equal(getDb(), first, "unchanged database keeps its connection");

    // A restore: a different database file renamed over brain.db while this process was idle.
    const restored = join(vault, "restored.db");
    const seed = new Database(restored);
    seed.exec("CREATE TABLE marker_only (id INTEGER); PRAGMA user_version = 0");
    seed.close();
    for (const name of ["brain.db-wal", "brain.db-shm"]) rmSync(join(vault, name), { force: true });
    renameSync(restored, join(vault, "brain.db"));
    const second = getDb();
    assert.notEqual(second, first, "the stale handle is not reused");
    assert.equal(first.open, false);
    assert.ok(second.prepare("SELECT 1 FROM sqlite_master WHERE name = 'notes'").get(), "the restored file was validated and migrated");
    assert.equal(second.prepare("SELECT 1 FROM folders WHERE path = 'before-restore'").get(), undefined);

    // A newer release migrated the same file in place.
    const other = new Database(join(vault, "brain.db"));
    other.pragma("user_version = 99");
    other.close();
    assert.throws(() => getDb(), SchemaTooNewError, "schema is verified before the cached handle is reused");
    assert.equal(second.open, false, "a handle on a newer schema is dropped");
  } finally {
    rmSync(vault, { recursive: true, force: true });
  }
});

test("schema 1 upgrades preserve existing notes and memory registrations", async () => {
  const vault = mkdtempSync(join(tmpdir(), "chibako-session-migration-"));
  process.env.CHIBAKO_DATA_DIR = vault;
  const { getDb, SCHEMA_VERSION } = await import("../src/lib/db");
  const { createNote, getNote } = await import("../src/lib/notes");
  try {
    const db = getDb();
    const note = createNote({ folder: "Agent Memory", title: "Legacy memory fixture", content: "Preserve this [[Decision]]" });
    db.prepare("INSERT INTO memory_records (note_id, folder, title, role, subject, owner_id) VALUES (?,?,?,?,?,?)")
      .run(note.id, note.folder, note.title, "overview", "Legacy thread", "shared");
    db.exec("DROP TABLE memory_session_requests; ALTER TABLE memory_records DROP COLUMN closed_at; PRAGMA user_version = 1");
    db.close();
    const migrated = getDb();
    assert.equal(migrated.pragma("user_version", { simple: true }), SCHEMA_VERSION);
    assert.equal(getNote(note.id)?.content, note.content);
    assert.deepEqual(migrated.prepare("SELECT note_id, closed_at FROM memory_records WHERE note_id = ?").get(note.id), { note_id: note.id, closed_at: null });
    assert.ok(migrated.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memory_session_requests'").get());
    assert.ok(migrated.prepare("SELECT id FROM notes_fts WHERE id = ?").get(note.id));
  } finally {
    getDb().close();
    rmSync(vault, { recursive: true, force: true });
  }
});

test("schema 10 tasks enter Inbox without rewriting their Markdown or inferring a project", async () => {
  const vault = mkdtempSync(join(tmpdir(), "chibako-task-migration-"));
  process.env.CHIBAKO_DATA_DIR = vault;
  const { getDb } = await import("../src/lib/db");
  const { createNote, getNote } = await import("../src/lib/notes");
  const { listTasks } = await import("../src/features/tasks/tasks");
  try {
    const db = getDb();
    const content = "---\ntype: task\nproject: Existing label\nstatus: Legacy\n---\nKeep [[Existing link]]";
    const task = createNote({ title: "Existing task", folder: "Project/Tasks", content });
    db.exec(`DROP TRIGGER note_content_revision;
      DROP INDEX idx_task_project;
      DROP TABLE task_projects;
      ALTER TABLE notes DROP COLUMN content_revision;
      PRAGMA user_version = 10;`);
    db.close();
    assert.deepEqual(listTasks(null).tasks, [{
      id: task.id, title: "Existing task", folder: "Project/Tasks", status: "Legacy", project_id: null, content_revision: 1, status_group: null,
    }]);
    assert.equal(getNote(task.id)?.content, content);
  } finally {
    getDb().close();
    rmSync(vault, { recursive: true, force: true });
  }
});
