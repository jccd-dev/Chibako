import assert from "node:assert/strict";
import { test } from "node:test";
test("a Note is a task only when its type is task", async () => {
  const { isTask } = await import("../src/features/calendar/task-folder");
  assert.equal(isTask({ properties: { type: "task" } }), true);
  assert.equal(isTask({ properties: { type: "Task" } }), true);
  assert.equal(isTask({ properties: { type: "concept", status: "Not started" } }), false);
  assert.equal(isTask({ properties: {} }), false);
});

test("calendar folder filter includes subfolders and lists ancestors", async () => {
  const { inFolder, folderChoices } = await import("../src/features/calendar/task-folder");
  assert.equal(inFolder("Projects/Acme/Tasks", "Projects/Acme"), true);
  assert.equal(inFolder("Projects/Acme", "Projects/Acme"), true);
  assert.equal(inFolder("Projects/Acmeville", "Projects/Acme"), false);
  assert.equal(inFolder("", ""), true);
  assert.equal(inFolder("", "Projects"), false);
  assert.deepEqual(folderChoices(["Projects/Acme/Tasks", "", "Work"]), ["Projects", "Projects/Acme", "Projects/Acme/Tasks", "Work"]);
});
