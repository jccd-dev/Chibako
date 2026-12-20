import {
  IconCalendar, IconCalendarDue, IconCheckbox, IconCircleDashed, IconFlag,
  IconFolder, IconHash, IconList, IconListDetails, IconSelector, IconTags, IconTextSize,
} from "@tabler/icons-react";
import type { PropertyType } from "@/lib/property-types";

const icons = {
  string: IconTextSize, number: IconHash, checkbox: IconCheckbox, date: IconCalendar,
  list: IconList, tags: IconTags, select: IconSelector,
};

const namedIcons: Record<string, typeof IconFolder> = {
  status: IconCircleDashed, priority: IconFlag, folder: IconFolder, project: IconFolder,
  task_project_id: IconFolder, type: IconListDetails, "end date": IconCalendarDue, end_date: IconCalendarDue,
};

export function PropertyIcon({ label, type }: { label?: string; type: PropertyType }) {
  const name = label?.toLowerCase() ?? "";
  const Icon = Object.hasOwn(namedIcons, name) ? namedIcons[name] : icons[type];
  return <Icon aria-hidden="true" className="size-4 shrink-0" stroke={1.65} />;
}
