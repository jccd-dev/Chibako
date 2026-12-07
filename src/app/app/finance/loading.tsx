import { FINANCE_PAGE_CLASS, FinanceHeader, FinanceOverviewSkeleton } from "@/features/finance/components/FinanceShell";

export default function FinanceLoading() {
  return (
    <div className={FINANCE_PAGE_CLASS}>
      <FinanceHeader />
      <FinanceOverviewSkeleton />
    </div>
  );
}
