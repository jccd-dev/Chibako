import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseGroupOrder,
  parseSavedPrefs,
  reorderList,
  workspaceStorageKey,
} from "../src/features/tasks/components/workspace-storage";
import { isPastDueDate, priorityTone, statusTone } from "../src/features/tasks/components/task-tones";

describe("task workspace storage helpers", () => {
  it("builds distinct storage keys for Tasks page vs embedded project notes", () => {
    assert.equal(
      workspaceStorageKey({ view: "all", embedded: false }),
      "chibako:task-workspace:v1:tasks:view:all",
    );
    assert.equal(
      workspaceStorageKey({ view: "all", project: "p1", embedded: false }),
      "chibako:task-workspace:v1:tasks:project:p1",
    );
    assert.equal(
      workspaceStorageKey({ view: "all", project: "p1", embedded: true }),
      "chibako:task-workspace:v1:project-note:project:p1",
    );
  });

  it("parses valid saved prefs and ignores malformed JSON or invalid values", () => {
    assert.equal(parseSavedPrefs(null), null);
    assert.equal(parseSavedPrefs("{bad"), null);
    assert.deepEqual(
      parseSavedPrefs(JSON.stringify({
        layout: "board",
        grouped: true,
        status: ["In progress", 42],
        priority: ["High"],
        sort: "priority",
        dir: "desc",
      })),
      {
        layout: "board",
        grouped: true,
        status: ["In progress"],
        priority: ["High"],
        sort: "priority",
        dir: "desc",
      },
    );
    assert.deepEqual(
      parseSavedPrefs(JSON.stringify({ layout: "unknown", sort: "bogus", dir: "sideways" })),
      { layout: "table" },
    );
  });

  it("normalizes board group order permutations without dropping groups", () => {
    assert.deepEqual(parseGroupOrder(null), ["todo", "doing", "done"]);
    assert.deepEqual(parseGroupOrder(JSON.stringify(["done", "todo", "doing"])), ["done", "todo", "doing"]);
    assert.deepEqual(parseGroupOrder(JSON.stringify(["doing", "doing", "invalid"])), ["doing", "todo", "done"]);
  });

  it("reorders lists safely without mutating the input", () => {
    const source = ["Planned", "In progress", "Review", "Done"];
    assert.deepEqual(reorderList(source, 0, 2), ["In progress", "Review", "Planned", "Done"]);
    assert.deepEqual(reorderList(source, 3, 1), ["Planned", "Done", "In progress", "Review"]);
    assert.deepEqual(reorderList(source, 1, 1), source);
    assert.deepEqual(reorderList(source, -1, 2), source);
    assert.deepEqual(source, ["Planned", "In progress", "Review", "Done"]);
  });
});

describe("task pastel tone helpers", () => {
  it("maps status names and groups to semantic pastel tones", () => {
    assert.equal(statusTone("Not started", "todo"), "slate");
    assert.equal(statusTone("In progress", "doing"), "sky");
    assert.equal(statusTone("Done", "done"), "mint");
    assert.equal(statusTone("Under Review", "doing"), "amber");
    assert.equal(statusTone("Blocked", "todo"), "rose");
    assert.equal(statusTone("Backlog", "todo"), "lavender");
  });

  it("maps priority labels to distinct semantic pastel tones", () => {
    assert.equal(priorityTone("High"), "rose");
    assert.equal(priorityTone("Medium"), "amber");
    assert.equal(priorityTone("Low"), "mint");
    assert.equal(priorityTone("Custom"), "lavender");
  });

  it("checks overdue dates against an ISO local date", () => {
    assert.equal(isPastDueDate("2026-12-10", undefined, "2026-12-19"), true);
    assert.equal(isPastDueDate("2026-12-19", undefined, "2026-12-19"), false);
    assert.equal(isPastDueDate("2026-12-10", "2026-12-22", "2026-12-19"), false);
    assert.equal(isPastDueDate("not-a-date", undefined, "2026-12-19"), false);
  });
});
