# UI usability follow-ups

Outcome: Finance shows at most one loader, the resizable sidebar never crowds other pages, and sidebar labels sit on the type scale.
Problem: On branch feat/ui-usability-polish, a slow Finance load can still show the route orb and then the panel orb (two separate 300ms timers). A wide sidebar (up to half the window) squeezes Finance Overview to about 276px at 1280px. Four sidebar labels use 11px, below the 12px text-xs floor.
Done when: a throttled browser probe shows one Finance loader with no blank frame; on a 1280px window the note-page sidebar stops at 480px and every other page shows the 284px default with no handle; typecheck, lint, the sidebar and Finance Playwright specs pass.
Decisions:
- Wide sidebar → cap max at min(50vw, 480px).
- Where resizing applies → note pages only (/app/note…); Finance, Tasks, Calendar, Graph and Settings use the 284px default and hide the handle; the saved width returns on Notes.
- 11px sidebar labels → raise to text-xs in this PR.
- Finance loader → finance/loading.tsx renders only the shared Finance header (no orb); FinanceView keeps the one delayed data loader.

## Slices
- [ ] 1. One Finance loader: extract the Finance page header from FinanceView into a shared component; add src/app/app/finance/loading.tsx that renders only that header — check: throttled probe (route and data slowed) records at most one orb and no blank or jumping frame on the way into Finance.
- [ ] 2. Sidebar width cap and scope: clampSidebarWidth and the inline style use min(50vw, 480px); the handle and saved width apply only when onNotePage, other pages use 284px with no handle — check: tests/sidebar-width.test.ts covers the 480 cap; probe drags to 480 max on a note page, Finance shows 284 with no separator, returning to Notes restores the saved width.
- [ ] 3. Sidebar labels: the four text-[11px] spots in Sidebar.tsx become text-xs — check: visual look at the sidebar.
- [ ] 4. Verify: npm run typecheck, npm run lint, tests/sidebar-width.test.ts, sidebar-file-management, note-tabs, activity-orbs, and the finance Playwright config — check: all pass, or known flaky/unrelated failures confirmed by an isolated rerun.
