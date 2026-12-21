import { createHash } from "node:crypto";
import { assertCollectionMember } from "../features/collections/collections";
import { applyTaskFolderAssignment, relocatedTaskFolder, validateTaskProperties } from "../features/tasks/projects";
import { getDb, now, uid } from "./db";
import { NoteInputError } from "./note-errors";
import { ensureFolder, normalizeFolder } from "../features/organization/folders";
import { listReferenceNotes, reindexVisibleLinks, rewriteWikilinkReferences } from "../features/notes/rewrite-wikilink-references";
import { ORGANIZE_GUIDE_MARKDOWN } from "../features/schema/knowledge-schema";
import { markStale } from "./embedding-queue";

export { NoteInputError } from "./note-errors";
import { deleteEmbedding } from "./embedding-store";
import {
  applyFrontmatter,
  extractWikiLinks,
  parseFrontmatter,
  resolveWikiTarget,
  stripFrontmatter,
  WIKILINK_RE,
  type NoteProperties,
  type PropValue,
} from "./markdown";

export const NOTE_KINDS = ["note", "wiki", "index"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** Boundary guard for untrusted `kind` values, so invalid kinds never reach the DB. */
export function isNoteKind(value: unknown): value is NoteKind {
  return typeof value === "string" && (NOTE_KINDS as readonly string[]).includes(value);
}
export type { NoteProperties, PropValue };

export interface Note {
  content_revision: number;
  id: string;
  title: string;
  folder: string;
  content: string;
  kind: NoteKind;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  is_pinned: number;
  properties: NoteProperties;
}

export interface NoteSummary {
  id: string;
  title: string;
  folder: string;
  kind: NoteKind;
  created_at: number;
  updated_at: number;
  /** Soft-delete timestamp (trash). Null = visible. */
  deleted_at: number | null;
  is_pinned: number;
  /** Property cache (parsed from the properties JSON column). */
  properties: NoteProperties;
}

export interface NoteLink {
  source_id: string;
  source_title: string;
  target_title: string;
  target_id: string | null;
}

export const NOTE_SUMMARY_COLUMNS = `id, title, folder, kind, created_at, updated_at, deleted_at, is_pinned, properties`;

function parsePropsColumn(raw: unknown): NoteProperties {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as NoteProperties) : {};
  } catch {
    return {};
  }
}

export function toSummary(row: Record<string, unknown>): NoteSummary {
  const { properties, ...rest } = row;
  return { ...rest, properties: parsePropsColumn(properties) } as unknown as NoteSummary;
}

/** Single-note read: frontmatter in content is the source of truth. */
function toNote(row: Record<string, unknown> | undefined): Note | null {
  if (!row) return null;
  const note = row as unknown as Note;
  note.properties = parseFrontmatter(note.content).props;
  return note;
}

export function listNotes(): NoteSummary[] {
  return (getDb().prepare(`SELECT ${NOTE_SUMMARY_COLUMNS} FROM notes WHERE deleted_at IS NULL ORDER BY folder, title`).all() as Array<Record<string, unknown>>).map(toSummary);
}

/** Trashed notes, newest first. */
export function listTrash(): NoteSummary[] {
  return (getDb().prepare(`SELECT ${NOTE_SUMMARY_COLUMNS} FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all() as Array<Record<string, unknown>>).map(toSummary);
}

export function purgeExpiredTrash(): number {
  const stale = getDb()
    .prepare(`SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?`)
    .all(now() - 30 * 24 * 3600) as Array<{ id: string }>;
  for (const s of stale) purgeNote(s.id);
  return stale.length;
}

export function getNote(id: string, includeDeleted = false): Note | null {
  const row = getDb().prepare(`SELECT * FROM notes WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (!includeDeleted && row.deleted_at) return null;
  return toNote(row);
}

export function getNoteByTitle(title: string): Note | null {
  return toNote(
    getDb().prepare(`SELECT * FROM notes WHERE title = ? COLLATE NOCASE AND deleted_at IS NULL LIMIT 1`).get(title) as Record<string, unknown> | undefined
  );
}

export function getNoteByPath(folder: string, title: string): Note | null {
  return toNote(
    getDb().prepare(`SELECT * FROM notes WHERE folder = ? AND title = ? AND deleted_at IS NULL LIMIT 1`).get(folder, title) as Record<string, unknown> | undefined
  );
}

export function suggestTitle(content: string, fallback = "Untitled"): string {
  const body = stripFrontmatter(content);
  const m = body.match(/^#\s+(.+)$/m);
  if (m) return m[1].trim().slice(0, 120);
  const first = body.split("\n").find((l) => l.trim().length > 0);
  if (first) return first.trim().replace(/[#*\-`>]/g, "").slice(0, 120).trim();
  return fallback;
}

export interface CreateNoteInput {
  title?: string;
  folder?: string;
  content?: string;
  kind?: NoteKind;
  /** Written into the frontmatter block. */
  properties?: Record<string, PropValue | null>;
}

export function createNote(input: CreateNoteInput): Note {
  return getDb().transaction(() => createNoteRecord(input))();
}

function createNoteRecord(input: CreateNoteInput): Note {
  const db = getDb();
  const id = uid();
  const content = input.properties ? applyFrontmatter(input.content ?? "", input.properties) : input.content ?? "";
  const title = input.title?.trim() || suggestTitle(content) || "Untitled";
  const folder = normalizeFolder(input.folder ?? "");
  const kind = input.kind ?? "note";
  const ts = now();
  const props = parseFrontmatter(content).props;
  validateTaskProperties(id, props);
  if (String(props.type).toLowerCase() === "task" && getNoteByPath(folder, title)) {
    throw new NoteInputError("A note with this name already exists in that folder.", 409);
  }
  ensureFolder(folder);
  db.prepare(`INSERT INTO notes (id, title, folder, content, kind, properties, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`).run(
    id, title, folder, content, kind, JSON.stringify(props), ts, ts
  );
  db.prepare(`INSERT INTO notes_fts (id, title, content, folder) VALUES (?,?,?,?)`).run(id, title, stripFrontmatter(content), folder);
  reindexLinks(id, content);
  resolveLinksForTitle(title, id);
  markStale(id);
  return getNote(id)!;
}

/** Copies a Note into its folder under a free "(copy)" title, merging `properties` into the copy's frontmatter. */
export function duplicateNote(id: string, properties?: Record<string, PropValue | null>, sidebar = false): Note | null {
  return getDb().transaction(() => {
    const source = getNote(id);
    if (!source) return null;
    const taken = new Set(
      (getDb().prepare(`SELECT title FROM notes WHERE folder = ? AND deleted_at IS NULL`).all(source.folder) as Array<{ title: string }>)
        .map((row) => row.title)
    );
    let title = `${source.title} (copy)`;
    for (let n = 2; taken.has(title); n++) title = `${source.title} (copy ${n})`;
    if (sidebar) {
      const names = new Set([...taken].map(name => name.toLowerCase()));
      title = source.title + " copy";
      for (let n = 2; names.has(title.toLowerCase()); n++) title = source.title + " copy " + n;
    }
    const copy = createNoteRecord({ title, folder: source.folder, content: source.content, kind: source.kind === "index" ? "note" : source.kind, properties });
    getDb().prepare("INSERT INTO note_property_defs(note_id,fields,revision) SELECT ?,fields,1 FROM note_property_defs WHERE note_id=?").run(copy.id,id);
    return copy;
  })();
}

export function noteRevision(note: Note): string {
  return createHash("sha256")
    .update(JSON.stringify([note.id, note.title, note.folder, note.content, note.kind, note.is_pinned]))
    .digest("hex");
}

export interface UpdateNoteInput {
  collection?: {folder:string; revision:number};
  expected_revision?: number | string;
  title?: string;
  folder?: string;
  content?: string;
  kind?: NoteKind;
  is_pinned?: number;
  /** Merged into the frontmatter block. `null` values remove keys. */
  properties?: Record<string, PropValue | null> | null;
}

export function updateNote(id: string, input: UpdateNoteInput): Note | null {
  return getDb().transaction(() => updateNoteRecord(id, input))();
}

function updateNoteRecord(id: string, input: UpdateNoteInput): Note | null {
  const db = getDb();
  const existing = getNote(id, true);
  if (!existing) return null;
  if (typeof input.expected_revision === "number" && (existing.deleted_at !== null || input.expected_revision !== existing.content_revision)) {
    throw new NoteInputError("This note changed elsewhere. Copy your draft before reloading the latest version.", 409);
  }
  if (typeof input.expected_revision === "string" && noteRevision(existing) !== input.expected_revision) {
    throw new NoteInputError("revision_conflict: Note was modified; read it again and merge before retrying.", 409);
  }

  if (input.collection) assertCollectionMember(id,input.collection);
  const title = input.title?.trim() || existing.title;
  let content = input.content ?? existing.content;
  if (input.properties && Object.keys(input.properties).length > 0) {
    content = applyFrontmatter(content, input.properties);
  }
  let props = parseFrontmatter(content).props;
  const wasTask = String(existing.properties.type).toLowerCase() === "task";
  const isTaskNow = String(props.type).toLowerCase() === "task";
  const prevProjectId = typeof existing.properties.task_project_id === "string" ? existing.properties.task_project_id : null;
  const nextProjectId = typeof props.task_project_id === "string" ? props.task_project_id : null;
  let folder = normalizeFolder(input.folder ?? existing.folder);
  const folderChanged = folder !== existing.folder;
  const assignmentChanged = nextProjectId !== prevProjectId;
  if (wasTask && isTaskNow && folderChanged && !assignmentChanged) {
    const assigned = applyTaskFolderAssignment(content, props, folder);
    if (assigned) {
      content = assigned.content;
      props = assigned.props;
    }
  }
  validateTaskProperties(id, props, existing.properties);
  if (wasTask && isTaskNow && assignmentChanged && !folderChanged) {
    const relocated = relocatedTaskFolder(existing.folder, prevProjectId, nextProjectId);
    if (relocated !== null) folder = normalizeFolder(relocated);
  }
  const renamed = title !== existing.title || folder !== existing.folder;
  if (renamed && listNotes().some(n => n.id !== id && n.folder === folder && n.title === title)) {
    throw new NoteInputError("A note with this name already exists in that folder.", 409);
  }
  const before = renamed ? listReferenceNotes() : [];
  ensureFolder(folder);
  const kind = input.kind ?? existing.kind;
  const pinned = input.is_pinned ?? existing.is_pinned;
  const ts = now();

  db.prepare(`UPDATE notes SET title = ?, folder = ?, content = ?, kind = ?, is_pinned = ?, properties = ?, updated_at = ? WHERE id = ?`).run(
    title, folder, content, kind, pinned ? 1 : 0, JSON.stringify(props), ts, id
  );
  db.prepare(`DELETE FROM notes_fts WHERE id = ?`).run(id);
  db.prepare(`INSERT INTO notes_fts (id, title, content, folder) VALUES (?,?,?,?)`).run(id, title, stripFrontmatter(content), folder);

  reindexLinks(id, content);
  if (renamed) rewriteWikilinkReferences(before, new Map([[id, { id, title, folder }]]));
  resolveLinksForTitle(title, id);
  markStale(id);
  return getNote(id);
}

export function deleteNote(id: string): boolean {
  const db = getDb();
  const existing = getNote(id, true);
  if (!existing || existing.deleted_at) return false;
  db.prepare(`UPDATE notes SET deleted_at = ? WHERE id = ?`).run(now(), id);
  return true;
}

export function restoreNote(id: string): Note | null {
  const db = getDb();
  const existing = getNote(id, true);
  if (!existing || !existing.deleted_at) return null;
  db.prepare(`UPDATE notes SET deleted_at = NULL WHERE id = ?`).run(id);
  markStale(id);
  return getNote(id);
}

/** Permanent delete (trash purge). Removes note + links + FTS rows + bookmarks. */
export function purgeNote(id: string): boolean {
  const db = getDb();
  const existing = getNote(id, true);
  if (!existing) return false;
  db.prepare(`DELETE FROM notes WHERE id = ?`).run(id);
  db.prepare(`DELETE FROM links WHERE source_id = ?`).run(id);
  db.prepare(`DELETE FROM links WHERE target_id = ?`).run(id);
  db.prepare(`DELETE FROM notes_fts WHERE id = ?`).run(id);
  db.prepare(`DELETE FROM bookmarks WHERE note_id = ?`).run(id);
  deleteEmbedding(id);
  return true;
}

/** Rebuild a note's outbound [[links]] table rows (frontmatter is not scanned). */
export function reindexLinks(id: string, content: string): void {
  const db = getDb();
  const note = getNote(id);
  if (!note) return;
  const all = listNotes();
  const resolver = (t: string) => resolveWikiTarget(t, all);
  db.prepare(`DELETE FROM links WHERE source_id = ?`).run(id);
  const insert = db.prepare(`INSERT OR REPLACE INTO links (source_id, target_title, target_id) VALUES (?,?,?)`);
  for (const target of extractWikiLinks(stripFrontmatter(content))) {
    const resolved = resolver(target);
    insert.run(id, target, resolved?.id ?? null);
  }
}

/**
 * Re-point any [[links]] that reference this note's title to its id.
 * Runs after a note is created or renamed so links made to not-yet-existing
 * notes resolve automatically (Obsidian-style).
 */
function resolveLinksForTitle(title: string, id: string): void {
  const db = getDb();
  const note = getNote(id);
  const rows = db.prepare("SELECT DISTINCT source_id FROM links WHERE target_title = ? COLLATE NOCASE OR target_title = ? OR target_id = ?")
    .all(title, `${note?.folder ?? ""}/${title}`, id) as Array<{ source_id: string }>;
  for (const { source_id } of rows) {
    const source = getNote(source_id);
    if (source) reindexLinks(source.id, source.content);
  }
}

/** Rebuild the whole link index (used after bulk import / restore). */
export function reindexAll(): void {
  reindexVisibleLinks();
}

/** Notes that link TO the given title (case-insensitive). */
export function getBacklinks(title: string): Array<{ id: string; title: string; folder: string; snippet: string }> {
  const db = getDb();
  const rows = db
    .prepare(`SELECT source_id, target_title FROM links WHERE target_title = ? COLLATE NOCASE`)
    .all(title) as Array<{ source_id: string; target_title: string }>;
  return rows
    .map((r) => {
      const n = getNote(r.source_id);
      if (!n) return null;
      return { id: n.id, title: n.title, folder: n.folder, snippet: snippetAround(stripFrontmatter(n.content), r.target_title) };
    })
    .filter(Boolean) as Array<{ id: string; title: string; folder: string; snippet: string }>;
}

/** Outbound [[links]] of a note, with resolved titles. */
export function getOutlinks(id: string): NoteLink[] {
  const db = getDb();
  return db.prepare(`SELECT * FROM links WHERE source_id = ?`).all(id) as NoteLink[];
}

function snippetAround(content: string, needle: string, radius = 80): string {
  const idx = content.toLowerCase().indexOf(needle.toLowerCase());
  if (idx === -1) return content.slice(0, radius);
  const start = Math.max(0, idx - radius);
  const end = Math.min(content.length, idx + needle.length + radius);
  return `${start > 0 ? "…" : ""}${content.slice(start, end).replace(/\s+/g, " ").trim()}${end < content.length ? "…" : ""}`;
}

export interface SearchResult extends NoteSummary {
  snippet: string;
  score: number;
}

export interface PropertyFilter {
  key: string;
  /** Contained text, or with `exact` the whole value (any of a list); case-insensitive. */
  value: string | string[];
  exact?: boolean;
}

/** Does a note's property match? Scalars compare as strings; arrays match if any item matches. */
function matchProperty(props: NoteProperties, { key, value, exact }: PropertyFilter): boolean {
  const prop = props[key];
  if (prop === undefined) return false;
  const needles = (Array.isArray(value) ? value : [value]).map((v) => v.toLowerCase());
  return (Array.isArray(prop) ? prop : [prop]).some((v) => {
    const text = String(v).toLowerCase();
    return needles.some((needle) => exact ? text === needle : text.includes(needle));
  });
}

export function filterByProperties<T extends NoteSummary>(notes: T[], filters: PropertyFilter[]): T[] {
  return filters.length ? notes.filter((n) => filters.every((f) => matchProperty(n.properties, f))) : notes;
}

// anyTerm: natural-sentence queries (recall) match notes containing any term, ranked by bm25; UI search keeps all-terms.
export interface SearchOptions {
  anyTerm?: boolean;
  /** Only this folder and its subfolders. */
  folder?: string;
  /** Match titles only. */
  titleOnly?: boolean;
  limit?: number;
}

export function searchNotes(query: string, propertyFilters: PropertyFilter[] = [], options: SearchOptions = {}): SearchResult[] {
  if (!query.trim() && !propertyFilters.length) return [];
  const db = getDb();
  const clean = query.trim().replace(/[^A-Za-z0-9_\-\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af ]/g, " ").slice(0, options.anyTerm ? 300 : 60);
  // The 60-char slice can land on whitespace and leave empty terms; a bare `*`
  // is an FTS5 syntax error, so drop empties before building the MATCH query.
  const terms = clean.split(/\s+/).filter((t) => t && (!options.anyTerm || t.length > 1)).slice(0, options.anyTerm ? 24 : undefined);
  const folder = options.folder ? normalizeFolder(options.folder) : "";
  const limit = Math.max(1, Math.min(500, options.limit ?? 50));
  if (!terms.length && propertyFilters.length) {
    // Property-only filter: skip FTS and scan the property cache directly.
    return filterByProperties(listNotes(), propertyFilters)
      .filter((n) => !folder || n.folder.toLowerCase() === folder.toLowerCase() || n.folder.toLowerCase().startsWith(`${folder.toLowerCase()}/`))
      .slice(0, limit)
      .map((n) => ({ ...n, snippet: "", score: 0 }));
  }
  if (!terms.length) return [];
  // Quoting keeps hyphens and FTS keywords (AND/OR/NOT/NEAR) literal.
  const match = terms.map((t) => `"${t}"*`).join(options.anyTerm ? " OR " : " AND ");
  const q = options.titleOnly ? `title : (${match})` : match;
  // Folder, trash and property filters are part of the query so the row limit applies after them.
  if (propertyFilters.length) db.function("note_properties_match", (raw: unknown) => {
    const props = parsePropsColumn(raw);
    return propertyFilters.every((f) => matchProperty(props, f)) ? 1 : 0;
  });
  const rows = db
    .prepare(`
      SELECT id, bm25(notes_fts, 0.0, 2.0, 1.0, 0.5) AS score, snippet(notes_fts, 2, '<mark>', '</mark>', '…', 14) AS snippet
      FROM notes_fts
      WHERE notes_fts MATCH ?${folder ? " AND (folder = ? COLLATE NOCASE OR lower(substr(folder, 1, length(?) + 1)) = lower(? || '/'))" : ""}
        AND EXISTS (SELECT 1 FROM notes n WHERE n.id = notes_fts.id AND n.deleted_at IS NULL${propertyFilters.length ? " AND note_properties_match(n.properties)" : ""})
      ORDER BY score LIMIT ?
    `)
    .all(q, ...(folder ? [folder, folder, folder] : []), limit) as Array<{ id: string; score: number; snippet: string }>;
  const byId = new Map<string, NoteSummary>(listNotes().map((n) => [n.id, n]));
  return rows.flatMap((r) => {
    const summary = byId.get(r.id);
    return summary ? [{ ...summary, snippet: r.snippet, score: r.score }] : [];
  });
}

/** Notes that mention this note's title in plain text without a [[wikilink]]. */
export interface UnlinkedMention {
  id: string;
  title: string;
  folder: string;
  snippet: string;
}

export function unlinkedMentions(id: string): UnlinkedMention[] {
  const db = getDb();
  const note = getNote(id, true);
  if (!note || !note.title.trim()) return [];
  const title = note.title.trim();
  const needle = title.toLowerCase();
  // A note that already [[wikilinks]] this title can never be an unlinked
  // mention. Excluding those in SQL (idx_links_target_nocase) means full
  // content is only read for the remaining candidates, not for every note.
  const contents = db
    .prepare(`SELECT id, title, folder, content FROM notes WHERE deleted_at IS NULL AND id != ? AND id NOT IN (
      SELECT source_id FROM links WHERE target_title = ? COLLATE NOCASE
    )`)
    .all(id, title) as Array<{ id: string; title: string; folder: string; content: string }>;

  const out: UnlinkedMention[] = [];
  for (const row of contents) {
    const body = stripFrontmatter(row.content);
    if (body.toLowerCase().indexOf(needle) === -1) continue;
    out.push({ id: row.id, title: row.title, folder: row.folder, snippet: snippetAround(body, title) });
    if (out.length >= 20) break;
  }
  return out;
}

/** Replace the first plain-text mention of `title` in the source note with a [[wikilink]] (frontmatter is skipped). */
export function linkMention(sourceId: string, title: string): boolean {
  const src = getNote(sourceId);
  if (!src || !title.trim()) return false;
  const t = title.trim();
  const body = stripFrontmatter(src.content);
  const idx = body.toLowerCase().indexOf(t.toLowerCase());
  if (idx === -1) return false;
  // skip occurrences already inside a [[...]] span
  const open = body.lastIndexOf("[[", idx);
  const close = body.indexOf("]]", idx);
  if (open !== -1 && close !== -1 && open < idx && idx + t.length <= close) return false;
  const offset = src.content.length - body.length;
  const at = offset + idx;
  updateNote(sourceId, { content: `${src.content.slice(0, at)}[[${t}]]${src.content.slice(at + t.length)}` });
  return true;
}

/** All nodes + edges for the graph view. */
export function graphData(): { nodes: NoteSummary[]; links: Array<{ source: string; target: string }> } {
  const db = getDb();
  const nodes = listNotes();
  const ids = new Set(nodes.map((n) => n.id));
  const links = (db
    .prepare(`SELECT source_id, target_id FROM links WHERE target_id IS NOT NULL`)
    .all() as Array<{ source_id: string; target_id: string }>)
    .filter((l) => ids.has(l.source_id) && ids.has(l.target_id))
    .map((l) => ({ source: l.source_id, target: l.target_id }));
  return { nodes, links };
}

/** Create the Home index note on first boot if none exists. */
export function ensureIndexNote(): void {
  const db = getDb();
  const existing = db.prepare(`SELECT id FROM notes WHERE kind = 'index' LIMIT 1`).get();
  if (existing) return;
  createNote({
    kind: "index",
    title: "Home",
    folder: "",
    content: [
      "# Home",
      "",
      "Welcome to **Chibako** — your self-hosted second brain.",
      "",
      "## Getting started",
      "- Press `Cmd/Ctrl + N` to create a note",
      "- Link notes together with `[[wikilinks]]` like `[[Home]]`",
      "- Use the graph view (top bar) to see connections",
      "- Read `AGENTS.md` (in settings) to teach your AI agent how to use this vault",
      "",
      "## Starting points",
      "- [[How to organize notes]]",
      "- [[Obsidian-style linking]]",
      "- [[Setup & deployment]]",
    ].join("\n"),
  });
  createNote({
    kind: "note",
    title: "Obsidian-style linking",
    folder: "Guides",
    content: [
      "# Obsidian-style linking",
      "",
      "Notes connect to each other using **wikilinks**:",
      "",
      "- `[[Other Note]]` — link to a note by title",
      "- `[[Other Note|display text]]` — link with custom text",
      "- [[Home]] shows backlinks automatically in the right panel",
      "",
      "Links work even before the target exists — the link shows as a placeholder until you create the note.",
    ].join("\n"),
  });
  createNote({
    kind: "note",
    title: "Setup & deployment",
    folder: "Guides",
    content: [
      "# Setup & deployment",
      "",
      "Chibako is a single Next.js app with a SQLite file. It deploys with Docker Compose:",
      "",
      "1. `docker compose up -d`",
      "2. Open `https://your-domain`, run the one-time setup",
      "3. Create an agent API key in **Settings → API Keys**",
      "",
      "Point your AI agent at the MCP server (see `AGENTS.md`) to read and write notes directly.",
    ].join("\n"),
  });
  createNote({
    kind: "wiki",
    title: "How to organize notes",
    folder: "Guides",
    content: ORGANIZE_GUIDE_MARKDOWN,
    properties: { layer: "wiki", type: "guide", status: "active", tags: ["organization", "guide"] },
  });
}

/** Strip frontmatter + markdown for plaintext agent reads (keeps tokens low). */
export function toPlainText(markdown: string): string {
  return stripFrontmatter(markdown)
    .replace(WIKILINK_RE, (_m, inner) => {
      const [target] = inner.split("|");
      return `[[${target.trim()}]]`;
    })
    .replace(/```[\s\S]*?```/g, (c) => c)
    .replace(/[#>*`~_-]{1,}/g, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "image: $2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
