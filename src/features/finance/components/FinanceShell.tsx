import { LoadingSkeleton } from "@/components/LoadingStatus";
import { Skeleton } from "@/components/ui/skeleton";

// pb-28 keeps the last rows clear of the floating mobile bar.
export const FINANCE_PAGE_CLASS = "mx-auto max-w-[1600px] px-4 pt-4 pb-28 sm:px-6 md:pb-4";

export function FinanceHeader() {
  return (
    <header className="mb-4">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          Finance
        </h1>
        <p className="mt-1.5 max-w-prose text-sm text-muted-foreground">
          Your accounts and activity, in PHP. Cash and assets stay separate.
        </p>
      </div>
    </header>
  );
}

/** Mirrors the overview grid so balances land where the placeholder was. */
export function FinanceOverviewSkeleton() {
  return (
    <LoadingSkeleton shape={
      <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="grid min-w-0 gap-3">
          <Skeleton className="h-44 rounded-xl" />
          <div className="grid min-w-0 gap-3 sm:grid-cols-3">
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
    }>
      Loading balances…
    </LoadingSkeleton>
  );
}
