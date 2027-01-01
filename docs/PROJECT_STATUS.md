# Project Status — SiteLens QA

**Last Updated:** 2026-12-31  
**Current Milestone:** Phase 3B.2 (Cross-Browser Compatibility Analysis — Desktop Engines) — **Complete (Awaiting Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A–2D:** Committed & pushed (`2688a59` → `ba2a438` on `origin/main`).
- **Phase 3A — Automated Accessibility Testing:** Committed & pushed (`c8a37ec` on `origin/main`).
- **Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis (Chromium):** Committed **locally** (`48c538d`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.1.1 — Intelligent Scan Planning, Resource Management & Diagnostic Refinement:** Committed **locally** (`6265e2e`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.2 — Cross-Browser Compatibility Analysis (Uncommitted, Awaiting Review):**
  - **Genuine multi-engine desktop testing (`packages/shared/src/cross-browser.ts`, `packages/engine/src/cross-browser/`):** Runs real Playwright-managed **Chromium (`161.0.8219.4`)**, **Firefox (`162.0.1`)**, and **WebKit (`27.2`)** at `1280×720 @1x` (`en-US`, `America/New_York`, `light`). Reuses primary Chromium baseline results and screenshots with zero extra navigations; launches each secondary engine `Browser` once per run with fresh isolated `BrowserContext` per page inside the shared `guard-proxy`, `CrawlBudget`, and screenshot storage cap.
  - **Browser availability (`GET /api/browsers`):** Detects local installed/launchable binaries (`available` / `not_installed` / `launch_failed` / `unsupported_host`, 60s cache, never auto-downloads during scans, never substitutes Chromium). Unavailable engines produce `partial`/`unavailable` cells (`outcome: 'none'`), never website defects.
  - **Cross-engine safety & diagnostic bug fixes uncovered by testing:**
    - Removed `'dom.serviceWorkers.enabled': false` from `buildHardenedFirefoxUserPrefs()` (empirically proved it disabled `context.route()`/`page.route()` in Playwright Firefox 162; service workers stay blocked via `newContext({ serviceWorkers: 'block' })`).
    - Stamped unforgeable per-run `X-SiteLens-Proxy-Auth` token on `guard-proxy.ts` `407` challenges so Firefox's initial Basic-auth handshake is never reported as a website defect.
    - Deduplicated WebKit's secondary `"Load request cancelled"` abort when an HTTP `>= 400` response was already recorded for the exact same URL.
  - **Phase 3B.1.1 follow-ups fixed:** Replaced `Math.floor(completedCombinations / profiles.length)` in `crawler.ts` with true per-page `fullyAnalyzedPages`/`partiallyAnalyzedPages`/`unattemptedPages` from `responsive/aggregate.ts`, and replaced hardcoded `"25 MB cap"` in `ScanLauncher.tsx` with dynamic `effectiveMaxScreenshotBytes`.
  - **Controlled Fixtures A–F & benchmark:** Added `/xb/healthy`, `/xb/js-fault` (Firefox-only TypeError), `/xb/resource-fault` (WebKit-only HTTP 404 CSS), `/xb/legit-diff` (native controls), `/xb/mixed` (4-module combined), `/xb/multipage/` (5-page crawl with shared Firefox JS fault + WebKit 404 CSS), and `npm run benchmark:cross-browser` (`17/17` passed).
  - **API (`0.6.0-phase3b2`) & Dashboard:** Added `GET /api/browsers`, `GET /api/runs/:runId/cross-browser`, `cross-browser.json` atomic persistence, active **Cross-Browser** sidebar route (`CrossBrowserPage.tsx`), `CrossBrowserResultsView.tsx` (Findings, Side-by-Side Comparison + lightbox, Page × Browser Matrix, Engine Availability & Metrics), opt-in launcher toggle (default off) + workload estimator XB rows, `XB` / `No XB` Run History badges, and fixed `1` `axe-core` `label-content-name-mismatch` violation (`0` violations across `8` audited views, `0` console errors).
  - **Validation:** `106/106` Vitest tests (`15/15` files), `1/1` E2E, `14/14` Phase 2D benchmark, `19/19` Phase 3A `benchmark:a11y`, `21/21` Phase 3B.1 `benchmark:responsive`, `11/11` Phase 3B.1.1 `benchmark:resources`, `17/17` Phase 3B.2 `benchmark:cross-browser`. `data/runs/` (`88` JSON files) untouched. Zero new npm dependencies (`$0.00` spent).

## Known Limitations

- Desktop-only (`1280×720 @1x`) cross-browser checks in Phase 3B.2 — does **not** establish compatibility with physical iPhones/iPads, Android devices, installed Safari, or all branded Chrome/Edge/Firefox releases.
- Transfer bytes are tracked at the shared `guard-proxy` tunnel layer; per-engine byte attribution is honestly reported as `"Shared proxy"` rather than estimated.
- Primary Chromium reuses core crawl inspections; its per-engine allowed/HTTP response counts are reported as `"Shared"` inside the global `ResourceAccounting` panel.
- Exhaustive multi-module inspection remains bounded by finite budgets (`50` pages / `4,000` req / `200 MB` / `900s` / `75 MB` shots); automated accessibility rules never certify full WCAG compliance.

## Next Steps (Awaiting User Approval)

1. Review `phase_3b2_walkthrough.md` and restart `npm run dev` to verify `v0.6.0-phase3b2` manually.
2. Approve local commit / GitHub push for Phases 3B.1 (`48c538d`), 3B.1.1 (`6265e2e`), and 3B.2 before planning the next phase (SQLite persistence, saved projects, or performance audits).
