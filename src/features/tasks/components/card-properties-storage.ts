export const CARD_FIELDS = ["status", "date", "priority", "project"] as const;
export type CardField = (typeof CARD_FIELDS)[number];
export const DEFAULT_CARD_FIELDS: readonly CardField[] = ["status", "date", "priority"];

export function parseCardFields(raw: string | null): readonly CardField[] {
  if (!raw) return DEFAULT_CARD_FIELDS;
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return DEFAULT_CARD_FIELDS;
    const fields = CARD_FIELDS.filter((field) => saved.includes(field));
    // An empty list deliberately hides all metadata.
    return fields.length || !saved.length ? fields : DEFAULT_CARD_FIELDS;
  } catch {
    return DEFAULT_CARD_FIELDS;
  }
}
