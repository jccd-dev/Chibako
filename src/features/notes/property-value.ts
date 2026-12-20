import { isNoteDate } from "../calendar/note-dates";
import type { NoteProperties, PropValue } from "../../lib/markdown";
import type { PropertyType } from "../../lib/property-types";

/** Re-express a stored value as another property type. `lossy` means text the user typed would change or disappear. */
export function convertPropertyValue(value: PropValue, type: PropertyType): { value: PropValue; lossy: boolean } {
  const text = Array.isArray(value) ? value.join(", ") : String(value);
  if (type === "list" || type === "tags") {
    return { value: Array.isArray(value) ? value : text.split(",").map((s) => s.trim()).filter(Boolean), lossy: false };
  }
  if (type === "string" || type === "select") return { value: text, lossy: false };
  let next: PropValue = "";
  if (type === "checkbox") next = text.trim().toLowerCase() === "true";
  else if (type === "date") next = isNoteDate(text.trim()) ? text.trim() : "";
  else if (text.trim() && Number.isFinite(Number(text))) next = Number(text);
  return { value: next, lossy: text.trim() !== "" && String(next) !== text.trim().toLowerCase() };
}

/** Rename a property in place, keeping the order of the others. */
export function replaceProperty(props: NoteProperties, from: string, to: string, value: PropValue): NoteProperties {
  return Object.fromEntries(Object.entries(props).map(([key, old]) => key === from ? [to, value] : [key, old]));
}
