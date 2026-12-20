<div align="center">

<img src="docs/assets/chibako-banner.png" alt="Chibako: self-hosted Markdown vault" width="100%">

### Self-hosted Markdown vault and agent memory

Plain Markdown notes with `[[wikilinks]]`, automatic backlinks, graph navigation,
tasks, finance tracking, and scoped REST and MCP access for AI agents.

Open source (MIT) · self-hosted · one SQLite file (`data/brain.db`)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)](https://sqlite.org)
[![MCP](https://img.shields.io/badge/MCP-native-7C3AED)](https://modelcontextprotocol.io)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#contributing)

</div>

Chibako (from Japanese *chi* 知, knowledge, and *bako* 箱, box) stores your notes
and agent memory on your own server in one SQLite database (`data/brain.db`).
A 1 vCPU / 4 GB VPS is enough, and no separate database or vector service is required.

## Features

- Markdown notes with `[[wikilinks]]`, automatic backlinks, unlinked mentions,
  folders, bookmarks, 30-day Trash restore, and a force-directed graph view.
- Editor with raw Markdown, split preview, WYSIWYG mode, `⌘K` command palette,
  and typed YAML frontmatter properties.
- Task pages and folder collections with custom statuses, shared fields,
  calendar/table/board views, and saved filters.
- Personal finance tracking covering accounts, transactions, transfers, budgets,
  savings goals, debts, receivables, recurring schedules, and modeled interest.
- Scoped REST API and dual MCP transports (stateless Streamable HTTP at `/mcp`
  and local stdio) with token-budgeted `recall`, `ingest_note`, resources, and
  revision-checked writes.
- Optional hybrid semantic recall using any OpenAI-compatible `/v1/embeddings`
  endpoint (disabled by default; zero external calls when off).
- Opt-in automatic memory plugins for Claude Code, Codex, Gemini CLI,
  Antigravity, and Hermes.
- Single-admin authentication, light/dark themes, and PWA installation
  ([PWA guide](docs/PWA.md)).

## Quick start (local dev)

Requires Node.js 20+.

```bash
npm install
cp .env.example .env.local
# Set CHIBAKO_SETUP_TOKEN in .env.local to the output of: openssl rand -hex 32
npm run dev
```

Open `http://localhost:3000/setup`, enter your setup token, and set an admin
password (at least 15 characters). Remove `CHIBAKO_SETUP_TOKEN` from `.env.local`
after setup and restart the app.

Verification commands:

```bash
npm run lint
npm run typecheck
npm test
```

## Deploy to a VPS

The recommended setup uses the prebuilt `linux/amd64` Docker image with in-app
updates and rollback ([update and migration guide](docs/UPDATES.md)):

```bash
curl -fsSL https://github.com/jccd-dev/chibako/releases/latest/download/install.sh | bash
```

To build from source with Docker Compose instead:

```bash
git clone https://github.com/jccd-dev/Chibako.git /opt/chibako
cd /opt/chibako
cp .env.example .env
# Set CHIBAKO_SETUP_TOKEN in .env to: openssl rand -hex 32
docker compose up -d --build
```

The container binds to `127.0.0.1:3000` and stores the vault in `./data`.
Put nginx in front using [`nginx/nginx.conf`](nginx/nginx.conf) (which blocks
`/setup` until TLS is active), issue a certificate with Certbot, then remove the
temporary `/setup` 404 blocks and set `CHIBAKO_TRUST_PROXY=true` in `.env` once
all traffic passes through nginx. Finish onboarding at `https://your-domain.com/setup`,
then remove `CHIBAKO_SETUP_TOKEN` and recreate the container.

## Backups

Take a consistent snapshot of the live WAL database with `VACUUM INTO`:

```bash
backup_dir=/var/backups/chibako
sudo install -d -m 700 "$backup_dir"
sudo sqlite3 data/brain.db \
  "VACUUM INTO '$backup_dir/brain-$(date +%Y%m%d-%H%M%S).db'"
```

Copy snapshots off the server and keep multiple dated backups. The single file
contains notes, links, FTS index, properties, tasks, finance data, API keys, and
sessions.

## Connect an AI agent

Create a scoped API key in Settings > API keys. Remote MCP is served at
`https://your-domain.com/mcp` and exposes only the tools allowed by the key's
scopes (`notes:read`, `search:read`, `schema:read`, `notes:write`, `memory:write`,
`finance:read`, `finance:write`, `finance:manage`).

Example remote MCP config:

```toml
# ~/.codex/config.toml
[mcp_servers.chibako]
url = "https://your-domain.com/mcp"
bearer_token_env_var = "CHIBAKO_API_KEY"
```

Local hosts that can read the vault directory directly can also run
`dist/mcp/server.mjs` over stdio with `CHIBAKO_DATA_DIR`. Full REST endpoints
and MCP tool documentation are available inside the app at `/app/agent`.

### Automatic memory plugins

Opt-in plugins add lifecycle hooks, a private terminal setup wizard, and memory
skills (Node.js 20+ required; no repo checkout or npm install needed):

| Runtime | Install | Update |
| --- | --- | --- |
| Claude Code | `/plugin marketplace add jccd-dev/Chibako`, then `/plugin install chibako@chibako-plugins` | `claude plugin marketplace update chibako-plugins`, then `claude plugin update chibako@chibako-plugins` |
| Codex | `codex plugin marketplace add jccd-dev/Chibako`, then `codex plugin add chibako@chibako-plugins` (review hooks in `/hooks`) | `codex plugin marketplace upgrade`, then `codex plugin add chibako@chibako-plugins` |
| Gemini CLI | `gemini extensions install https://github.com/jccd-dev/Chibako --ref plugin-gemini` | `gemini extensions update chibako` |
| Antigravity | `git clone --branch plugin-antigravity --depth 1 https://github.com/jccd-dev/Chibako ~/.gemini/config/plugins/chibako` | `git -C ~/.gemini/config/plugins/chibako pull --ff-only` |
| Hermes | `hermes plugins install jccd-dev/Chibako/plugins/hermes` | Re-run `hermes plugins install jccd-dev/Chibako/plugins/hermes` |

After installing, run the `chibako-memory-setup` skill's terminal command to bind
your Chibako URL and API key locally without echoing credentials. Updates keep
your existing profile and key.

For standalone skills without hooks:

```bash
npx skills add jccd-dev/Chibako --skill chibako-memory
npx skills add jccd-dev/Chibako --skill chibako-memory-cleanup
```

## Documentation

- [How agent memory works](docs/AGENT-MEMORY.md): retrieval, checkpoints, non-derivable memory rules, and limits.
- [Automatic memory installation](integrations/agent-memory/INSTALL.md): per-runtime setup, controls, and recovery.
- [Updates and VPS migration](docs/UPDATES.md): prebuilt image installer, rollback, and moving from source builds.
- [PWA installation](docs/PWA.md): Android, iPhone/iPad, and desktop install steps.
- [Engineering contract](AGENTS.md), [glossary](GLOSSARY.md), and [ADRs](docs/adr): architecture and data invariants.
- [Maintaining and plugin releases](docs/MAINTAINING.md): automated plugin versioning and release workflow.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, verification, and pull
request workflow. Keep secrets, private vault data, and production host settings
out of commits, and leave generated `plugins/` files and `plugin-versions.json`
out of PRs.

## License

Licensed under the [MIT License](LICENSE).
