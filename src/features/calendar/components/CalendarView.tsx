"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LoadingSkeleton, LoadingStatus } from "@/components/LoadingStatus";
import { useHydrated } from "@/lib/use-hydrated";
import { toast } from "sonner";
import type { NoteProperties } from "@/lib/markdown";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { statusGroup, taskStatuses } from "@/features/tasks/workflow";
import { useCalendarNotes } from "@/features/calendar/use-calendar-notes";
import { coversDate, dateToNoteDate, isNoteDate, noteDateToDate, sortDatedNotes, type DatedNote, type NoteDateRange } from "@/features/calendar/note-dates";
import { DatedNotesCalendar } from "@/features/calendar/components/DatedNotesCalendar";
import { TaskDrawer } from "@/features/calendar/components/TaskDrawer";
import { folderChoices, isTask } from "@/features/calendar/task-folder";
import type { ChoiceFilters } from "@/features/calendar/task-table";
import { ChoiceFilter } from "@/features/calendar/components/ChoiceFilter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FolderPicker } from "@/components/FolderPicker";
import { Toggle } from "@/components/ui/toggle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { IconPlus } from "@/components/icons";

function formatRange(note: DatedNote) {
  const format = (value: string) => noteDateToDate(value).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${format(note.date)} – ${format(note.endDate)}`;
}

/** The month shown and one on each side, which covers the grid's outside days. */
function visibleRange(month: Date) {
  return {
    from: dateToNoteDate(new Date(month.getFullYear(), month.getMonth() - 1, 1)),
    to: dateToNoteDate(new Date(month.getFullYear(), month.getMonth() + 2, 0)),
  };
}

function calendarUrl(date: string, folder: string, tasksOnly: boolean, project: string, choices: ChoiceFilters) {
  const params = new URLSearchParams({ date });
  if (folder) params.set("folder", folder);
  if (project) params.set("project", project);
  else if (tasksOnly) params.set("tasks", "1");
  for (const [key, chosen] of Object.entries(choices)) if (chosen.length) params.set(key, chosen.join(","));
  return `/app/calendar?${params}`;
}

export function CalendarView({
  vaultFolders, projects, defs, requestedDate, requestedFolder = "", requestedTasksOnly = false, requestedProject = "", requestedChoices,
}: {
  vaultFolders: string[];
  projects: ProjectChoice[];
  defs: PropertyDef[];
  requestedDate?: string;
  requestedFolder?: string;
  requestedTasksOnly?: boolean;
  /** A project ID, "inbox" for unassigned tasks, or "" for any. */
  requestedProject?: string;
  requestedChoices: { status: string[]; priority: string[] };
}) {
  const router = useRouter();
  const [pendingRequests, setPendingRequests] = useState(0);
  const [folder, setFolder] = useState(requestedFolder);
  const [tasksOnly, setTasksOnly] = useState(requestedTasksOnly);
  const [project, setProject] = useState(requestedProject);
  const [choices, setChoices] = useState(requestedChoices);
  const [chosenDate, setSelected] = useState<string | null>(() => isNoteDate(requestedDate) ? requestedDate : null);
  const [month, setMonth] = useState<Date | null>(null);
  // Synced in place, not by remounting on a page key, so the viewed month survives a filter change.
  const requested = JSON.stringify([requestedFolder, requestedTasksOnly, requestedProject, requestedChoices]);
  const [previousRequested, setPreviousRequested] = useState(requested);
  if (previousRequested !== requested) {
    setPreviousRequested(requested);
    setFolder(requestedFolder);
    setTasksOnly(requestedTasksOnly);
    setProject(requestedProject);
    setChoices(requestedChoices);
    setSelected(isNoteDate(requestedDate) ? requestedDate : null);
  }
  const options = (name: string) => defs.find((def) => def.name === name && def.type === "select")?.options ?? [];
  const chosenProject = projects.find((p) => p.id === project);
  const statusOptions = chosenProject ? taskStatuses(chosenProject, defs).map((s) => s.name) : options("status");
  const priorityOptions = options("priority");
  const projectLabels = new Map<string, string>([
    ["", "Any project"], ["inbox", "Inbox"], ...projects.map((p): [string, string] => [p.id, p.folder ? `${p.folder}/${p.title}` : p.title]),
  ]);
  const isDone = (note: DatedNote) => statusGroup(taskStatuses(projects.find((p) => p.id === note.properties.task_project_id), defs), note.properties.status) === "done";
  const [drawer, setDrawer] = useState({ open: false, noteId: null as string | null, key: 0 });
  const openTask = (noteId: string | null) => setDrawer((d) => ({ open: true, noteId, key: d.key + 1 }));
  const hydrated = useHydrated();
  const [initialToday, setInitialToday] = useState<string | null>(null);
  if (hydrated && initialToday === null) setInitialToday(dateToNoteDate(new Date()));
  const selected = chosenDate ?? initialToday;
  const range = selected ? visibleRange(month ?? noteDateToDate(selected)) : null;
  const filters = {
    view: project === "inbox" ? "inbox" : project || tasksOnly ? "all" : "notes",
    project: project && project !== "inbox" ? project : undefined,
    folder: folder || undefined,
    status: choices.status.length ? choices.status.join(",") : undefined,
    priority: choices.priority.length ? choices.priority.join(",") : undefined,
  };
  const { notes, more, loading, error, setNotes, retry } = useCalendarNotes(range && { ...range, ...filters });
  // After paging away from the selected day, its list is loaded on its own.
  const selectedOutside = Boolean(range && selected && (selected < range.from || selected > range.to));
  const selectedDay = useCalendarNotes(selectedOutside && selected ? { from: selected, to: selected, ...filters } : null);
  const folders = useMemo(() => folderChoices([...vaultFolders, folder]), [vaultFolders, folder]);
  const dayNotes = selectedOutside ? selectedDay.notes : notes;
  const selectedNotes = useMemo(
    () => sortDatedNotes(selected ? dayNotes.filter((note) => coversDate(note, selected)) : []),
    [dayNotes, selected]
  );

  useEffect(() => {
    if (!chosenDate && selected) router.replace(calendarUrl(selected, folder, tasksOnly, project, choices), { scroll: false });
  }, [router, chosenDate, selected, folder, tasksOnly, project, choices]);

  async function reschedule(id: string, range: NoteDateRange) {
    setPendingRequests((count) => count + 1);
    try {
      // Show the drop at once; the server copy replaces it on refresh.
      setNotes((current) => current.map((note) => {
        if (note.id !== id) return note;
        const properties: NoteProperties = { ...note.properties, date: range.date };
        if (range.end_date) properties.end_date = range.end_date;
        else delete properties.end_date;
        return { ...note, date: range.date, endDate: range.end_date ?? range.date, properties };
      }));
      const response = await fetch(`/api/notes/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties: range }),
      }).catch(() => null);
      if (!response?.ok) toast.error("Could not change the date");
      window.dispatchEvent(new Event("chibako:notes-changed"));
    } finally {
      setPendingRequests((count) => count - 1);
    }
  }

  async function duplicate(id: string, range: NoteDateRange) {
    setPendingRequests((count) => count + 1);
    try {
      const response = await fetch(`/api/notes/${id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ properties: range }),
      }).catch(() => null);
      if (!response?.ok) return void toast.error("Could not duplicate the Note");
      toast.success("Note duplicated");
      window.dispatchEvent(new Event("chibako:notes-changed"));
    } finally {
      setPendingRequests((count) => count - 1);
    }
  }

  function selectDate(date: string) {
    setSelected(date);
    setMonth(noteDateToDate(date));
    router.replace(calendarUrl(date, folder, tasksOnly, project, choices), { scroll: false });
  }

  function selectFolder(next: string) {
    setFolder(next);
    if (selected) router.replace(calendarUrl(selected, next, tasksOnly, project, choices), { scroll: false });
  }

  function selectTasksOnly(next: boolean) {
    setTasksOnly(next);
    if (selected) router.replace(calendarUrl(selected, folder, next, project, choices), { scroll: false });
  }

  function selectProject(next: string) {
    const nextChoices = { ...choices, status: [] };
    setProject(next);
    setChoices(nextChoices);
    if (selected) router.replace(calendarUrl(selected, folder, tasksOnly, next, nextChoices), { scroll: false });
  }

  function selectFilter(key: keyof typeof choices, chosen: string[]) {
    const next = { ...choices, [key]: chosen };
    setChoices(next);
    if (selected) router.replace(calendarUrl(selected, folder, tasksOnly, project, next), { scroll: false });
  }

  const heading = selected ? noteDateToDate(selected).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }) : "Loading today…";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight">Calendar</h1>
            {(pendingRequests > 0 || loading) && <LoadingStatus state="background" size={16} className="text-xs"><span className="sr-only">Updating calendar…</span></LoadingStatus>}
          </div>
          <p className="text-xs text-muted-foreground">Browse Notes by Note date or date range (date to end_date). Hold Option or Alt while dragging to duplicate.</p>
        </div>
        <div className="flex items-center gap-2">
          <Toggle variant="outline" pressed={tasksOnly || Boolean(project)} disabled={Boolean(project)} onPressedChange={selectTasksOnly}>Tasks only</Toggle>
          <Select items={Object.fromEntries(projectLabels)} value={project} onValueChange={(next) => { if (next !== null) selectProject(next); }}>
            <SelectTrigger aria-label="Filter by project" className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[...projectLabels].map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          <FolderPicker aria-label="Filter by folder" folders={folders} value={folder} emptyLabel="All folders" onChange={selectFolder} />
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-border px-4 py-2 sm:px-6">
        <ChoiceFilter label="Status" options={statusOptions} value={choices.status} onChange={(next) => selectFilter("status", next)} />
        <ChoiceFilter label="Priority" options={priorityOptions} value={choices.priority} onChange={(next) => selectFilter("priority", next)} />
        {more && <p className="text-xs text-muted-foreground">Showing the first 2,000 dated notes. Narrow the filters to see the rest.</p>}
        {error && (
          <p role="alert" className="flex items-center gap-2 text-xs text-destructive">
            Could not load the calendar. <Button size="sm" variant="outline" onClick={retry}>Retry</Button>
          </p>
        )}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start overflow-y-auto lg:grid-cols-[20rem_minmax(0,1fr)] lg:content-stretch lg:overflow-hidden">
        <section className="order-2 flex flex-col border-border lg:order-1 lg:min-h-0 lg:border-r">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              {selected ? <h2 className="text-sm font-semibold">{heading}</h2> : <LoadingSkeleton rows={1} className="w-32 py-0.5">Loading today…</LoadingSkeleton>}
              <p className="text-xs text-muted-foreground">{selectedNotes.length} Note{selectedNotes.length === 1 ? "" : "s"}</p>
            </div>
            <Button size="icon" disabled={!selected} onClick={() => openTask(null)} aria-label="Add note or task" title="Add note or task">
              <IconPlus />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3" data-testid="calendar-note-list">
            {selectedNotes.length ? (
              <ul className="flex flex-col gap-1">
                {selectedNotes.map((note) => (
                  <li key={note.id}>
                    <button type="button" onClick={() => openTask(note.id)} className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                      <span className={cn("min-w-0 flex-1", isDone(note) && "opacity-60")}>
                        <span className={cn("block truncate text-sm font-medium", isDone(note) && "line-through")}>{note.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {note.endDate > note.date && <>{formatRange(note)} · </>}{note.folder || "Vault root"}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {typeof note.properties.status === "string" && note.properties.status && <Badge variant="secondary">{note.properties.status}</Badge>}
                        {typeof note.properties.priority === "string" && note.properties.priority && <Badge variant="outline">{note.properties.priority}</Badge>}
                        <Badge variant="outline">{isTask(note) ? "task" : note.kind}</Badge>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="grid min-h-40 place-items-center text-center">
                <div>
                  <p className="text-sm font-medium">No Notes for this day</p>
                  <p className="mt-1 text-xs text-muted-foreground">Create one or select another date.</p>
                </div>
              </div>
            )}
          </div>
        </section>
        <section className="order-1 flex p-3 sm:p-6 lg:order-2 lg:min-h-0 lg:overflow-y-auto">
          {selected && <DatedNotesCalendar notes={notes} selected={selected} onSelect={selectDate} onMonthChange={setMonth} onOpenNote={openTask} onReschedule={(id, range) => void reschedule(id, range)} onDuplicate={(id, range) => void duplicate(id, range)} />}
        </section>
      </div>
      {selected && (
        <TaskDrawer
          key={drawer.key}
          open={drawer.open}
          noteId={drawer.noteId}
          date={selected}
          projectId={chosenProject?.id}
          onOpenChange={(open) => setDrawer((d) => ({ ...d, open }))}
        />
      )}
    </div>
  );
}
