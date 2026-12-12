"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { applyFrontmatter, parseFrontmatter, serializeFrontmatter, type NoteProperties } from "@/lib/markdown";
import { selectChoices, type PropertyDef } from "@/lib/property-types";
import type { ProjectChoice } from "@/features/tasks/projects";
import { defaultStatus, TaskFields, type PropsPatch, type TaskDefinitions } from "@/features/tasks/components/TaskFields";
import type { Note, NoteSummary } from "@/lib/notes";
import { useNoteEditorSession } from "@/features/notes/editor/useNoteEditorSession";
import { RichTextEditor } from "@/features/notes/components/editor/RichTextEditor";
import { taskFolder } from "@/features/calendar/task-folder";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ActivityOrb, LoadingSkeleton } from "@/components/LoadingStatus";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { FolderPicker } from "@/components/FolderPicker";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface TaskLookups extends TaskDefinitions {
  folders: string[];
  notes: NoteSummary[];
}

/** Lets the drawer ask an unsaved new task whether it has input worth keeping, and save it. */
interface CreateGuard {
  dirty: () => boolean;
  save: () => Promise<boolean>;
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

/** Half-screen task form + rich-text body. `noteId` null starts a new task on `date` ("" = undated). */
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
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const createGuardRef = useRef<CreateGuard | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [savingOnClose, setSavingOnClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    let current = true;
    Promise.all([
      fetch("/api/properties").then((r) => readJson<{ properties: PropertyDef[] }>(r)),
      fetch("/api/folders").then((r) => readJson<{ folders: string[] }>(r)),
      fetch("/api/notes").then((r) => readJson<{ notes: NoteSummary[] }>(r)),
      fetch("/api/task-projects").then((r) => readJson<{ projects: ProjectChoice[] }>(r)),
      noteId ? fetch(`/api/notes/${noteId}`).then((r) => readJson<{ note: Note }>(r)) : Promise.resolve(null),
    ]).then(([properties, folders, notes, projects, loaded]) => {
      if (!current) return;
      setLookups({ projects: projects.projects, defs: properties.properties, folders: folders.folders, notes: notes.notes });
      if (loaded) setNote(loaded.note);
    }, (error: unknown) => {
      if (current) setLoadError(error instanceof Error ? error.message : "Could not load the task");
    });
    return () => { current = false; };
  }, [noteId, open]);

  async function requestOpenChange(next: boolean) {
    if (next) return onOpenChange(true);
    // An unsaved new task would be lost, so ask before closing.
    if (createGuardRef.current?.dirty()) return setConfirmClose(true);
    // Keep the drawer (and its edits) open when the last save fails, like the Note page does.
    if (flushRef.current && !(await flushRef.current())) return;
    onOpenChange(false);
  }

  async function saveAndClose() {
    setSavingOnClose(true);
    const saved = await createGuardRef.current?.save();
    setSavingOnClose(false);
    setConfirmClose(false);
    if (saved) onOpenChange(false);
  }

  function discardAndClose() {
    setConfirmClose(false);
    onOpenChange(false);
  }

  return (
    <Sheet open={open} onOpenChange={(next) => void requestOpenChange(next)}>
      <SheetContent side="right" className="w-full! gap-0 sm:w-1/2! sm:max-w-none!">
        <SheetHeader className="gap-0.5 border-b border-border py-3 pr-12 pl-4">
          <SheetTitle>{note ? "Task" : "New task"}</SheetTitle>
          <SheetDescription>{note ? "Changes save automatically." : "A task is a Note with Type set to task. Save it in any folder."}</SheetDescription>
        </SheetHeader>
        {loadError ? (
          <p className="p-4 text-sm text-destructive" role="alert">{loadError}</p>
        ) : !lookups || (noteId && !note) ? (
          <LoadingSkeleton rows={5} className="flex-1 p-6">Loading task…</LoadingSkeleton>
        ) : note ? (
          <TaskEditor key={note.id} initial={note} lookups={lookups} flushRef={flushRef} />
        ) : (
          <TaskCreateForm
            projectId={projectId}
            status={status}
            date={date}
            lookups={lookups}
            guardRef={createGuardRef}
            onCreated={setNote}
            onCancel={() => void requestOpenChange(false)}
          />
        )}
      </SheetContent>
      <AlertDialog open={confirmClose} onOpenChange={(next) => { if (!savingOnClose) setConfirmClose(next); }}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Save this task?</AlertDialogTitle>
            <AlertDialogDescription>This task hasn&apos;t been created yet. Closing without saving discards it.</AlertDialogDescription>
          </AlertDialogHeader>
          {/* Three choices don't fit the small dialog's two-column footer, so stack them, primary first. */}
          <AlertDialogFooter className="grid-cols-1!">
            <Button loading={savingOnClose} onClick={() => void saveAndClose()}>Save task</Button>
            <Button variant="outline" disabled={savingOnClose} onClick={discardAndClose}>Discard</Button>
            <AlertDialogCancel variant="ghost" disabled={savingOnClose}>Keep editing</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}

function TaskCreateForm({ date, projectId, status: requestedStatus, lookups, guardRef, onCreated, onCancel }: {
  projectId: string;
  status?: string;
  date: string;
  lookups: TaskLookups;
  guardRef: RefObject<CreateGuard | null>;
  onCreated: (note: Note) => void;
  onCancel: () => void;
}) {
  const [initialProps] = useState(() => {
    const props: NoteProperties = { type: "task" };
    const status = requestedStatus ?? defaultStatus(lookups, projectId);
    if (projectId) props.task_project_id = projectId;
    if (date) props.date = date;
    if (status) props.status = status;
    return props;
  });
  const [props, setProps] = useState(initialProps);
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [body, setBody] = useState("");
  const [nested, setNested] = useState(true);
  const [saving, setSaving] = useState(false);
  const target = nested ? taskFolder(folder) : folder;

  async function create(): Promise<boolean> {
    if (!title.trim()) {
      toast.error("Add a title to save the task");
      return false;
    }
    setSaving(true);
    try {
      const { note } = await readJson<{ note: Note }>(await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), folder: target, content: body, properties: props }),
      }));
      notifyNotesChanged();
      onCreated(note);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the task");
      setSaving(false);
      return false;
    }
  }

  useEffect(() => {
    guardRef.current = {
      dirty: () => Boolean(title.trim() || body.trim() || folder || JSON.stringify(props) !== JSON.stringify(initialProps)),
      save: create,
    };
    return () => { guardRef.current = null; };
  });

  return (
    <form onSubmit={(event) => { event.preventDefault(); void create(); }} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <TaskFields props={props} definitions={lookups} onChange={(patch) => setProps((current) => mergeProps(current, patch))}>
          <IdentityFields title={title} folder={folder} folders={lookups.folders} onTitle={setTitle} onFolder={setFolder} />
        </TaskFields>
        <div className="min-h-48 shrink-0 rounded-md border border-border px-3 py-2" aria-label="Task body">
          <RichTextEditor
            noteId="new"
            markdown={body}
            selfTitle={title}
            allNotes={lookups.notes}
            onBodyChange={setBody}
            onNavigate={() => {}}
          />
        </div>
        <Field orientation="horizontal">
          <Checkbox id="task-nested" checked={nested} onCheckedChange={(checked) => setNested(checked)} />
          <FieldLabel htmlFor="task-nested" className="font-normal">Put it in a Tasks subfolder</FieldLabel>
        </Field>
        <p className="text-xs text-muted-foreground" data-testid="task-target-folder">Saves to {target || "Vault root"}</p>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-border p-4">
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={saving} disabled={!title.trim()}>Create task</Button>
      </div>
    </form>
  );
}

function mergeProps(props: NoteProperties, patch: PropsPatch): NoteProperties {
  const next = { ...props };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

function TaskEditor({ initial, lookups, flushRef }: {
  initial: Note;
  lookups: TaskLookups;
  flushRef: RefObject<(() => Promise<boolean>) | null>;
}) {
  const router = useRouter();
  const session = useNoteEditorSession(initial, {
    onSaved: notifyNotesChanged,
    onError: (error) => toast.error(error instanceof Error ? error.message : "Save failed"),
  });
  const { note, title, folder, content, saveState, patch, persist } = session;
  const { props, body } = parseFrontmatter(content);

  useEffect(() => {
    flushRef.current = () => persist().then(() => true, () => false);
    return () => { flushRef.current = null; };
  }, [flushRef, persist]);


  function navigate(target: string) {
    const match = lookups.notes.find((n) => n.title.toLowerCase() === target.toLowerCase());
    if (match) router.push(`/app/note/${match.id}`);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <TaskFields props={props} definitions={lookups} onChange={(next) => patch({ content: applyFrontmatter(content, next) })}>
          <IdentityFields title={title} folder={folder} folders={lookups.folders}
            onTitle={(value) => patch({ title: value })} onFolder={(value) => patch({ folder: value })} />
        </TaskFields>
        <div className="min-h-48 shrink-0 rounded-md border border-border px-3 py-2" aria-label="Task body">
          <RichTextEditor
            noteId={initial.id}
            markdown={body}
            selfTitle={title}
            allNotes={lookups.notes}
            onBodyChange={(md) => patch({ content: serializeFrontmatter(parseFrontmatter(content).props) + md })}
            onNavigate={navigate}
          />
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border p-4 text-xs text-muted-foreground">
        <span role="status" className="flex items-center gap-2">{saveState === "saving" && <ActivityOrb state="background" size={16} />}{SAVE_LABEL[saveState]}</span>
        <Link href={`/app/note/${note?.id ?? initial.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">Open full note</Link>
      </div>
    </div>
  );
}

function IdentityFields({ title, folder, folders, onTitle, onFolder }: {
  title: string;
  folder: string;
  folders: string[];
  onTitle: (value: string) => void;
  onFolder: (value: string) => void;
}) {
  return (
    <>
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor="task-title">Title</FieldLabel>
        <Input id="task-title" value={title} onChange={(e) => onTitle(e.target.value)} aria-label="Task title" autoFocus />
      </Field>
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor="task-folder">Folder</FieldLabel>
        <FolderPicker
          id="task-folder"
          aria-label="Task folder"
          className="w-full max-w-none"
          folders={selectChoices(folders, folder).filter(Boolean)}
          value={folder}
          emptyLabel="Vault root"
          onChange={onFolder}
        />
      </Field>
    </>
  );
}
