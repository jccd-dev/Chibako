"use client";

import type { TaskResult } from "@/features/tasks/tasks";
import { selectChoices } from "@/lib/property-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { WorkspaceContext } from "./TaskWorkspace";

/** Keyboard- and touch-friendly status change for one task, offering its own workflow's statuses. */
export function TaskStatusSelect({ task, context }: { task: TaskResult; context: WorkspaceContext }) {
  const status = typeof task.properties.status === "string" ? task.properties.status : "";
  const choices = selectChoices(context.statusesOf(task).map((s) => s.name), status);
  return (
    <Select items={Object.fromEntries([["", "No status"], ...choices.map((c) => [c, c])])} value={status}
      disabled={context.pending.has(task.id) || !choices.length}
      onValueChange={(next) => { if (next) context.setStatus(task, next); }}>
      <SelectTrigger size="sm" aria-label={`Status of ${task.title}`} className="w-full max-w-44 shadow-none">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
