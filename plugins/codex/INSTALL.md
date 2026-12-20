# Install automatic Chibako memory

Status: packages install from this repository through each runtime's plugin
manager. Node.js 20+ on macOS/Linux is required.
Bundles have been executed on Node 24; Node 20 execution remains a compatibility check.

## Prepare the server once

The owner deploys the bounded memory capability and privately configures
`CHIBAKO_MEMORY_FOLDER` to an approved non-root area. Create one API key per runtime
or native profile with at least `notes:read`, `schema:read`, and `memory:write`.
Extra scopes are allowed, but the key is stored in local private files, so grant
only what that agent needs. Setup checks the required scopes through
`memory_status`. It does not administer the server or issue keys.

## Install the package

The committed `plugins/<runtime>/` directories are the installable packages. Each
contains a compiled runner, lifecycle hooks, the `chibako-memory`,
`chibako-memory-setup`, and explicit-only `chibako-memory-cleanup` skills,
and native plugin definitions; the web
application, database bindings, tsx and node_modules are not required on the client.

| Runtime | Install |
| --- | --- |
| Codex | `codex plugin marketplace add jccd-dev/Chibako`, then `codex plugin add chibako@chibako-plugins` or install Chibako through `/plugins`. Review native hook trust through `/hooks`. A compatible Codex CLI on PATH is required for setup's isolated TOML validation. |
| Claude Code | `/plugin marketplace add jccd-dev/Chibako`, then `/plugin install chibako@chibako-plugins`. Review hook consent in the selected Code environment. |
| Hermes | `hermes plugins install jccd-dev/Chibako/plugins/hermes`, then enable/review its declared hooks through that profile's normal consent. Do not install the older shell-hook examples alongside it. Actual gateway version support must be confirmed before activation. |
| Antigravity | Copy `plugins/antigravity` (or the extracted archive) to `<customization-root>/plugins/chibako` (for example `~/.gemini/config/plugins/chibako` or `.agents/plugins/chibako`), or register it in `plugins.json`. Native Antigravity plugins load root `hooks.json` directly. |
| Gemini CLI | `gemini extensions install /path/to/plugins/gemini` (from a checkout or extracted release archive). Review extension hook consent when prompted. |

To update after a new release:

| Runtime | Update |
| --- | --- |
| Codex | `codex plugin marketplace upgrade`, then `codex plugin add chibako@chibako-plugins` |
| Claude Code | `claude plugin marketplace update chibako-plugins`, then `claude plugin update chibako@chibako-plugins`; restart Claude Code |
| Hermes | Re-run `hermes plugins install jccd-dev/Chibako/plugins/hermes` |
| Antigravity | Replace `<customization-root>/plugins/chibako` with the new `plugins/antigravity` directory or archive |
| Gemini CLI | Re-run `gemini extensions install /path/to/plugins/gemini` |

Updates keep your private profile and key; setup does not need to be re-run.

Hook-bearing packages are currently ineligible for the official public plugin
directories. Install only one Chibako package per runtime profile; replace/disable an older
package through the plugin manager before using a new one, rather than loading both.

Each runtime's package has its own version. After a change merges to `main`, the
"Plugin release" workflow rebuilds each `plugins/<runtime>/`, bumps only the
packages whose output changed, and commits the release (see `docs/MAINTAINING.md`).
An update command finds nothing new when your runtime's package was not released. `npm run
build:memory-plugins` still writes `dist/plugins/chibako-<runtime>-<version>.tar.gz`
archives for offline installs: extract one to a stable directory and add that path
as a local marketplace instead.

## Run private setup

Ask the installed `chibako-memory-setup` skill for its installed command, or run
this in your own terminal with the actual absolute install path:

```sh
node /absolute/path/to/plugin/bin/memory.mjs codex setup
```

Replace `codex` with `claude`, `hermes`, `antigravity`, or `gemini` as appropriate. An interactive terminal is
required. The API key is collected without echo; it is never accepted as a command
argument. Do not paste it into chat or a project file. Setup prints a redacted
preview before applying private configuration. Canceling that preview leaves the
profile and host settings unchanged. A failed configuration application attempts
to restore only the host bytes written by that setup; a concurrent edit blocks
rollback rather than overwriting it.

Setup configures a dedicated `chibako-memory` remote MCP entry in the host's
private configuration, with a private copy of the bearer key. The runner profile
contains the same credential so both use one entered key. Files are mode 0600;
runner directories are 0700. These are local private files, not an OS keychain.
The setup preview identifies their exact paths. The key appears in those files;
it is excluded from command arguments, published artifacts and diagnostics.

Default native target and private profile locations:

| Runtime | Native configuration | Runner profile root |
| --- | --- | --- |
| Codex | `$CODEX_HOME/config.toml`, default `~/.codex/config.toml` | `$CODEX_HOME/chibako-memory/codex/default` |
| Claude | `$CLAUDE_CONFIG_DIR/.claude.json`, default `~/.claude.json` | `$CLAUDE_CONFIG_DIR/chibako-memory/claude/default`, default `~/.claude/chibako-memory/claude/default` |
| Hermes | `$HERMES_HOME/config.yaml` | `$HERMES_HOME/chibako-memory/hermes/default` |
| Antigravity | `$ANTIGRAVITY_CONFIG_DIR/mcp_config.json`, default `~/.gemini/config/mcp_config.json` | `$ANTIGRAVITY_CONFIG_DIR/chibako-memory/antigravity/default`, default `~/.gemini/config/chibako-memory/antigravity/default` |
| Gemini CLI | `$GEMINI_CLI_HOME/settings.json`, default `~/.gemini/settings.json` | `$GEMINI_CLI_HOME/chibako-memory/gemini/default`, default `~/.gemini/chibako-memory/gemini/default` |

Run setup with the same native home variables as the actual host. Hermes setup
requires an explicit `HERMES_HOME` for the selected profile; no remote gateway is
guessed. Human-terminal setup and hooks deliberately use these stable per-user
paths rather than depending on environment variables available only to plugin
hooks. `--profile-dir /absolute/private/path` explicitly selects a runner profile
for controls/staging; hooks must target that same directory if an override is used.
The normal package uses the default memory profile within the selected native
host profile. Do not create an alternate memory label and assume default hooks
will discover it automatically.

Unrelated settings and hooks are preserved. Codex owns a marked TOML connection
block; its full rendered config is validated using `codex mcp get` against a
private temporary CODEX_HOME before application. Claude JSON and Hermes YAML
preserve unrelated values; Hermes YAML comments and formatting may be normalized,
as the preview warns. Existing connections with the same managed name and manual
memory hook definitions are conflicts requiring review. Setup does not silently
adopt them, erase user edits or remove Impeccable hooks.

The optional write check asks before creating one persistent `TEST Memory
connection ...` checkpoint. It verifies the exact receipt; no deletion scope is
requested for cleanup. Ordinary setup probes are read-only. After configuration,
restart/reload the selected host if its configuration requires it, review native
hook consent, then choose to enable automatic mode. The wizard does not restart
or authorize native hosts on your behalf.

## Controls

Use the same installed runner and runtime, replacing `setup` with:

| Command | Behavior |
| --- | --- |
| `status` | Local state, enabled/configured flags, last connection check, last verified save and pending count; no network |
| `doctor` | Bounded server reads, exact scopes/contract, identity/area, native connection ownership and duplicate-hook checks |
| `pause` | Stop automatic retrieval, saving and pending retries |
| `resume` | Check the native entry and original remote identity/area before enabling |
| `disconnect` | Pause, remove only the unchanged managed native connection and clear the runner credential; retain pending files and saved Notes |

Key revocation remains an explicit owner action. Disconnecting one client does
not revoke another client's key or delete vault Notes. If the native connection
was edited outside setup, disconnect pauses but refuses to overwrite that entry;
review it before retrying. Close concurrent host config editors during changes.

Status never equates installation or authentication with proven automatic capture.
`capture_verified` remains false until actual-host pilot evidence is established;
its last-save timestamp refers to a validated write receipt, not deployment or
project completion. The package does not fabricate a successful live pilot marker.

## Pending work and recovery

A checkpoint is retained privately before upload and is cleared only on a matching
receipt. Retries use the same request identity. Pausing also stops pending retries.
Changing URL, key identity or approved area must not redirect pending content.
Setup rejects changing endpoint/identity while checkpoints are pending; the runtime
also binds individual state files to endpoint, principal and approved area. Resume
checks identity/area before requesting private schema or recall.

Keep an old profile when replacing a key with a different principal, and resolve
its pending contributions before retargeting. New API keys do not inherit ownership
of old session records. Unbound pending files from the older environment-only
workflow are retained for explicit owner review; they are not automatically adopted
into the new binding. Existing environment-only hooks remain supported as a legacy
workflow; remove/disable their reviewed definitions before enabling packaged hooks.
An existing configured profile takes precedence over legacy environment settings;
`CHIBAKO_MEMORY_ENABLED=0` remains an emergency off switch.

Locks prevent concurrent operations within the same profile. A crash can leave a
lock file: confirm the owning process has stopped before removing only its stale
lock. Pending checkpoint JSON must remain intact. Package upgrades keep private
state outside the installed/versioned package; uninstalling the package does not
necessarily revoke server credentials or remove private checkpoints.

## Compatibility and pending activation

Plugin 0.3.0 requires a server with `memory_session` (vault schema 2). Upgrade the
server before the plugin. The additive migration preserves existing notes and
memory records; older server versions refuse the newer schema. No live vault or
installed cache is modified by building the packages. Existing custom knowledge
schemas are preserved; align their Agent memory section with the new session
lifecycle if they still prescribe per-task overviews.

Automatic memory keeps one checkpoint per session, with shared thread/workstream
continuation when the server reports `continuity: 1`. Thread resume uses a locally
hashed host thread ID under the same API-key principal. New checkpoints use plain
task titles; a first save matching a same-project workstream requires a read/merge
and revision-conflict retry before joining. Older servers without `continuity: 1`
keep the previous workflow, without thread keys, resumed-checkpoint briefing,
Activity or SessionEnd capture. These continuity changes require no schema migration.

Project aliases and absolute path mappings are optional `project_aliases` and
`project_paths` fields hand-edited in private `profile.json`; there is no editing
command. Setup preserves and previews them, and `status` shows them. See the
bundled setup skill for resolution order and examples. Non-project sessions use
`workstation` under the memory area. `CHIBAKO_MEMORY_STALE_DAYS` sets the day window
(default 7) separately in server and hook environments; it is not a profile field
and setup/status show the effective local `stale_days` beside the maps.
Aged-out active checkpoints become `stale` and return to Agent Now on save.

After three unsaved tool calls, hooks can capture metadata-only entries in a
bounded per-project Activity note: Claude at Stop/SessionEnd, Codex at Stop, Hermes
at `pre_verify`. Claude SessionEnd also flushes pending data and never finishes
work; Hermes `on_session_end` only flushes. Host-marked Claude/Codex subagents are
suppressed; CLI staging has no marker and must be left to the parent. See the
setup skill for capture and detection limits.

The agent explicitly finishes the checkpoint when no work remains, optionally retaining lasting
wiki/preference knowledge. Finishing closes the checkpoint and removes its Agent Now
entry atomically; the note stays as a session record. Automatic memory never deletes
notes; use the `chibako-memory-cleanup` skill to review and remove records you
approve. A response ending or app closing is not completion. No background model, cleanup sweep or transcript capture is added.

Package fixtures verify extracted archives in unrelated working directories,
private setup fixtures, scope checks, replay/binding and native callback envelopes.
Those checks do not prove a particular desktop host or remote gateway runs hooks.

- Codex CLI/desktop and Claude Code/Code Desktop need actual-host event and consent
  checks, including Codex hook inheritance of `T3CODE_THREAD_ID` and Claude
  SessionEnd delivery. T3 Code is a separate host check.
- Hermes native `pre_verify` only prompts for missing checkpoints on edited-code
  turns. Other workflows depend on normal agent staging. Messaging and desktop
  routes must be verified independently. Interrupt events without a stable session
  ID are skipped rather than assigned to a display name or another session.
- Antigravity `mcp_config.json` custom `headers` support and live hook delivery
  (including `PreInvocation` `invocationNum` gating, `Stop` behavior, and
  `PLUGIN_ROOT`/`PLUGIN_DATA` inheritance) require live verification in a real
  Antigravity session before relying on automatic capture.
- Gemini CLI extension loading (`gemini-extension.json`, `${extensionPath}` hook
  expansion, `httpUrl` with `headers` in `settings.json`, and live hook
  delivery) requires live verification in a real Gemini CLI session before
  relying on automatic capture.
- Compaction/interrupt hooks only flush already-staged data. They cannot recover
  unstaged work. SDK and host timeouts may leave a checkpoint pending for retry.
- Ordinary Claude Desktop Chat has no equivalent lifecycle automation established;
  scoped bearer connectivity remains a separate compatibility check.
- Windows private-storage handling and a native keychain integration are deferred.

Builds and repository tests do not activate a client or change server configuration.
Confirm the intended runtime profile and server before setup. A successful install
or connection check is separate from a verified automatic save in a real session.
