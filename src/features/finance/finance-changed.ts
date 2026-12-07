"use client";

import { useEffect, useEffectEvent, useState } from "react";

const FINANCE_CHANGED = "finance-changed";

/** Call once after a successful finance mutation. Readers reload; reloads must never call this. */
export function notifyFinanceChanged() {
  window.dispatchEvent(new Event(FINANCE_CHANGED));
}

/** Runs the latest callback whenever any finance mutation succeeds. */
export function useOnFinanceChanged(callback: () => void) {
  const run = useEffectEvent(callback);
  useEffect(() => {
    const changed = () => run();
    window.addEventListener(FINANCE_CHANGED, changed);
    return () => window.removeEventListener(FINANCE_CHANGED, changed);
  }, []);
}

/** A counter that bumps on every finance mutation; add it to a reader's effect dependencies to refetch. */
export function useFinanceRevision() {
  const [revision, setRevision] = useState(0);
  useOnFinanceChanged(() => setRevision(value => value + 1));
  return revision;
}
