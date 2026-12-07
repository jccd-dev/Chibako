"use client";

import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { IconChevronRight } from "@tabler/icons-react";
import { cn } from "cn";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const listeners = new Set<() => void>();
// Fallback when storage is blocked, so toggling still works until reload.
const memory = new Map<string, boolean>();
const storageKey = (id: string) => `chibako.finance.section.${id}`;

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Per-section open state, remembered in this browser. Sections start collapsed. */
export function useFinanceSectionOpen(id: string) {
  const open = useSyncExternalStore(subscribe, () => {
    try {
      return window.localStorage.getItem(storageKey(id)) === "open";
    } catch {
      return memory.get(id) ?? false;
    }
  }, () => false);
  const setOpen = useCallback((next: boolean) => {
    memory.set(id, next);
    try {
      if (next) window.localStorage.setItem(storageKey(id), "open");
      else window.localStorage.removeItem(storageKey(id));
    } catch {
      // Storage can be blocked; the in-memory value covers this session.
    }
    listeners.forEach(listener => listener());
  }, [id]);
  return [open, setOpen] as const;
}

/**
 * A finance card, collapsible by default. The whole header row toggles it; the action stays clickable.
 * Collapsed, the header shows `status` instead of `description`, and the body is unmounted.
 */
export function FinanceSection({ collapsible = true, ...props }: SectionProps & { collapsible?: boolean }) {
  return collapsible ? <CollapsibleSection {...props} /> : <StaticSection {...props} />;
}

type SectionProps = {
  id: string;
  title: string;
  description: ReactNode;
  status?: ReactNode;
  action?: ReactNode;
  actionClassName?: string;
  contentClassName?: string;
  children: ReactNode;
};

/** The same card, always open, for places like Overview where it sits in a grid. */
function StaticSection({ id, title, description, action, actionClassName, contentClassName, children }: SectionProps) {
  return <Card id={id} size="sm">
    <CardHeader>
      <CardTitle><h2 className="text-sm font-medium">{title}</h2></CardTitle>
      <CardDescription className="max-sm:col-start-1 max-sm:row-start-2">{description}</CardDescription>
      {action && <CardAction className={actionClassName}>{action}</CardAction>}
    </CardHeader>
    <CardContent className={contentClassName}>{children}</CardContent>
  </Card>;
}

function CollapsibleSection({ id, title, description, status, action, actionClassName, contentClassName, children }: SectionProps) {
  const [open, setOpen] = useFinanceSectionOpen(id);
  return <Collapsible.Root open={open} onOpenChange={setOpen} render={<section id={id} aria-label={title} />}>
    <Card size="sm" className={cn(!open && "gap-0")}>
      <CardHeader className="relative">
        <CardTitle>
          <h2 className="text-sm font-medium">
            {/* after:inset-0 stretches the trigger over the whole header; the action sits above it. */}
            <Collapsible.Trigger className="group/trigger flex min-h-7 items-center gap-1.5 text-left outline-none after:absolute after:inset-0 after:rounded-t-lg focus-visible:after:outline-2 focus-visible:after:outline-ring">
              <IconChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-panel-open/trigger:rotate-90 motion-reduce:transition-none"
              />
              {title}
            </Collapsible.Trigger>
          </h2>
        </CardTitle>
        <CardDescription className="pl-5.5 max-sm:col-start-1 max-sm:row-start-2">
          {open || !status ? description : <span className="tabular-nums text-foreground/80">{status}</span>}
        </CardDescription>
        {action && <CardAction className={cn("relative z-10", actionClassName)}>{action}</CardAction>}
      </CardHeader>
      {/* -m-1 p-1 keeps focus rings inside the height clip. */}
      <Collapsible.Panel className="-m-1 h-(--collapsible-panel-height) overflow-hidden p-1 transition-[height] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <CardContent className={contentClassName}>{children}</CardContent>
      </Collapsible.Panel>
    </Card>
  </Collapsible.Root>;
}
