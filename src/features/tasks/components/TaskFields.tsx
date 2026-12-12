"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { NoteProperties, PropValue } from "@/lib/markdown";
import { selectChoices, type PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { projectLabels, taskConversionStatus, taskStatuses } from "@/features/tasks/workflow";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { DateInput } from "@/components/ui/date-inputs";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface TaskDefinitions {
  projects: ProjectChoice[];
  defs: PropertyDef[];
}

export type PropsPatch = Record<string, PropValue | null>;

const text = (value: PropValue | undefined) => Array.isArray(value) ? value.join(", ") : String(value ?? "");

export function isTaskProps(props: NoteProperties): boolean {
  return text(props.type).toLowerCase() === "task";
}

/** The status a new task starts in: the first of its project's workflow, or of the vault statuses. */
export function defaultStatus(definitions: TaskDefinitions, projectId: string): string {
  return taskStatuses(definitions.projects.find((p) => p.id === projectId), definitions.defs)[0]?.name ?? "";
}

/** Task properties shared by the create form, the task drawer and the full note editor. `children` adds identity fields (title, folder) first. */
export function TaskFields({ props, definitions, onChange, children }: {
  props: NoteProperties;
  definitions: TaskDefinitions;
  onChange: (patch: PropsPatch) => void;
  children?: ReactNode;
}) {
  const [move, setMove] = useState<{ project: string; status: string; converting?: boolean } | null>(null);
  const { projects, defs } = definitions;
  const project = text(props.task_project_id);
  const status = text(props.status);
  const task = isTaskProps(props);
  const current = projects.find((p) => p.id === project);
  const statusesFor = (id: string) => taskStatuses(projects.find((p) => p.id === id), defs);
  const labels = projectLabels(projects);
  const optionsFor = (name: string) => defs.find((def) => def.name === name && def.type === "select")?.options ?? [];
  const set = (key: string) => (value: string) => onChange({ [key]: value || null });

  function changeProject(next: string) {
    const statuses = statusesFor(next).map((s) => s.name);
    if (status && statuses.length && !statuses.includes(status)) return setMove({ project: next, status: statuses[0] });
    onChange({ task_project_id: next || null });
  }

  function changeType(next: string) {
    if (project && next.toLowerCase() !== "task") return void toast.error("Move this task to Inbox before changing its type.");
    if (next.toLowerCase() === "task" && !task) {
      const conversion = taskConversionStatus(props.status, current, defs);
      if (conversion.needsChoice) return setMove({ project, status: conversion.initial, converting: true });
      return onChange({ type: next, status: conversion.initial || null });
    }
    onChange({ type: next || null });
  }

  return (
    <FieldGroup className="grid gap-3 sm:grid-cols-2">
      {children}
      <Field>
        <FieldLabel htmlFor="task-date">Date</FieldLabel>
        <DateInput id="task-date" aria-label="Task date" value={text(props.date)} onChange={set("date")} />
      </Field>
      <Field>
        <FieldLabel htmlFor="task-end-date">End date</FieldLabel>
        <DateInput id="task-end-date" aria-label="Task end date" min={text(props.date) || undefined} value={text(props.end_date)} onChange={set("end_date")} />
      </Field>
      {task && (labels.size > 0 || project) && (
        <ChoiceField label="Project" value={project} options={[...labels.keys()]} labels={labels}
          emptyLabel="Inbox" onChange={changeProject} className="sm:col-span-2" />
      )}
      <ChoiceField label="Type" value={text(props.type)} options={optionsFor("type")} onChange={changeType} />
      <ChoiceField label="Status" value={status} options={statusesFor(project).map((s) => s.name)} onChange={set("status")} />
      <ChoiceField label="Priority" value={text(props.priority)} options={optionsFor("priority")} onChange={set("priority")} />
      {task && current?.fields.map((def) => <ProjectField key={def.name} def={def} value={props[def.name]} onChange={(v) => onChange({ [def.name]: v })} />)}
      <AlertDialog open={Boolean(move)} onOpenChange={(open) => { if (!open) setMove(null); }}>
        {move && (
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Choose a status</AlertDialogTitle>
              <AlertDialogDescription>
                {labels.get(move.project) ?? "Inbox"} has no &ldquo;{status}&rdquo; status. Pick one before {move.converting ? "converting this note" : "moving this task"}.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ChoiceField label="New status" value={move.status} options={statusesFor(move.project).map((s) => s.name)} required
              onChange={(next) => setMove({ ...move, status: next })} />
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button onClick={() => { onChange({ task_project_id: move.project || null, status: move.status, ...(move.converting && { type: "task" }) }); setMove(null); }}>{move.converting ? "Turn into task" : "Move task"}</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </FieldGroup>
  );
}

function ProjectField({ def, value, onChange }: { def: PropertyDef; value: PropValue | undefined; onChange: (value: PropValue | null) => void }) {
  const id = `task-field-${def.name}`;
  const label = `Task ${def.name}`;
  if (def.type === "select") return <ChoiceField label={def.name} value={text(value)} options={def.options ?? []} onChange={(v) => onChange(v || null)} />;
  if (def.type === "checkbox") {
    return (
      <Field orientation="horizontal" className="self-end">
        <Checkbox id={id} aria-label={label} checked={value === true} onCheckedChange={(checked) => onChange(checked || null)} />
        <FieldLabel htmlFor={id} className="font-normal">{def.name}</FieldLabel>
      </Field>
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{def.name}</FieldLabel>
      {def.type === "date" ? (
        <DateInput id={id} aria-label={label} value={text(value)} onChange={(v) => onChange(v || null)} />
      ) : (
        <Input id={id} aria-label={label} type={def.type === "number" ? "number" : "text"} step={def.type === "number" ? "any" : undefined} value={text(value)}
          onChange={(e) => onChange(e.target.value === "" ? null : def.type === "number" ? Number(e.target.value) : e.target.value)} />
      )}
    </Field>
  );
}

/** A select for a property; `options` empty means the property has no select definition, so it falls back to free text. */
export function ChoiceField({ label, value, options, labels, onChange, emptyLabel = "—", required, className }: {
  labels?: Map<string, string>;
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  emptyLabel?: string;
  required?: boolean;
  className?: string;
}) {
  const id = `task-${label.toLowerCase().replace(/\W+/g, "-")}`;
  const ariaLabel = `Task ${label.toLowerCase()}`;
  const display = (option: string) => !option ? emptyLabel : labels ? labels.get(option) ?? "Unavailable project" : option;
  const choices = [...(required ? [] : [""]), ...selectChoices(options, value).filter(Boolean)];
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {options.length || labels ? (
        <Select
          items={Object.fromEntries(choices.map((o) => [o, display(o)]))}
          value={value}
          onValueChange={(next) => { if (next !== null) onChange(next); }}
        >
          <SelectTrigger id={id} aria-label={ariaLabel} className="w-full shadow-none bg-input/20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((o) => <SelectItem key={o} value={o}>{display(o)}</SelectItem>)}
          </SelectContent>
        </Select>
      ) : (
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel} />
      )}
    </Field>
  );
}
