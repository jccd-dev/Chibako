"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { applyFrontmatter, parseFrontmatter, serializeFrontmatter } from "@/lib/markdown";
import type { PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { managedTaskFolder, ROOT_TASK_FOLDER, TASK_KEYS } from "@/features/tasks/workflow";
import { defaultStatus, MoveTask, TaskFields, type PropsPatch, type TaskDefinitions } from "@/features/tasks/components/TaskFields";
import type { Note, NoteSummary } from "@/lib/notes";
import { useNoteEditorSession } from "@/features/notes/editor/useNoteEditorSession";
import { useNoteProperties } from "@/features/notes/components/useNoteProperties";
import { RichTextEditor } from "@/features/notes/components/editor/RichTextEditor";
import { trashNote } from "@/features/notes/trash-note";
import { IconTrash } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ActivityOrb, LoadingSkeleton } from "@/components/LoadingStatus";
interface TaskLookups extends TaskDefinitions {
  notes: NoteSummary[];
}

const SAVE_LABEL = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved changes", error: "Save failed" } as const;

function notifyNotesChanged() {
  window.dispatchEvent(new Event("chibako:notes-changed"));
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "Request failed");
  return data as T;
}

/** Half-screen task editor. `noteId` null drafts a new task on `date` ("" = undated), created by its first edit like a new note. */
export function TaskDrawer({ open, noteId, date, projectId = "", status, onOpenChange }: {
  projectId?: string;
  /** Starting status for a new task; the context workflow's first status when omitted. */
  status?: string;
  open: boolean;
  noteId: string | null;
  date: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [lookups, setLookups] = useState<TaskLookups | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveFolder, setSaveFolder] = useState<string | null>(null);
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const targetFolder = saveFolder ?? (lookups
    ? managedTaskFolder(lookups.projects.find((p) => p.id === projectId))
    : projectId ? null : ROOT_TASK_FOLDER);

  useEffect(() => {
    if (!open) return;
    let current = true;
    Promise.all([
      fetch("/api/properties").then((r) => readJson<{ properties: PropertyDef[] }>(r)),
      fetch("/api/notes").then((r) => readJson<{ notes: NoteSummary[] }>(r)),
      fetch("/api/task-projects").then((r) => readJson<{ projects: ProjectChoice[] }>(r)),
      noteId ? fetch(`/api/notes/${noteId}`).then((r) => readJson<{ note: Note }>(r)) : Promise.resolve(null),
    ]).then(([properties, notes, projects, loaded]) => {
      if (!current) return;
      setLookups({ projects: projects.projects, defs: properties.properties, notes: notes.notes });
      if (loaded) setNote(loaded.note);
    }, (error: unknown) => {
      if (current) setLoadError(error instanceof Error ? error.message : "Could not load the task");
    });
    return () => { current = false; };
  }, [noteId, open]);

  async function requestOpenChange(next: boolean) {
    if (next) return onOpenChange(true);
    // Keep the drawer (and its edits) open when the last save fails, like the Note page does.
    if (flushRef.current && !(await flushRef.current())) return;
    onOpenChange(false);
  }

  return (
    <Sheet open={open} onOpenChange={(next) => void requestOpenChange(next)}>
      <SheetContent side="right" className="w-full! gap-0 sm:w-1/2! sm:max-w-none!">
        <SheetHeader className="gap-0.5 border-b border-border py-3 pr-12 pl-4">
          <SheetTitle>{noteId ? "Task" : "New task"}</SheetTitle>
          <SheetDescription>
            {noteId
              ? "Changes save automatically."
              : targetFolder
                ? `Saves automatically as a note in ${targetFolder}.`
                : "Saves automatically as a task note."}
          </SheetDescription>
        </SheetHeader>
        {loadError ? (
          <p className="p-4 text-sm text-destructive" role="alert">{loadError}</p>
        ) : !lookups || (noteId && !note) ? (
          <LoadingSkeleton rows={5} className="flex-1 p-6">Loading task…</LoadingSkeleton>
        ) : (
          <TaskEditor initial={note} start={{ date, projectId, status }} lookups={lookups} flushRef={flushRef} onFolderChange={setSaveFolder} onTrashed={() => onOpenChange(false)} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function TaskEditor({ initial, start, lookups, flushRef, onFolderChange, onTrashed }: {
  initial: Note | null;
  /** What a new task begins with. */
  start: { date: string; projectId: string; status?: string };
  lookups: TaskLookups;
  flushRef: RefObject<(() => Promise<boolean>) | null>;
  onFolderChange: (folder: string) => void;
  onTrashed: () => void;
}) {
  const router = useRouter();
  const [trashing, setTrashing] = useState(false);
  const [draft] = useState(() => {
    if (initial) return undefined;
    const initialProject = lookups.projects.find((p) => p.id === start.projectId);
    const status = start.status ?? defaultStatus(lookups, start.projectId);
    return { folder: managedTaskFolder(initialProject), content: applyFrontmatter("", {
      type: "task", task_project_id: start.projectId || null, date: start.date || null, status: status || null,
    }) };
  });
  const session = useNoteEditorSession(initial, {
    onSaved: notifyNotesChanged,
    onError: (error) => toast.error(error instanceof Error ? error.message : "Save failed"),
  }, draft);
  const { note, title, folder, content, saveState, dirty, patch, persist } = session;
  const { props, body } = parseFrontmatter(content);
  const project = lookups.projects.find((p) => p.id === props.task_project_id);
  const properties = useNoteProperties(session, { owned: [...TASK_KEYS, ...(project?.fields.map((field) => field.name) ?? [])] });
  // A task started outside a project can pick one from its fields; others move with MoveTask.
  const chooseProject = !initial && !start.projectId;
  const changeProps = (next: PropsPatch) => {
    const nextContent = applyFrontmatter(content, next);
    if (!note && "task_project_id" in next) {
      const nextProject = typeof next.task_project_id === "string"
        ? lookups.projects.find((p) => p.id === next.task_project_id)
        : null;
      patch({ content: nextContent, folder: managedTaskFolder(nextProject) });
      return;
    }
    patch({ content: nextContent });
  };

  useEffect(() => {
    onFolderChange(folder);
  }, [folder, onFolderChange]);

  useEffect(() => {
    flushRef.current = () => persist().then(() => true, () => false);
    return () => { flushRef.current = null; };
  }, [flushRef, persist]);

  async function moveToTrash() {
    if (!note) return;
    setTrashing(true);
    // Save first, so Undo brings back the latest text. A failed save already showed its error.
    if (await persist().then(() => true, () => false) && await trashNote({ id: note.id, title })) onTrashed();
    setTrashing(false);
  }

  function navigate(target: string) {
    const match = lookups.notes.find((n) => n.title.toLowerCase() === target.toLowerCase());
    if (match) router.push(`/app/note/${match.id}`);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
        <div className="shrink-0">
          <TitleInput autoFocus={!initial} value={title} onChange={(value) => patch({ title: value })} />
          <TaskFields chooseProject={chooseProject} props={props} definitions={lookups} onChange={changeProps} />
          {properties.rows(!chooseProject && <MoveTask props={props} definitions={lookups} onChange={changeProps} />)}
          {properties.popover}
        </div>
        <div className="min-h-48 shrink-0 border-t border-border/70 pt-3" role="region" aria-label="Task body">
          <RichTextEditor
            noteId={note?.id ?? "new"}
            markdown={body}
            selfTitle={title}
            allNotes={lookups.notes}
            onBodyChange={(md) => patch({ content: serializeFrontmatter(parseFrontmatter(content).props) + md })}
            onNavigate={navigate}
          />
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border p-4 text-xs text-muted-foreground">
        <span role="status" className="flex items-center gap-2">{saveState === "saving" && <ActivityOrb state="background" size={16} />}{note || dirty ? SAVE_LABEL[saveState] : "Nothing to save yet"}</span>
        {note && (
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" disabled={trashing} onClick={() => void moveToTrash()}>
              <IconTrash data-icon="inline-start" />
              Move to Trash
            </Button>
            <Link href={`/app/note/${note.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">Open full note</Link>
          </div>
        )}
      </div>
    </div>
  );
}

function TitleInput({ value, onChange, autoFocus }: { value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  return (
    <input
      className="mb-3 h-11 w-full rounded-md bg-transparent px-1 font-note-heading text-xl font-semibold tracking-tight outline-none focus-visible:outline-2 focus-visible:outline-ring"
      placeholder="Task title" aria-label="Task title" id="task-title" autoComplete="off"
      value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus}
    />
  );
}
