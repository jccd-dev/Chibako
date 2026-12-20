import { toast } from "sonner";

function notifyNotesChanged() {
  window.dispatchEvent(new Event("chibako:notes-changed"));
}

/** Moves a note to Trash and offers Undo. Resolves false, after a toast, when it could not. */
export async function trashNote(note: { id: string; title: string }, onRestored?: () => void): Promise<boolean> {
  const trashed = await fetch(`/api/notes/${note.id}`, { method: "DELETE" }).then((r) => r.ok, () => false);
  if (!trashed) {
    toast.error("Could not move note to Trash.");
    return false;
  }
  notifyNotesChanged();
  toast("Moved to Trash", {
    description: `"${note.title}" will be purged after 30 days.`,
    duration: 10_000,
    action: {
      label: "Undo",
      onClick: async () => {
        const restored = await fetch(`/api/notes/${note.id}/restore`, { method: "POST" }).then((r) => r.ok, () => false);
        if (!restored) return void toast.error("Could not restore note.");
        notifyNotesChanged();
        onRestored?.();
        toast.success("Note restored.");
      },
    },
  });
  return true;
}
