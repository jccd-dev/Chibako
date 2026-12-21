import { CLUSTER_COLORS } from "@/features/graph/galaxy-style";

export function GraphLegend() {
  return (
    <div className="pointer-events-none absolute bottom-4 right-4 flex items-center gap-2 rounded-lg border border-border bg-popover px-3 py-1.5 text-xs text-muted-foreground">
      <span>hub clusters</span>
      {Array.from({ length: CLUSTER_COLORS }, (_, i) => (
        <span key={i} className="h-2 w-2 rounded-full" style={{ background: `var(--graph-cluster-${i})` }} />
      ))}
    </div>
  );
}
