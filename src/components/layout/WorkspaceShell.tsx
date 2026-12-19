"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { MobileNav } from "@/components/layout/MobileNav";
import { UpdateNotice } from "@/features/updates/components/UpdateNotice";
import { UpdatesProvider } from "@/features/updates/use-updates";

function subscribeMobile(onChange: () => void) {
  const media = matchMedia("(max-width: 767px)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
const mobileSnapshot = () => matchMedia("(max-width: 767px)").matches;
const serverMobileSnapshot = () => false;

/** The server reads this cookie so a refresh draws the sidebar as it was left instead of opening it first. */
function persistSidebarCookie(collapsed: boolean) {
  document.cookie = `chibako_sidebar=${collapsed ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
}

export function WorkspaceShell({ children, initialCollapsed }: { children: ReactNode; initialCollapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, serverMobileSnapshot);
  const [mobileOpen, setMobileOpen] = useState(false);
  const hydrated = useHydrated();
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  if (hydrated && !preferencesLoaded) {
    setPreferencesLoaded(true);
    try { setCollapsed(localStorage.getItem("chibako_sidebar") === "collapsed"); } catch {}
  }
  useEffect(() => { if (preferencesLoaded) persistSidebarCookie(collapsed); }, [preferencesLoaded, collapsed]);
  const pathname = usePathname();
  // Home gives its whole width to the dashboard: the desktop file panel never opens there.
  const onHome = pathname === "/app";
  // Mobile Finance navigates through MobileNav, so it does not use the left sidebar.
  const onFinance = pathname === "/app/finance";
  const [previousLocation, setPreviousLocation] = useState({ pathname, mobile });
  if (previousLocation.pathname !== pathname || previousLocation.mobile !== mobile) {
    setPreviousLocation({ pathname, mobile });
    setMobileOpen(false);
  }
  const panelCollapsed = onHome || collapsed;
  const sidebarAvailable = mobile ? !onFinance : !onHome;
  const mobileSidebarOpen = mobile && !onFinance && mobileOpen;
  function setPanelCollapsed(value: boolean) {
    try { localStorage.setItem("chibako_sidebar", value ? "collapsed" : "expanded"); } catch {}
    setCollapsed(value);
  }
  function toggleSidebar() {
    if (mobile) {
      if (onFinance) return;
      return setMobileOpen(open => !open);
    }
    setPanelCollapsed(!collapsed);
  }
  return <UpdatesProvider>
    <Sidebar collapsed={panelCollapsed} mobile={mobile} mobileOpen={mobileSidebarOpen} onMobileOpenChange={setMobileOpen} onExpand={() => setPanelCollapsed(false)} />
    <div className="flex min-w-0 flex-1 flex-col">
      <TopBar sidebarOpen={mobile ? mobileSidebarOpen : !panelCollapsed} onToggleSidebar={sidebarAvailable ? toggleSidebar : undefined} />
      <UpdateNotice />
      <main className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
      <MobileNav onOpenFiles={() => setMobileOpen(true)} />
    </div>
  </UpdatesProvider>;
}
