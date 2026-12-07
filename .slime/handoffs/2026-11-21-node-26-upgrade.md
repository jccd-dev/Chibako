# Handoff: move Chibako's runtime from Node 24 to Node 26

## Goal
Pin Chibako to Node 26 everywhere (Docker images, CI, local) in its own PR, separate from feature work. JC approved the direction on 2026-11-21 and will start it next session.

## Why
- Node 26 has been Active LTS since 2026-10-28, with end of life on 2029-04-30. Node 24 entered Maintenance on 2026-10-20 (security and critical fixes only), with end of life on 2028-04-30. Source: https://github.com/nodejs/release and https://nodejs.org/en/about/previous-releases.
- Local development already runs Node 26: the Flock dev tool's `node` shim (`~/Library/Application Support/Flock/bin/node`, which runs `flock exec node`) comes before nvm on PATH, and with no project pin it picks v26.13.1. Production and CI run Node 24, so local and production differ today.

## Evidence already in hand (2026-11-21, Node v26.13.1 locally)
- `npm run typecheck`, `npm run lint`, and `npm test` 689/689 passed on PR #34's head, running on Node 26.
- The dev server and the finance browser checks ran fine on Node 26.
- The Node 26 release notes drop Corepack. That doesn't matter here: Chibako uses plain npm.

## Places to change
- `Dockerfile` lines 2, 24, 36: `FROM node:24-bookworm-slim` → `node:26-bookworm-slim` (confirm the tag exists on Docker Hub first).
- `Dockerfile.updater` lines 4, 23: the same change.
- `.github/workflows/release.yml` lines 31, 44, 63 and `.github/workflows/plugin-release.yml` line 44: `node-version: 24` → `26`.
- Add `.nvmrc` containing `26` (or an `engines.node` entry in `package.json`) so nvm and Flock pick the same version. After adding it, check that `node -v` in the repo reports 26. It is unverified whether Flock reads `.nvmrc`.
- Leave alone: `scripts/build-memory-plugins.mjs:78` `target: "node20"` and the plugin INSTALL.md lines ("executed on Node 24; Node 20 compatibility"). Plugins run on the host's Node and are released by CI. Never edit `plugins/` or `plugin-versions.json` in a PR.

## Verification (AGENTS.md: packaging/container change)
1. `npm run typecheck`, `npm run lint`, and the full `npm test`. On JC's Mac, take Flock's bin off PATH for the updater tests: `PATH=$(echo "$PATH" | tr ':' '\n' | grep -v "Flock/bin" | paste -sd: -) npm test`. Flock's own `flock` command hides the Linux `flock` that `updater/lock.ts` needs. This only affects JC's Mac.
2. `npm run build` in a test build directory, plus `npm run test:mcp-stdio`.
3. Disposable Docker smoke tests: `bash scripts/smoke-docker.sh` and `bash scripts/smoke-updates-docker.sh`. These matter because `better-sqlite3` is a native module built inside the image. Never run them against an existing vault.
4. Finance Playwright: `npx playwright test -c playwright.finance.config.ts`. Earlier, `next dev` stopped on a Next upgrade prompt. That upgrade has since landed (Next 16.4.6, in PR #34), so it should start now.

## Also in this PR: surface Next's output in the password-route test
- On 2026-11-21 the `main` push run (`44866790786`, after #34 merged) failed one unit test: `tests/password-routes.test.ts:90`, "Next server exited with code 1", 281 ms after spawn, before any compile. The same code passed on the PR run and passed when JC re-ran the job, so it's flaky. It couldn't be reproduced locally, even with `NODE_ENV=test` and a fresh build dir.
- The cause is unknown because the test spawns `next dev` with `stdio: "ignore"` (line 83). A port clash is unlikely: the test uses `3200 + pid % 700`, and other tests use port 0, which Linux assigns above 32768.
- Fix (about 6 lines): spawn with `stdio: ["ignore", "pipe", "pipe"]`, keep the last ~4000 chars of stdout and stderr, and add them to the `waitForServer` exit error. Read both streams so a full pipe can't stall Next. This also covers Node 26 CI: if `next dev` breaks on the new runtime, the error will say why.

## Watch out
- If local Node changes (for example nvm 24 starts winning), run `npm rebuild better-sqlite3` once. It was last built for Node 26.
- Base the branch on `main` after PR #34 (`feat/card-plan-payments`) merges, because #34 carries the Next 16.4.6 security bump.

## State at handoff
- PR #34 is open and awaiting JC's merge: https://github.com/jccd-dev/Chibako/pull/34
- No Node 26 work has been started.
- Next action: after #34 merges, branch from `main` as `chore/node-26` and make the changes above.
