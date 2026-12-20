import { z } from "zod/v4";
import { getDb } from "../../lib/db";
import { NoteInputError } from "../../lib/note-errors";
import { getPropertyDefs } from "../../lib/properties";
import { PROPERTY_TYPES, type PropertyDef } from "../../lib/property-types";
import { isNoteDate } from "../calendar/note-dates";
import { normalizeFolder } from "../organization/folders";
import { getProject } from "../tasks/projects";
import { TASK_KEYS, taskStatuses } from "../tasks/workflow";
import { LOCAL_NAME, PROTECTED_KEYS, effectiveFields, type Collection, type PropertyContext } from "./types";
import { validateView, viewSchema } from "./view-types";

export const MEMBER_SQL = `n.deleted_at IS NULL
  AND lower(coalesce(json_extract(n.properties,'$.type'),'')) <> 'task'
  AND json_extract(n.properties,'$.task_project_id') IS NULL
  AND NOT EXISTS (SELECT 1 FROM task_projects p WHERE p.note_id = n.id)`;

const fieldsSchema = (names: RegExp, hint: string) => z.array(z.object({
  name: z.string().trim().regex(names, hint).refine((key) => !PROTECTED_KEYS.has(key), "Choose a different field name."),
  type: z.enum(PROPERTY_TYPES),
  options: z.array(z.string().trim().min(1).max(200).regex(/^[^\r\n",\\]+$/, "Choices cannot contain quotes or backslashes.")).min(1).max(50).optional(),
}).strict().refine((f) => (f.type === "select") === !!f.options && new Set(f.options).size === (f.options?.length ?? 0),
  "Only select fields take choices. Enter at least one unique choice.")).max(50)
  .refine((fields) => new Set(fields.map(f => f.name)).size === fields.length, "Each field needs a unique name.");
// Shared names are used in view queries; note-local ones only need to survive a frontmatter round trip.
const sharedFieldsSchema = fieldsSchema(/^[\w.$-]{1,100}$/, "Use letters, numbers, dots, dashes or underscores in field names.");
const localFieldsSchema = fieldsSchema(LOCAL_NAME, "Property names cannot contain colons, quotes or backslashes.");

const configSchema = z.object({
  enabled: z.boolean(), fields: sharedFieldsSchema, views: z.array(viewSchema).max(30),
}).strict();

export function getCollection(path: string): Collection {
  const folder = normalizeFolder(path);
  const row = getDb().prepare(`SELECT c.config, c.revision FROM folders f LEFT JOIN folder_collections c ON c.folder=f.path
    WHERE f.path=?`).get(folder) as {config:string|null;revision:number|null} | undefined;
  if (!row) throw new NoteInputError("Folder not found.", 404);
  return { folder, revision: row.revision ?? 0, ...(row.config ? JSON.parse(row.config) : {enabled:false, fields:[], views:[]}) };
}

function checkTypes(next: PropertyDef[], inherited: PropertyDef[], previous: PropertyDef[], target: {folder:string} | {id:string}) {
  // A note may retype its own fields; shared fields keep their type because other notes rely on it.
  if ("folder" in target) for (const field of next) {
    const old = previous.find(d => d.name === field.name);
    const parent = inherited.find(d => d.name === field.name);
    if (old ? old.type !== field.type : parent && parent.type !== field.type) {
      throw new NoteInputError(`Keep the existing type for ${field.name} or choose a new name.`);
    }
  }
  const added = new Map(next.filter(f=>!previous.some(old=>old.name===f.name && old.type===f.type)).map(f=>[f.name,f.type]));
  if (!added.size) return;
  const condition = "folder" in target ? "n.folder = @folder AND " + MEMBER_SQL : "n.id = @id";
  const rows = getDb().prepare(`SELECT j.key, j.type, j.value FROM notes n, json_each(n.properties) j
    WHERE ${condition} AND j.key IN (SELECT value FROM json_each(@names)) AND j.value <> ''`)
    .iterate({...target, names:JSON.stringify([...added.keys()])}) as Iterable<{key:string;type:string;value:unknown}>;
  for (const row of rows) {
    const type = added.get(row.key);
    const valid = type === "number" ? row.type==="integer" || row.type==="real"
      : type === "checkbox" ? row.type==="true" || row.type==="false"
      : type === "date" ? isNoteDate(row.value)
      : type === "tags" || type === "list" ? row.type==="array"
      : row.type==="text";
    if (!valid) throw new NoteInputError(`The existing values of ${row.key} are incompatible with ${type}.`);
  }
}

function conflict(): never {
  throw new NoteInputError("Settings changed elsewhere. Reload before saving.", 409);
}

export function saveCollection(path: string, revision: number, input: unknown): Collection {
  const result = configSchema.safeParse(input);
  if (!result.success) throw new NoteInputError(result.error.issues[0].message);
  const config = result.data;
  const db = getDb();
  return db.transaction(() => {
    const current = getCollection(path);
    if (revision !== current.revision) conflict();
    checkTypes(config.fields, getPropertyDefs(), current.fields, {folder:current.folder});
    const ids = new Set(["all"]);
    const names = new Set(["all notes"]);
    for (const view of config.views) {
      if (ids.has(view.id) || names.has(view.name.toLowerCase())) throw new NoteInputError("Choose a unique view name and ID.");
      ids.add(view.id);
      names.add(view.name.toLowerCase());
      const old = current.views.find(v => v.id === view.id);
      if (JSON.stringify(old) === JSON.stringify(view)) continue;
      const error = validateView(view, config.fields);
      if (error) throw new NoteInputError(error);
    }
    const folder = current.folder;
    db.prepare(`INSERT INTO folder_collections(folder,config,revision) VALUES (?,?,?)
      ON CONFLICT(folder) DO UPDATE SET config=excluded.config,revision=excluded.revision`)
      .run(folder, JSON.stringify(config), revision + 1);
    return {folder, revision:revision + 1, ...config};
  }).immediate();
}

export function resolveProperties(context: {note_id?:string;folder?:string}): PropertyContext {
  const db = getDb();
  const global = getPropertyDefs();
  const row = context.note_id ? db.prepare(`SELECT n.folder, n.properties, d.fields, d.revision, (${MEMBER_SQL}) AS ordinary
    FROM notes n LEFT JOIN note_property_defs d ON d.note_id=n.id WHERE n.id=? AND n.deleted_at IS NULL`)
    .get(context.note_id) as {folder:string;properties:string;fields:string|null;revision:number|null;ordinary:number} | undefined : undefined;
  if (context.note_id && !row) throw new NoteInputError("Note not found.", 404);
  const folder = row ? row.folder : context.folder;
  const target = folder && (!row || row.ordinary) ? getCollection(folder) : undefined;
  const collection = target?.enabled ? target : undefined;
  const local: PropertyDef[] = row?.fields ? JSON.parse(row.fields) : [];
  const props = row && JSON.parse(row.properties);
  const task = String(props?.type).toLowerCase() === "task";
  const project = task && typeof props.task_project_id === "string" ? getProject(props.task_project_id) : null;
  const owned: PropertyDef[] = project ? [...project.fields, {name:"status",type:"select",options:taskStatuses(project,global).map(s=>s.name)}] : [];
  const visible = task ? local.filter(d => !TASK_KEYS.includes(d.name)) : local;
  return { task, global, properties:effectiveFields(global, visible, collection?.fields ?? [], owned), local, revision:row?.revision ?? 0, collection };
}

export function saveLocalFields(id: string, revision: number, input: unknown) {
  const parsed = localFieldsSchema.safeParse(input);
  if (!parsed.success) throw new NoteInputError(parsed.error.issues[0].message);
  const db = getDb();
  return db.transaction(() => {
    const current = resolveProperties({note_id:id});
    if (revision !== current.revision) conflict();
    const fields = parsed.data;
    checkTypes(fields, current.global, current.local, {id});
    for (const field of fields) {
      const source = current.properties.find(d => d.name === field.name)?.source;
      if (source === "collection" || source === "project" || (current.task && TASK_KEYS.includes(field.name))) {
        if (JSON.stringify(field) !== JSON.stringify(current.local.find(d => d.name === field.name))) {
          throw new NoteInputError("Edit shared fields in the collection or task page.");
        }
      }
    }
    db.prepare(`INSERT INTO note_property_defs(note_id,fields,revision) VALUES (?,?,?)
      ON CONFLICT(note_id) DO UPDATE SET fields=excluded.fields, revision=excluded.revision`).run(id, JSON.stringify(fields),revision+1);
    return {revision: revision + 1};
  }).immediate();
}

export function assertCollectionMember(id:string, expected:Pick<Collection,"folder"|"revision">) {
  const member = getDb().prepare(`SELECT 1 FROM notes n JOIN folder_collections c ON c.folder=n.folder
    WHERE n.id=? AND n.folder=? AND c.revision=? AND json_extract(c.config,'$.enabled')=1 AND ${MEMBER_SQL}`)
    .get(id,expected.folder,expected.revision);
  if (!member) throw new NoteInputError("The note moved or collection settings changed. Reload to continue.",409);
}
