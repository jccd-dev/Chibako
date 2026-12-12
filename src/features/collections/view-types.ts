import { z } from "zod/v4";
import type { PropertyDef } from "../../lib/property-types";

const key = z
  .string()
  .regex(/^[\w.$-]+$/)
  .max(100);

export const viewSchema = z
  .object({
    id: z.string().min(1).max(80),
    name: z.string().trim().min(1).max(80),
    layout: z.enum(["table", "board"]),
    fields: z.array(key).max(30),
    sort: key,
    dir: z.enum(["asc", "desc"]),
    filters: z
      .array(
        z
          .object({
            field: key,
            operator: z.enum(["is", "any", "empty"]),
            value: z
              .union([
                z.string().max(200),
                z.boolean(),
                z.array(z.string().max(200)).min(1).max(50),
              ])
              .optional(),
          })
          .strict(),
      )
      .max(20),
    groupBy: key.optional(),
  })
  .strict();

export type CollectionView = z.infer<typeof viewSchema>;

export const DEFAULT_VIEW: CollectionView = {
  id: "all",
  name: "All notes",
  layout: "table",
  fields: [],
  sort: "title",
  dir: "asc",
  filters: [],
};

export function validateView(
  view: CollectionView,
  fields: PropertyDef[],
): string | null {
  const byName = new Map(fields.map((field) => [field.name, field]));
  for (const name of [...view.fields, view.sort]) {
    if (name !== "title" && !byName.has(name))
      return `The ${name} field is no longer available. Edit this view to repair it.`;
  }
  if (
    view.layout === "board" &&
    (!view.groupBy || byName.get(view.groupBy)?.type !== "select")
  ) {
    return "Choose a shared select field to group this board.";
  }
  for (const filter of view.filters) {
    const field = byName.get(filter.field);
    if (!field)
      return `The ${filter.field} filter field is no longer available. Edit this view to repair it.`;
    if (filter.operator === "empty") continue;
    if (
      field.type === "checkbox" &&
      filter.operator === "is" &&
      typeof filter.value === "boolean"
    )
      continue;
    if (field.type !== "select")
      return `The ${filter.field} filter needs a select or checkbox field.`;
    const values =
      filter.operator === "any" && Array.isArray(filter.value)
        ? filter.value
        : filter.operator === "is" && typeof filter.value === "string"
          ? [filter.value]
          : [];
    if (
      !values.length ||
      values.some((value) => !field.options?.includes(value))
    ) {
      return `The ${filter.field} filter contains unavailable choices. Edit this view to repair it.`;
    }
  }
  return null;
}
