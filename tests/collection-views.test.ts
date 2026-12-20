import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { getDb } from "../src/lib/db";
import { createNote, deleteNote, getNote, updateNote } from "../src/lib/notes";
import {
  getCollection,
  saveCollection,
} from "../src/features/collections/collections";
import { queryCollection } from "../src/features/collections/views";
import {
  DEFAULT_VIEW,
  viewSchema,
  validateView,
  type CollectionView,
} from "../src/features/collections/view-types";
import { enableProject } from "../src/features/tasks/projects";
import type { PropertyDef } from "../src/lib/property-types";

const vault = mkdtempSync(join(tmpdir(), "chibako-collection-views-"));
process.env.CHIBAKO_DATA_DIR = vault;
after(() => {
  getDb().close();
  rmSync(vault, { recursive: true, force: true });
});

const fields: PropertyDef[] = [
  { name: "stage", type: "select", options: ["Idea", "Published"] },
  { name: "ready", type: "checkbox" },
];
const board: CollectionView = {
  ...DEFAULT_VIEW,
  id: "stage",
  name: "By stage",
  layout: "board",
  groupBy: "stage",
  fields: ["stage", "ready"],
};
const ready: CollectionView = {
  ...DEFAULT_VIEW,
  id: "ready",
  name: "Ready",
  filters: [{ field: "ready", operator: "is", value: true }],
};

test("collection views organize the same direct members, preserve old values and update after note writes", () => {
  const folder = "View fixture";
  const first = createNote({
    title: "First",
    folder,
    properties: { stage: "Idea" },
  });
  const old = createNote({
    title: "Retired",
    folder,
    properties: { stage: "Removed" },
  });
  const empty = createNote({ title: "Empty", folder });
  createNote({
    title: "Descendant",
    folder: `${folder}/Child`,
    properties: { stage: "Idea" },
  });
  createNote({
    title: "Sibling",
    folder: `${folder} sibling`,
    properties: { stage: "Idea" },
  });
  createNote({ title: "Task", folder, properties: { type: "task" } });
  const taskPage = createNote({ title: "Project page", folder });
  enableProject(taskPage.id);
  const trashed = createNote({ title: "Trash", folder });
  deleteNote(trashed.id);
  saveCollection(folder, 0, { enabled: true, fields, views: [board, ready] });

  assert.deepEqual(
    queryCollection(folder).rows.map((row) => row.id),
    [empty.id, first.id, old.id],
  );
  const counts = queryCollection(folder, board.id);
  assert.deepEqual(
    counts.groups.map((group) => [group.id, group.count]),
    [
      ["value:Idea", 1],
      ["value:Published", 0],
      ["empty", 1],
      ["other", 1],
    ],
  );
  assert.equal(counts.rows.length, 0);
  assert.deepEqual(
    queryCollection(folder, board.id, 1, "other").rows.map((row) => row.id),
    [old.id],
  );
  assert.deepEqual(
    queryCollection(folder, board.id, 1, "empty").rows.map((row) => row.id),
    [empty.id],
  );
  assert.equal(queryCollection(folder, ready.id).total, 0);

  updateNote(first.id, {
    properties: { ready: true },
    expected_revision: first.content_revision,
  });
  assert.deepEqual(
    queryCollection(folder, ready.id).rows.map((row) => row.id),
    [first.id],
  );
  updateNote(first.id, {
    properties: { stage: "Published" },
    expected_revision: getNote(first.id)!.content_revision,
  });
  assert.deepEqual(
    queryCollection(folder, board.id, 1, "value:Published").rows.map(
      (row) => row.id,
    ),
    [first.id],
  );
  assert.equal(queryCollection(folder, board.id, 1, "value:Idea").total, 0);
  assert.throws(
    () => queryCollection(folder, board.id, 1, "value:missing"),
    /Unknown board group/,
  );
  assert.throws(() => queryCollection(folder, "missing"), /View not found/);
  assert.throws(() => queryCollection(folder, "all", 0), /Invalid page/);
  assert.throws(
    () => queryCollection(folder, "all", 1, "empty"),
    /no board groups/,
  );
});

test("view filters combine, checkbox false includes empty fields and invalid saved views remain repairable", () => {
  const folder = "Filter fixture";
  const one = createNote({ title: "A", folder, properties: { stage: "Idea" } });
  createNote({
    title: "B",
    folder,
    properties: { stage: "Published", ready: false },
  });
  createNote({
    title: "C",
    folder,
    properties: { stage: "Idea", ready: true },
  });
  const filtered: CollectionView = {
    ...DEFAULT_VIEW,
    id: "filtered",
    name: "Not ready ideas",
    filters: [
      { field: "stage", operator: "any", value: ["Idea"] },
      { field: "ready", operator: "is", value: false },
    ],
  };
  const blank: CollectionView = {
    ...DEFAULT_VIEW,
    id: "blank",
    name: "Missing ready",
    filters: [{ field: "ready", operator: "empty" }],
  };
  const collection = saveCollection(folder, 0, {
    enabled: true,
    fields,
    views: [filtered, blank, board],
  });
  assert.deepEqual(
    queryCollection(folder, filtered.id).rows.map((row) => row.id),
    [one.id],
  );
  assert.deepEqual(
    queryCollection(folder, blank.id).rows.map((row) => row.id),
    [one.id],
  );
  saveCollection(folder, collection.revision, {
    enabled: true,
    fields: fields.filter((field) => field.name !== "stage"),
    views: collection.views,
  });
  assert.match(
    queryCollection(folder, board.id).invalid!,
    /no longer available/,
  );
  assert.match(
    queryCollection(folder, filtered.id).invalid!,
    /no longer available/,
  );
  assert.equal(queryCollection(folder).total, 3);
  const current = getCollection(folder);
  saveCollection(folder, current.revision, {
    enabled: false,
    fields: current.fields,
    views: current.views,
  });
  assert.throws(() => queryCollection(folder), /Enable this collection/);
});

test("table pages have stable ordering, bounded rows and no full Markdown bodies", () => {
  const folder = "Paging fixture";
  for (let index = 0; index < 55; index++)
    createNote({
      title: `Note ${String(index).padStart(2, "0")}`,
      folder,
      content: "private body should not be returned",
    });
  saveCollection(folder, 0, { enabled: true, fields: [], views: [] });
  const first = queryCollection(folder);
  const second = queryCollection(folder, "all", 2);
  assert.equal(first.total, 55);
  assert.equal(first.rows.length, 50);
  assert.equal(second.rows.length, 5);
  assert.equal(first.pages, 2);
  assert.equal(
    new Set([...first.rows, ...second.rows].map((row) => row.id)).size,
    55,
  );
  assert.equal(JSON.stringify(first).includes("private body"), false);
  assert.equal(queryCollection(folder, "all", 3).rows.length, 0);
});

test("view validation rejects incompatible filters, group fields and executable key input", () => {
  assert.ok(
    validateView(
      {
        ...ready,
        filters: [{ field: "stage", operator: "is", value: "retired" }],
      },
      fields,
    ),
  );
  assert.ok(validateView({ ...board, groupBy: "ready" }, fields));
  assert.ok(
    validateView(
      {
        ...ready,
        filters: [{ field: "ready", operator: "any", value: ["true"] }],
      },
      fields,
    ),
  );
  assert.equal(validateView(board, fields), null);
  assert.equal(
    viewSchema.safeParse({ ...DEFAULT_VIEW, sort: "x'); DROP TABLE notes; --" })
      .success,
    false,
  );
});
