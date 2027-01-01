# SiteLens QA

**SiteLens QA** is a local-first, modular automated website and web application testing platform built with TypeScript, React, Express, and Playwright. It is designed to inspect websites deterministically, capture reproducible evidence (findings + screenshots), and evolve over time into a commercial QA service tool or standalone SaaS platform.

> **Current Stage:** Phase 3C (Website Performance Analysis — `v0.7.0-phase3c`)  
> **Three Scan Modes + Accessibility, Responsive, Cross-Browser & Performance Modules:**
>
> - **Demonstration Mode (`Demo Fixtures`):** Permanent controlled single-page fixtures (`/healthy`, `/faulty`, Accessibility Fixtures A/B/D/E + `/a11y/iframes`, Responsive Fixtures A/B/C/D/F, Cross-Browser Fixtures A–E, and Performance Fixtures A–F & H on `127.0.0.1:4174`).
> - **Single-Page Website Scan (`Website URL`):** Observational, single-page scanning of authorized public `http://` and `https://` websites protected by a per-run authenticated guard proxy (see [docs/NETWORK_SAFETY.md](./docs/NETWORK_SAFETY.md)).
> - **Website-Wide Scan (`Site Crawl`):** Bounded sequential breadth-first multi-page crawling with `HEAD → GET` broken-link detection, shared crawl-wide budgets, live progress, cancellation, and startup crash recovery (plus isolated local `/multipage/*`, `/a11y/multipage/` Fixture C, `/responsive/multipage/` Fixture E, `/heavy/`, and `/xb/multipage/` Fixture F).
> - **Automated Accessibility (`Accessibility`, opt-in):** Locally bundled `axe-core@4.14.1` (`MPL-2.0`, zero CDN, zero popups) checking WCAG 2.0/2.1/2.2 A/AA automated rules + optional best practices, empty/loading/sandboxed iframe guards with distinct frame identity evidence, non-invasive element crop screenshots, cross-page rule grouping, and a manual review checklist. Automated checks never certify full WCAG compliance.
> - **Responsive & Multi-Viewport Analysis (`Responsive`, opt-in):** Deterministic Chromium-only layout geometry checks across selectable emulated viewports (`desktop` `1280×720`, `tablet` `768×1024`, `mobile` `390×844`, optional `small_mobile` `320×568`, or custom viewport, max `4`/scan), baseline-first crawl scheduling, unified multi-module outcomes, side-by-side screenshots with toggleable read-only SVG overlays, and a page-profile coverage matrix. Never claims physical-device, iPhone, Android, Safari, or real touchscreen compatibility.
> - **Cross-Browser Compatibility Analysis (`Cross-Browser`, opt-in):** Genuine Playwright-managed desktop **Chromium**, **Firefox**, and **WebKit** (`1280×720 @1x`, `en-US`, `America/New_York`, `light`) sharing the existing guard proxy, `CrawlBudget`, and Chromium baseline reuse, with live availability detection (`GET /api/browsers`, never auto-downloading), side-by-side screenshot comparison, Page × Browser Matrix, and honest engine metrics. Never spoofs user agents or claims physical-device, installed Safari, or all branded release compatibility.
> - **Website Performance Analysis (`Performance`, opt-in):** Dual-mode **Mode A (Lightweight)** zero-extra-HTTP-request `PerformanceObserver` / `NavigationTiming` / `ResourceTiming` metrics (exact session-window CLS, `longtask`, `TTFB`/`FCP`/`LCP`/`DCL`/`Load`, `INP = null`, never inventing a Lighthouse score) and **Mode B (Detailed Lab Audit)** powered by locally pinned **`lighthouse@13.9.1`** (`Apache-2.0`, `onlyCategories: ['performance']`) guarded by `guard-proxy.ts` + `cdp-guard.ts` with desktop/mobile emulation presets, optional repeats median/range, LH 13 `*-insight` diagnostics, network waterfall, resource breakdown, and bounded filmstrip evidence (`5 MB` cap). Controlled laboratory measurements only — never claims real-user CrUX field data or physical-phone performance.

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

4. Open http://127.0.0.1:5173, pick **Healthy Storefront Demo**, **Faulty Diagnostics Demo**, or switch to **Site Crawl** to inspect the controlled multi-page fixture or an authorized public site.

## Common Commands

| Command                           | Description                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Build shared/engine packages, then start watchers, demo site, API, and dashboard                          |
| `npm run build`                   | Production build across all workspaces (`shared`, `engine`, `demo-site`, `api`, `web`)                    |
| `npm run typecheck`               | Run strict TypeScript type-checking across all workspaces                                                 |
| `npm run lint`                    | Run ESLint across source and test files                                                                   |
| `npm run format`                  | Format code with Prettier                                                                                 |
| `npm run format:check`            | Verify formatting without modifying files                                                                 |
| `npm run test`                    | Run Vitest unit and integration tests (includes real Chromium engine & API tests)                         |
| `npm run test:e2e`                | Run Playwright end-to-end test against the full running dashboard                                         |
| `npm run benchmark`               | Run 7-group controlled diagnostic validation benchmark and 3-run repeatability checks                     |
| `npm run benchmark:a11y`          | Run 19-case controlled accessibility benchmark and disabled-vs-enabled overhead checks                    |
| `npm run benchmark:responsive`    | Run 21-case controlled responsive benchmark, 4-way overhead, and 1-vs-3 viewport checks                   |
| `npm run benchmark:resources`     | Run 11-case scan-planning, accounting, heavy 8-page fixture, and strategy comparison suite                |
| `npm run benchmark:cross-browser` | Run 22-case cross-browser availability, safety, fixture A–F, accuracy, heavy workload, & resilience suite |
| `npm run benchmark:performance`   | Run 28-case performance benchmark (Mode A, guarded LH 13, safety, budget, resilience) & workload matrix   |
| `npm run check`                   | Run `typecheck`, `lint`, `format:check`, `test`, and `build` in sequence                                  |
| `npm run playwright:install`      | Install Playwright's Chromium binary locally                                                              |
| `npm run hooks:install`           | Enable the local `.githooks/post-commit` auto-push backup hook                                            |

## Project Structure

```text
packages/shared/       Zod schemas, crawl presets/limits, URL policy, authorized fixture targets
packages/engine/       Playwright + Chromium engine, check modules, security guard, BFS crawler & link checker
fixtures/demo-site/    Isolated localhost server serving /healthy, /faulty, and /multipage/*
apps/api/              Express 5 API server, single-run lock, cancel/recovery, JSON/PNG storage
apps/web/              React + Vite + Tailwind CSS QA dashboard (3 scan modes + crawl views)
tests/e2e/             End-to-end Playwright test of the dashboard workflow (isolated ports)
data/                  Runtime-only run JSONs, crawl-pages, and PNG screenshots (gitignored)
```

## Documentation

- [AGENTS.md](./AGENTS.md) — Development rules and instructions for AI coding agents
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — Component boundaries, data flow, state model, crawler & storage layout
- [docs/ROADMAP.md](./docs/ROADMAP.md) — Planned future development phases
- [docs/PROJECT_STATUS.md](./docs/PROJECT_STATUS.md) — Current progress, known limitations, and next steps
- [docs/NETWORK_SAFETY.md](./docs/NETWORK_SAFETY.md) — SSRF, guard proxy, redirect handoff, crawl scope & limit policy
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
- Website URL and Site Crawl modes require explicit authorization confirmation, enforce an outbound guard proxy blocking loopback/private/link-local/reserved IPv4 & IPv6 targets, restrict methods to `GET`/`HEAD`/`OPTIONS`, and verify TLS certificates strictly.
- No credentials, API keys, external deployments, or paid services are used in Phase 0–3C (`$0.00` spent; `axe-core@4.14.1` is `MPL-2.0` and `lighthouse@13.9.1` is `Apache-2.0`, both pinned locally with zero CDN/cloud API usage).
