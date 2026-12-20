"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  IconKeyboard,
  IconMoon,
  IconSun,
} from "@/components/icons";
import { useTheme } from "@/components/providers/ThemeProvider";
import { IconTip } from "@/components/IconTip";
import { NoteTabs } from "@/features/notes/components/NoteTabs";
import { ShortcutsDialog } from "@/components/layout/ShortcutsDialog";
import { cn } from "@/lib/utils";
import {
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconListDetails,
} from "@tabler/icons-react";

export function TopBar({
  sidebarOpen,
  onToggleSidebar,
}: {
  sidebarOpen: boolean;
  /** Omitted where the sidebar cannot open (desktop Home, mobile Finance). */
  onToggleSidebar?: () => void;
}) {
  const pathname = usePathname();
  const { toggle } = useTheme();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState<boolean | null>(false);
  const onNotePage = pathname?.startsWith("/app/note") ?? false;
  const onFinance = pathname === "/app/finance";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    const onOpenShortcuts = () => setShortcutsOpen(true);
    const onLinksState = (e: Event) =>
      setLinksOpen((e as CustomEvent<boolean | null>).detail);
    window.addEventListener("keydown", onKey);
    window.addEventListener("chibako:open-shortcuts", onOpenShortcuts);
    window.addEventListener("chibako:links-open", onLinksState);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("chibako:open-shortcuts", onOpenShortcuts);
      window.removeEventListener("chibako:links-open", onLinksState);
    };
  }, []);

  return (
    <header className={cn("h-11 min-w-0 items-center border-b border-border px-2 sm:px-3", onFinance ? "hidden md:flex" : "flex")}>
      <div className="flex h-full min-w-0 flex-1 items-center gap-1">
        {onToggleSidebar && <IconTip
          label={sidebarOpen ? "Hide left sidebar" : "Show left sidebar"}
          onClick={onToggleSidebar}
          expanded={sidebarOpen}
        >
          {sidebarOpen ? (
            <IconLayoutSidebarLeftCollapse size={16} />
          ) : (
            <IconLayoutSidebarLeftExpand size={16} />
          )}
        </IconTip>}
        <NoteTabs />
      </div>

      <div className="hidden h-full shrink-0 items-center gap-1 md:flex">
        <IconTip label="Toggle theme" onClick={toggle}>
          <IconSun size={15} className="dark:hidden" />
          <IconMoon size={15} className="hidden dark:block" />
        </IconTip>
        <IconTip
          label="Keyboard shortcuts (⌘/)"
          onClick={() => setShortcutsOpen(true)}
        >
          <IconKeyboard size={15} />
        </IconTip>
        {onNotePage && linksOpen !== null && (
          <IconTip
            label={linksOpen ? "Hide note details" : "Show note details"}
            onClick={() =>
              window.dispatchEvent(new Event("chibako:toggle-links"))
            }
            active={linksOpen}
          >
            <IconListDetails size={15} />
          </IconTip>
        )}
      </div>

      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </header>
  );
}
