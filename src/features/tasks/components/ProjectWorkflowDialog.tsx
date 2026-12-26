"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { IconArrowDown, IconArrowUp, IconGripVertical, IconX } from "@tabler/icons-react";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { DEFAULT_TASK_STATUSES, STATUS_GROUP_LABELS, taskStatuses, type StatusGroup } from "@/features/tasks/workflow";
import { DragOverlay } from "@/components/dnd/DragOverlay";
import { reorderBySlot } from "@/components/dnd/drag-math";
import { usePointerDrag } from "@/components/dnd/use-pointer-drag";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { PASTEL_TONE_CLASSES, statusTone } from "./task-tones";

const FIELD_TYPES = ["string", "number", "checkbox", "date", "select"] as const;

interface StatusRow {
  /** Client-only key, so a row keeps its inputs and focus while it moves. */
  id: string;
  name: string;
  group: StatusGroup;
}

interface FieldRow {
  id: string;
  name: string;
  type: PropertyDef["type"];
  options: string;
}

let lastRowId = 0;
const statusRow = (name: string, group: StatusGroup | null): StatusRow => ({ id: `status-${++lastRowId}`, name, group: group ?? "todo" });
const fieldRow = (name: string, type: PropertyDef["type"], options = ""): FieldRow => ({ id: `field-${++lastRowId}`, name, type, options });

/** The dot colour the board will give this row: named tones first, then its position within its group. */
function rowDot(rows: StatusRow[], index: number): string {
  const { name, group } = rows[index];
  const ordinal = rows.slice(0, index).filter((row) => row.group === group).length;
  return PASTEL_TONE_CLASSES[statusTone(name, group, ordinal)].dot;
}

/** Insertion slot (0 .. row count) for a pointer height over the status list. */
function rowSlotAt(list: HTMLElement | null, y: number): number | null {
  if (!list) return null;
  const rows = Array.from(list.querySelectorAll("[data-status-row]"));
  const slot = rows.findIndex((row) => {
    const rect = row.getBoundingClientRect();
    return y < rect.top + rect.height / 2;
  });
  return slot === -1 ? rows.length : slot;
}

/** Edit a project's statuses (each counted as Not started, In progress or Done) and its extra task fields. */
export function ProjectWorkflowDialog({ project, defs, onClose, onSaved }: {
  project: ProjectChoice;
  defs: PropertyDef[];
  onClose: () => void;
  onSaved: (project: ProjectChoice) => void;
}) {
  const [statuses, setStatuses] = useState<StatusRow[]>(() => {
    const current = taskStatuses(project, defs);
    return current.length
      ? current.map((s) => statusRow(s.name, s.group))
      : Object.entries(STATUS_GROUP_LABELS).map(([group, name]) => statusRow(name, group as StatusGroup));
  });
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldRow[]>(() => project.fields.map((f) => fieldRow(f.name, f.type, f.options?.join(", ") ?? "")));
  const [revision] = useState(project.revision);
  const [saving, setSaving] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [resetPreview, setResetPreview] = useState<Array<{ status: string | null; count: number }> | null>(null);

  const { drag, start, overlayRef } = usePointerDrag<StatusRow, number>({
    resolveTarget: (point) => rowSlotAt(listRef.current, point.y),
    scrollContainers: () => [listRef.current?.closest<HTMLElement>('[data-slot="dialog-body"]') ?? listRef.current?.closest<HTMLElement>('[data-slot="dialog-content"]') ?? null],
    positionOverlay: (point, origin) => ({ x: origin.rect.left, y: point.y - origin.offsetY }),
    onDrop: ({ item, target }) => {
      if (target !== null) moveStatus(statuses.findIndex((s) => s.id === item.id), target);
    },
  });
  const dragIndex = drag ? statuses.findIndex((s) => s.id === drag.item.id) : -1;
  // The two slots beside the dragged row would leave it in place, so they show no insertion bar.
  const insertSlot = drag && drag.target !== dragIndex && drag.target !== dragIndex + 1 ? drag.target : null;

  function moveStatus(index: number, slot: number) {
    const next = reorderBySlot(statuses, index, slot);
    if (!next) return;
    setStatuses(next);
    const moved = statuses[index];
    setAnnouncement(`${moved.name || "Unnamed status"}, position ${next.indexOf(moved) + 1} of ${next.length}.`);
  }

  async function previewDefaults() {
    setPreviewLoading(true);
    try {
      const response = await fetch(`/api/task-projects?project=${project.id}&preview=1`);
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.statusCounts)) throw new Error(data.error || "Could not preview the reset.");
      setResetPreview(data.statusCounts.filter((row: { status: string | null }) => !DEFAULT_TASK_STATUSES.some((status) => status.name === row.status)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not preview the reset.");
    } finally {
      setPreviewLoading(false);
    }
  }

  function validate(): { message: string; selector: string } | null {
    const seenStatuses = new Set<string>();
    for (let i = 0; i < statuses.length; i += 1) {
      const trimmed = statuses[i].name.trim();
      if (!trimmed) return { message: `Status ${i + 1} needs a name.`, selector: `[name="status-${i + 1}-name"]` };
      if (seenStatuses.has(trimmed)) return { message: `Duplicate status name “${trimmed}”.`, selector: `[name="status-${i + 1}-name"]` };
      seenStatuses.add(trimmed);
    }
    const seenFields = new Set<string>();
    for (let i = 0; i < fields.length; i += 1) {
      const trimmed = fields[i].name.trim();
      if (!trimmed) return { message: `Field ${i + 1} needs a name.`, selector: `[name="field-${i + 1}-name"]` };
      if (seenFields.has(trimmed)) return { message: `Duplicate field name “${trimmed}”.`, selector: `[name="field-${i + 1}-name"]` };
      seenFields.add(trimmed);
      if (fields[i].type === "select" && !fields[i].options.split(",").map((o) => o.trim()).filter(Boolean).length) {
        return { message: `Field “${trimmed}” needs at least one option.`, selector: `[name="field-${i + 1}-options"]` };
      }
    }
    return null;
  }

  async function save() {
    const issue = validate();
    if (issue) {
      setValidationError(issue.message);
      dialogRef.current?.querySelector<HTMLElement>(issue.selector)?.focus();
      return;
    }
    setValidationError(null);
    setSaving(true);
    try {
      const config = {
        statuses: statuses.map((s) => ({ name: s.name.trim(), group: s.group })),
        fields: fields.map(({ name, type, options }): PropertyDef => ({
          name: name.trim(), type, ...(type === "select" && { options: options.split(",").map((o) => o.trim()).filter(Boolean) }),
        })),
      };
      const response = await fetch("/api/task-projects", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: project.id, revision, config }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save the workflow.");
      onSaved(data.project);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save the workflow.";
      setValidationError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  const affectedPreviewCount = resetPreview?.reduce((sum, row) => sum + row.count, 0) ?? 0;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving && !drag) onClose(); }}>
      <DialogContent ref={dialogRef} size="lg">
        <DialogHeader>
          <DialogTitle>Task page workflow</DialogTitle>
          <DialogDescription>Each status counts as Not started, In progress or Done across all task pages. Tasks keep values you remove.</DialogDescription>
        </DialogHeader>
        <DialogBody>
        {validationError && (
          <p role="alert" className="rounded-lg bg-[var(--pastel-rose-bg)] px-3 py-2 text-xs font-medium text-[var(--pastel-rose-fg)]">
            {validationError}
          </p>
        )}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Statuses</legend>
          <p aria-live="polite" className="sr-only">{announcement}</p>
          <div ref={listRef} className="grid gap-3 sm:gap-2">
            {statuses.map((status, index) => (
              <div
                key={status.id}
                data-status-row="true"
                data-dragging={index === dragIndex ? "true" : undefined}
                className={cn(
                  "relative flex flex-wrap items-center gap-1.5 transition-opacity duration-150 motion-reduce:transition-none sm:flex-nowrap",
                  index === dragIndex && "opacity-40",
                )}
              >
                {(insertSlot === index || (insertSlot === statuses.length && index === statuses.length - 1)) && (
                  <div
                    aria-hidden="true"
                    data-testid="status-drop-indicator"
                    className={cn(
                      "pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-primary",
                      insertSlot === index ? "-top-[7px] sm:-top-[5px]" : "-bottom-[7px] sm:-bottom-[5px]",
                    )}
                  />
                )}
                {/* Pointer only: the Move buttons do the same job for keyboard and screen readers. */}
                <span
                  aria-hidden="true"
                  title="Drag to reorder"
                  onPointerDown={(event) => start(event, status, { sourceElement: event.currentTarget.parentElement })}
                  className="grid h-9 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground"
                >
                  <IconGripVertical className="size-3.5" aria-hidden="true" />
                </span>
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", rowDot(statuses, index))} />
                <Input
                  name={`status-${index + 1}-name`}
                  autoComplete="off"
                  placeholder="In review…"
                  aria-label={`Status ${index + 1} name`}
                  value={status.name}
                  className="min-w-0 flex-1 basis-[calc(100%-2.75rem)] sm:basis-0"
                  onChange={(e) => {
                    setValidationError(null);
                    setStatuses(statuses.map((s, i) => i === index ? { ...s, name: e.target.value } : s));
                  }}
                />
                <NativeSelect
                  name={`status-${index + 1}-group`}
                  aria-label={`Status ${index + 1} counts as`}
                  value={status.group}
                  className="ml-11 flex-1 sm:ml-0 sm:flex-none"
                  onChange={(e) => setStatuses(statuses.map((s, i) => i === index ? { ...s, group: e.target.value as StatusGroup } : s))}
                >
                  {Object.entries(STATUS_GROUP_LABELS).map(([group, label]) => <NativeSelectOption key={group} value={group}>{label}</NativeSelectOption>)}
                </NativeSelect>
                <div className="flex shrink-0">
                  {/* Focusable when disabled, so reaching either end does not drop keyboard focus. */}
                  <Button variant="ghost" size="icon-sm" focusableWhenDisabled disabled={index === 0} className="text-muted-foreground data-disabled:opacity-40"
                    aria-label={`Move status ${index + 1} up`} title="Move up" onClick={() => moveStatus(index, index - 1)}><IconArrowUp aria-hidden="true" /></Button>
                  <Button variant="ghost" size="icon-sm" focusableWhenDisabled disabled={index === statuses.length - 1} className="text-muted-foreground data-disabled:opacity-40"
                    aria-label={`Move status ${index + 1} down`} title="Move down" onClick={() => moveStatus(index, index + 2)}><IconArrowDown aria-hidden="true" /></Button>
                  <Button variant="ghost" size="icon-sm" disabled={statuses.length === 1} className="text-muted-foreground"
                    aria-label={`Remove status ${index + 1}`} title="Remove" onClick={() => setStatuses(statuses.filter((_, i) => i !== index))}><IconX aria-hidden="true" /></Button>
                </div>
              </div>
            ))}
          </div>
          <DragOverlay active={Boolean(drag)} overlayRef={overlayRef}>
            {drag && dragIndex !== -1 && (
              <div
                // Narrower than the row, so the insertion bar stays visible beside it.
                style={{ width: Math.min(drag.origin.rect.width, 256) }}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-primary/45 bg-[var(--task-surface)] pr-3 text-sm text-foreground shadow-xl ring-1 ring-primary/25"
              >
                <span className="grid w-6 shrink-0 place-items-center text-muted-foreground">
                  <IconGripVertical className="size-3.5" aria-hidden="true" />
                </span>
                <span className={cn("size-2 shrink-0 rounded-full", rowDot(statuses, dragIndex))} />
                <span className="truncate">{drag.item.name || "Unnamed status"}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{STATUS_GROUP_LABELS[drag.item.group]}</span>
              </div>
            )}
          </DragOverlay>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => setStatuses([...statuses, statusRow("", "todo")])}>Add status</Button>
            <Button variant="ghost" size="sm" disabled={saving || previewLoading} onClick={() => void previewDefaults()}>
              {previewLoading ? "Loading…" : "Reset to three defaults"}
            </Button>
          </div>
          {resetPreview && (
            <div className="grid gap-2 rounded-lg border border-border/60 bg-[var(--task-tray)] p-3 text-sm" role="region" aria-label="Workflow reset preview">
              <p>The workflow will use Not started, In progress and Done. Existing task values stay unchanged.</p>
              {affectedPreviewCount > 0 && (
                <p>
                  {affectedPreviewCount} task{affectedPreviewCount === 1 ? "" : "s"} will appear in Other until you choose a new status.
                </p>
              )}
              {resetPreview.length > 0 && (
                <ul>{resetPreview.map((row) => <li key={JSON.stringify(row.status)}>{row.status || "No status"} · {row.count}</li>)}</ul>
              )}
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setResetPreview(null)}>Keep current statuses</Button>
                <Button size="sm" onClick={() => { setStatuses(DEFAULT_TASK_STATUSES.map((s) => statusRow(s.name, s.group))); setResetPreview(null); }}>Use three defaults</Button>
              </div>
              <p className="text-xs text-muted-foreground">Save the workflow to apply this change. Counts reflect saved tasks at preview time.</p>
            </div>
          )}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Fields</legend>
          {fields.map((field, index) => (
            <div key={field.id} className="grid grid-cols-[1fr_auto_auto] gap-2">
              <Input
                name={`field-${index + 1}-name`}
                autoComplete="off"
                aria-label={`Field ${index + 1} name`}
                value={field.name}
                placeholder="estimate…"
                onChange={(e) => {
                  setValidationError(null);
                  setFields(fields.map((f, i) => i === index ? { ...f, name: e.target.value } : f));
                }}
              />
              <NativeSelect
                name={`field-${index + 1}-type`}
                aria-label={`Field ${index + 1} type`}
                value={field.type}
                onChange={(e) => setFields(fields.map((f, i) => i === index ? { ...f, type: e.target.value as PropertyDef["type"] } : f))}
              >
                {FIELD_TYPES.map((type) => <NativeSelectOption key={type} value={type}>{type}</NativeSelectOption>)}
              </NativeSelect>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={`Remove field ${index + 1}`}
                title="Remove"
                onClick={() => setFields(fields.filter((_, i) => i !== index))}
              >
                <IconX aria-hidden="true" />
              </Button>
              {field.type === "select" && (
                <Input
                  name={`field-${index + 1}-options`}
                  autoComplete="off"
                  className="col-span-3"
                  aria-label={`Field ${index + 1} options`}
                  placeholder="Small, Medium, Large…"
                  value={field.options}
                  onChange={(e) => {
                    setValidationError(null);
                    setFields(fields.map((f, i) => i === index ? { ...f, options: e.target.value } : f));
                  }}
                />
              )}
            </div>
          ))}
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setFields([...fields, fieldRow("", "string")])}>Add field</Button>
        </fieldset>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button loading={saving} onClick={() => void save()}>Save workflow</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
