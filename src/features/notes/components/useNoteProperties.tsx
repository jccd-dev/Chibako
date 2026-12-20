"use client";

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PropertyIcon } from "@/components/PropertyIcon";
import { PropertyRow } from "@/components/PropertyRow";
import { IconPlus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isNoteDate } from "@/features/calendar/note-dates";
import { PROTECTED_KEYS } from "@/features/collections/types";
import { usePropertyContext } from "@/features/collections/usePropertyContext";
import type { useNoteEditorSession } from "@/features/notes/editor/useNoteEditorSession";
import { convertPropertyValue, replaceProperty } from "@/features/notes/property-value";
import { PASTEL_TONE_CLASSES, priorityTone, statusTone } from "@/features/tasks/components/task-tones";
import { applyFrontmatter, parseFrontmatter, serializeFrontmatter, type PropValue } from "@/lib/markdown";
import { selectChoices, type PropertyDef, type PropertyType } from "@/lib/property-types";
import { cn } from "@/lib/utils";
import { PropDateInput } from "./PropDateInput";
import { PropertyPopover } from "./PropertyPopover";

const text = (value: PropValue | undefined) => Array.isArray(value) ? value.join(", ") : String(value ?? "");

export function chipClass(key: string, text: string) {
  const tone = key === "status" ? statusTone(text) : key === "priority" ? priorityTone(text) : null;
  return cn("rounded-md px-2 py-0.5 text-xs font-medium", tone ? PASTEL_TONE_CLASSES[tone].pill : "bg-foreground/10");
}

/**
 * Uncontrolled property value input. Commits on blur/Enter (Enter blurs).
 * Being uncontrolled means a trailing separator comma stays visible while the
 * user is typing — a controlled input bound to the parsed value would swallow
 * it on every keystroke. `defaultValue` comes from the note's current value;
 * remounting (keyed by note id) keeps it fresh across notes.
 */
function PropTextEditor({ id, initial, onCommit, placeholder, type, ariaLabel }: {
  id: string;
  initial: string;
  onCommit: (raw: string) => void;
  placeholder?: string;
  type: "text" | "number";
  ariaLabel: string;
}) {
  return (
    <Input
      type={type}
      id={id}
      defaultValue={initial}
      autoComplete="off"
      placeholder={placeholder}
      aria-label={ariaLabel}
      onBlur={(e) => { if (e.target.value !== initial) onCommit(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          // Cancels this edit only, not the drawer around it.
          e.stopPropagation();
          e.currentTarget.value = initial;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/**
 * Typed properties of the note open in an editor session: value rows, Add property and the rename/retype popover.
 * Shared by the note editor and the task drawer. `owned` keys have their own controls elsewhere, so they get no row.
 */
export function useNoteProperties(
  { note, title, folder, content, patch, persist }: Pick<ReturnType<typeof useNoteEditorSession>, "note" | "title" | "folder" | "content" | "patch" | "persist">,
  { owned, onAdded, onTurnIntoTask }: { owned: string[]; onAdded?: () => void; onTurnIntoTask?: () => void },
) {
  const currentNoteIdRef = useRef<string | null>(null);
  const latestContent = useRef(content);
  useLayoutEffect(() => {
    currentNoteIdRef.current = note?.id ?? null;
    latestContent.current = content;
  }, [note?.id, content]);
  const patchContent = (next: string) => patch({ content: next });

  const fm = useMemo(() => parseFrontmatter(content), [content]);
  const { context, busy: savingDefs, saveLocalFields } = usePropertyContext(note?.id, note?.folder ?? folder, String((note?.properties ?? fm.props).type).toLowerCase() === "task");
  const [propertyEditor, setPropertyEditor] = useState<{ anchor: HTMLElement; name?: string } | null>(null);
  const [editingProp, setEditingProp] = useState(false);
  const savingField = savingDefs || editingProp;
  const propDefs = context?.properties ?? [];
  const defFor = (key: string) => propDefs.find((d) => d.name === key);
  const propKeys = [...new Set([
    ...Object.keys(fm.props),
    ...propDefs.filter(d => d.source === "note" || d.source === "collection").map(d=>d.name),
  ])];
  const keys = propKeys.filter((key) => !owned.includes(key));

  /** Type for a property: dictionary wins; otherwise inferred from the value shape. */
  function propType(key: string): PropertyType {
    const def = defFor(key);
    const value = fm.props[key];
    if (def?.type === "number" && value !== undefined && value !== "" && typeof value !== "number") return "string";
    if (def?.type === "checkbox" && value !== undefined && typeof value !== "boolean") return "string";
    if (def) return def.type === "date" && typeof value === "string" && value !== "" && !isNoteDate(value) ? "string" : def.type;
    if (Array.isArray(value)) return "tags";
    if (typeof value === "boolean") return "checkbox";
    if (typeof value === "number") return "number";
    if (isNoteDate(value)) return "date";
    return "string";
  }

  function writeProps(mutate: (props: Record<string, PropValue>) => void) {
    const { props, body } = parseFrontmatter(content);
    const next = { ...props };
    mutate(next);
    patchContent(serializeFrontmatter(next) + body);
  }

  function setPropText(key: string, raw: string) {
    if (key === "type" && raw.toLowerCase() === "task" && note && text(fm.props.type).toLowerCase() !== "task" && onTurnIntoTask) return onTurnIntoTask();
    const type = propType(key);
    let value: PropValue = raw;
    if (type === "list" || type === "tags") value = raw.split(",").map((s) => s.trim()).filter(Boolean);
    else if (type === "number") value = raw.trim() === "" ? "" : Number(raw);
    writeProps((props) => { props[key] = value; });
  }

  function setPropCheck(key: string, checked: boolean) {
    writeProps((props) => { props[key] = checked; });
  }

  async function removeProp(key: string) {
    if (context?.local.some((d) => d.name === key) && defFor(key)?.source === "note") {
      const saved = await saveLocalFields(context.local.filter((d) => d.name !== key));
      if (!saved || currentNoteIdRef.current !== note?.id) return;
    }
    const current = parseFrontmatter(latestContent.current).props;
    if (!Object.hasOwn(current, key)) return;
    if (JSON.stringify(current[key]) !== JSON.stringify(fm.props[key])) {
      toast.error("The value changed while removing the property. Your new value was kept.");
      return;
    }
    patchContent(applyFrontmatter(latestContent.current, { [key]: null }));
  }

  function propNameTaken(name: string) {
    if (owned.includes(name)) toast.error(`“${name}” is already a task property.`);
    else if (propKeys.includes(name)) toast.error("This note already has that property.");
    else if (PROTECTED_KEYS.has(name)) toast.error(`“${name}” is a built-in name. Choose another.`);
    else return false;
    return true;
  }

  async function addProp(field: PropertyDef) {
    const { name, type, options } = field;
    if (!context || savingField || propNameTaken(name)) return false;
    const existing = defFor(name);
    const inherited = existing && existing.type === type && JSON.stringify(options) === JSON.stringify(existing.options);
    if (!inherited) {
      if (!note) {
        patch({title});
        try { await persist(); } catch { return false; }
        if (!currentNoteIdRef.current) return false;
      }
      const saved = await saveLocalFields([...context.local.filter((d) => d.name !== name), field], currentNoteIdRef.current ?? undefined);
      if (!saved || (note && currentNoteIdRef.current !== note.id)) return false;
    } else {
      const initial: PropValue = type==="checkbox" ? false : type==="list" || type==="tags" ? [] : "";
      patchContent(applyFrontmatter(latestContent.current, { [name]: initial }));
    }
    onAdded?.();
    return true;
  }

  /** Rename, retype or change the choices of a property on this note only. */
  function editProp(old: PropertyDef, field: PropertyDef) {
    if (!context || savingField) return false;
    if (JSON.stringify(old) === JSON.stringify(field)) return true;
    if (field.name !== old.name && propNameTaken(field.name)) return false;
    void applyPropEdit(old, field, context.local);
    return true;
  }

  async function applyPropEdit(old: PropertyDef, field: PropertyDef, local: PropertyDef[]) {
    const swap = (from: string, to: string, value: PropValue) => {
      const { props, body } = parseFrontmatter(latestContent.current);
      patchContent(serializeFrontmatter(replaceProperty(props, from, to, value)) + body);
    };
    const { props } = parseFrontmatter(latestContent.current);
    const before = Object.hasOwn(props, old.name) ? props[old.name] : undefined;
    const value = before === undefined ? undefined : convertPropertyValue(before, field.type).value;
    let id = note?.id ?? null;
    let saved = false;
    setEditingProp(true);
    try {
      // The value is saved first: the server only accepts a definition that fits the stored value.
      if (value !== undefined) swap(old.name, field.name, value);
      await persist();
      id ??= currentNoteIdRef.current;
      saved = id !== null && await saveLocalFields([...local.filter((d) => d.name !== old.name && d.name !== field.name), field], id);
    } catch {
      // The editor session already reported the failed save.
    } finally {
      setEditingProp(false);
    }
    if (currentNoteIdRef.current !== id) return;
    if (!saved) {
      const current = parseFrontmatter(latestContent.current).props[field.name];
      // Undo the edit, but keep a value typed while it was saving.
      if (before !== undefined && current !== undefined) swap(field.name, old.name, JSON.stringify(current) === JSON.stringify(value) ? before : current);
      return;
    }
    // Renaming replaces the row that had focus.
    if (document.activeElement === document.body) document.getElementById(`property-name-${encodeURIComponent(field.name)}`)?.focus();
  }

  const editedKey = propertyEditor?.name;
  const editedDef = editedKey === undefined ? undefined : defFor(editedKey);
  const editedType = editedKey === undefined ? "string" : propType(editedKey);
  const editedProperty = editedKey === undefined ? undefined : {
    field: { name: editedKey, type: editedType, ...(editedType === "select" && { options: editedDef?.options }) },
    value: fm.props[editedKey],
    locked: editedDef?.source === "collection" ? "Shared by this collection. Change it in the collection settings."
      : editedDef?.source === "project" ? "Set by the task page. Change it in the task page's workflow."
      : PROTECTED_KEYS.has(editedKey) ? "Built-in property. Its name and type are fixed." : undefined,
    removeLabel: editedDef?.source === "collection" ? "Clear value" : "Remove",
    onRemove: fm.props[editedKey] !== undefined || editedDef?.source === "note" ? () => void removeProp(editedKey) : undefined,
  };

  /** Every property row, then Add property and any extra `actions` beside it. */
  function rows(actions?: ReactNode) {
    return (
      <div data-testid="properties">
        {keys.map((key) => {
          const type = propType(key);
          const id = `property-${encodeURIComponent(key)}`;
          const def = defFor(key);
          const value = fm.props[key];
          const shown = text(value);
          return (
            <PropertyRow key={`${note?.id ?? "new"}:${key}`} label={key} type={type}
              labelControl={
                <button type="button" id={`property-name-${encodeURIComponent(key)}`}
                  aria-label={`Edit property ${key}`} aria-haspopup="dialog" aria-expanded={propertyEditor?.name === key}
                  aria-disabled={!context || savingField}
                  onClick={event => { if (context && !savingField) setPropertyEditor({ anchor: event.currentTarget, name: key }); }}
                  className="-ms-1.5 flex min-h-9 min-w-0 items-center gap-2 rounded-md px-1.5 text-left hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-accent pointer-coarse:min-h-11"
                >
                  <PropertyIcon label={key} type={type} />
                  <span className="wrap-anywhere">{key}</span>
                </button>
              }
            >
              {type === "checkbox" ? (
                <Checkbox
                  checked={Boolean(value)}
                  onCheckedChange={(checked) => setPropCheck(key, checked)}
                  id={id} aria-label={`Property ${key}`}
                />
              ) : type === "select" && def?.options?.length ? (
                <Select
                  items={{ "": "Empty", ...Object.fromEntries(selectChoices(def.options, shown).map((o) => [o, o])) }}
                  value={shown}
                  onValueChange={(v) => { if (v !== null) setPropText(key, v); }}
                >
                  <SelectTrigger
                    id={id} aria-label={`Property ${key}`}
                    className="gap-1.5"
                  >
                    <SelectValue className={cn("truncate", shown ? chipClass(key, shown) : "text-muted-foreground")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">Empty</SelectItem>
                    {selectChoices(def.options, shown).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : type === "date" ? (
                <PropDateInput id={id} value={shown} ariaLabel={`Property ${key}`} onCommit={(raw) => setPropText(key, raw)} />
              ) : (
                <PropTextEditor
                  key={type}
                  id={id}
                  initial={shown}
                  type={type === "number" ? "number" : "text"}
                  placeholder={type === "list" || type === "tags" ? "comma, separated" : "Empty"}
                  ariaLabel={`Property ${key}`}
                  onCommit={(raw) => setPropText(key, raw)}
                />
              )}
            </PropertyRow>
          );
        })}
        <div className="mt-1 -ms-2 flex flex-wrap items-center gap-1">
          <Button id="add-property" variant="ghost" size="sm" type="button" className="text-muted-foreground pointer-coarse:h-11"
            onClick={event => setPropertyEditor({ anchor: event.currentTarget })}>
            <IconPlus aria-hidden="true" /> Add property
          </Button>
          {actions}
        </div>
      </div>
    );
  }

  const popover = propertyEditor && (
    <PropertyPopover
      anchor={propertyEditor.anchor}
      onClose={() => setPropertyEditor(null)}
      definitions={propDefs}
      disabled={!context || savingField}
      property={editedProperty}
      onSubmit={field => editedProperty ? editProp(editedProperty.field, field) : addProp(field)}
    />
  );

  return {
    ready: Boolean(context),
    globalDefs: context?.global ?? [],
    allKeys: propKeys,
    /** Keys that get a row here. */
    keys,
    propType,
    add: (anchor: HTMLElement) => setPropertyEditor({ anchor }),
    close: () => setPropertyEditor(null),
    rows,
    popover,
  };
}
