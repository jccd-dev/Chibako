"use client";

import type { TaskResult } from "@/features/tasks/tasks";
import { selectChoices } from "@/lib/property-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { PASTEL_TONE_CLASSES, statusTone } from "./task-tones";
import type { WorkspaceContext } from "./TaskWorkspace";

/** Keyboard- and touch-friendly pastel pill status picker for table rows, offering the task's own workflow statuses. */
export function TaskStatusSelect({ task, context }: { task: TaskResult; context: WorkspaceContext }) {
  const status = typeof task.properties.status === "string" ? task.properties.status : "";
  const workflow = context.statusesOf(task);
  const choices = selectChoices(workflow.map((s) => s.name), status);

  const toneFor = (name: string) => {
    const match = workflow.find((s) => s.name === name);
    const group = match?.group ?? (name === status ? task.status_group : null);
    const tone = context.columns.find((col) => col.label === name)?.tone ?? statusTone(name || "No status", group);
    return PASTEL_TONE_CLASSES[tone];
  };

  const activeTone = toneFor(status);

  return (
    <Select
      items={Object.fromEntries([["", "No status"], ...choices.map((c) => [c, c])])}
      value={status}
      disabled={context.pending.has(task.id) || !choices.length}
      onValueChange={(next) => { if (next) context.setStatus(task, next); }}
    >
      <SelectTrigger
        size="sm"
        aria-label={`Status of ${task.title}`}
        className={cn(
          "w-auto max-w-full gap-1.5 rounded-md border-0 px-2 text-xs font-medium shadow-none transition-[filter,box-shadow] data-[size=sm]:h-7",
          activeTone.pillTrigger,
        )}
      >
        <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", activeTone.dot)} />
        <SelectValue className="truncate" />
      </SelectTrigger>
      <SelectContent>
        {choices.map((c) => {
          const itemTone = toneFor(c);
          return (
            <SelectItem key={c} value={c}>
              <span className="inline-flex items-center gap-2">
                <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", itemTone.dot)} />
                <span>{c}</span>
              </span>
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
