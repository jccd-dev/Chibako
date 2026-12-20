import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { requireAuth } from "@/lib/auth";
import { isProject } from "@/features/tasks/projects";
import { getNote, listNotes } from "@/lib/notes";
import { NoteRoute } from "@/features/notes/components/NoteWorkspace";
import { isNoteDate } from "@/features/calendar/note-dates";
import type { ViewMode } from "@/features/notes/components/NoteClient";

function viewFromCookie(value: string | undefined): ViewMode | undefined {
  return value === "write" || value === "edit" || value === "split" || value === "preview" ? value : undefined;
}

export default async function NotePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  await requireAuth();
  const initialView = viewFromCookie((await cookies()).get("chibako_view")?.value);
  const { id } = await params;
  if (id === "new") {
    const requestedDate = (await searchParams).date;
    const draftDate = typeof requestedDate === "string" && isNoteDate(requestedDate) ? requestedDate : undefined;
    // The note tree is not a navigation concern — it is fetched once and cached
    // on the client, so switching notes costs only this note's own payload.
    return <NoteRoute initial={null} draftDate={draftDate} initialView={initialView} />;
  }
  const note = getNote(id);
  if (!note) {
    const home = listNotes().find((n) => n.kind === "index");
    redirect(home ? `/app/note/${home.id}` : "/app");
  }
  return <NoteRoute initial={note} taskPage={isProject(id)} initialView={initialView} />;
}
