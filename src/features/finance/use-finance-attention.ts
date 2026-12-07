"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { financeJson } from "./client-json";
import type { FinanceAttentionPage } from "./overview-types";
import { useOnFinanceChanged } from "./finance-changed";

export function useFinanceAttention() {
  const [page, setPage] = useState<FinanceAttentionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const sequence = useRef(0);
  const [previousOffset, setPreviousOffset] = useState(offset);
  if (previousOffset !== offset) {
    setPreviousOffset(offset);
    setLoading(true);
    setError("");
  }
  const load = useCallback(() => {
    const current = ++sequence.current;
    return fetch(`/api/finance/attention?limit=50&offset=${offset}`).then(financeJson<FinanceAttentionPage>)
      .then(result => { if (current === sequence.current) { setPage(result); setError(""); } })
      .catch(caught => { if (current === sequence.current) setError(caught instanceof Error ? caught.message : "Could not load the attention queue."); })
      .finally(() => { if (current === sequence.current) setLoading(false); });
  }, [offset]);

  const refresh = useCallback(() => {
    setLoading(true);
    setError("");
    return load();
  }, [load]);

  useOnFinanceChanged(() => { void load(); });
  useEffect(() => {
    const requests = sequence;
    void load();
    return () => { requests.current++; };
  }, [load]);

  return { page, loading, error, offset, setOffset, refresh };
}

export type FinanceAttentionController = ReturnType<typeof useFinanceAttention>;
