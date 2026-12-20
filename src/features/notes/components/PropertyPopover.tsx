"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { IconCheck, IconChevronRight, IconTrash } from "@tabler/icons-react";
import { PropertyIcon } from "@/components/PropertyIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import type { PropValue } from "@/lib/markdown";
import { convertPropertyValue } from "@/features/notes/property-value";
import { PROPERTY_TYPES, type PropertyDef, type PropertyType } from "@/lib/property-types";

const labels = {
  string: "Text", number: "Number", checkbox: "Checkbox", date: "Date",
  list: "List", tags: "Tags", select: "Select",
} satisfies Record<PropertyType, string>;

export interface EditedProperty {
  field: PropertyDef;
  value?: PropValue;
  /** Why the name and type are fixed, when they are. */
  locked?: string;
  removeLabel: string;
  onRemove?: () => void;
}

/** Drop the few characters a property name cannot hold; mirrors LOCAL_NAME. */
const toKey = (text: string) => text.replace(/^'|[:"\\\p{Cc}]/gu, "").slice(0, 100);

/** Add a property, or edit one when `property` is given. */
export function PropertyPopover({ anchor, onClose, definitions, disabled, property, onSubmit }: {
  anchor: HTMLElement;
  onClose: () => void;
  definitions: PropertyDef[];
  disabled: boolean;
  property?: EditedProperty;
  onSubmit: (field: PropertyDef) => boolean | Promise<boolean>;
}) {
  const editing = property?.field;
  const locked = property?.locked;
  const [picking, setPicking] = useState(!property);
  const [name, setName] = useState(editing?.name ?? "");
  const [autoNamed, setAutoNamed] = useState(false);
  const [type, setType] = useState<PropertyType>(editing?.type ?? "string");
  const [choices, setChoices] = useState(editing?.options?.join(", ") ?? "");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const removed = useRef(false);
  const key = name.trim();
  const matches = !editing && key && !autoNamed ? definitions.filter(d => d.name.toLowerCase().includes(key.toLowerCase())).slice(0, 4) : [];
  const options = [...new Set(choices.split(",").map(s => s.trim()).filter(Boolean))];
  const incomplete = !key || (type === "select" && !options.length);
  const converted = editing && editing.type !== type && property.value !== undefined ? convertPropertyValue(property.value, type) : undefined;

  function choose(next: PropertyType, definition?: PropertyDef) {
    const generate = !editing && !definition && (!key || autoNamed);
    // Commit before selecting: a deferred select() could steal focus from the next field.
    flushSync(() => {
      setType(next);
      if (definition) setChoices(definition.options?.join(", ") ?? "");
      setAutoNamed(generate);
      setName(definition?.name ?? (generate ? labels[next] : key));
      setPicking(false);
    });
    input.current?.focus();
    if (generate || definition) input.current?.select();
  }

  async function submit() {
    if (saving || disabled || locked) return;
    if (picking) {
      if (editing) return choose(type);
      const match = definitions.find(d => d.name === key) ?? matches.find(d => d.name.toLowerCase() === key.toLowerCase());
      return choose(match?.type ?? type, match);
    }
    if (incomplete) return;
    setSaving(true);
    try {
      if (await onSubmit({ name: key, type, ...(type === "select" && { options }) })) onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover open onOpenChange={next => { if (!next && !saving) onClose(); }}>
      <PopoverContent anchor={anchor} align="start" ref={popup}
        finalFocus={() => removed.current ? document.getElementById("add-property") : anchor}
        // On touch screens, focusing the name would open the keyboard over the other actions.
        initialFocus={() => locked || (editing && matchMedia("(pointer: coarse)").matches) ? popup.current : input.current}
        className="w-80 max-w-[calc(100vw-1.5rem)] max-h-[var(--available-height)] gap-0 overflow-y-auto overscroll-contain rounded-xl p-1.5 shadow-lg">
        <PopoverTitle className="sr-only">{editing ? `Edit property ${editing.name}` : "Add property"}</PopoverTitle>
        <form onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className="flex items-center gap-2 border-b px-1.5 pt-1 pb-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-md border text-muted-foreground">
              <PropertyIcon label={editing?.name} type={type} />
            </span>
            <Input ref={input} aria-label={editing ? "Property name" : "New property name"} readOnly={Boolean(locked)} placeholder="Property name" autoComplete="off"
              className="h-8 px-2 read-only:border-transparent read-only:bg-transparent read-only:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" name="propertyName" value={name} disabled={saving}
              onChange={event => { setAutoNamed(false); setName(toKey(event.target.value)); }} />
          </div>
          {picking ? (
            <>
              {matches.length > 0 && (
                <div className="border-b pb-1">
                  <p className="px-2 pt-2 pb-1 text-muted-foreground">Existing properties</p>
                  {matches.map(d => (
                    <Button key={d.name} variant="ghost" type="button" className="w-full justify-start text-sm font-normal pointer-coarse:h-11" onClick={() => choose(d.type, d)}>
                      <PropertyIcon type={d.type} /><span className="truncate">{d.name}</span>
                      <span className="ms-auto shrink-0 text-xs text-muted-foreground">{labels[d.type]}</span>
                    </Button>
                  ))}
                </div>
              )}
              <p className="px-2 pt-2 pb-1 text-muted-foreground">Type</p>
              {PROPERTY_TYPES.map(t => (
                <Button key={t} type="button" variant="ghost" onClick={() => choose(t)}
                  className="h-8 w-full justify-start gap-2.5 px-2 text-sm font-normal pointer-coarse:h-11">
                  <PropertyIcon type={t} />{labels[t]}
                  {key && type === t && <IconCheck aria-hidden="true" className="ms-auto text-muted-foreground" />}
                </Button>
              ))}
            </>
          ) : (
            <div className="pt-1">
              <Button type="button" variant="ghost" disabled={saving || Boolean(locked)} onClick={() => setPicking(true)}
                className="w-full justify-start px-2 text-sm font-normal pointer-coarse:h-11">
                <PropertyIcon type={type} /> Type
                <span className="ms-auto text-muted-foreground">{labels[type]}</span>{!locked && <IconChevronRight aria-hidden="true" />}
              </Button>
              {type === "select" && !locked && (
                <label className="grid gap-1 px-2 py-1.5 text-muted-foreground">
                  Choices
                  <Input name="options" autoComplete="off" value={choices} disabled={saving} onChange={event => setChoices(event.target.value)}
                    placeholder="Idea, In progress, Done" className="text-foreground focus-visible:ring-2 focus-visible:ring-ring" />
                </label>
              )}
              {(editing || incomplete) && (
                <p role="status" className="px-2 py-1 text-muted-foreground">
                  {locked
                    ?? (!key ? "Enter a property name."
                      : incomplete ? "Add at least one choice. Separate choices with commas."
                      : !converted?.lossy ? "Changes apply to this note only."
                      : `The current value “${property?.value}” will become ${converted.value === "" ? "empty" : converted.value === false ? "unchecked" : converted.value}.`)}
                </p>
              )}
              <div className="mt-1.5 flex justify-end gap-1.5 border-t px-1 pt-2 pb-1">
                {property?.onRemove && (
                  <Button type="button" variant="ghost" size="sm" className="me-auto pointer-coarse:h-11" disabled={disabled || saving}
                    onClick={() => { removed.current = true; property.onRemove?.(); onClose(); }}>
                    <IconTrash aria-hidden="true" /> {property.removeLabel}
                  </Button>
                )}
                <Button type="button" variant="ghost" size="sm" className="pointer-coarse:h-11" disabled={saving} onClick={onClose}>{locked ? "Close" : "Cancel"}</Button>
                {!locked && <Button type="submit" size="sm" className="min-w-16 pointer-coarse:h-11" loading={saving} disabled={disabled || incomplete}>{editing ? "Save" : "Add"}</Button>}
              </div>
            </div>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
}
