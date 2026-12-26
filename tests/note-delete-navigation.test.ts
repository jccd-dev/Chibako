import assert from "node:assert/strict";
import { test } from "node:test";
import {
  claimDeleteNavigation,
  deleteDestination,
  isDeleteNavigationClaimed,
  nextNoteAfterDelete,
  releaseDeleteNavigation,
  visibleRange,
} from "../src/features/notes/note-delete-navigation";

test("nextNoteAfterDelete picks next visible same-folder sibling, then previous, then empty state", () => {
  const notes = [
    { id: "r1", folder: "" },
    { id: "r2", folder: "" },
    { id: "r3", folder: "" },
    { id: "a1", folder: "Work" },
    { id: "a2", folder: "Work" },
    { id: "a3", folder: "Work" },
    { id: "solo", folder: "Alone" },
  ];

  assert.equal(nextNoteAfterDelete(notes, ["r2"], "r2"), "r3");
  assert.equal(nextNoteAfterDelete(notes, ["r3"], "r3"), "r2");
  assert.equal(nextNoteAfterDelete(notes, ["r1"], "r1"), "r2");
  assert.equal(nextNoteAfterDelete(notes, ["r1", "r2"], "r2"), "r3");
  assert.equal(nextNoteAfterDelete(notes, ["r2", "r3"], "r2"), "r1");
  assert.equal(nextNoteAfterDelete(notes, ["r1", "r2", "r3"], "r2"), null);
  assert.equal(nextNoteAfterDelete(notes, ["solo"], "solo"), null);
  assert.equal(nextNoteAfterDelete(notes, ["a2"], "r2"), undefined);
  assert.equal(nextNoteAfterDelete(notes, ["new"], "new"), undefined);
  assert.equal(nextNoteAfterDelete(notes, ["a1"], "a1", (note) => note.id !== "a2"), "a3");
  assert.equal(nextNoteAfterDelete(notes, ["a1"], "a1", (note) => note.id === "a1"), null);

  assert.equal(deleteDestination("abc"), "/app/note/abc");
  assert.equal(deleteDestination(null), "/app/note");
});

test("visibleRange handles forward, backward, and missing anchors inclusively", () => {
  const visible = ["n1", "n2", "n3", "n4", "n5"];
  assert.deepEqual(visibleRange(visible, "n2", "n4"), { ids: ["n2", "n3", "n4"], anchor: "n2" });
  assert.deepEqual(visibleRange(visible, "n4", "n2"), { ids: ["n2", "n3", "n4"], anchor: "n4" });
  assert.deepEqual(visibleRange(visible, "n3", "n3"), { ids: ["n3"], anchor: "n3" });
  assert.deepEqual(visibleRange(visible, null, "n3"), { ids: ["n3"], anchor: "n3" });
  assert.deepEqual(visibleRange(visible, "hidden", "n3"), { ids: ["n3"], anchor: "n3" });
});

test("delete navigation claims prevent competing tab redirects and can be released", () => {
  const id = "note-claim-test";
  assert.equal(isDeleteNavigationClaimed(id), false);
  claimDeleteNavigation(id);
  assert.equal(isDeleteNavigationClaimed(id), true);
  releaseDeleteNavigation(id);
  assert.equal(isDeleteNavigationClaimed(id), false);
});
