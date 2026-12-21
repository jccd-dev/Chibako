"use client";

import { useCallback, useSyncExternalStore } from "react";

export type LayoutChoice = "radial" | "globe";

const STORAGE_KEY = "chibako.graph.layout";
let fallback: LayoutChoice = "globe";
const listeners = new Set<() => void>();

function read(): LayoutChoice {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "radial" ? value : "globe";
  } catch {
    return fallback;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useGraphPattern() {
  const pattern = useSyncExternalStore(subscribe, read, () => "globe" as const);
  const setPattern = useCallback((next: LayoutChoice) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      fallback = next;
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [pattern, setPattern] as const;
}
