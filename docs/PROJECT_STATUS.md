# Project Status — SiteLens QA

**Last Updated:** 2027-01-01  
**Current Milestone:** Phase 3C (Website Performance Analysis — `v0.7.0-phase3c`) — **Complete (Awaiting Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A–2D:** Committed & pushed (`2688a59` → `ba2a438` on `origin/main`).
- **Phase 3A — Automated Accessibility Testing:** Committed & pushed (`c8a37ec` on `origin/main`).
- **Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis (Chromium):** Committed **locally** (`48c538d`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.1.1 — Intelligent Scan Planning, Resource Management & Diagnostic Refinement:** Committed **locally** (`6265e2e`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.2 — Cross-Browser Compatibility Analysis (Desktop Engines):** Committed **locally** (`1e5e796`, `SITELENS_SKIP_AUTO_PUSH='1'`) as pre-3B.2.1 baseline.
  - Genuine Playwright-managed **Chromium (`161.0.8219.4`)**, **Firefox (`162.0.1`)**, and **WebKit (`27.2`)** at `1280×720 @1x` (`en-US`, `America/New_York`, `light`) reusing primary Chromium baseline results and screenshots inside the shared `guard-proxy` and `CrawlBudget`.
  - Live availability detection (`GET /api/browsers`), Firefox 162 `dom.serviceWorkers.enabled` pref fix, `X-SiteLens-Proxy-Auth` `407` challenge filtering, WebKit post-404 abort deduplication, Fixtures A–F, active **Cross-Browser** sidebar module, and Phase 3B.1.1 follow-ups.
- **Phase 3B.2.1 — Cross-Browser Diagnostic Accuracy & Targeted Refinement (`v0.6.1-phase3b21`):** Committed & pushed (`a74e59d` on `origin/main`).
- **Phase 3C — Website Performance Analysis (`v0.7.0-phase3c`, Uncommitted, Awaiting Review):**
  - **Dual-mode performance architecture (`packages/shared/src/performance.ts`, `packages/engine/src/performance/`):**
    - **Mode A (Lightweight, `lightweight.ts`):** Zero-extra-HTTP-request `PerformanceObserver` + `NavigationTiming` + `ResourceTiming` instrumentation reusing the primary Chromium navigation (exact session-window CLS, `longtask`, `TTFB`/`FCP`/`LCP`/`DCL`/`Load`, `INP = null`, never inventing a Lighthouse score).
    - **Mode B (Detailed Lab Audit, `cdp-guard.ts`, `lighthouse-runner.ts`):** Locally pinned **`lighthouse@13.9.1`** (`Apache-2.0`, exact pin in `packages/engine/package.json`, `onlyCategories: ['performance']`, zero CDN/CrUX/PSI) over a `127.0.0.1`-only CDP port protected at **both** Layer 1 (`guard-proxy.ts` HTTP `upgrade` / `sec-websocket-key` `403` `WEBSOCKET_BLOCKED` hardening) and Layer 2 (`cdp-guard.ts` `Target.setAutoAttach`, `Fetch.enable` `handleAuthRequests: true` with `Request`/`Response` stages, `Browser.setDownloadBehavior('deny')`, popup closure, `Page.addScriptToEvaluateOnNewDocument` WebSocket stub + `Network.setBlockedURLs`, `429` stop, shared `CrawlBudget`, and `5 MB` filmstrip evidence cap).
  - **Unified `'opportunity'` outcome & grouping (`checks.ts`, `aggregate.ts`):** Extends `ModuleOutcomeStatusSchema` with `'opportunity'` so optimization opportunities never flip passing core scans to `issues_found`. Maps LH 13 consolidated `*-insight` audit IDs + diagnostics into `perf_<16hex>` cross-page groups using **max (never summed)** estimated savings. Supports optional repeats (median + min/max range) and returns `score: null` (never `0`) on budget exhaustion, rate limit, cancellation, or error.
  - **Controlled Fixtures A–F & H, API (`0.7.0-phase3c`), & Dashboard (`apps/web`):** Added `/perf/*` fixtures (`24` `DEMO_TARGETS` total), `GET /api/performance/status`, `GET /api/runs/:runId/performance`, atomic `performance.json` persistence, active **Performance** sidebar module (`PerformancePage.tsx`, `PerformanceResultsView.tsx` with 6 tabs), `Include Performance Analysis` default-off launcher panel + workload estimator line, and fixed 2 `axe-core` `scrollable-region-focusable` violations (filmstrip & LCP `<pre>`), lightweight pill wording, raw backticks in Methodology, and stale launcher exclusion wording.
  - **Validation:** `112/112` Vitest tests (`16/16` files), `1/1` E2E, `14/14` Phase 2D benchmark, `19/19` Phase 3A `benchmark:a11y`, `21/21` Phase 3B.1 `benchmark:responsive`, `11/11` Phase 3B.1.1 `benchmark:resources`, `22/22` Phase 3B.2/3B.2.1 `benchmark:cross-browser`, `28/28` Phase 3C `benchmark:performance`. Historical `data/runs/` (`99` JSON files) untouched. Approved new dependency: `lighthouse@13.9.1` (`Apache-2.0`; total expenditure remains **`$0.00`**).

## Known Limitations

- Desktop-only (`1280×720 @1x`) cross-browser checks in Phase 3B.2 — does **not** establish compatibility with physical iPhones/iPads, Android devices, installed Safari, or all branded Chrome/Edge/Firefox releases.
- Transfer bytes are tracked at the shared `guard-proxy` tunnel layer; per-engine byte attribution is honestly reported as `"Shared proxy"` rather than estimated.
- Primary Chromium reuses core crawl inspections; its per-engine allowed/HTTP response counts are reported as `"Shared"` inside the global `ResourceAccounting` panel.
- Exhaustive multi-module inspection remains bounded by finite budgets (`50` pages / `4,000` req / `200 MB` / `900s` / `75 MB` shots); automated accessibility rules never certify full WCAG compliance.
- Performance metrics are **controlled Chromium/Lighthouse 13 laboratory observations only** — never real-user Core Web Vitals, CrUX field data, or physical-phone performance. `INP` remains `null`, lightweight mode never invents a Lighthouse score, and encrypted `wss://` frames cannot be inspected by Layer 1 non-MITM `CONNECT` tunnels (blocked at Layer 2 via CDP script stub + `Network.setBlockedURLs`).

## Next Steps (Awaiting User Approval)

1. Review `phase_3c_walkthrough.md` and restart `npm run dev` to verify `v0.7.0-phase3c` manually (including optional authorized external performance scan).
2. Approve local commit / GitHub push for Phase 3C (`v0.7.0-phase3c`) before planning Phase 3D (SQLite persistence, saved projects, or client reporting).
