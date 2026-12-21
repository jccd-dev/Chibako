import { requireAuth } from "@/lib/auth";
import { GraphView } from "@/features/graph/components/GraphView";

export default async function GraphPage() {
  await requireAuth();
  return <GraphView />;
}
