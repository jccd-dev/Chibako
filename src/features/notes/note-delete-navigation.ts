export interface DeletableNote {
  id: string;
  folder: string;
  deleted_at?: number | null;
}

let claimedDelete: string | null = null;

export function noteIdFromPath(pathname: string | null): string | null {
  if (!pathname?.startsWith("/app/note/")) return null;
  const id = pathname.slice("/app/note/".length).split("/")[0];
  return id ? decodeURIComponent(id) : null;
}

export function deleteDestination(nextId: string | null): string {
  return nextId ? `/app/note/${encodeURIComponent(nextId)}` : "/app/note";
}

export function claimDeleteNavigation(id: string) {
  claimedDelete = id;
}

export function releaseDeleteNavigation(id: string) {
  if (claimedDelete === id) claimedDelete = null;
}

export function isDeleteNavigationClaimed(id: string) {
  return claimedDelete === id;
}

export function nextNoteAfterDelete<T extends DeletableNote>(
  notes: readonly T[],
  deletedIds: Iterable<string>,
  activeId: string | null,
  isVisible?: (note: T) => boolean,
): string | null | undefined {
  if (!activeId || activeId === "new") return undefined;
  const deleted = new Set(deletedIds);
  if (!deleted.has(activeId)) return undefined;
  const activeNote = notes.find((note) => note.id === activeId);
  if (!activeNote) return null;
  const siblings = notes.filter(
    (note) => !note.deleted_at && note.folder === activeNote.folder && (!isVisible || isVisible(note)),
  );
  const activeIndex = siblings.findIndex((note) => note.id === activeId);
  if (activeIndex < 0) return null;
  for (let i = activeIndex + 1; i < siblings.length; i += 1) {
    if (!deleted.has(siblings[i].id)) return siblings[i].id;
  }
  for (let i = activeIndex - 1; i >= 0; i -= 1) {
    if (!deleted.has(siblings[i].id)) return siblings[i].id;
  }
  return null;
}

export function visibleRange(
  visibleIds: readonly string[],
  anchorId: string | null,
  targetId: string,
): { ids: string[]; anchor: string } {
  const targetIndex = visibleIds.indexOf(targetId);
  if (targetIndex < 0) return { ids: [targetId], anchor: targetId };
  const anchorIndex = anchorId ? visibleIds.indexOf(anchorId) : -1;
  if (anchorIndex < 0) return { ids: [targetId], anchor: targetId };
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return { ids: visibleIds.slice(start, end + 1), anchor: anchorId! };
}

export function visibleTreeNoteIds(tree: HTMLElement) {
  return Array.from(tree.querySelectorAll<HTMLElement>("[data-tree-note-id]"), row => row.dataset.treeNoteId!);
}
