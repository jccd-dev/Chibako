import { getDb } from "../../lib/db";
import type { NoteProperties } from "../../lib/markdown";
import { NoteInputError } from "../../lib/note-errors";
import { getCollection, MEMBER_SQL } from "./collections";
import { DEFAULT_VIEW, validateView } from "./view-types";

export interface CollectionRow {
  id: string;
  title: string;
  properties: NoteProperties;
  content_revision: number;
}

export interface CollectionGroup {
  id: string;
  label: string;
  value?: string;
  count: number;
}

export interface CollectionResult {
  rows: CollectionRow[];
  total: number;
  page: number;
  pages: number;
  groups: CollectionGroup[];
  invalid?: string;
}

export function queryCollection(
  folder: string,
  viewId = "all",
  page = 1,
  group?: string,
): CollectionResult {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000)
    throw new NoteInputError("Invalid page.");
  const collection = getCollection(folder);
  if (!collection.enabled)
    throw new NoteInputError(
      "Enable this collection before opening a view.",
      409,
    );
  const view =
    viewId === "all"
      ? DEFAULT_VIEW
      : collection.views.find((item) => item.id === viewId);
  if (!view) throw new NoteInputError("View not found.", 404);
  const result: CollectionResult = {
    rows: [],
    total: 0,
    page,
    pages: 1,
    groups: [],
  };
  const invalid = validateView(view, collection.fields);
  if (invalid) return { ...result, invalid };
  const db = getDb();
  const args: Record<string, string | number> = { folder: collection.folder };
  const where = [MEMBER_SQL, "n.folder = :folder"];
  let index = 0;
  const prop = (field: string) => {
    const name = `key${index++}`;
    args[name] = `$."${field}"`;
    return `json_extract(n.properties, :${name})`;
  };
  for (const filter of view.filters) {
    const value = prop(filter.field);
    const name = `value${index++}`;
    if (filter.operator === "empty")
      where.push(`(${value} IS NULL OR ${value} = '' OR ${value} = '[]')`);
    else if (filter.operator === "any") {
      args[name] = JSON.stringify(filter.value);
      where.push(`${value} IN (SELECT value FROM json_each(:${name}))`);
    } else {
      args[name] =
        typeof filter.value === "boolean"
          ? Number(filter.value)
          : (filter.value as string);
      where.push(
        `${typeof filter.value === "boolean" ? `coalesce(${value}, 0)` : value} = :${name}`,
      );
    }
  }
  let groupExpression: string | undefined;
  if (view.layout === "board") {
    const options = collection.fields.find(
      (field) => field.name === view.groupBy,
    )!.options!;
    const value = prop(view.groupBy!);
    args.options = JSON.stringify(options);
    groupExpression = `CASE WHEN ${value} IS NULL OR ${value} = '' THEN 'empty' WHEN ${value} IN (SELECT value FROM json_each(:options)) THEN 'value:' || ${value} ELSE 'other' END`;
    if (group === undefined) {
      const counts = db
        .prepare(
          `SELECT ${groupExpression} AS id, count(*) AS count FROM notes n WHERE ${where.join(" AND ")} GROUP BY ${groupExpression}`,
        )
        .all(args) as Array<{ id: string; count: number }>;
      const countOf = new Map(counts.map((item) => [item.id, item.count]));
      result.groups = [
        ...options.map((value) => ({
          id: `value:${value}`,
          value,
          label: value,
          count: countOf.get(`value:${value}`) ?? 0,
        })),
        { id: "empty", label: "No value", count: countOf.get("empty") ?? 0 },
        {
          id: "other",
          label: "Other values",
          count: countOf.get("other") ?? 0,
        },
      ];
      result.total = counts.reduce((total, item) => total + item.count, 0);
      return result;
    }
    if (
      group !== "empty" &&
      group !== "other" &&
      !options.some((value) => group === `value:${value}`)
    )
      throw new NoteInputError("Unknown board group.");
    args.group = group;
    where.push(`${groupExpression} = :group`);
  } else if (group !== undefined)
    throw new NoteInputError("This view has no board groups.");
  const clause = where.join(" AND ");
  result.total = (
    db
      .prepare(`SELECT count(*) AS count FROM notes n WHERE ${clause}`)
      .get(args) as { count: number }
  ).count;
  result.pages = Math.max(1, Math.ceil(result.total / 50));
  const sort =
    view.sort === "title" ? "n.title COLLATE NOCASE" : prop(view.sort);
  args.limit = 50;
  args.offset = (page - 1) * 50;
  result.rows = (
    db
      .prepare(
        `SELECT n.id, n.title, n.properties, n.content_revision FROM notes n WHERE ${clause} ORDER BY ${sort} ${view.dir === "desc" ? "DESC" : "ASC"}, n.id ASC LIMIT :limit OFFSET :offset`,
      )
      .all(args) as Array<
      Omit<CollectionRow, "properties"> & { properties: string }
    >
  ).map((row) => ({ ...row, properties: JSON.parse(row.properties) }));
  return result;
}
