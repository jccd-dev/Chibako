import type { PropertyDef } from "../../lib/property-types";
import type { CollectionView } from "./view-types";

/** Keys with built-in behavior; their definitions cannot be customized. */
export const PROTECTED_KEYS = new Set(["id", "title", "folder", "type", "date", "end_date", "task_project_id", "__proto__", "constructor", "prototype"]);

/** Names a note can give its own properties. */
export const LOCAL_NAME = /^(?!')[^:"\\\p{Cc}]{1,100}$/u;

export interface CollectionConfig {
  enabled: boolean;
  fields: PropertyDef[];
  views: CollectionView[];
}

export interface Collection extends CollectionConfig {
  folder: string;
  revision: number;
}

export type ScopedField = PropertyDef & { source: "vault" | "collection" | "note" | "project" };

export interface PropertyContext {
  properties: ScopedField[];
  revision: number;
  local: PropertyDef[];
  task: boolean;
  global: PropertyDef[];
  collection?: Collection;
}

export function effectiveFields(global: PropertyDef[], local: PropertyDef[], shared: PropertyDef[], project: PropertyDef[]) {
  const fields = new Map<string, ScopedField>();
  function add(defs: PropertyDef[], source: ScopedField["source"]) {
    for (const def of defs) fields.set(def.name, { ...def, source });
  }
  add(global, "vault");
  add(local, "note");
  add(shared, "collection");
  add(project, "project");
  return [...fields.values()];
}
