"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { DEFAULT_TASK_STATUSES, STATUS_GROUP_LABELS, taskStatuses, type StatusGroup, type TaskStatus } from "@/features/tasks/workflow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const FIELD_TYPES = ["string", "number", "checkbox", "date", "select"] as const;

/** Edit a project's statuses (each counted as Not started, In progress or Done) and its extra task fields. */
export function ProjectWorkflowDialog({ project, defs, onClose, onSaved }: {
  project: ProjectChoice;
  defs: PropertyDef[];
  onClose: () => void;
  onSaved: (project: ProjectChoice) => void;
}) {
  const [statuses, setStatuses] = useState<TaskStatus[]>(() => {
    const current = taskStatuses(project, defs);
    return current.length
      ? current.map((s) => ({ ...s, group: s.group ?? "todo" }))
      : Object.entries(STATUS_GROUP_LABELS).map(([group, name]) => ({ name, group: group as StatusGroup }));
  });
  const [fields, setFields] = useState(() => project.fields.map((f) => ({ ...f, options: f.options?.join(", ") ?? "" })));
  const [revision] = useState(project.revision);
  const [saving, setSaving] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [resetPreview, setResetPreview] = useState<Array<{ status: string | null; count: number }> | null>(null);

  async function previewDefaults() {
    setPreviewLoading(true);
    try {
      const response = await fetch(`/api/task-projects?project=${project.id}&preview=1`);
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.statusCounts)) throw new Error(data.error || "Could not preview the reset.");
      setResetPreview(data.statusCounts.filter((row: {status: string | null}) => !DEFAULT_TASK_STATUSES.some(status => status.name === row.status)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not preview the reset.");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function save() {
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
      toast.error(error instanceof Error ? error.message : "Could not save the workflow.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Project workflow</DialogTitle>
          <DialogDescription>Each status counts as Not started, In progress or Done across all projects. Tasks keep values you remove.</DialogDescription>
        </DialogHeader>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Statuses</legend>
          {statuses.map((status, index) => (
            <div key={index} className="flex gap-2">
              <Input aria-label={`Status ${index + 1} name`} value={status.name}
                onChange={(e) => setStatuses(statuses.map((s, i) => i === index ? { ...s, name: e.target.value } : s))} />
              <NativeSelect aria-label={`Status ${index + 1} counts as`} value={status.group ?? "todo"}
                onChange={(e) => setStatuses(statuses.map((s, i) => i === index ? { ...s, group: e.target.value as StatusGroup } : s))}>
                {Object.entries(STATUS_GROUP_LABELS).map(([group, label]) => <NativeSelectOption key={group} value={group}>{label}</NativeSelectOption>)}
              </NativeSelect>
              <Button variant="ghost" size="sm" disabled={statuses.length === 1} aria-label={`Remove status ${index + 1}`}
                onClick={() => setStatuses(statuses.filter((_, i) => i !== index))}>Remove</Button>
            </div>
          ))}
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setStatuses([...statuses, { name: "", group: "todo" }])}>Add status</Button>
          <Button variant="ghost" size="sm" className="justify-self-start" disabled={saving || previewLoading} onClick={() => void previewDefaults()}>Reset to three defaults</Button>
          {resetPreview && (
            <div className="grid gap-2 rounded-md border p-3 text-sm" role="region" aria-label="Workflow reset preview">
              <p>The workflow will use Not started, In progress and Done. Existing task values stay unchanged.</p>
              <p>{resetPreview.reduce((sum, row) => sum + row.count, 0)} tasks will appear in Other until you choose a new status.</p>
              <ul>{resetPreview.map((row) => <li key={JSON.stringify(row.status)}>{row.status || "No status"} · {row.count}</li>)}</ul>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setResetPreview(null)}>Keep current statuses</Button>
                <Button size="sm" onClick={() => { setStatuses(DEFAULT_TASK_STATUSES.map((status) => ({ ...status }))); setResetPreview(null); }}>Use three defaults</Button>
              </div>
              <p className="text-xs text-muted-foreground">Save the workflow to apply this change. Counts reflect saved tasks at preview time.</p>
            </div>
          )}
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Fields</legend>
          {fields.map((field, index) => (
            <div key={index} className="grid grid-cols-[1fr_auto_auto] gap-2">
              <Input aria-label={`Field ${index + 1} name`} value={field.name} placeholder="estimate"
                onChange={(e) => setFields(fields.map((f, i) => i === index ? { ...f, name: e.target.value } : f))} />
              <NativeSelect aria-label={`Field ${index + 1} type`} value={field.type}
                onChange={(e) => setFields(fields.map((f, i) => i === index ? { ...f, type: e.target.value as PropertyDef["type"] } : f))}>
                {FIELD_TYPES.map((type) => <NativeSelectOption key={type} value={type}>{type}</NativeSelectOption>)}
              </NativeSelect>
              <Button variant="ghost" size="sm" aria-label={`Remove field ${index + 1}`} onClick={() => setFields(fields.filter((_, i) => i !== index))}>Remove</Button>
              {field.type === "select" && (
                <Input className="col-span-3" aria-label={`Field ${index + 1} options`} placeholder="Options, separated by commas" value={field.options}
                  onChange={(e) => setFields(fields.map((f, i) => i === index ? { ...f, options: e.target.value } : f))} />
              )}
            </div>
          ))}
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setFields([...fields, { name: "", type: "string", options: "" }])}>Add field</Button>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button loading={saving} onClick={() => void save()}>Save workflow</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
