# SiteLens QA

**SiteLens QA** is a local-first, modular automated website and web application testing platform built with TypeScript, React, Express, and Playwright. It is designed to inspect websites deterministically, capture reproducible evidence (findings + screenshots), and evolve over time into a commercial QA service tool or standalone SaaS platform.

> **Current Stage:** Phase 2A.1 (Accuracy, Reliability & False-Positive Prevention)  
> **Two Distinct Modes:**
>
> - **Demonstration Mode:** Permanent controlled local fixtures (`/healthy` and `/faulty` on `127.0.0.1:4174`).
> - **Website Scan Mode:** Observational, single-page scanning of authorized public `http://` and `https://` websites protected by a per-run authenticated guard proxy (see [docs/NETWORK_SAFETY.md](./docs/NETWORK_SAFETY.md)). Full-site crawling and broken-link traversal are deferred to Phase 2B.

## Prerequisites

- **Node.js** Active LTS (`v26.x` tested; `v22+` minimum) and **npm** (`v10+`)
- **Git** (`2.x`)
- Windows 10/11, macOS, or Linux (documented commands use PowerShell-friendly syntax without bash-only operators)
- No Docker, database server, paid APIs, or global packages required

## Quick Start

1. Install dependencies (creates/respects `package-lock.json`):

   ```powershell
   npm install
   ```

2. Ensure Playwright's Chromium browser is available (free local download into `%LOCALAPPDATA%\ms-playwright` if not already cached):

   ```powershell
   npm run playwright:install
   ```

3. Start the entire local stack with **one command**:

   ```powershell
   npm run dev
   ```

   This compiles shared packages and launches:
   - **Dashboard UI (`apps/web`):** http://127.0.0.1:5173
   - **Backend API (`apps/api`):** http://127.0.0.1:3001 (proxied via `/api` in dev)
   - **Demo Fixture Server (`fixtures/demo-site`):** http://127.0.0.1:4174

4. Open http://127.0.0.1:5173, pick **Healthy Storefront Demo** or **Faulty Diagnostics Demo**, and click **Run Scan**.

## Common Commands

| Command                      | Description                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| `npm run dev`                | Build shared/engine packages, then start watchers, demo site, API, and dashboard       |
| `npm run build`              | Production build across all workspaces (`shared`, `engine`, `demo-site`, `api`, `web`) |
| `npm run typecheck`          | Run strict TypeScript type-checking across all workspaces                              |
| `npm run lint`               | Run ESLint across source and test files                                                |
| `npm run format`             | Format code with Prettier                                                              |
| `npm run format:check`       | Verify formatting without modifying files                                              |
| `npm run test`               | Run Vitest unit and integration tests (includes real Chromium engine & API tests)      |
| `npm run test:e2e`           | Run Playwright end-to-end test against the full running dashboard                      |
| `npm run check`              | Run `typecheck`, `lint`, `format:check`, `test`, and `build` in sequence               |
| `npm run playwright:install` | Install Playwright's Chromium binary locally                                           |
| `npm run hooks:install`      | Enable the local `.githooks/post-commit` auto-push backup hook                         |

## Project Structure

```text
packages/shared/       Zod validation schemas, TypeScript types, authorized demo target list
packages/engine/       Reusable Playwright + Chromium testing engine and check modules
fixtures/demo-site/    Isolated localhost server serving /healthy and /faulty demo pages
apps/api/              Express 5 local API server, concurrency lock, JSON/PNG storage
apps/web/              React + Vite + Tailwind CSS QA dashboard
tests/e2e/             End-to-end Playwright test of the dashboard workflow
docs/                  Architecture, roadmap, project status, and testing documentation
data/                  Runtime-only run JSON records & PNG screenshots (gitignored)
```

## Documentation

- [AGENTS.md](./AGENTS.md) — Development rules and instructions for AI coding agents
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Component boundaries, data flow, state model, severity rubric
- [docs/ROADMAP.md](./docs/ROADMAP.md) — Planned future development phases
- [docs/PROJECT_STATUS.md](./docs/PROJECT_STATUS.md) — Current progress, known limitations, and next steps
- [docs/NETWORK_SAFETY.md](./docs/NETWORK_SAFETY.md) — Phase 2A SSRF, guard proxy, redirect, and limit policy
- [docs/TESTING.md](./docs/TESTING.md) — Automated and manual verification strategy and fixture expectations

## Automatic Git Backup Hook

This repository includes `.githooks/post-commit`, which automatically pushes each committed checkpoint to `origin` for off-machine backup. If you are offline or authentication fails, the local commit still succeeds and prints a warning.

- Enable on a fresh clone: `npm run hooks:install`
- Skip auto-push for one commit (PowerShell): `$env:SITELENS_SKIP_AUTO_PUSH='1'; git commit -m "..."; Remove-Item Env:SITELENS_SKIP_AUTO_PUSH`
- Disable auto-push: `git config --unset core.hooksPath`

## Troubleshooting

- **Chromium missing error when running a scan:** Run `npm run playwright:install` and retry.
- **Port already in use (`3001`, `4174`, `5173`):** Stop the previous `npm run dev` terminal with `Ctrl+C` or check listening processes with `Get-NetTCPConnection -LocalPort 3001 -State Listen`.
- **Reset local run history:** Stop the server and remove the `data/` folder. It is recreated automatically on the next run.

## Safety & Responsible Use

- Only test websites you own or have explicit permission to inspect.
- Website Scan Mode requires explicit authorization confirmation, enforces an outbound guard proxy blocking loopback/private/link-local/reserved IPv4 & IPv6 targets, restricts methods to `GET`/`HEAD`/`OPTIONS`, and verifies TLS certificates strictly.
- No credentials, API keys, external deployments, or paid services are used in Phase 0–2A.
