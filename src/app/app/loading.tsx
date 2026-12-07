import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <LoadingSkeleton className="h-full p-6" shape={<>
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <Skeleton className="mt-4 h-64 w-full rounded-xl" />
    </>}>
      Loading Chibako…
    </LoadingSkeleton>
  );
}
