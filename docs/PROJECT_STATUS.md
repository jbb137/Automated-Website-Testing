# Project Status — SiteLens QA

**Last Updated:** 2027-01-01  
**Current Milestone:** Phase 3B.2.1 (Cross-Browser Diagnostic Accuracy & Targeted Refinement — `v0.6.1-phase3b21`) — **Complete (Awaiting Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A–2D:** Committed & pushed (`2688a59` → `ba2a438` on `origin/main`).
- **Phase 3A — Automated Accessibility Testing:** Committed & pushed (`c8a37ec` on `origin/main`).
- **Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis (Chromium):** Committed **locally** (`48c538d`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.1.1 — Intelligent Scan Planning, Resource Management & Diagnostic Refinement:** Committed **locally** (`6265e2e`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.2 — Cross-Browser Compatibility Analysis (Desktop Engines):** Committed **locally** (`1e5e796`, `SITELENS_SKIP_AUTO_PUSH='1'`) as pre-3B.2.1 baseline.
  - Genuine Playwright-managed **Chromium (`161.0.8219.4`)**, **Firefox (`162.0.1`)**, and **WebKit (`27.2`)** at `1280×720 @1x` (`en-US`, `America/New_York`, `light`) reusing primary Chromium baseline results and screenshots inside the shared `guard-proxy` and `CrawlBudget`.
  - Live availability detection (`GET /api/browsers`), Firefox 162 `dom.serviceWorkers.enabled` pref fix, `X-SiteLens-Proxy-Auth` `407` challenge filtering, WebKit post-404 abort deduplication, Fixtures A–F, active **Cross-Browser** sidebar module, and Phase 3B.1.1 follow-ups.
- **Phase 3B.2.1 — Cross-Browser Diagnostic Accuracy & Targeted Refinement (`v0.6.1-phase3b21`, Uncommitted, Awaiting Review):**
  - **Engine-independent request outcome attribution (`context.ts`, `browser-guard.ts`, `network-failures.ts`, `runner.ts`, `cross-browser/runner.ts`):** Attaches a `WeakMap<object>` (plus 5s fallback) linking `browser-guard.ts` `onBlockedRequest()` directly to `network-failures.ts` `requestfailed` events. Records structured `requestRecords` (`completed`, `http_error`, `blocked_method_policy`, `blocked_security_policy`, `blocked_budget`, `aborted_cancelled`, `aborted_timeout`, `aborted_teardown`, `transport_failed_ambiguous`, `not_observed`, `unknown`) along with `originalError` and `policyReasonCode`, plus teardown-phase tracking (`cancelled`/`timeout`).
  - **Outcome-based cross-browser comparison (`cross-browser/checks.ts`, `aggregate.ts`):** Normalizes Chromium `net::ERR_FAILED`, Firefox `NS_ERROR_FAILURE`, WebKit `Blocked by Web Inspector`, etc. via attributed outcomes rather than blanket error-string suppression or vendor blacklists. Policy-blocked `POST`/security/budget/teardown outcomes collapse into a single `scan_limitation` (`scopeKind: 'policy_or_scanner_limitation'`, `severity: 'info'`). Ambiguous allowed transport failures downgrade conservatively to `potential_issue` (`Needs Verification`). Absent engine requests record `not_observed` (never assumed HTTP `200`). Shared multi-engine defects (`shared_across_engines`, `isDuplicateOfCore`) are separated from `browser_specific` compatibility findings in `summary.browserSpecificIssueGroups` and `summary.sharedIssueGroups`.
  - **Accessibility partial-coverage wording clarification (`accessibility/aggregate.ts`, `scan-planner.ts`, `crawler.ts`):** Clarifies runs where all selected pages completed `axe-core` but cross-origin/inaccessible iframes were skipped (e.g., `"7/7 pages analyzed (2 cross-origin/inaccessible frame(s) skipped)"` instead of `"Partial (7/7 selected completed; 0 unattempted)"`).
  - **Dashboard & regression fixtures (`CrossBrowserResultsView.tsx`, `fixtures/demo-site/src/cross-browser.ts`):** Added `Scan Limitations` filter option, `Shared Defect` / `Browser-Specific` badges, `Classification reason` box, and `Per-Engine Request Outcome Attribution` table (`Not observed (not assumed 200)`). Added `/xb/policy-blocked`, `/xb/ambiguous-transport`, and `/xb/conditional-asset` controlled fixtures plus a resource-limited `/heavy/` (`maxRequests: 650`) cross-browser regression.
  - **Validation:** `108/108` Vitest tests (`15/15` files), `1/1` E2E, `14/14` Phase 2D benchmark, `19/19` Phase 3A `benchmark:a11y`, `21/21` Phase 3B.1 `benchmark:responsive`, `11/11` Phase 3B.1.1 `benchmark:resources`, `22/22` Phase 3B.2/3B.2.1 `benchmark:cross-browser`. Historical `data/runs/` (`96` JSON files) untouched. Zero new npm dependencies (`$0.00` spent).

## Known Limitations

- Desktop-only (`1280×720 @1x`) cross-browser checks in Phase 3B.2 — does **not** establish compatibility with physical iPhones/iPads, Android devices, installed Safari, or all branded Chrome/Edge/Firefox releases.
- Transfer bytes are tracked at the shared `guard-proxy` tunnel layer; per-engine byte attribution is honestly reported as `"Shared proxy"` rather than estimated.
- Primary Chromium reuses core crawl inspections; its per-engine allowed/HTTP response counts are reported as `"Shared"` inside the global `ResourceAccounting` panel.
- Exhaustive multi-module inspection remains bounded by finite budgets (`50` pages / `4,000` req / `200 MB` / `900s` / `75 MB` shots); automated accessibility rules never certify full WCAG compliance.

## Next Steps (Awaiting User Approval)

1. Review `phase_3b21_walkthrough.md` and restart `npm run dev` to verify `v0.6.1-phase3b21` manually (including an optional authorized PC Land rerun to confirm live `requestRecords` attribution).
2. Approve local commit / GitHub push for Phases 3B.1 (`48c538d`), 3B.1.1 (`6265e2e`), 3B.2 (`1e5e796`), and 3B.2.1 before planning Phase 3C (SQLite persistence, saved projects, or performance audits).
