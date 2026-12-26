"use client";

import { useId, useState } from "react";
import { IconFolderSymlink } from "@tabler/icons-react";
import { toast } from "sonner";
import type { NoteProperties, PropValue } from "@/lib/markdown";
import { selectChoices, type PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { NO_TASK_PAGE, projectLabels, statusScope, taskConversionStatus, taskStatuses } from "@/features/tasks/workflow";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PropertyRow } from "@/components/PropertyRow";
import { PASTEL_TONE_CLASSES, priorityTone, statusTone } from "./task-tones";
import { DateInput } from "@/components/ui/date-inputs";
import {
  AlertDialog,
  AlertDialogBody,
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

/** Task properties shared by the create form, the task drawer and the full note editor. `chooseProject` is for new tasks; saved ones use MoveTask. */
export function TaskFields({ props, definitions, onChange, chooseProject }: {
  props: NoteProperties;
  definitions: TaskDefinitions;
  onChange: (patch: PropsPatch) => void;
  chooseProject?: boolean;
}) {
  const [converting, setConverting] = useState<string | null>(null);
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
    onChange({ task_project_id: next || null, ...(status && statuses.length && !statuses.includes(status) && { status: statuses[0] }) });
  }

  function changeType(next: string) {
    if (project && next.toLowerCase() !== "task") return void toast.error(`Move this task to “${NO_TASK_PAGE}” before changing its type.`);
    if (next.toLowerCase() === "task" && !task) {
      const conversion = taskConversionStatus(props.status, current, defs);
      if (conversion.needsChoice) return setConverting(conversion.initial);
      return onChange({ type: next, status: conversion.initial || null });
    }
    onChange({ type: next || null });
  }

  return (
    <div className="min-w-0 shrink-0">
      <PropertyRow label="Date" type="date" htmlFor="task-date">
        <DateInput placeholder="Empty" className="w-fit tabular-nums [&>svg]:hidden" id="task-date" aria-label="Task date" value={text(props.date)} onChange={set("date")} />
      </PropertyRow>
      <PropertyRow label="End date" type="date" htmlFor="task-end-date">
        <DateInput placeholder="Empty" className="w-fit tabular-nums [&>svg]:hidden" id="task-end-date" aria-label="Task end date" min={text(props.date) || undefined} value={text(props.end_date)} onChange={set("end_date")} />
      </PropertyRow>
      {chooseProject && labels.size > 0 && (
        <ChoiceField label="Task page" value={project} options={[...labels.keys()]} labels={labels}
          emptyLabel={NO_TASK_PAGE} onChange={changeProject} />
      )}
      <ChoiceField label="Type" value={text(props.type)} options={optionsFor("type")} onChange={changeType} />
      <ChoiceField label="Status" value={status} options={statusesFor(project).map((s) => s.name)} tone={statusTone(status, statusesFor(project).find((s) => s.name === status)?.group)} onChange={set("status")} />
      <ChoiceField label="Priority" value={text(props.priority)} options={optionsFor("priority")} tone={priorityTone(text(props.priority))} onChange={set("priority")} />
      {task && current?.fields.map((def) => <ProjectField key={def.name} def={def} value={props[def.name]} onChange={(v) => onChange({ [def.name]: v })} />)}
      <AlertDialog open={converting !== null} onOpenChange={(open) => { if (!open) setConverting(null); }}>
        {converting !== null && (
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Choose a status</AlertDialogTitle>
              <AlertDialogDescription>
                &ldquo;{status}&rdquo; isn&rsquo;t a status {statusScope(labels.get(project))}. Pick one before converting this note.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogBody>
              <ChoiceField label="New status" value={converting} options={statusesFor(project).map((s) => s.name)} required onChange={setConverting} />
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button onClick={() => { onChange({ type: "task", status: converting }); setConverting(null); }}>Turn into task</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </div>
  );
}

/** Moves a saved task to another project or none, asking for a status when the destination lacks the current one. */
export function MoveTask({ props, definitions: { projects, defs }, onChange }: {
  props: NoteProperties;
  definitions: TaskDefinitions;
  onChange: (patch: PropsPatch) => void;
}) {
  const [target, setTarget] = useState<{ project: string; status: string } | null>(null);
  const project = text(props.task_project_id);
  const status = text(props.status);
  const labels = projectLabels(projects);
  const statusesFor = (id: string) => taskStatuses(projects.find((p) => p.id === id), defs).map((s) => s.name);
  if (!isTaskProps(props) || (!labels.size && !project)) return null;
  const statuses = target && target.project !== project ? statusesFor(target.project) : [];
  const needsStatus = Boolean(status && statuses.length && !statuses.includes(status));

  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="text-muted-foreground pointer-coarse:h-11" onClick={() => setTarget({ project, status })}>
        <IconFolderSymlink aria-hidden="true" /> Move to…
      </Button>
      <AlertDialog open={Boolean(target)} onOpenChange={(open) => { if (!open) setTarget(null); }}>
        {target && (
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Move task</AlertDialogTitle>
              <AlertDialogDescription>
                {needsStatus ? <>&ldquo;{status}&rdquo; isn&rsquo;t a status {statusScope(labels.get(target.project))}, so pick a new one.</> : "Choose the task page this task belongs to."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogBody>
              <ChoiceField label="Task page" value={target.project} options={["", ...labels.keys()]} labels={labels} emptyLabel={NO_TASK_PAGE} required
                onChange={(next) => setTarget({ project: next, status: statusesFor(next)[0] ?? "" })} />
              {needsStatus && <ChoiceField label="New status" value={target.status} options={statuses} required onChange={(next) => setTarget({ ...target, status: next })} />}
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button disabled={target.project === project}
                onClick={() => { onChange({ task_project_id: target.project || null, ...(needsStatus && { status: target.status }) }); setTarget(null); }}>Move task</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </>
  );
}

function ProjectField({ def, value, onChange }: { def: PropertyDef; value: PropValue | undefined; onChange: (value: PropValue | null) => void }) {
  const id = useId();
  const label = `Task ${def.name}`;
  if (def.type === "select") return <ChoiceField label={def.name} value={text(value)} options={def.options ?? []} onChange={(v) => onChange(v || null)} />;
  if (def.type === "checkbox") {
    return (
      <PropertyRow label={def.name} type={def.type} htmlFor={id}>
        <Checkbox id={id} aria-label={label} checked={value === true} onCheckedChange={(checked) => onChange(checked || null)} />
      </PropertyRow>
    );
  }
  return (
    <PropertyRow label={def.name} type={def.type} htmlFor={id}>
      {def.type === "date" ? (
        <DateInput placeholder="Empty" className="w-fit tabular-nums [&>svg]:hidden" id={id} aria-label={label} value={text(value)} onChange={(v) => onChange(v || null)} />
      ) : (
        <Input placeholder="Empty" id={id} aria-label={label} type={def.type === "number" ? "number" : "text"} step={def.type === "number" ? "any" : undefined} value={text(value)}
          onChange={(e) => onChange(e.target.value === "" ? null : def.type === "number" ? Number(e.target.value) : e.target.value)} />
      )}
    </PropertyRow>
  );
}

/** A select for a property; `options` empty means the property has no select definition, so it falls back to free text. */
export function ChoiceField({ label, value, options, labels, onChange, emptyLabel = "Empty", required, tone }: {
  labels?: Map<string, string>;
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  emptyLabel?: string;
  required?: boolean;
  tone?: keyof typeof PASTEL_TONE_CLASSES;
}) {
  const id = useId();
  const ariaLabel = label.startsWith("Task ") ? label : `Task ${label.toLowerCase()}`;
  const display = (option: string) => !option ? emptyLabel : labels ? labels.get(option) ?? "Unavailable task page" : option;
  const choices = required ? selectChoices(options, value) : ["", ...selectChoices(options, value).filter(Boolean)];
  const control = options.length || labels ? (
    <Select
      items={Object.fromEntries(choices.map((o) => [o, display(o)]))}
      value={value}
      onValueChange={(next) => { if (next !== null) onChange(next); }}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} className={required ? "w-full" : "gap-1.5 [&_svg]:size-3.5"}>
        <SelectValue className={value && tone
          ? `truncate rounded-md px-2 py-0.5 text-xs font-medium ${PASTEL_TONE_CLASSES[tone].pill}`
          : value ? "truncate" : "truncate text-muted-foreground"} />
      </SelectTrigger>
      <SelectContent>
        {choices.map((o) => <SelectItem key={o} value={o}>{display(o)}</SelectItem>)}
      </SelectContent>
    </Select>
  ) : (
    <Input placeholder="Empty" id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel} />
  );
  return required ? (
    <div className="grid gap-2 text-sm">
      <label htmlFor={id}>{label}</label>
      {control}
    </div>
  ) : (
    <PropertyRow label={label} type="select" htmlFor={id}>{control}</PropertyRow>
  );
}
