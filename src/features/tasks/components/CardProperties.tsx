"use client";

import { useSyncExternalStore } from "react";
import {
  IconCalendar,
  IconCircleDot,
  IconFlag,
  IconLayoutKanban,
  IconLayoutList,
} from "@tabler/icons-react";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { CARD_FIELDS, DEFAULT_CARD_FIELDS, parseCardFields, type CardField } from "./card-properties-storage";
import { TOOLBAR_CONTROL, TOOLBAR_CONTROL_ACTIVE } from "./task-tones";
import { readWorkspacePrefsRaw, subscribeWorkspaceStorage, writeWorkspaceSetting } from "./workspace-storage";

export type { CardField };

const options = {
  status: { label: "Status", icon: IconCircleDot },
  date: { label: "Date", icon: IconCalendar },
  priority: { label: "Priority", icon: IconFlag },
  project: { label: "Project", icon: IconLayoutKanban },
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

export function CardProperties({ fields, toggle, showProject }: ReturnType<typeof useCardProperties> & { showProject: boolean }) {
  const visible = CARD_FIELDS.filter((field) => showProject || field !== "project");
  const customized = visible.some((field) => fields.includes(field) !== DEFAULT_CARD_FIELDS.includes(field));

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
      <PopoverContent align="start" className="w-48 gap-1 p-1.5">
        <PopoverTitle className="px-2 py-1 text-xs font-medium text-muted-foreground">
          Card properties
        </PopoverTitle>
        <div role="group" aria-label="Card properties" className="flex flex-col gap-0.5">
          {visible.map((field) => {
            const checked = fields.includes(field);
            const { label, icon: FieldIcon } = options[field];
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
                <FieldIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
