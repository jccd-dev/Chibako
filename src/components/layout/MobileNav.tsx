"use client";

import { useEffect, useState, type ComponentType } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  IconCalendarMonth,
  IconChartPie,
  IconChecklist,
  IconCreditCard,
  IconHistory,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconListDetails,
  IconPlus,
  IconTags,
  IconWallet,
  IconX,
} from "@tabler/icons-react";
import {
  IconBot,
  IconFile,
  IconGear,
  IconGraph,
  IconHome,
  IconMoon,
  IconSearch,
  IconSun,
} from "@/components/icons";
import { useTheme } from "@/components/providers/ThemeProvider";
import { openCommandPalette } from "@/components/layout/CommandPalette";
import { ADD_TRANSACTION_EVENT, isFinanceTab, type FinanceTab } from "@/features/finance/finance-tabs";
import { cn } from "@/lib/utils";

type NavIcon = ComponentType<{ className?: string; size?: number; "aria-hidden"?: boolean }>;

interface DockSlot {
  id: string;
  label: string;
  Icon: NavIcon;
  href?: string;
  scroll?: boolean;
  active?: boolean;
  onClick?: () => void;
  isMenu?: boolean;
}

interface ContextShortcut {
  id: string;
  label: string;
  Icon: NavIcon;
  href?: string;
  active?: boolean;
  onClick?: () => void;
}

const PRESS =
  "transition-[transform,background-color,color,border-color] duration-150 ease-out active:scale-[0.95] motion-reduce:transition-none";

export const NEW_TASK_EVENT = "chibako:new-task";
export const RESET_TASKS_EVENT = "chibako:reset-tasks";

/** `onNavigate` for links to Tasks. Next reuses the page for an address it already rendered, so an open All tasks
 * view resets its own filters and cancels the navigation; from anywhere else the link navigates as usual. */
export function resetOpenTasks(event: { preventDefault: () => void }) {
  if (!window.dispatchEvent(new Event(RESET_TASKS_EVENT, { cancelable: true }))) event.preventDefault();
}

export function MobileNav({
  onOpenFiles,
}: {
  onOpenFiles: () => void;
}) {
  const pathname = usePathname() ?? "/app";
  const searchParams = useSearchParams();
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState<boolean | null>(false);

  const onFinance = pathname === "/app/finance";
  const database = pathname.startsWith("/app/note/") && linksOpen === null;
  const onNotes = !database && (pathname === "/app/note" || pathname.startsWith("/app/note/"));
  const onTasks = pathname === "/app/tasks" || database;
  const onCalendar = pathname === "/app/calendar";
  const financeTabParam = searchParams.get("tab");
  const financeTab: FinanceTab = isFinanceTab(financeTabParam) ? financeTabParam : "overview";

  // Close the launcher whenever navigation changes.
  const locationKey = `${pathname}?${searchParams.toString()}`;
  const [prevLocation, setPrevLocation] = useState(locationKey);
  if (prevLocation !== locationKey) {
    setPrevLocation(locationKey);
    if (menuOpen) setMenuOpen(false);
  }

  useEffect(() => {
    const onLinksState = (e: Event) => setLinksOpen((e as CustomEvent<boolean | null>).detail);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("chibako:links-open", onLinksState);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("chibako:links-open", onLinksState);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  let slots: DockSlot[];
  let ctaLabel: string;
  let onCta: () => void;
  let contextShortcuts: ContextShortcut[] = [];

  if (onFinance) {
    slots = [
      { id: "overview", label: "Overview", Icon: IconLayoutDashboard, href: "/app/finance?tab=overview", scroll: false, active: financeTab === "overview" },
      { id: "activity", label: "History", Icon: IconHistory, href: "/app/finance?tab=activity", scroll: false, active: financeTab === "activity" },
      { id: "planning", label: "Planning", Icon: IconChartPie, href: "/app/finance?tab=planning", scroll: false, active: financeTab === "planning" },
      { id: "accounts", label: "Accounts", Icon: IconCreditCard, href: "/app/finance?tab=accounts", scroll: false, active: financeTab === "accounts" },
      { id: "all", label: "All navigation", Icon: IconLayoutGrid, active: menuOpen, isMenu: true },
    ];
    ctaLabel = "Add transaction";
    onCta = () => window.dispatchEvent(new Event(ADD_TRANSACTION_EVENT));
    contextShortcuts = [
      { id: "manage", label: "Manage categories", Icon: IconTags, href: "/app/finance?tab=manage", active: financeTab === "manage" },
    ];
  } else if (onNotes) {
    slots = [
      { id: "home", label: "Home", Icon: IconHome, href: "/app", active: false },
      { id: "files", label: "Files", Icon: IconFile, active: true, onClick: onOpenFiles },
      { id: "search", label: "Search notes", Icon: IconSearch, onClick: openCommandPalette },
      { id: "details", label: "Note details", Icon: IconListDetails, active: Boolean(linksOpen), onClick: () => window.dispatchEvent(new Event("chibako:toggle-links")) },
      { id: "all", label: "All navigation", Icon: IconLayoutGrid, active: menuOpen, isMenu: true },
    ];
    ctaLabel = "New note";
    onCta = () => router.push("/app/note/new");
  } else if (onTasks || onCalendar) {
    slots = [
      { id: "home", label: "Home", Icon: IconHome, href: "/app", active: false },
      { id: "tasks", label: "Tasks", Icon: IconChecklist, href: "/app/tasks", active: onTasks },
      { id: "calendar", label: "Calendar", Icon: IconCalendarMonth, href: "/app/calendar", active: onCalendar },
      { id: "notes", label: "Notes", Icon: IconFile, href: "/app/note", active: false },
      { id: "all", label: "All navigation", Icon: IconLayoutGrid, active: menuOpen, isMenu: true },
    ];
    ctaLabel = onTasks ? "New task" : "New note";
    onCta = onTasks
      ? () => window.dispatchEvent(new Event(NEW_TASK_EVENT))
      : () => router.push("/app/note/new");
  } else {
    slots = [
      { id: "home", label: "Home", Icon: IconHome, href: "/app", active: pathname === "/app" },
      { id: "notes", label: "Notes", Icon: IconFile, href: "/app/note", active: false },
      { id: "tasks", label: "Tasks", Icon: IconChecklist, href: "/app/tasks", active: false },
      { id: "finance", label: "Finance", Icon: IconWallet, href: "/app/finance", active: false },
      { id: "all", label: "All navigation", Icon: IconLayoutGrid, active: menuOpen, isMenu: true },
    ];
    ctaLabel = "New note";
    onCta = () => router.push("/app/note/new");
  }

  const destinations: Array<{
    id: string;
    label: string;
    Icon: NavIcon;
    href?: string;
    active?: boolean;
    onClick?: () => void;
  }> = [
    { id: "home", label: "Home", Icon: IconHome, href: "/app", active: pathname === "/app" },
    { id: "notes", label: "Notes", Icon: IconFile, href: "/app/note", active: onNotes },
    { id: "finance", label: "Finance", Icon: IconWallet, href: "/app/finance", active: onFinance },
    { id: "tasks", label: "Tasks", Icon: IconChecklist, href: "/app/tasks", active: onTasks },
    { id: "calendar", label: "Calendar", Icon: IconCalendarMonth, href: "/app/calendar", active: onCalendar },
    { id: "graph", label: "Graph", Icon: IconGraph, href: "/app/graph", active: pathname === "/app/graph" },
    { id: "search", label: "Search", Icon: IconSearch, onClick: () => { setMenuOpen(false); openCommandPalette(); } },
    { id: "settings", label: "Settings", Icon: IconGear, href: "/app/settings", active: pathname === "/app/settings" },
  ];

  const slotClass = (active = false) => cn(
    "grid h-11 place-items-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
    PRESS,
    active
      ? "bg-primary/12 text-primary dark:bg-accent dark:text-foreground"
      : "text-muted-foreground hover:text-foreground",
  );

  return (
    <>
      {menuOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={() => setMenuOpen(false)}
        />
      )}

      {menuOpen && (
        <div
          role="dialog"
          aria-label="All navigation"
          className="fixed inset-x-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4rem)] z-40 mx-auto max-w-md rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl shadow-black/25 md:hidden dark:shadow-black/50"
        >
          {contextShortcuts.length > 0 && (
            <div className="mb-2.5 flex gap-2">
              {contextShortcuts.map(({ id, label, Icon, href, active, onClick }) => {
                const cls = cn(
                  "flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  PRESS,
                  active
                    ? "border-primary/40 bg-primary/12 text-primary"
                    : "border-border bg-muted text-foreground",
                );
                return href ? (
                  <Link key={id} href={href} scroll={false} className={cls} onClick={() => setMenuOpen(false)}>
                    <Icon className="size-4 shrink-0" aria-hidden={true} />
                    <span>{label}</span>
                  </Link>
                ) : (
                  <button key={id} type="button" className={cls} onClick={() => { setMenuOpen(false); onClick?.(); }}>
                    <Icon className="size-4 shrink-0" aria-hidden={true} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="mb-2 flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
            <span>Workspace</span>
            <span>Chibako</span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {destinations.map(({ id, label, Icon, href, active, onClick }) => {
              const inner = (
                <>
                  <span
                    className={cn(
                      "grid size-11 place-items-center rounded-lg border",
                      active
                        ? "border-primary/45 bg-primary/14 text-primary"
                        : "border-border bg-muted text-foreground",
                    )}
                  >
                    <Icon className="size-5" aria-hidden={true} />
                  </span>
                  <span className={cn("text-xs font-medium", active ? "text-foreground" : "text-muted-foreground")}>
                    {label}
                  </span>
                </>
              );
              const cls = cn(
                "flex flex-col items-center gap-1 rounded-lg py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                PRESS,
              );
              return href ? (
                <Link
                  key={id}
                  href={href}
                  onNavigate={href === "/app/tasks" ? resetOpenTasks : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cls}
                  onClick={() => setMenuOpen(false)}
                >
                  {inner}
                </Link>
              ) : (
                <button key={id} type="button" className={cls} onClick={onClick}>
                  {inner}
                </button>
              );
            })}
          </div>

          <div className="my-2.5 h-px bg-border" />

          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/app/agent"
              aria-current={pathname === "/app/agent" ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
              className={cn(
                "flex h-10 items-center justify-center gap-2 rounded-lg border text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                PRESS,
                pathname === "/app/agent"
                  ? "border-primary/45 bg-primary/14 text-primary"
                  : "border-border bg-muted text-foreground",
              )}
            >
              <IconBot size={16} aria-hidden={true} />
              <span>Agent access</span>
            </Link>
            <button
              type="button"
              onClick={() => { toggle(); setMenuOpen(false); }}
              className={cn(
                "flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-muted text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                PRESS,
              )}
            >
              <IconSun size={16} className="hidden dark:block" aria-hidden={true} />
              <IconMoon size={16} className="dark:hidden" aria-hidden={true} />
              <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
            </button>
          </div>
        </div>
      )}

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md items-center gap-2 md:hidden"
      >
        <div className="grid min-w-0 flex-1 grid-cols-5 gap-1 rounded-xl border border-border bg-popover/95 p-1 shadow-xl shadow-black/20 backdrop-blur-md dark:bg-sidebar/95 dark:shadow-black/45">
          {slots.map(({ id, label, Icon, href, scroll, active, onClick, isMenu }) => {
            if (href) {
              return (
                <Link
                  key={id}
                  href={href}
                  onNavigate={href === "/app/tasks" ? resetOpenTasks : undefined}
                  scroll={scroll}
                  aria-label={label}
                  title={label}
                  aria-current={active ? "page" : undefined}
                  className={slotClass(active)}
                >
                  <Icon className="size-5" aria-hidden={true} />
                  <span className="sr-only">{label}</span>
                </Link>
              );
            }
            return (
              <button
                key={id}
                type="button"
                aria-label={label}
                title={label}
                aria-expanded={isMenu ? menuOpen : undefined}
                aria-pressed={!isMenu && active ? true : undefined}
                onClick={() => {
                  if (isMenu) setMenuOpen((open) => !open);
                  else {
                    setMenuOpen(false);
                    onClick?.();
                  }
                }}
                className={slotClass(active)}
              >
                <Icon className="size-5" aria-hidden={true} />
                <span className="sr-only">{label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-label={menuOpen ? "Close navigation" : ctaLabel}
          title={menuOpen ? "Close navigation" : ctaLabel}
          onClick={() => {
            if (menuOpen) setMenuOpen(false);
            else onCta();
          }}
          className={cn(
            "grid size-[54px] shrink-0 place-items-center rounded-xl border shadow-xl shadow-black/20 outline-none focus-visible:ring-2 focus-visible:ring-ring dark:shadow-black/45",
            PRESS,
            menuOpen
              ? "border-border bg-popover text-foreground"
              : "border-primary/75 bg-primary text-primary-foreground",
          )}
        >
          {menuOpen ? <IconX className="size-5" aria-hidden={true} /> : <IconPlus className="size-5" aria-hidden={true} />}
        </button>
      </nav>
    </>
  );
}
