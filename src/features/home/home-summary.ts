import type { NoteSummary } from "@/lib/notes";
import { coversDate, datedNotes, dateToNoteDate, noteDateToDate, sortDatedNotes, type DatedNote } from "@/features/calendar/note-dates";
import { inFolder, isTask } from "@/features/calendar/task-folder";
import { STATUS_GROUP_LABELS, statusGroup, type TaskStatus } from "@/features/tasks/workflow";

/** Vault settings Home needs beside the Notes themselves. */
export interface HomeContext {
  statusOptions: string[];
  projects?: Array<{ id: string; statuses: TaskStatus[] }>;
  /** Bookmarked Notes in display order. */
  bookmarks: { note_id: string; label: string }[];
  /** Agent memory folder; null when automatic memory is off. */
  memoryFolder: string | null;
  /** Managed bookkeeping Notes (Agent Now, Activity) that are not agent work. */
  bookkeepingIds: string[];
}

export interface HomeSummary {
  notes: number;
  tasks: number;
  openTasks: number;
  /** Open tasks scheduled on `today`. */
  dueToday: number;
  /** Open tasks whose last day is before `today`, oldest first. */
  overdue: DatedNote[];
  /** Every dated Note covering `today`, finished tasks included. */
  today: DatedNote[];
  /** Unfinished dated Notes starting in the six days after `today`. */
  upcoming: DatedNote[];
  /** Tasks per status in Status choice order; "" is no status. */
  statuses: { status: string; count: number }[];
  /** Pinned Notes, then bookmarks under their label. */
  quick: { id: string; title: string; folder: string }[];
  /** Latest agent memory Notes with their project ("" at the area root); null when memory is off. */
  memoryCount: number;
  agent: { note: NoteSummary; project: string }[] | null;
  /** Notes created on `today` or the six days before it. */
  createdThisWeek: number;
  creationDays: { date: string; count: number }[];
  /** Latest edits outside agent memory. */
  recent: NoteSummary[];
}

export function isDone(note: NoteSummary, projects: HomeContext["projects"] = []): boolean {
  const project = projects.find((p) => p.id === note.properties.task_project_id);
  return project?.statuses.length ? statusGroup(project.statuses, note.properties.status) === "done"
    : String(note.properties.status ?? "").toLowerCase() === "done";
}

function addDays(day: string, days: number): string {
  const date = noteDateToDate(day);
  date.setDate(date.getDate() + days);
  return dateToNoteDate(date);
}

/** Home dashboard figures for the viewer's local `today` (YYYY-MM-DD). */
export function summarizeHome(notes: NoteSummary[], today: string, context: HomeContext): HomeSummary {
  const projects = new Map((context.projects ?? []).map((p) => [p.id, p.statuses]));
  const done = (note: NoteSummary) => {
    const statuses = projects.get(String(note.properties.task_project_id));
    return statuses?.length ? statusGroup(statuses, note.properties.status) === "done" : isDone(note);
  };
  const dated = datedNotes(notes);
  const pending = dated.filter((note) => !(isTask(note) && done(note)));
  const tasks = notes.filter(isTask);
  const counts = new Map<string, number>([...Object.values(STATUS_GROUP_LABELS), ...context.statusOptions].map((label) => [label, 0]));
  for (const note of tasks) {
    const workflow = projects.get(String(note.properties.task_project_id));
    const group = workflow?.length ? statusGroup(workflow, note.properties.status)
      : Object.entries(STATUS_GROUP_LABELS).find(([, label]) => label.toLowerCase() === String(note.properties.status ?? "").toLowerCase())?.[0];
    const label = group ? STATUS_GROUP_LABELS[group as keyof typeof STATUS_GROUP_LABELS] : String(note.properties.status ?? "");
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const byDate = (a: DatedNote, b: DatedNote) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title);
  const latest = (list: NoteSummary[]) => [...list].sort((a, b) => b.updated_at - a.updated_at).slice(0, 5);

  const { memoryFolder } = context;
  const inMemory = (note: NoteSummary) => memoryFolder !== null && inFolder(note.folder, memoryFolder);
  const bookkeeping = new Set(context.bookkeepingIds);

  const byId = new Map(notes.map((note) => [note.id, note]));
  const quick = new Map<string, HomeSummary["quick"][number]>();
  for (const note of notes) if (note.is_pinned) quick.set(note.id, { id: note.id, title: note.title, folder: note.folder });
  for (const bookmark of context.bookmarks) {
    const note = byId.get(bookmark.note_id);
    if (note && !quick.has(note.id)) quick.set(note.id, { id: note.id, title: bookmark.label || note.title, folder: note.folder });
  }

  const memories = memoryFolder === null ? [] : notes.filter(note => inMemory(note) && !bookkeeping.has(note.id));
  const creationDays = Array.from({ length: 7 }, (_, i) => ({ date: addDays(today, i - 6), count: 0 }));
  const days = new Map(creationDays.map(day => [day.date, day]));
  const start = noteDateToDate(creationDays[0].date).getTime() / 1000;
  for (const note of notes) {
    if (note.created_at < start) continue;
    const day = days.get(dateToNoteDate(new Date(note.created_at * 1000)));
    if (day) day.count++;
  }
  return {
    notes: notes.length,
    tasks: tasks.length,
    openTasks: tasks.filter((note) => !done(note)).length,
    dueToday: pending.filter((note) => isTask(note) && coversDate(note, today)).length,
    overdue: pending.filter((note) => isTask(note) && note.endDate < today).sort(byDate),
    today: sortDatedNotes(dated.filter((note) => coversDate(note, today))),
    upcoming: pending.filter((note) => note.date > today && note.date <= addDays(today, 6)).sort(byDate),
    statuses: [...counts].filter(([, count]) => count > 0).map(([status, count]) => ({ status, count })),
    quick: [...quick.values()],
    memoryCount: memories.length,
    agent: memoryFolder === null ? null : latest(memories)
      .map((note) => ({ note, project: note.folder === memoryFolder ? "" : note.folder.slice(memoryFolder.length + 1) })),
    creationDays,
    createdThisWeek: creationDays.reduce((sum, day) => sum + day.count, 0),
    recent: latest(notes.filter((note) => !inMemory(note))),
  };
}
