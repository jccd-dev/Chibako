# Project tasks in Notes

## Outcome

Open a project note to read its brief, manage its tasks in a table or Kanban board, and see its calendar. Find work across projects from Tasks, Calendar, search or MCP without knowing its folder. Ship the table and board together in the first release.

Today the [Tasks page](../../src/app/app/tasks/page.tsx) loads every note summary before [filtering in the browser](../../src/features/calendar/task-table.ts). The [task drawer](../../src/features/calendar/components/TaskDrawer.tsx) and [note editor](../../src/features/notes/components/NoteClient.tsx) expose different property controls. [MCP](../../src/mcp/create-server.ts) can patch properties, but its generic list and search tools accept a single property filter. A folder cannot reliably identify a project.

**Done when** a user creates a dated task from a project board, moves its note to another folder, finds it in global and project views, and asks an agent to finish it. Reopening the table, board, Calendar and note shows the same task ID and status. A concurrent draft survives. An unrelated note remains visible in All Notes and, when dated, Calendar.

## Decisions and invariants

- A project is a regular note with editable Markdown and a task view. A task is a regular note with `type: task` and one optional project reference by stable note ID. Renames and folder moves preserve membership. Project filters organize work and confer no permissions.
- All Tasks spans the vault. Inbox shows unassigned tasks. All Notes includes tasks and ordinary notes. Both Tasks and Calendar offer all-notes and tasks-only views with optional project and folder filters. Calendar shows dated items, including ranges overlapping the visible period. Undated items remain searchable and visible in Tasks.
- Keep title, project, status, priority, date and end date consistent everywhere. Projects can add typed fields and define statuses. Each status maps to Not started, In progress or Done for global filtering and agent summaries. For example, Shipped counts as Done.
- Preserve unmatched properties on reassignment. If a destination lacks a compatible status, require an explicit choice before changing anything. MCP returns the available choices. Keep existing unset and unfamiliar values visible.
- Existing tasks start in Inbox without bulk edits, inferred assignments or file moves. Keep folder selection optional and retain existing storage defaults. Never delete task notes when a project is removed. Keep unresolved references discoverable and recoverable.
- Like a Notion database inside a page: a project is a folder of ordinary notes, and the folder has one **task page** that shows its tasks as a table or board. The sidebar folder menu → **Task page** opens that note, or creates `<Folder> - Tasks` when the folder has none. Ordinary notes stay plain; **Turn into task** lives in the note actions menu (decided 2026-12-12, replacing per-note **Add task**).
- New tasks save to `Tasks/` by default from every entry point, with one folder picker and no subfolder option. Folders never decide membership.
- Membership is a relation by stable ID, like a Notion relation property, never the folder. Existing tasks are never moved. Project names show the title, with the folder only when two projects share a title.
- Preserve note IDs, Markdown, arbitrary properties, wikilinks, backlinks, search indexes and drafts. Reject stale conflicting writes without losing either change. Apply existing Notes permissions to every interface.

## Implementation approach

Put project configuration, task queries, workflow validation and task UI in `src/features/tasks/`. Expose project discovery and configuration, task listing and detail, creation, updates, reassignment and summaries through shared operations. Keep REST, local MCP and remote MCP adapters thin per [ADR-0003](../../docs/adr/0003-capability-owned-data-access-and-thin-server-adapters.md) and [ADR-0004](../../docs/adr/0004-dual-mcp-transports.md).

Keep task values and project references in frontmatter. Reuse [Notes persistence](../../src/lib/notes.ts) and its transactional property cache. Store project configuration in shared SQLite tables keyed by project note ID through [versioned migrations](../../src/lib/db.ts). Separate project field definitions from the vault-wide dictionary. Check existing keys for collisions before adopting a reference key. Keep Recall's folder ranking hint independent of exact project membership.

Use the same validation for task changes made through generic note writes, drawer saves, board moves and agent operations. Preserve the [editor save controller](../../src/features/notes/editor/editor-session-controller.ts). Guard full-document autosaves against overwriting newer property edits. Use atomic patches for moves and status changes.

## Slices

- [x] **1. Deliver one project task end to end.** Capture the baseline below before changing queries. Enable a regular note as a project, assign an existing task or create one, show it in a minimal project table, and read and update its status over MCP. Include Inbox, stable references, write conflict checks and the migration.
  - **Check** in an isolated vault with two projects and tasks across folders. Rename and move the project and task. Verify membership, Inbox, unchanged legacy notes, links and search. Reproduce a stale editor save after an agent update and verify the draft can be recovered without reverting status.
  - **Verified locally** with 29 focused tests, project and editor Playwright flows, typecheck, lint, MCP stdio, isolated build and Opus re-review. The full Node run passed 679/696 on Node 24 and the browser run passed 21/22. The 17 installer/updater failures (incompatible host `flock`) and Calendar touch-drag failure also reproduced on unchanged HEAD.
- [x] **2. Unify properties and workflows.** Depends on 1. Share field controls across creation, drawer and full note editing, including conversion of an ordinary note to a task. Add project fields, status choices, global mappings and explicit reassignment. Prefill project and default status from context. Inbox creation needs only a title. Reuse loaded definitions.
  - **Check** two projects with distinct workflows and custom fields. Confirm Shipped counts as Done. Cancel an incompatible move and verify no changes. Retry with a chosen status and verify unmatched values survive. Check date ranges, custom values and unsaved-close protection.
  - **Verified locally** 2026-12-12 with `tests/project-workflows.test.ts` plus schema-guard and MCP tests (11/11), the new Tasks Playwright workflow flow (tasks and editor specs 15/15), typecheck, lint and MCP stdio. Codex Astra 6.3 review: 7 findings, all fixed. Full Node run 679/698. The 19 failures are host-only: 17 installer/updater (`flock`) and 2 automatic-memory setup, which also fail on unchanged HEAD. Calendar touch-drag still fails intermittently, also on HEAD. The live check on localhost:3000 was blocked by login.
- [x] **3. Build the Tasks workspace.** Depends on 2. Add All Tasks, Inbox, All Notes and project navigation. Share filtered results between the project note and Tasks. Provide a sortable table and Kanban with incremental card loading, column-based creation and accessible status changes. Preserve filters and update affected rows, columns and counts after edits.
  - **Check** create and move a card, change it in the table, reload and compare both views with the note. Verify project isolation, empty columns, pagination, mobile controls and recovery from a rejected move. A global group with multiple possible destination statuses must prompt for the exact choice.
  - **Verified locally** 2026-12-12 with `tests/task-query.test.ts` plus task, schema-guard and MCP tests, the new Tasks board/table Playwright flow (tasks spec 5/5; with editor, orbs and calendar 35/36, only the known Calendar touch flake), typecheck, lint and MCP stdio. Codex Astra 6.3 review: 10 findings, all fixed. Full Node run 680/699, same 19 host-only failures. Live check in the logged-in localhost:3000 tab: project board move via status select, global drag moved directly or prompted for Live vs Shipped, custom field kept, project note table matched; fixtures trashed afterwards.
- [x] **4. Connect Calendar and search.** Depends on 2 and 3. Reuse project filters, task controls and date defaults. Preserve all-notes browsing, Calendar range editing and optional folder narrowing. Apply type, project, status and priority filters before search limits.
  - **Check** find one task in different views after moving its folder. Verify ordinary dated notes, undated tasks, overlapping ranges, Calendar creation, drag and resize, and matching search results beyond the first unfiltered page.
  - **Verified locally** 2026-12-12 with `tests/task-query.test.ts` (ranges, ordinary and undated notes, moved task, impossible dates) and `tests/search-query.test.ts` (qualifiers, filters before the 50-row limit, bounded property-only search), typecheck, lint and MCP stdio. Playwright Calendar, Tasks and command palette 17/18 with a new project-filter, moved-task, month-paging and search flow; the touch long-press test also fails 4/4 with HEAD's Calendar files. Codex Astra 6.3 review: 6 important findings and 4 smaller ones fixed; the read/write race on optimistic Calendar moves is pre-existing and left open. Full Node run 682/701, same 19 host-only failures. Live check on localhost:3000: a month loads three months of filtered notes (about 1 KB), and the closed drawer no longer fetches every note; the shared sidebar still does.
- [x] **4b. One task page per project folder.** Depends on 3. Add **Task page** to the sidebar folder menu: it opens the folder's existing task page or creates and enables `<Folder> - Tasks` in one server transaction. Remove per-note **Add task**, the note-named and Tasks-subfolder defaults and the subfolder checkbox; new tasks default to `Tasks/`. Move **Turn into task** to the note actions menu. Show project titles, adding the folder only on a title collision.
  - **Check** Task page on a folder creates `<Folder> - Tasks` with an empty list and opens the same note when run again; a task added there saves to `Tasks/` and appears under that project in Tasks. Ordinary notes show no task controls and keep their Markdown. Turn into task still converts a note. Calendar creation saves to the picked folder as is. Playwright tasks and calendar specs plus typecheck and lint.
  - **Verified locally** 2026-12-12 with a new Tasks Playwright flow (Task page create and reuse, `Tasks/` default, short labels, plain brief) and the updated workflow and Calendar flows (tasks spec 6/6; tasks and calendar 14/15, only the known touch long-press failure), `tests/project-workflows.test.ts` (exact-path reuse, adopting an existing `<Folder> - Tasks` note, task-note refusal) and a `projectLabels` test, typecheck and lint. Codex Astra 6.3 review fixed: Turn into task refuses a task page, and a project titled Inbox shows its folder. Full Node run 683/702, the same 19 host-only failures. Not done: refusing a second project in a folder through the `{ id }` API.
- [ ] **5. Complete agent management and release checks.** Depends on 1–4b. Expose bounded `list_projects`, `get_project`, `list_tasks`, `get_task`, `create_task`, `update_task`, `move_task` and `get_task_overview`. Include exact and grouped statuses, priority, dates, project fields and completion filters. Document tools and retain generic note compatibility.
  - **Check** run the completion scenario through local and remote MCP. Compare overdue, upcoming and unfinished counts with the UI. Verify denied, malformed, stale and incompatible requests leave no partial writes. Repeat the performance checks and record before/after results.

## Performance checks throughout

Use disposable local vaults of **1,000 and 10,000 total notes only**. Use the same fixture mix, machine and queries before and after. Include ordinary notes, dated ranges, unassigned tasks and uneven project sizes. Confirm isolated data and build paths before writing fixtures.

- Record initial load and filter timings, response bytes, returned rows, Calendar navigation, board interactions and MCP summary sizes. For new views, capture the first working measurement and compare again in slice 5.
- Filter, sort and paginate on the server with deterministic ordering. Inspect SQLite query plans and add indexes for demonstrated bottlenecks. Verify a small project page and a visible month do not transfer the entire vault. Check for missing or repeated results across pages.
- Check that moving a card avoids a full vault reload and repeated property requests. Investigate regressions before release. Introduce extra caching or virtualization only if measurements justify it.

### Slice 1 measurements

Local warm medians of seven calls, with 20% tasks and 10% dated notes in the baseline. Payloads are serialized JSON bytes before transport. These measure database reads and filtering, excluding network and rendering.

| Total notes | Existing list and task filter | Existing all-note input | Existing dated task filter |
| --- | ---: | ---: | ---: |
| 1,000 | 0.683 ms | 201,037 bytes | 0.731 ms |
| 10,000 | 7.397 ms | 2,040,337 bytes | 7.348 ms |

In a separate fixture at the same totals with two project notes, the 50-row Inbox and project queries used `idx_task_project` and took 0.06–0.07 ms. Responses were about 6.8 KB and 8.5 KB respectively. Global Tasks and the drawer's wikilink suggestions still fetch all note summaries. Recheck those paths during the workspace changes.

### Slice 3 measurements

Same machine and medians of seven warm calls. The fixture has 20% tasks, 10% dated notes, a 4% "Big" project and a 0.25% "Small" project. Each response is one bounded page, not the whole vault.

| Query | 1,000 notes | 10,000 notes |
| --- | ---: | ---: |
| All tasks, 50 rows | 0.45 ms, 13.2 KB | 1.61 ms, 13.3 KB |
| All tasks by date | 0.43 ms, 13.9 KB | 2.44 ms, 14.1 KB |
| Inbox, 50 rows | 0.24 ms, 12.2 KB | 1.68 ms, 12.3 KB |
| All notes, 50 rows | 0.39 ms, 9.8 KB | 2.70 ms, 10.0 KB |
| Big / small project page | 0.56 / 0.26 ms | 1.62 / 1.73 ms, 16.6 / 9.0 KB |
| Global Done column, 20 cards | 0.40 ms, 5.6 KB | 3.42 ms, 5.7 KB |
| Column counts | 0.29 ms, 32 B | 2.54 ms, 35 B |

Project queries use `idx_task_project` with a temporary sort for `title COLLATE NOCASE`. A board status change sends one PATCH and then reloads only the visible pages and counts. It does not fetch the vault.

## Verification during implementation

Start with [task table tests](../../tests/task-table.test.ts), [folder tests](../../tests/calendar-task-folder.test.ts), [Tasks browser coverage](../../tests/e2e/tasks.spec.ts) and [Calendar browser coverage](../../tests/e2e/calendar.spec.ts). Extend coverage for the gaps above. Run focused checks per slice and follow the [repository verification matrix](../../AGENTS.md) before release, including typecheck, lint, full Node tests, architecture checks, MCP stdio, isolated build and Playwright. Check remaining desktop and mobile gaps by hand.

Defer dependencies, recurrence, formulas, rollups, automations and a general database builder.
