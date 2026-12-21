import type { GalaxyPlacement } from "@/lib/graph-layout";

export const CLUSTER_COLORS = 6;

export function nodeRadius(kind: string, degree: number): number {
  if (kind === "index") return 10 + Math.min(3, degree * 0.15);
  return 3.5 + Math.min(4.5, Math.sqrt(degree) * 1.1);
}

/** Radial pattern: each hub burst gets a palette color; the center cluster and orphans stay neutral. */
export function placementColor(p: GalaxyPlacement | undefined): string {
  const cluster = p?.cluster ?? -1;
  if (cluster < 0) return "var(--graph-cluster-orphan)";
  if (cluster === 0) return "var(--graph-cluster-center)";
  return `var(--graph-cluster-${(cluster - 1) % CLUSTER_COLORS})`;
}
