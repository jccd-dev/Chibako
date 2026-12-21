import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditorSessionController, type EditorSessionEffects } from "../src/features/notes/editor/editor-session-controller";
import type { Note, UpdateNoteInput } from "../src/lib/notes";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    title: "Original",
    folder: "",
    content: "original",
    kind: "note",
    content_revision: 1,
    created_at: 1,
    updated_at: 1,
    deleted_at: null,
    is_pinned: 0,
    properties: {},
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("updating session callbacks preserves edits and uses the latest handlers", async () => {
  const pending = deferred<Note>();
  const calls: string[] = [];
  const original = note("existing");
  const controller = createEditorSessionController(original, {
    save: () => { calls.push("old save"); return pending.promise; },
    onSaved: () => { calls.push("old saved"); },
    onError: () => { calls.push("old error"); },
  });
  controller.patch({ content: "edited" });
  const saving = controller.persist();
  const before = controller.getSnapshot();
  controller.updateEffects({
    save: async () => { calls.push("new save"); return note("existing", { content: "next" }); },
    onSaved: () => { calls.push("new saved"); },
    onError: () => { calls.push("new error"); },
  });
  assert.equal(controller.getSnapshot(), before);
  pending.resolve(note("existing", { content: "edited" }));
  await saving;
  controller.patch({ content: "next" });
  await controller.persist();
  assert.deepEqual(calls, ["old save", "new saved", "new save", "new saved"]);
  assert.equal(controller.getSnapshot().content, "next");
  assert.equal(controller.getSnapshot().dirty, false);
});

test("editor session serializes saves and keeps edits made during a request", async () => {
  const calls: Array<{ current: Note | null; patch: UpdateNoteInput; full: Record<string, unknown> }> = [];
  const pending = [deferred<Note>(), deferred<Note>()];
  let saved: Array<{ note: Note; created: boolean }> = [];
  const effects: EditorSessionEffects = {
    save: async (current, patch, full) => {
      calls.push({ current, patch, full });
      return pending[calls.length - 1].promise;
    },
    onSaved: (savedNote, created) => { saved = [...saved, { note: savedNote, created }]; },
    onError: () => {},
  };
  const controller = createEditorSessionController(null, effects);

  controller.patch({ title: "Draft", content: "first" });
  const flush = controller.persist();
  assert.equal(controller.getSnapshot().saveState, "saving");
  assert.deepEqual(calls[0], {
    current: null,
    patch: { title: "Draft", content: "first" },
    full: { title: "Draft", folder: "", content: "first", kind: "note" },
  });

  controller.patch({ content: "second" });
  pending[0].resolve(note("created", { title: "Draft", content: "first" }));
  for (let i = 0; i < 10 && calls.length < 2; i += 1) await Promise.resolve();
  assert.equal(calls.length, 2, "the follow-up save starts only after the first completes");
  assert.deepEqual(calls[1], {
    current: note("created", { title: "Draft", content: "first" }),
    patch: { content: "second" },
    full: { title: "Draft", folder: "", content: "second", kind: "note" },
  });
  pending[1].resolve(note("created", { title: "Draft", content: "second" }));
  await flush;

  assert.equal(controller.getSnapshot().saveState, "saved");
  assert.equal(controller.getSnapshot().dirty, false);
  assert.deepEqual(saved.map(({ created }) => created), [true, false]);
});

test("editor session restores failed fields without overwriting newer edits", async () => {
  const first = deferred<Note>();
  const calls: Array<{ patch: UpdateNoteInput }> = [];
  const effects: EditorSessionEffects = {
    save: async (_current, patch) => {
      calls.push({ patch });
      if (calls.length === 1) return first.promise;
      return note("existing", { title: "First", content: "newer" });
    },
    onSaved: () => {},
    onError: () => {},
  };
  const controller = createEditorSessionController(note("existing"), effects);
  controller.patch({ title: "First", content: "first" });
  const failed = controller.persist();
  controller.patch({ content: "newer" });
  first.reject(new Error("offline"));
  await assert.rejects(failed, /offline/);

  assert.deepEqual(controller.getSnapshot().title, "First");
  assert.deepEqual(controller.getSnapshot().content, "newer");
  assert.equal(controller.getSnapshot().saveState, "error");
  assert.equal(controller.getSnapshot().dirty, true);

  await controller.persist();
  assert.deepEqual(calls[1].patch, { title: "First", content: "newer" });
  assert.equal(controller.getSnapshot().saveState, "saved");
});

test("server refresh does not replace fields owned by pending or in-flight edits", async () => {
  const save = deferred<Note>();
  const controller = createEditorSessionController(note("existing"), {
    save: async () => save.promise,
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ title: "Local title" });
  const flush = controller.persist();
  controller.refreshFromServer(note("existing", { title: "Server title", folder: "Server", content: "server" }));
  assert.equal(controller.getSnapshot().title, "Local title");
  assert.equal(controller.getSnapshot().folder, "Server");
  assert.equal(controller.getSnapshot().content, "original", "active saves retain the local content view");
  save.resolve(note("existing", { title: "Local title", folder: "Server", content: "server" }));
  await flush;
});

test("document replacement flushes the old session before resetting it", async () => {
  let saved = 0;
  const save = deferred<Note>();
  const controller = createEditorSessionController(note("old"), {
    save: async () => save.promise,
    onSaved: () => { saved += 1; },
    onError: () => {},
  });
  controller.patch({ content: "unsent" });
  const replacement = controller.replaceDocument(note("new", { title: "New" }));
  assert.equal(controller.getSnapshot().note?.id, "old");
  save.resolve(note("old", { content: "unsent" }));
  await replacement;
  assert.equal(controller.getSnapshot().note?.id, "new");
  assert.equal(controller.getSnapshot().content, "original");
  assert.equal(controller.getSnapshot().saveState, "saved");
  assert.equal(controller.shouldBlockUnload(), false);
  assert.equal(saved, 1, "switch-flushed updates still notify cache consumers");
});

test("switch-flushed draft creation notifies caches without owning the destination route", async () => {
  const notifications: Array<{ created: boolean; switching: boolean | undefined }> = [];
  const controller = createEditorSessionController(null, {
    save: async () => note("created", { title: "Draft", content: "draft body" }),
    onSaved: (_note, created, switching) => { notifications.push({ created, switching }); },
    onError: () => {},
  });
  controller.patch({ title: "Draft", content: "draft body" });
  await controller.replaceDocument(note("destination"));
  assert.deepEqual(notifications, [{ created: true, switching: true }]);
  assert.equal(controller.getSnapshot().note?.id, "destination");
});

test("document replacement carries the requested draft's initial content", async () => {
  const controller = createEditorSessionController(note("old"), {
    save: async () => note("old"), onSaved: () => {}, onError: () => {},
  });
  await controller.replaceDocument(null, { content: "---\ndate: 2026-10-02\n---\n" });
  assert.equal(controller.getSnapshot().content, "---\ndate: 2026-10-02\n---\n");
  assert.equal(controller.getSnapshot().dirty, false);
});

test("document replacement suppresses stale save effects after a failed flush", async () => {
  const save = deferred<Note>();
  let errors = 0;
  let saved = 0;
  const blocked: Array<string | null> = [];
  const controller = createEditorSessionController(note("old"), {
    save: async () => save.promise,
    onSaved: () => { saved += 1; },
    onError: () => { errors += 1; },
    onSwitchBlocked: (title) => { blocked.push(title); },
  });
  controller.patch({ content: "unsent" });
  const replacement = controller.replaceDocument(note("new", { title: "New" }));
  save.reject(new Error("offline"));
  await replacement;

  assert.equal(errors, 0, "a failed save from the previous document is not reported for the new one");
  assert.equal(saved, 0);
  assert.deepEqual(blocked, ["Original"], "the blocked switch names the note that kept the text");
  assert.equal(controller.getSnapshot().note?.id, "old");
  assert.equal(controller.getSnapshot().saveState, "error");
  assert.equal(controller.shouldBlockUnload(), true);
});

test("a switch away from an unflushable note is sent back to that note", async () => {
  const controller = createEditorSessionController(note("old", { content: "original" }), {
    save: async () => { throw new Error("offline"); },
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ content: "typed but never saved" });
  await controller.replaceDocument(note("new", { title: "New" }));
  // The user tries a different note instead of retrying the save.
  await controller.replaceDocument(note("other", { title: "Other" }));

  assert.equal(controller.getSnapshot().note?.id, "old", "the route must land back on the note holding the text");
  assert.equal(controller.getSnapshot().content, "typed but never saved");
});

test("a failed flush keeps the edited document instead of loading the server copy", async () => {
  const save = deferred<Note>();
  const controller = createEditorSessionController(note("old"), {
    save: async () => save.promise,
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ content: "typed but never saved" });
  const replacement = controller.replaceDocument(note("new", { title: "New", content: "new body" }));
  save.reject(new Error("offline"));
  await replacement;

  assert.equal(controller.getSnapshot().content, "typed but never saved", "the unsaved keystrokes survive the switch");
  assert.equal(controller.getSnapshot().saveState, "error");
  assert.equal(controller.getSnapshot().dirty, true);
  assert.equal(controller.shouldBlockUnload(), true);
});

test("a later switch resumes from the unsaved document once the save recovers", async () => {
  let failNext = true;
  const saved: Array<string> = [];
  const controller = createEditorSessionController(note("old", { content: "original" }), {
    save: async (_current, patch) => {
      if (failNext) {
        failNext = false;
        throw new Error("offline");
      }
      saved.push(patch.content as string);
      return note("old", { content: patch.content });
    },
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ content: "typed but never saved" });
  await controller.replaceDocument(note("new", { title: "New", content: "new body" }));
  assert.equal(controller.getSnapshot().content, "typed but never saved");

  await controller.persist();
  assert.deepEqual(saved, ["typed but never saved"], "the recovered flush replays the text the user typed");
  assert.equal(controller.getSnapshot().saveState, "saved");
  assert.equal(controller.getSnapshot().dirty, false);
  await controller.replaceDocument(note("new", { title: "New", content: "new body" }));
  assert.equal(controller.getSnapshot().note?.id, "new", "retry must release the failed-switch latch");
  assert.equal(controller.getSnapshot().content, "new body");
});

test("a switch still replaces the document when the previous one flushed cleanly", async () => {
  const controller = createEditorSessionController(note("old", { content: "original" }), {
    save: async (_current, patch) => note("old", { content: patch.content as string }),
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ content: "saved fine" });
  await controller.replaceDocument(note("new", { title: "New", content: "new body" }));

  assert.equal(controller.getSnapshot().note?.id, "new");
  assert.equal(controller.getSnapshot().content, "new body");
  assert.equal(controller.getSnapshot().saveState, "saved");
  assert.equal(controller.getSnapshot().dirty, false);
  assert.equal(controller.shouldBlockUnload(), false);
});

test("an unsaved draft whose save failed is held against any other note", async () => {
  const controller = createEditorSessionController(null, {
    save: async () => { throw new Error("offline"); },
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ title: "Typed draft", content: "draft body" });
  // The draft has no id yet, so the switch to a real note must be refused.
  await controller.replaceDocument(note("existing", { title: "Existing" }));

  assert.equal(controller.getSnapshot().note, null, "the draft keeps holding the text");
  assert.equal(controller.getSnapshot().content, "draft body");
  assert.equal(controller.getSnapshot().saveState, "error");
});

test("unload blocking follows dirty state and disposal flushes pending edits", async () => {
  let saves = 0;
  const controller = createEditorSessionController(note("existing"), {
    save: async (_current, patch) => {
      saves += 1;
      return note("existing", { content: patch.content as string });
    },
    onSaved: () => {},
    onError: () => {},
  });
  assert.equal(controller.shouldBlockUnload(), false);
  controller.patch({ content: "changed" });
  assert.equal(controller.shouldBlockUnload(), true);
  await controller.dispose();
  assert.equal(saves, 1);
  assert.equal(controller.getSnapshot().saveState, "saved");
});

test("refreshing a dirty draft keeps its original content revision after a conflict", async () => {
  const original = note("task");
  const controller = createEditorSessionController(original, {
    save: async (current) => {
      assert.equal(current?.content_revision, 1);
      throw new Error("changed elsewhere");
    },
    onSaved: () => assert.fail("unexpected save"),
    onError: () => {},
  });
  controller.patch({ content: "recoverable draft" });
  controller.refreshFromServer(note("task", { content_revision: 2, content: "updated status" }));
  await assert.rejects(controller.persist(), /changed elsewhere/);
  assert.equal(controller.getSnapshot().content, "recoverable draft");
  assert.equal(controller.shouldBlockUnload(), true);
});

test("a rename response cannot advance the revision of a draft typed during the request", async () => {
  const renamed = deferred<Note>();
  const controller = createEditorSessionController(note("task"), {
    save: async (current, patch) => {
      if (patch.title) return renamed.promise;
      assert.equal(current?.content_revision, 1);
      throw new Error("changed elsewhere");
    },
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ title: "Renamed" });
  const saving = controller.persist();
  controller.patch({ content: "typed during rename" });
  renamed.resolve(note("task", { title: "Renamed", content: "agent status", content_revision: 2 }));
  await assert.rejects(saving, /changed elsewhere/);
  assert.equal(controller.getSnapshot().content, "typed during rename");
  assert.equal(controller.getSnapshot().title, "Renamed");
});

test("content save adopts server-rewritten content when idle and guards revision when local edits arrive mid-flight", async () => {
  const original = note("task", { folder: "Tasks", content: "See [[Tasks/T]]", content_revision: 1 });
  const controller = createEditorSessionController(original, {
    save: async () => note("task", {
      folder: "Projects/A/Tasks",
      content: "See [[Projects/A/Tasks/T]]",
      content_revision: 2,
    }),
    onSaved: () => {},
    onError: () => {},
  });
  controller.patch({ content: "See [[Tasks/T]]\nupdated" });
  await controller.persist();
  assert.equal(controller.getSnapshot().folder, "Projects/A/Tasks");
  assert.equal(controller.getSnapshot().content, "See [[Projects/A/Tasks/T]]");
  assert.equal(controller.getSnapshot().note?.content_revision, 2);

  const first = deferred<Note>();
  const guarded = createEditorSessionController(original, {
    save: async (current, patch) => {
      if (patch.content === "See [[Tasks/T]]\nrelocate") return first.promise;
      assert.equal(current?.content_revision, 1);
      throw new Error("changed elsewhere");
    },
    onSaved: () => {},
    onError: () => {},
  });
  guarded.patch({ content: "See [[Tasks/T]]\nrelocate" });
  const saving = guarded.persist();
  guarded.patch({ content: "See [[Tasks/T]]\nrelocate and more" });
  first.resolve(note("task", {
    folder: "Projects/A/Tasks",
    content: "See [[Projects/A/Tasks/T]]\nrelocate",
    content_revision: 2,
  }));
  await assert.rejects(saving, /changed elsewhere/);
  assert.equal(guarded.getSnapshot().folder, "Projects/A/Tasks");
  assert.equal(guarded.getSnapshot().content, "See [[Tasks/T]]\nrelocate and more");
});
