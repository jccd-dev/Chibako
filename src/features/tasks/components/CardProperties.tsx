"use client";

import { useSyncExternalStore } from "react";
import {
  IconCalendar,
  IconCircleDot,
  IconFlag,
  IconLayoutKanban,
  IconLayoutList,
} from "@tabler/icons-react";
import { PropertyIcon } from "@/components/PropertyIcon";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import type { TaskProperty } from "@/features/tasks/tasks";
import { cn } from "@/lib/utils";
import { CARD_FIELDS, DEFAULT_CARD_FIELDS, parseCardFields, type CardField } from "./card-properties-storage";
import { TOOLBAR_CONTROL, TOOLBAR_CONTROL_ACTIVE } from "./task-tones";
import { readWorkspacePrefsRaw, subscribeWorkspaceStorage, writeWorkspaceSetting } from "./workspace-storage";

export type { CardField };

const options = {
  status: { label: "Status", icon: IconCircleDot },
  date: { label: "Date", icon: IconCalendar },
  priority: { label: "Priority", icon: IconFlag },
  project: { label: "Task page", icon: IconLayoutKanban },
};

export function useCardProperties(storageKey: string) {
  const key = `${storageKey}:card-properties:v1`;
  const raw = useSyncExternalStore(subscribeWorkspaceStorage, () => readWorkspacePrefsRaw(key), () => null);
  const fields = parseCardFields(raw);

  function toggle(field: CardField) {
    const current = parseCardFields(readWorkspacePrefsRaw(key));
    writeWorkspaceSetting(key, current.includes(field) ? current.filter((item) => item !== field) : [...current, field]);
  }

  return { fields, toggle };
}

export function CardProperties({ fields, toggle, showProject, properties }: ReturnType<typeof useCardProperties> & {
  showProject: boolean;
  /** Properties added to the tasks in view. */
  properties: TaskProperty[];
}) {
  const visible = [
    ...CARD_FIELDS.filter((field) => showProject || field !== "project").map((field) => {
      const { label, icon: Icon } = options[field];
      return { field: field as CardField, label, icon: <Icon className="size-3.5" aria-hidden="true" /> };
    }),
    ...properties.map(({ name, type }) => ({ field: `field:${name}` as CardField, label: name, icon: <PropertyIcon label={name} type={type} /> })),
  ];
  const customized = visible.some(({ field }) => fields.includes(field) !== DEFAULT_CARD_FIELDS.includes(field));

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        className={cn(
          buttonVariants({ variant: "ghost", size: "sm" }),
          TOOLBAR_CONTROL,
          customized && TOOLBAR_CONTROL_ACTIVE,
        )}
      >
        <IconLayoutList className="size-3.5" aria-hidden="true" />
        <span>Properties</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-(--available-height) w-52 gap-1 overflow-y-auto p-1.5">
        <PopoverTitle className="px-2 py-1 text-xs font-medium text-muted-foreground">
          Card properties
        </PopoverTitle>
        <div role="group" aria-label="Card properties" className="flex flex-col gap-0.5">
          {visible.map(({ field, label, icon }) => {
            const checked = fields.includes(field);
            return (
              <label
                key={field}
                className="flex min-h-9 cursor-pointer pointer-coarse:min-h-11 items-center gap-2 rounded-md px-2 py-1 text-xs text-foreground transition-colors select-none hover:bg-muted/70"
              >
                <Checkbox
                  checked={checked}
                  className="after:hidden"
                  onCheckedChange={(nextChecked) => {
                    if (nextChecked !== checked) toggle(field);
                  }}
                />
                <span className="shrink-0 text-muted-foreground [&_svg]:size-3.5">{icon}</span>
                <span className="truncate">{label}</span>
              </label>
            );
          })}
        </div>
        {!properties.length && (
          <p className="px-2 py-1 text-xs text-muted-foreground">Properties you fill in on tasks appear here.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
