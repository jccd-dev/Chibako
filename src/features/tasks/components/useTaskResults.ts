"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TaskResult } from "@/features/tasks/tasks";

export type TaskParams = Record<string, string | undefined>;

export interface TaskCounts {
  columns: Record<string, number>;
  other: number;
}

interface Results {
  tasks: TaskResult[];
  more: boolean;
  counts?: TaskCounts;
}

/** Fetches the first `count` rows in pages of at most 100, with column counts on the first page when asked. */
async function loadRows(params: TaskParams, count: number, withCounts: boolean, signal: AbortSignal): Promise<Results> {
  const result: Results = { tasks: [], more: true };
  while (result.more && result.tasks.length < count) {
    const query = new URLSearchParams();
    const extra = {
      offset: String(result.tasks.length), limit: String(Math.min(100, count - result.tasks.length)),
      counts: withCounts && !result.tasks.length ? "1" : undefined,
    };
    for (const [key, value] of Object.entries({ ...params, ...extra })) if (value) query.set(key, value);
    const response = await fetch(`/api/tasks?${query}`, { signal });
    if (!response.ok) throw new Error("Could not load tasks.");
    const page: Results = await response.json();
    result.tasks.push(...page.tasks);
    result.more = page.more;
    result.counts ??= page.counts;
  }
  return result;
}

/**
 * Server-filtered rows for one query. Each load, including "Load more", fetches the whole shown range
 * from the start, so an edit, a notes-changed event or window focus never leaves stale or repeated rows.
 */
export function useTaskResults(params: TaskParams, pageSize: number, refreshKey: number, withCounts = false) {
  const key = JSON.stringify(params);
  const [state, setState] = useState<Results & { key: string; error: boolean }>();
  const capacity = useRef({ key, count: pageSize });
  const request = useRef<AbortController | null>(null);
  const [reload, setReload] = useState(0);

  const start = useCallback((count: number) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    capacity.current = { key, count };
    return loadRows(JSON.parse(key), count, withCounts, controller.signal).then(
      (page) => setState({ key, ...page, error: false }),
      () => {
        if (!controller.signal.aborted) setState((current) => ({ key, tasks: current?.key === key ? current.tasks : [], more: false, error: true }));
      },
    );
  }, [key, withCounts]);

  useEffect(() => {
    void start(capacity.current.key === key ? Math.max(pageSize, capacity.current.count) : pageSize);
  }, [start, key, pageSize, refreshKey, reload]);

  useEffect(() => {
    const onChange = () => setReload((n) => n + 1);
    window.addEventListener("chibako:notes-changed", onChange);
    window.addEventListener("focus", onChange);
    return () => {
      window.removeEventListener("chibako:notes-changed", onChange);
      window.removeEventListener("focus", onChange);
      request.current?.abort();
    };
  }, []);

  const current = state?.key === key ? state : undefined;
  return {
    tasks: current?.tasks ?? [],
    more: Boolean(current?.more),
    counts: current?.counts,
    loading: !current,
    error: Boolean(current?.error),
    loadMore: () => void start(capacity.current.count + pageSize),
    retry: () => setReload((n) => n + 1),
  };
}
