"use client";

import type { ReactNode } from "react";
import { IconTrash } from "@/components/icons";
import { ContextMenu, ContextMenuContent, ContextMenuGroup, ContextMenuItem } from "@/components/ui/context-menu";
import { trashNote } from "@/features/notes/trash-note";
import type { TaskResult } from "@/features/tasks/tasks";

/** Right-click actions of one task. `children` is its ContextMenuTrigger. */
export function TaskContextMenu({ task, disabled, children }: { task: TaskResult; disabled: boolean; children: ReactNode }) {
  return (
    <ContextMenu>
      {children}
      <ContextMenuContent>
        <ContextMenuGroup>
          <ContextMenuItem variant="destructive" disabled={disabled} onClick={() => void trashNote(task)}>
            <IconTrash size={14} />
            Move to Trash
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}
