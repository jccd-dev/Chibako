"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  createEditorSessionController,
  type EditorSessionController,
  type EditorSessionEffects,
} from "./editor-session-controller";
import type { Note } from "../../../lib/notes";
import type { EditorDocument } from "./editor-session-controller";
import { useSavedNotes } from "./SavedNotesProvider";

export interface NoteEditorSessionEffects extends Omit<EditorSessionEffects, "onSwitchBlocked" | "save"> {
  onOrganized?(): void;
  onOrganizationError?(): void;
  /** A switch was refused. `id` is null when the text belongs to an unsaved draft. */
  onSwitchBlocked?(note: { id: string | null; title: string }): void;
}

const saveDocument: EditorSessionEffects["save"] = async (current, patch, full) => {
  const response = await fetch(current ? `/api/notes/${current.id}` : "/api/notes", {
    method: current ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(current ? { ...patch, expected_revision: patch.content === undefined ? undefined : current.content_revision } : full),
    keepalive: true,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "Save failed");
  }
  const { note }: { note: Note } = await response.json();
  return note;
};

function latestNote(initial: Note | null, saved: Note | undefined) {
  return saved && initial && saved.content_revision >= initial.content_revision && saved.updated_at >= initial.updated_at ? saved : initial;
}

export function useNoteEditorSession(
  initial: Note | null,
  effects: NoteEditorSessionEffects,
  initialDraft?: Partial<Omit<EditorDocument, "note">>,
): ReturnType<EditorSessionController["getSnapshot"]> & Pick<EditorSessionController, "patch" | "persist" | "refreshFromServer" | "shouldBlockUnload"> {
  const effectsRef = useRef(effects);
  useLayoutEffect(() => { effectsRef.current = effects; }, [effects]);
  // Route payloads can come from Next's client router cache (prefetch, back/forward)
  // and predate this tab's own saves; remember each note's last saved copy.
  const savedNotes = useSavedNotes();
  const [controller] = useState(() => {
    const saved = initial ? savedNotes.get(initial.id) : undefined;
    const latest = latestNote(initial, saved);
    const session = createEditorSessionController(latest, {
      save: saveDocument,
      onSaved: (note, created, switching) => {
        savedNotes.set(note.id, note);
        effects.onSaved(note, created, switching);
      },
      onError: effects.onError,
      onSwitchBlocked: (title) => {
        // The controller still holds the note that kept the text; the route
        // has to be put back on it.
        const held = session.getSnapshot().note;
        effects.onSwitchBlocked?.(held ? { id: held.id, title } : { id: null, title });
      },
    }, initialDraft);
    return session;
  });
  useLayoutEffect(() => {
    controller.updateEffects({
      save: saveDocument,
      onSaved: (note, created, switching) => {
        savedNotes.set(note.id, note);
        effects.onSaved(note, created, switching);
      },
      onError: effects.onError,
      onSwitchBlocked: (title) => {
        const held = controller.getSnapshot().note;
        effects.onSwitchBlocked?.(held ? { id: held.id, title } : { id: null, title });
      },
    });
  }, [controller, effects, savedNotes]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const previousInitialIdRef = useRef<string | null>(initial?.id ?? null);
  const draftContent = initialDraft?.content;
  const previousDraftContentRef = useRef(draftContent);

  useEffect(() => {
    const initialId = initial?.id ?? null;
    const currentId = controller.getSnapshot().note?.id ?? null;
    if (initialId === currentId && (initialId !== null || previousDraftContentRef.current === draftContent)) {
      previousInitialIdRef.current = initialId;
      return;
    }
    // A newly created note is saved before the App Router sends the new
    // server props. Do not erase that local document while the URL is still
    // transitioning from /new to the created note.
    if (initialId === null && currentId !== null && previousInitialIdRef.current === null) return;
    // The controller owns the refusal decision: it either swaps the document
    // or keeps the one holding unsaved text and reports onSwitchBlocked.
    previousInitialIdRef.current = initialId;
    previousDraftContentRef.current = draftContent;
    const saved = initial ? savedNotes.get(initial.id) : undefined;
    const latest = latestNote(initial, saved);
    void controller.replaceDocument(latest, { content: draftContent });
  }, [controller, initial, draftContent, savedNotes]);

  useEffect(() => {
    if (!snapshot.dirty) return;
    const timer = window.setTimeout(() => {
      void controller.persist().catch(() => {});
    }, 700);
    return () => window.clearTimeout(timer);
  }, [controller, snapshot.dirty, snapshot.title, snapshot.folder, snapshot.content, snapshot.kind, snapshot.pinned]);

  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => {
      if (controller.shouldBlockUnload()) event.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [controller]);

  useEffect(() => {
    const beforeOrganize = (event: Event) => {
      if (event instanceof CustomEvent && Array.isArray(event.detail)) {
        event.detail.push(controller.persist());
      }
    };
    const organized = async () => {
      const id = controller.getSnapshot().note?.id;
      if (!id) return;
      try {
        const response = await fetch(`/api/notes/${id}`);
        if (!response.ok || controller.getSnapshot().note?.id !== id) return;
        const { note } = await response.json() as { note: Note };
        controller.refreshFromServer(note);
        effectsRef.current.onOrganized?.();
      } catch {
        effectsRef.current.onOrganizationError?.();
      }
    };
    window.addEventListener("chibako:before-organize", beforeOrganize);
    window.addEventListener("chibako:organized", organized);
    return () => {
      window.removeEventListener("chibako:before-organize", beforeOrganize);
      window.removeEventListener("chibako:organized", organized);
    };
  }, [controller]);

  const lifecycleRef = useRef(0);
  useEffect(() => {
    const lifecycle = lifecycleRef;
    const generation = ++lifecycle.current;
    return () => {
      // React Strict Mode rehearses an effect cleanup/setup pair in
      // development. Delay disposal so that rehearsal does not permanently
      // disable the controller used by the real mount.
      queueMicrotask(() => {
        if (lifecycle.current === generation) void controller.dispose().catch(() => {});
      });
    };
  }, [controller]);

  return {
    ...snapshot,
    patch: controller.patch,
    persist: controller.persist,
    refreshFromServer: controller.refreshFromServer,
    shouldBlockUnload: controller.shouldBlockUnload,
  };
}
