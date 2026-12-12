"use client";

import { useEffect, useState } from "react";
import type { DatedNote } from "@/features/calendar/note-dates";

interface Loaded {
  key: string;
  /** The filters without the date range. */
  filters: string;
  notes: DatedNote[];
  more: boolean;
  error: boolean;
}

const filtersOf = (params: Record<string, string | undefined> | null) =>
  params ? JSON.stringify(Object.entries(params).filter(([name]) => name !== "from" && name !== "to")) : "";

/**
 * Dated notes for one filtered date range from `/api/calendar`. While another range under the same filters
 * loads, the previous range stays shown; other filters show nothing until their own results arrive.
 * Notes-changed events or window focus reload it, and a newer request aborts an older one.
 */
export function useCalendarNotes(params: Record<string, string | undefined> | null) {
  const key = params ? JSON.stringify(params) : "";
  const filters = filtersOf(params);
  const [state, setState] = useState<Loaded>({ key: "", filters: "", notes: [], more: false, error: false });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(JSON.parse(key) as Record<string, string | undefined>)) if (value) query.set(name, value);
    fetch(`/api/calendar?${query}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the calendar.");
        return response.json() as Promise<{ notes: DatedNote[]; more: boolean }>;
      })
      .then(
        (data) => setState({ key, filters: filtersOf(JSON.parse(key)), notes: data.notes, more: data.more, error: false }),
        () => { if (!controller.signal.aborted) setState({ key, filters: filtersOf(JSON.parse(key)), notes: [], more: false, error: true }); },
      );
    return () => controller.abort();
  }, [key, reload]);

  useEffect(() => {
    const onChange = () => setReload((n) => n + 1);
    window.addEventListener("chibako:notes-changed", onChange);
    window.addEventListener("focus", onChange);
    return () => {
      window.removeEventListener("chibako:notes-changed", onChange);
      window.removeEventListener("focus", onChange);
    };
  }, []);

  const shown = state.key === key || (state.filters === filters && !state.error);
  return {
    notes: shown ? state.notes : [],
    more: shown && state.more,
    error: state.key === key && state.error,
    loading: state.key !== key,
    setNotes: (update: (notes: DatedNote[]) => DatedNote[]) => setState((current) => ({ ...current, notes: update(current.notes) })),
    retry: () => setReload((n) => n + 1),
  };
}
