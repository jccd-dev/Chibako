# Chibako — Engineering Contract

Chibako is a self-hosted Markdown knowledge vault with wikilinks, backlinks, graph navigation, finance, REST, and MCP access. This MIT repository is public: keep secrets, private vault data, personal paths, and production host configuration out of committed files. Production deployment belongs in the private `chibako-infra` repository.

## Read first, by area

- Architecture or data access: [ADR-0003](docs/adr/0003-capability-owned-data-access-and-thin-server-adapters.md). MCP or auth transport: also [ADR-0004](docs/adr/0004-dual-mcp-transports.md). Embeddings or Recall: [ADR-0001](docs/adr/0001-embedding-freshness-strategy.md) and [ADR-0002](docs/adr/0002-whole-note-remote-embeddings-mvp.md).
- Installer, release, updater, adoption, or recovery: [docs/UPDATES.md](docs/UPDATES.md); check its commands against the owning scripts and Compose files.
- Domain terms: `GLOSSARY.md`. Tickets and specs: [the local issue tracker](docs/agents/issue-tracker.md) and [triage labels](docs/agents/triage-labels.md).
- Use the existing stack and npm lockfile; `package.json` is the source of truth for versions and scripts.
- Contributing and plugin releases: [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/MAINTAINING.md](docs/MAINTAINING.md). `plugins/` and `plugin-versions.json` are rebuilt after merge; leave them out of PRs.

## Architecture boundaries

- REST and MCP adapters authenticate, validate transport input, call the same owning capability, and format results. Capabilities own SQL, transactions, business rules, and Finance authorization (even when an HTTP adapter also checks a scope).
- Feature code stays with its feature until a second feature consumes it. Call another feature through its exported capability, never its component internals or private workflow state; keep dependencies acyclic.
- Portable capabilities stay free of Next request/cookie/navigation APIs. Client imports never pull in database access or secrets.
- Remote `/mcp` requires a scoped bearer key and builds a fresh server/transport per request; caller identity never comes from process env. Local stdio is trusted only when `CHIBAKO_API_KEY` is unset.
- The stdio import graph stays free of `next/*` and Next-only adapters.
- Workflow policy lives in the owning hook/controller, including when extending `NoteClient` or `Sidebar`; components handle presentation. Notes saves go through the editor-session controller; preserve navigation and unload guards.
- Updates require an owner session and explicit reload confirmation. Docker access stays in the companion and deployment targets stay host-owned; release discovery and publishing never trigger installation.
- Use direct capability functions and SQLite transactions; add a repository interface only for a second persistence adapter.

## Data invariants

- SQLite runs in WAL. Vault precedence is `CHIBAKO_DATA_DIR`, then `DATA_DIR`, then `./data`.
- Notes keep stable IDs and `(folder, title)` collision checks on rename and move, title/path wikilink resolution, rename backlink rewrites, and `links` rebuilt on content writes. Notes, FTS, links, and metadata stay consistent across single-note, folder, and batch operations.
- `notes_fts.id` is the Note identity, never the FTS rowid. Keep FTS queries safely constructed with prefix matching.
- Embeddings are optional and best-effort, run outside Note writes, and keep content-hash freshness.
- Finance uses integer cents via the money helpers, idempotent mutations, version/conflict checks, audit records, and atomic multi-record operations. Never round silently or overwrite a concurrent edit.
- Finance Note links need finance authorization plus Notes read access and never mutate Notes. Creating a linked obligation while posting cash needs `finance:manage` and `finance:write`.
- Migrations stay compatible with existing vaults; bump `SCHEMA_VERSION` with any migration an older image cannot run and reject newer `user_version` values before migrating. Explain impact and recovery before any destructive migration. Remote calls stay outside SQLite transactions.
- Recovery preserves the maintenance fence and shared deployment lock and restores matching snapshots and images together. Update-status auth may read during maintenance but never bypasses the mutation fence.

## Security review

For changed auth, API/MCP, upload, Markdown, provider, or finance code:

- Authorize each operation and resource with existing policy. Preserve scoped keys, session expiry/revocation, password hashing, and login rate limits. Derive actor identity from the authenticated context.
- Validate IDs, amounts, dates, paths, payload sizes, and enums before side effects, with existing Zod schemas or focused guards (a cast is not validation). Parameterize SQL values; allowlist dynamic identifiers.
- Preserve cookie protections and origin/CSRF controls for browser mutations. Keep credentials and private content out of client bundles, logs, error payloads, and fixtures.
- Sanitize Markdown after raw HTML processing and validate link/image protocols. Check path containment, upload limits, and untrusted URLs.
- Denied and malformed requests cause no partial writes or disclosure. Test REST/MCP parity when shared security rules change.

## Verification and completion

Prefer existing focused tests; add a regression test for uncovered behavior.

| Change                                     | Verification                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| TypeScript code                            | `npm run typecheck` plus focused Node tests for the affected behavior                            |
| Ownership or import boundaries             | `node --import tsx --test tests/architecture-boundaries.test.ts`                                 |
| Data, auth, or finance mutations           | Isolated tests for success, rejection, atomicity, and replay/conflict where relevant             |
| MCP factory or its imports                 | Relevant protocol tests and `npm run test:mcp-stdio`                                             |
| User-visible behavior                      | `npm run test:e2e -- <spec>` (Finance specs: `npx playwright test -c playwright.finance.config.ts <spec>`); interactive checks for gaps |
| Framework, packaging, cross-boundary       | `npm run build` with an isolated `CHIBAKO_BUILD_DIR` and `CHIBAKO_DATA_DIR`                      |
| Installer, updater, container lifecycle    | Focused installer/updater tests and disposable `bash scripts/smoke-docker.sh` / `bash scripts/smoke-updates-docker.sh`; never an existing vault |
| Documentation only                         | Links, command accuracy, and the final diff                                                      |

- Before a code PR or merge: full `npm test`, `npm run typecheck`, `npm run lint`, plus the rows above. Fix lint warnings rather than disabling rules.
- Existing vaults are user data: confirm a check targets a disposable vault before it writes. Report persistent fixtures and exact blockers; never substitute production.
- Review the final diff for scope, architecture, security, data integrity, and ADR consistency. Report changes, check results, and remaining risks.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
