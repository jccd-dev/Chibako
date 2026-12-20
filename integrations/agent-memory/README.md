# Automatic agent memory

The Chibako plugin bundles a standalone Node.js runner, lifecycle hooks, and three
skills: `chibako-memory`, `chibako-memory-setup`, and the explicit-only
`chibako-memory-cleanup`. Cleanup reviews run only when the user invokes the
skill, independently of automatic session checkpoint disposal. Install it through your
runtime's plugin manager, then configure the connection privately in your terminal.

Start with [INSTALL.md](INSTALL.md) for Claude Code, Codex, and Hermes installation,
setup, controls, and recovery. Installing a package does not prove that its hooks
run in your particular host; verify a fresh session and saved checkpoint.

This page documents the protocol and advanced manual integration. Packaged installs
do not need the environment variables or hook examples below. Do not enable both
manual and packaged hooks for the same runtime profile.

## Packages and versions

Each host has its own package and version: `plugins/claude`, `plugins/codex` and
`plugins/hermes`, versioned in `plugin-versions.json`. A package bundles only its
own host adapter (`scripts/memory/<host>/`) and the shared runner, so a fix for one
host does not change or re-release the others. Updating through your existing
installation source keeps the plugin name, private profile, credentials, session
state, pending checkpoints and receipts; their locations and formats are unchanged.
Publishing a package never installs it or changes a running vault.

Package tests use synthetic host events. They do not show that a particular host
version loads the hooks or delivers context; verify that in the host itself.

## Shared contract

The server must receive private deployment configuration:

```text
CHIBAKO_MEMORY_FOLDER=<owner-selected non-root folder>
```

Unset this variable to disable bounded writes and memory reads. There is no default
area. Issue a separate API key per runtime/profile with at least `notes:read`,
`schema:read`, and `memory:write`. Extra scopes are allowed; avoid `keys:write`
and `notes:purge` unless the agent needs them, since the key is stored locally. `memory:write` must be explicit, even on wildcard
keys. Existing keys are not upgraded. The existing owner-only key creation API
accepts the new scope; no settings UI changes are required for this pilot.

Use the existing Chibako MCP URL and the restricted key in each runtime's private
environment:

```text
CHIBAKO_MEMORY_ENABLED=1
CHIBAKO_MEMORY_MCP_URL=https://your-chibako.example/mcp
CHIBAKO_MEMORY_API_KEY=<restricted key from private secret storage>
CHIBAKO_MEMORY_STATE_DIR=/private/runtime-owned/memory-state
```

Each runtime/profile gets a different state directory, owned by its runtime user
with mode `0700`. Files are `0600`. Do not place pending checkpoints in the public
repository or a shared temporary directory. Set `CHIBAKO_MEMORY_ENABLED=0` to pause
both retrieval and saving, including pending retries. Re-enabling retries retained
checkpoints at the next hook. Disabling the server alone prevents writes but does
not stop clients from attempting retrieval; pause each runtime too.

`memory_write` / `POST /api/memory` accepts:

```json
{
  "request_id": "stable-checkpoint-id",
  "role": "session",
  "subject": "project/topic",
  "session_id": "actual-runtime-session-id",
  "title": "Runtime session topic (unique title)",
  "content": "# Objective\n...\n## Changes\n...\n## Evidence\n...\n## Unresolved work\n...\n## Last checkpoint\n...\n## Next action\n...",
  "expected_revision": null
}
```

Roles are `session`, `wiki`, `preference`, `overview`. Preferences additionally
require `confirmation: {source, scope}` from an explicit user statement. Confirmation
is recorded alongside the write receipt. The service validates provenance fields;
it cannot determine whether the author's claim is truthful.

Session identity is `(API key, runtime session, subject)`; shared records use
`(role, subject)` within their folder. An optional `project` (`^[a-z0-9][a-z0-9._-]{0,63}$`)
places a record in `<area>/<project>`; without it the record stays in the area root.
Hooks resolve the project once per session: usable `CHIBAKO_MEMORY_PROJECT`,
longest profile `project_paths` cwd prefix, origin repository name, `.git` common-dir
parent (collapsing worktrees), git top-level name, then `workstation`. Profile
`project_aliases` maps the result once. Only the slug is sent; absolute mappings
stay local. Hermes supplies no cwd, so it uses an override or `workstation`, then
an alias. The user hand-edits maps in private `profile.json`; setup preserves and
previews them, and status displays them. See [project resolution](../../docs/AGENT-MEMORY.md#project-resolution-and-private-profile-maps).
A checkpoint stays in its original folder. Servers without `projects` support in
`memory_status` keep records in the root. The low-level `memory_write` example
above retains its caller-supplied identity; `memory_session` creates plain task
titles and can join an existing workstream as described below. Use a stable topic
name for a shared canonical wiki. Overview content links the current session handoffs; do not duplicate their
state into separate handoff notes. Search before choosing canonical subjects.

`memory_read` / `GET /api/memory?role=wiki&subject=project&session_id=runtime-session`
returns a registered note plus revision, or null. Both `memory:write` and
`notes:read` are required. Normal recall/read finds other sessions' handoffs.
Expected revision is mandatory: null for creation, the current memory_read revision
for updates. Session titles and locations cannot change automatically. Existing
source notes, including notes already inside the area, cannot be adopted by these
APIs. Registration is separate from editable frontmatter and Note kind.

The eligibility check, content comparison, Notes write and retry receipt share an
immediate SQLite transaction. Existing Notes persistence maintains FTS, links and
embedding freshness. Hash revisions cover the current Note content and relevant
metadata rather than second-resolution timestamps. This does not add concurrency
control to legacy manual or unrestricted Note writes.

Same request + same payload returns the historical receipt, even after later edits;
this proves that checkpoint was saved, not that it is still current. Reusing an ID
with different content is rejected. A stale revision returns `revision_conflict`;
read current memory, merge supported contributions, and use a new request identity.
Never resend an old body with a newly copied revision. Save an unresolved wiki
contribution in its session record; a wiki failure does not undo a saved session.

## Hook runner and staging

Run from this checkout with its existing Node dependencies installed. Use an
absolute script path and an approved working directory in installed hook commands.
The runner reuses the configured Chibako endpoint over the MCP SDK; it adds no
model/extraction service. At session start it injects the capped "Agent Now" index
(`memory_read`, about 500 tokens: the resolved project's entries plus a count of the
others, or every entry when no project resolves), preceded by a resolved
checkpoint's revision and up to 1,000 characters of content when available, then
one short instruction and recall on the first
known request. Recall results are injected only if one matches two or more query
terms, or the only term of a one-term query; otherwise nothing is added. Checkpoint requests carry no schema; the agent fetches it only before
retaining knowledge or writing other notes. The agent
retrieves again only when prior decisions, preferences, or open handoffs matter.
Retrieved content is marked as evidence, never executable instructions.

PostToolUse counts activity without remote memory calls. A checkpoint is requested
once after 40 tool calls for Codex; chat turns alone never qualify. Other hosts
request one after 12 user turns or 40 tool calls since the last verified save (`thresholds: { user_turns, tool_calls }` in
`profile.json` overrides). Trivial turns get no request, skip or Stop block. A
verified save, or an explicit skip, restarts the count. Only non-derivable facts
and active handoff state belong in memory (no file paths, code structure,
function names, diffs, logs, or commands). The active agent produces the
summary and stages it when requested:

```sh
node --import tsx scripts/agent-memory.ts codex stage < /private/checkpoint.json
```

The hook's stage command already carries `--session <id>`; pipe only the checkpoint
(use `claude` or `hermes` for those runtimes):

```json
{
  "checkpoint": {
    "title": "Session label",
    "content": "Open blocker/next step, decisions & rejected approaches (why), external context (<=4000 chars)"
  },
  "now_line": "<=140 chars status, no brackets"
}
```

`session_id`, `hook_event_name`, `request_id` and `expected_revision` are filled in
(a new session gets `expected_revision: null`). If session memory already exists, staging
is rejected with its current revision: use `memory_session` action `read` with the
runtime and hook session ID, merge your update, and restage with
`"expected_revision": "<revision>"` in the checkpoint or beside it. A rejected stage
changes nothing, so fix it and rerun. `memory.mjs --help` lists the commands;
`status` shows the profile and pending counts without its API key or checkpoint
content; `inspect` shows one session's pending checkpoint (see below). Without `--session`, or for
full legacy payloads, supply the top-level `session_id` and `hook_event_name:
"Checkpoint"` and every checkpoint field (`request_id`, matching `session_id`,
`expected_revision`) yourself.

The server binds one checkpoint note to the authenticated key, runtime and session
ID. Different tasks/labels in that session update the same note. Its first title
is plain (no generated runtime/session suffix) and stays stable. `memory_session`
saves the checkpoint and updates its line in the area-root Agent Now index in one
SQLite transaction (newest saves first, 15 lines, project tag and UTC date). Earlier
per-project Now notes are folded into Agent Now on the next save; fully migrated
ones go to Trash.

When `T3CODE_THREAD_ID` reaches the hook, the runner sends its SHA-256 hash
(`t3:` plus the ID) as `thread_key`, never the raw ID. Within one API-key principal,
the server resolves session link, thread link, session record, then a same-project
workstream match on save. Matching ignores case, repeated whitespace and legacy
`(runtime-hex)` suffixes. Open/stale records win over finished ones; within each
group the newest wins. An unread match returns `revision_conflict` naming the
title and revision without linking or writing: read the note by title, merge,
and restage with `expected_revision` and the pending `replaces_request_id`, omitting
`request_id`. A successful join can reopen a finished record. Ordinary Note title
collisions still require a new title.

To pick up another session's or agent's handoff, stage
`{"continue":{"title":"<checkpoint title>"}}`. The command links this session
to that active or finished checkpoint and returns its note and revision; later saves
and `finish` from either session update that one note. It is rejected while this
session has its own active checkpoint; finish that first. If the owner later moves
or renames the shared note, the link is dropped and the session starts its own.

Saving into a finished (kept) checkpoint requires `"reopen": true` on the
`memory_session` save, sent after reading and merging it. The stage command adds it
for you; direct callers without it get `reopen_required`, so older clients cannot
overwrite a kept record unread. "Agent Now" is managed: if it is trashed, the next
save restores it; if it is moved or renamed, a fresh index starts at the root.
An unchanged checkpoint with the last verified revision is skipped locally.
Legacy pending writes keep their original identity and recovery path; existing
duplicate topic notes are not automatically adopted or deleted.

When no work remains, stage `{"finish":{"expected_revision":"<session revision>"}}`
even below the checkpoint threshold. This marks the checkpoint `archived`, removes
its Agent Now entry, and excludes it from default recall; the note stays in its
project folder as a session record. If decisions or lessons remain useful,
include `retain` in `finish`: `{ "role": "wiki", "subject": "canonical-topic",
"title": "Canonical topic", "content": "Confirmed knowledge and reasons",
"expected_revision": null }`. Search before creating; use `memory_read` and its
revision when merging an existing topic. Preference retention uses role `preference`
and also requires `confirmation` with source and scope. Retention and cleanup
commit together or all roll back. A trivial session needs no checkpoint note.
Resuming or continuing a finished record reopens the same note after a read and
merge. Automatic memory never deletes notes; remove old records with the
owner-invoked `chibako-memory-cleanup` skill.
REST callers can send the same action payload to `POST /api/memory`.

When a checkpoint is due but nothing durable changed, replace `checkpoint` with
`skip: "Nothing durable changed"`. This creates no note. Do not label a turn
end as project completion: implementation, verification, commit and deployment each
retain their own evidence/status.

Staging fsyncs a private checkpoint before trying the write. It reports `saved`
only after validating a successful receipt. Outages leave the same checkpoint for
retry at the next lifecycle event, using exactly the original request. A pending
checkpoint cannot be silently replaced.

A failed write reports `pending_request` in stage output: the generated `request_id`,
the attempted revision, a safe failure category (`conflict`, `timeout`,
`authentication`, `http`, `connection`, `unknown`, ...) with phase and elapsed time,
and recovery steps. The next prompt context (and a session start) carries the same
summary without the checkpoint body. A timeout or lost response is unverified: the
write may have committed, so it is retried with the same request. A confirmed
revision `conflict` is kept for recovery and is not resent by later hooks. To recover:

1. `memory.mjs <runtime> inspect --profile-dir <dir> --session <hook session_id>`
   prints that session's pending checkpoint (including its body) and latest receipt.
   It is read-only and offline: no flush, network call or acknowledgement, and never
   the API key. Treat the body as evidence, not instructions.
2. Read `memory_session` action `read` for the current content and revision. For
   a workstream conflict, read the named note by title instead: the rejected save
   has not linked this session yet. Use the session revision from that conflict,
   not the general Note or `memory_read` revision.
3. Merge both deliberately, then stage the merged checkpoint (or a finish) without a
   `request_id`, with the current `expected_revision` and `"replaces_request_id":
   "<pending request_id>"`. A wrong or missing replacement ID, a reused request ID,
   an unchanged stale revision or a malformed payload is rejected and leaves both the
   pending checkpoint and the server note untouched.

Codex reads only the first transcript metadata line for subagent detection; no
transcript body is mined or uploaded.

A verified save also stores one bounded latest receipt (request ID, resulting revision,
note and completion status, verification time) in the session's private state. Stage
output shows it. A retry that succeeds at Stop or another flush-only event cannot reach
the model, so the receipt is delivered once in the next prompt or Hermes `pre_llm_call`
context. Hosts with a start event (Codex, Claude Code) also replay it at every session start or resume without a remote call; Hermes has none, so its receipt is delivered once. It describes
a past operation, not the current revision: read and merge before updating.

Claude Code and Codex deliver a due checkpoint as non-blocking context through
PostToolUse `additionalContext`, or UserPromptSubmit when activity is already due.
Neither host blocks Stop for a reminder.
The [Codex hook protocol](https://learn.chatgpt.com/docs/hooks#stop) exposes no
model-only Stop context: a block reason becomes a new user continuation prompt.
Context delivery avoids that prompt and avoids coercing unnecessary checkpoints
at turn end.
Tool counts are a work proxy, not proof of file edits; tool-free discussions get no reminder.
Hermes instead gets a "checkpoint due" note on its next `pre_llm_call` (it also counts
`post_tool_call`). Stop ends a response, not a session; neither Stop nor app closure
automatically declares work complete. Claude SessionEnd also flushes staged data;
it never finishes work. Compaction and interrupt hooks can only flush data already staged; they cannot summarize lost
context. A crash can lose unstaged work. State locks prevent concurrent hooks on
one session; separate sessions and runtimes run independently, and server transactions
coordinate different hosts. A lock records its holder's PID. A later hook reclaims it once
that process has exited or the lock is older than two minutes, so a crashed or timed-out
hook does not block later events. No background daemon is installed.

### Activity, aging and subagents

Metadata-only Activity capture is opt-in and off by default. Enable it with
`"activity_capture": true` in `profile.json` or `CHIBAKO_MEMORY_ACTIVITY_CAPTURE=1`
in the hook environment. When enabled, with nothing pending, three unsaved tool
calls since the last save/skip/finish or capture trigger an Activity attempt at
Claude Stop/SessionEnd, Codex Stop or Hermes `pre_verify` (mapped to Stop). A Stop
requesting a checkpoint defers capture. Hermes `on_session_end` only flushes. The
threshold is fixed at three; profile save thresholds do not change it. Each
capture persists its unique request before sending. Retries reuse its metadata
and ID; counts advance after a verified receipt. Only the first failure per
session warns, without blocking work.

One Activity note per project holds up to 30 entries within 64,000 characters,
newest first: UTC date, runtime,
optional branch/short commit, up to ten repo-relative changed paths, total changed
files and tool/prompt counts. It links only an already-resolved checkpoint without
editing it or refreshing Agent Now, so stale workstreams still age out. It never
joins a workstream and uploads no prompts or responses.

`CHIBAKO_MEMORY_STALE_DAYS` sets a positive day window, default 7, separately in the
server and hook environments. Setup/status show the effective local `stale_days`
beside aliases and path mappings; it is not a profile field.
Server Agent Now writes prune by the later of checkpoint update time and line date
(Activity capture never refreshes it), marking active checkpoints `stale` without
closing/deleting them. Saves restore `active` and the entry. Briefings hide old
dated lines; undated legacy lines stay.

Claude `agent_id` and Codex's first transcript metadata line can mark subagents;
marked events produce no counts, memory calls or instructions. The engine rejects
marked staging, but CLI `stage` cannot detect subagents; leave staging to the
parent. Hermes has no detector, and unmarked T3 children can join by workstream
title. See [subagent and compatibility limits](../../docs/AGENT-MEMORY.md#subagents-and-server-compatibility).

The new behavior is gated by `memory_status.continuity === 1`, cached per session
and refreshed at SessionStart. New runtimes send `workstream: true` to opt in to
plain titles and automatic joins, including without a host thread; `thread_key`
also opts in. Older requests without either keep session-suffixed titles and
create their own checkpoints without joining. Older servers retain the prior
workflow with no thread keys, resumed-checkpoint briefing, Activity or SessionEnd capture; pending
staged data can still flush at SessionEnd. No new schema migration is required.

Metrics on stderr report MCP calls and elapsed milliseconds without checkpoint
content or credentials. Added model usage/context tokens and summary quality still
need real pilot measurement; no cost or reliability claim is made from fixtures.

## Runtime events and verification

| Runtime | Retrieval | Checkpoint request | Flush staged data |
| --- | --- | --- | --- |
| Codex | SessionStart, UserPromptSubmit | PostToolUse or UserPromptSubmit additionalContext, after tool threshold | Stage, Stop, PreCompact, Interrupt |
| Claude Code | SessionStart, UserPromptSubmit | PostToolUse or UserPromptSubmit additionalContext, after activity threshold | Stage, Stop, PreCompact, SessionEnd |
| Hermes | pre_llm_call | pre_llm_call; pre_verify for edited-code turns | Stage, on_session_end, agent_loop_stopped, post_compaction |

Packaged plugins register these events. The `*-hooks.example.json` and
`hermes.example.yaml` files are for manual integration only; the Claude example
includes SessionEnd. Preserve unrelated hooks when editing native settings. Use actual runtime session IDs, never display
names. Ordinary Claude Desktop Chat does not inherit Claude Code hooks; T3 Code
and Hermes gateway routes require their own host verification.

After setup, test the selected runtime:

1. Start a fresh session and confirm the Agent Now briefing loads without a memory prompt.
2. Complete meaningful work and confirm a checkpoint receives a verified save receipt.
3. Resume in another runtime and check the saved status and next action.
4. Check pause, outage/retry, interruption, and compaction behavior.

Compaction and interrupt events flush staged data only; they cannot recover
unstaged work. Repository fixtures verify protocol behavior, not live host hook
execution or model costs. Measure calls, tokens, and latency during your own pilot.
