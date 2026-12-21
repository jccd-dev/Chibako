"use client";

import { format } from "date-fns";
import { IconArrowDownLeft, IconArrowUpRight, IconPlayerPause } from "@tabler/icons-react";
import { cn } from "cn";
import type { PlanningItem } from "../planning-list-types";
import type { FinancePlanningListController } from "../use-finance-planning-list";
import { flowTile, flowTone, formatPHP, localCalendarDate } from "../presentation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { LoadingSkeleton } from "@/components/LoadingStatus";
import { FinanceSection } from "./FinanceSection";

function cadence(item: PlanningItem) {
  if (item.kind === "one-time") return "One-time";
  if (item.interval_count === 1) return { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[item.interval_unit ?? "month"];
  return `Every ${item.interval_count} ${item.interval_unit}s`;
}
function statusLabel(item: PlanningItem) {
  if (item.automatic_error) return "Needs attention";
  if (item.paused) return "Paused";
  if (item.status === "overdue" && item.overdue_count > 1) return `${item.overdue_count} payments overdue`;
  return { overdue: "Overdue", "due-today": "Due today", upcoming: "Upcoming", paused: "Paused", ended: "Ended", recorded: "Recorded", cancelled: "Cancelled" }[item.status];
}
function statusBadge(item: PlanningItem): "destructive" | "secondary" | "paused" | null {
  if (item.automatic_error || item.status === "overdue") return "destructive";
  if (item.paused) return "paused";
  if (item.status === "due-today") return "secondary";
  return null;
}
function monthLabel(monthKey: string) {
  return format(new Date(`${monthKey}-01T12:00:00`), "MMMM yyyy");
}
type PlanningGroup = { key: string; label: string; name: string; dotClass: string; items: PlanningItem[] };
function groupItems(items: PlanningItem[], asOf: string): PlanningGroup[] {
  const currentMonth = asOf.slice(0, 7);
  const overdue: PlanningItem[] = [];
  const months = new Map<string, PlanningItem[]>();
  const paused: PlanningItem[] = [];
  const ended: PlanningItem[] = [];
  for (const item of items) {
    if (item.paused) paused.push(item);
    else if (!item.next_due_date) ended.push(item);
    else if (item.next_due_date.slice(0, 7) < currentMonth) overdue.push(item);
    else {
      const key = item.next_due_date.slice(0, 7);
      const bucket = months.get(key) ?? [];
      bucket.push(item);
      months.set(key, bucket);
    }
  }
  const groups: PlanningGroup[] = [];
  if (overdue.length) groups.push({ key: "overdue", label: "Overdue", name: "Overdue plans", dotClass: "bg-destructive", items: overdue });
  for (const key of [...months.keys()].sort()) {
    const label = key === currentMonth ? `${monthLabel(key)} · This month` : monthLabel(key);
    groups.push({ key, label, name: `${label} plans`, dotClass: key === currentMonth ? "bg-primary" : "bg-muted-foreground/60", items: months.get(key)! });
  }
  if (paused.length) groups.push({ key: "paused", label: "Paused", name: "Paused plans", dotClass: "bg-warning", items: paused });
  if (ended.length) groups.push({ key: "ended", label: "Ended & recorded", name: "Ended and recorded plans", dotClass: "bg-muted-foreground/40", items: ended });
  return groups;
}

// shortcut: counts only the loaded page (25 rows, earliest due first, so overdue rows lead); upgrade to server counts if that undercounts.
function planningStatus({ page, filter, loading, error }: FinancePlanningListController) {
  if (error || loading || !page) return undefined;
  const overdue = page.items.filter(item => item.status === "overdue" || item.automatic_error).length;
  const today = page.items.filter(item => item.status === "due-today" && !item.automatic_error).length;
  const parts = [`${page.total} ${filter === "all" ? "" : "matching "}${page.total === 1 ? "plan" : "plans"}`];
  if (overdue) parts.push(`${overdue} need attention`);
  if (today) parts.push(`${today} due today`);
  return parts.join(" · ");
}

type PlanningListProps = { list: FinancePlanningListController; onAdd: () => void; onOpen: (item: PlanningItem) => void; busy: boolean; asOf?: string };

export function FinancePlanningList(props: PlanningListProps) {
  return <FinanceSection
    id="finance-plans"
    title="Plans"
    description="Repeating and one-time income and expenses. Open a plan to review its payments."
    status={planningStatus(props.list)}
    action={<Button disabled={props.busy} onClick={props.onAdd}>Add plan</Button>}
    actionClassName="max-sm:col-start-1 max-sm:row-start-3"
    contentClassName="flex flex-col gap-3"
  >
    <FinancePlanningItems {...props} />
  </FinanceSection>;
}

export function FinancePlanningItems({ list, onAdd, onOpen, busy, asOf }: PlanningListProps) {
  const { page, error, loading, filter, offset, setOffset, changeFilter, refresh } = list;
  const groups = page?.items.length ? groupItems(page.items, asOf ?? localCalendarDate()) : [];
  return <>
        <ToggleGroup aria-label="Filter plans" variant="outline" value={[filter]} onValueChange={values => { if (values[0]) changeFilter(values[0]); }} className="w-full flex-wrap justify-start">
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="income">Income</ToggleGroupItem>
          <ToggleGroupItem value="expense">Expenses</ToggleGroupItem>
          <ToggleGroupItem value="attention">Needs attention</ToggleGroupItem>
          <ToggleGroupItem value="paused">Paused</ToggleGroupItem>
        </ToggleGroup>
        {error ? <Alert><AlertDescription>{error}<Button variant="outline" onClick={refresh}>Retry plans</Button></AlertDescription></Alert>
          : loading ? <LoadingSkeleton className="py-3 text-sm text-muted-foreground">Loading plans…</LoadingSkeleton>
            : groups.length ? <div className="flex flex-col gap-4">{groups.map(({ key, label, name, dotClass, items }, index) => (
              <section key={key} aria-label={name} className={key === "paused" && index > 0 ? "border-t border-border/60 pt-3" : undefined}>
                <h3 className="flex items-center gap-2 px-1 pb-1 text-xs font-medium text-muted-foreground">
                  <span aria-hidden="true" className={cn("size-1.5 rounded-full", dotClass)} />
                  {label}<span className="tabular-nums">· {items.length}</span>
                </h3>
                <ul className="flex flex-col divide-y divide-border/60">{items.map(item => {
              const direction = item.type === "income" ? "in" : "out";
              const sign = item.type === "income" ? "+" : "−";
              const typeLabel = item.type === "income" ? "Income" : "Expenses";
              const Icon = item.paused ? IconPlayerPause : item.type === "income" ? IconArrowDownLeft : IconArrowUpRight;
              const badgeVariant = statusBadge(item);
              const badge = item.status === "upcoming" && !item.automatic_error ? null : statusLabel(item);
              return <li key={`${item.kind}:${item.id}`} className="py-0.5">
                <button
                  className="flex w-full items-start gap-3 rounded-sm px-1 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => onOpen(item)}
                  disabled={busy}
                  aria-label={`Open ${item.title}`}
                >
                  <span aria-hidden="true" className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", item.paused ? flowTile.paused : flowTile[direction])}>
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-xs font-medium">{item.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{cadence(item)} · {item.handling === "automatic" ? "Automatic" : "Manual"} · {item.account_name}</span>
                    {!item.paused && item.next_due_date && <span className="mt-0.5 block text-xs tabular-nums">Next due {format(new Date(`${item.next_due_date}T12:00:00`), "MMMM d, yyyy")}</span>}
                    {item.paused && item.overdue_count > 0 && <span className="mt-1 block text-xs">{item.overdue_count} overdue {item.overdue_count === 1 ? "payment still needs" : "payments still need"} review</span>}
                    {item.automatic_error && <span className="mt-1 block text-xs text-destructive">{item.automatic_error}</span>}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={cn("block text-xs font-semibold tabular-nums", item.paused ? flowTone.neutral : flowTone[direction])}><span className="sr-only">{typeLabel}: </span>{sign}{formatPHP(item.amount_cents)}</span>
                    {badgeVariant === "paused"
                      ? <Badge variant="outline" className="mt-1 border-warning/40 bg-warning/15 text-warning dark:bg-warning/15">{badge}</Badge>
                      : badgeVariant ? <Badge variant={badgeVariant} className="mt-1">{badge}</Badge> : badge && <span className="mt-0.5 block text-xs text-muted-foreground">{badge}</span>}
                  </span>
                </button>
                {item.manual_due_count > 0 && <div className="flex justify-end pl-11 pr-1 pb-2 pt-1"><Button variant="outline" disabled={busy} onClick={() => onOpen(item)}>{item.manual_due_count > 1 ? `Review ${item.manual_due_count} due payments` : "Review payment"}</Button></div>}
              </li>;
            })}</ul>
              </section>
            ))}</div>
              : <Empty className="px-0 py-2">
                <EmptyHeader>
                  <EmptyTitle>{filter === "all" ? "No plans yet" : "No matching plans"}</EmptyTitle>
                  <EmptyDescription>{filter === "all" ? "Add recurring income or an expense. Turn off recurring for a one-time plan." : "Choose another filter to see your other plans."}</EmptyDescription>
                </EmptyHeader>
                {filter === "all" && <Button variant="outline" disabled={busy} onClick={onAdd}>Add plan</Button>}
              </Empty>}
        {page && page.total > page.limit && <nav aria-label="Plan pages" className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={loading || !offset} onClick={() => setOffset(Math.max(0, offset - page.limit))}>Previous plans</Button><span className="text-sm">{offset + 1}–{Math.min(offset + page.limit, page.total)} of {page.total}</span><Button variant="outline" disabled={loading || offset + page.limit >= page.total} onClick={() => setOffset(offset + page.limit)}>Next plans</Button></nav>}
  </>;
}
