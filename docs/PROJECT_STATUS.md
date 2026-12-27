# Project Status — SiteLens QA

**Last Updated:** 2026-12-27  
**Current Milestone:** Phase 0 (Foundation) & Phase 1 (Initial Functional Application) — **Complete (Pending User Review)**

## Completed Work

- **Environment & Repo Foundation (Phase 0):**
  - Verified Windows 10 Pro environment (`Node.js v26.15.1` Active LTS, `npm 11.21.3`, `Git 2.56.1`, cached Playwright Chromium `1260`).
  - Initialized npm workspaces monorepo (`packages/shared`, `packages/engine`, `fixtures/demo-site`, `apps/api`, `apps/web`, `tests/e2e`) with single `package-lock.json` (`0` npm audit vulnerabilities).
  - Configured TypeScript `6.0.3` strict project references, ESLint `10.17.0` + `typescript-eslint` `8.77.0`, Prettier `3.10.3`, Vitest `5.1.2`, and Playwright Test `1.66.1`.
  - Initialized local Git repository (`main`, local `user.name`: `jbb137`, no remote configured or pushed) with `.gitignore` excluding `node_modules/`, `dist/`, `data/`, `test-results/`, and secrets.
  - Authored documentation baseline (`README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/PROJECT_STATUS.md`, `docs/TESTING.md`).

- **Controlled Demo Fixtures (`fixtures/demo-site`):**
  - Standalone `node:http` server on `127.0.0.1:4174` (supports `port: 0` in tests), `/health` endpoint, explicit `favicon.svg` + `204` on `/favicon.ico`.
  - `/healthy` (_Northwind Books — Healthy Demo_): Clean baseline (`0` expected findings).
  - `/faulty` (_Harborline Apparel — Faulty Demo_): Deterministic console error, uncaught `TypeError`, and missing `/assets/missing-hero-banner.png` returning HTTP `404`.

- **Reusable Playwright Engine (`packages/engine`):**
  - Launches isolated Chromium context (`1280×720`) per run with `try / finally` cleanup and explicit timeouts.
  - Registers `console`, `pageerror`, `response`, and `requestfailed` listeners **before** `page.goto()`.
  - Distinguishes `executionStatus` (`queued` | `running` | `completed` | `engine_error`) from `siteOutcome` (`null` | `passed` | `issues_found` | `inconclusive`).
  - Distinguishes HTTP error responses (`http_error`) from transport failures (`network_failure`).
  - Deduplicates Chromium's synthetic `"Failed to load resource"` console error when a matching network/HTTP error is already recorded for that URL.
  - Captures real PNG viewport screenshots and marks runs `inconclusive` (never `passed`) if navigation or screenshot evidence fails.

- **Local Express 5 API (`apps/api`):**
  - Bound strictly to `127.0.0.1:3001`; restricts CORS to localhost dev origins.
  - Endpoints: `GET /api/health` (live demo-site reachability probe), `GET /api/targets`, `POST /api/runs`, `GET /api/runs`, `GET /api/runs/:runId`, `GET /api/runs/:runId/artifacts/:artifactId`.
  - Enforces Zod allowlist (`healthy-demo` | `faulty-demo`), single-run concurrency lock (`409 Conflict`), structured error responses without stack traces, strict UUID checks + `path.resolve` containment, and atomic JSON/PNG writes with Windows NTFS transient `rename` retry (`EPERM`/`EBUSY`/`EACCES`).

- **Dashboard UI (`apps/web`):**
  - Light neutral developer-tool theme (`React 19`, `Vite 8`, `Tailwind CSS v4`, `lucide-react`).
  - Sticky sidebar with live `Local Environment` health widget, `New Scan` and `Run History` active views, and explicitly disabled **Planned** modules.
  - Scan launcher, live polling (`750ms`), distinct `Passed` / `Issues Found` / `Inconclusive` / `Engine Error` status banners, single-run overview metrics, category-filterable expandable findings with plain-text JSON evidence, and real PNG screenshot viewer with zoom lightbox modal (`Escape` to close).

## Verified Checks (2026-12-27)

- `npm run check` — **Passed** (`typecheck`, `lint` 0 errors/0 warnings, `format:check`, `vitest run` 4/4 files · 18/18 tests, production `build`).
- `npm run test:e2e` — **Passed** (1/1 Playwright full-stack dashboard workflow test, 0 console/page errors).
- Live browser QA via Antigravity browser subagent + multi-state desktop screenshots inspected (`ui-healthy-passed.png`, `ui-faulty-issues.png`, `ui-screenshot-modal.png`, `ui-run-history.png`).

## Issues Found & Fixed During Phase 1

1. **TypeScript `URL` global in `packages/shared`:** Replaced `new URL()` with a pure string normalizer so `@sitelens/shared` stays free of Node/DOM lib dependencies.
2. **ESLint 10 `no-useless-assignment`:** Removed redundant initial `= null` assignments in `api.ts` and `page-load.ts`.
3. **Windows NTFS transient `EPERM` on atomic JSON rename:** Caught by real API integration test during concurrent polling; added bounded retry for `EPERM`/`EBUSY`/`EACCES` in `JsonRunRepository` and a `finished` guard on background step updates.
4. **Live browser UI polish:** Made sidebar sticky so `Local Environment` stays visible on tall pages, added `whitespace-nowrap` to Run History outcome pills and timestamps, synced the target radio card when inspecting a historical run, and hid the empty-state evidence hint when `findings.length === 0`.

## Known Limitations (Intentional for Phase 1)

- Only the two controlled local demo fixtures (`healthy-demo` and `faulty-demo` on `127.0.0.1:4174`) can be inspected.
- Single active scan at a time (in-memory lock; returns `409 Conflict` if busy).
- Local JSON/PNG persistence under `data/` (no SQLite/database migration yet).
- No AI analysis, user accounts, crawling, cross-browser matrix, accessibility audits, performance vitals, visual diffs, scheduling, or exportable reports yet (planned in `docs/ROADMAP.md`).
- Note: `npm install` printed a non-blocking npm 11 notice for `esbuild@0.28.2`'s optional postinstall script; Vite, Vitest, and `tsx` run cleanly using esbuild's prebuilt Windows binary.

## Next Steps (Awaiting User Approval — Do Not Auto-Start)

1. User completes manual checks listed in the Phase 0/1 walkthrough.
2. Review and plan Phase 2: Safe general URL targeting (SSRF/private-IP/redirect protection, explicit authorization checkbox, request limits) and same-origin broken-link detection.
