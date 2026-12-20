export const CARD_FIELDS = ["status", "date", "priority", "project"] as const;
/** A built-in field, or `field:<name>` for a property people added to their tasks. */
export type CardField = (typeof CARD_FIELDS)[number] | `field:${string}`;
export const DEFAULT_CARD_FIELDS: readonly CardField[] = ["status", "date", "priority"];

const isCustom = (field: unknown): field is `field:${string}` => typeof field === "string" && field.startsWith("field:");

export function parseCardFields(raw: string | null): readonly CardField[] {
  if (!raw) return DEFAULT_CARD_FIELDS;
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return DEFAULT_CARD_FIELDS;
    const fields = [...CARD_FIELDS.filter((field) => saved.includes(field)), ...new Set(saved.filter(isCustom))];
    // An empty list deliberately hides all metadata.
    return fields.length || !saved.length ? fields : DEFAULT_CARD_FIELDS;
  } catch {
    return DEFAULT_CARD_FIELDS;
  }
}
