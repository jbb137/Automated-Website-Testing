# Project Status — SiteLens QA

**Last Updated:** 2026-12-31  
**Current Milestone:** Phase 3B.1.1 (Intelligent Scan Planning, Resource Management & Diagnostic Refinement) — **Complete (Awaiting Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A–2D:** Committed & pushed (`2688a59` → `ba2a438` on `origin/main`).
- **Phase 3A — Automated Accessibility Testing:** Committed & pushed (`c8a37ec` on `origin/main`).
- **Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis (Chromium):** Committed **locally** (`48c538d`, `SITELENS_SKIP_AUTO_PUSH='1'`).
- **Phase 3B.1.1 — Intelligent Scan Planning, Resource Management & Diagnostic Refinement (Uncommitted, Awaiting Review):**
  - **Root-cause fixes:** Fixed stale pre-responsive `syncProgressStats(true)` / `inspectionCoverage` / `terminationReason` finalization in `crawler.ts` (eliminating `"Configured Checks Completed"` while `Responsive: Partial` / `Overall: Inconclusive`), synced `requestsUsed` & `bytesTransferred` post-responsive, synced live initial `crawlLimits` in `run-service.ts`, and moved DNS/scope validation before `tryConsumeBudgetRequest()` in `browser-guard.ts`.
  - **Structured accounting (`ResourceAccounting`):** Separates `topLevelNavigationAttempts`, `routedRequestAttempts`, `browserAllowedRequests`, `browserBlockedBeforeSend`, `guardedFetchAttempts`, `observedHttpResponses`, `redirectHopsFollowed`, `proxyConnectionsAccepted/Blocked` (with explicit TLS tunnel visibility note), `budgetUnitsConsumed`, `bytesTransferred/Forwarded`, and `screenshotBytesStored`.
  - **Unified Scan Plan (`packages/shared/src/scan-plan.ts`, `packages/engine/src/crawl/scan-planner.ts`):** `Quick` (`400` req), `Balanced` (`1,200` req, recommended default), `Comprehensive` (`3,000` req, never silently samples), and `Custom` strategies; per-module coverage (`all_eligible`, `representative`, `explicit_urls`); deterministic planning reservations with automatic unused-allowance redistribution; pre-scan bounded workload estimator with warnings & one-click actions; finite server hard caps (`50` pages / `4,000` req / `200 MB` / `900s` / `75 MB` screenshots).
  - **Diagnostic refinement:** Correlates `horizontal_overflow` with matching primary `oversized_element` and inheriting descendant text blocks under `relatedObservations[]` (Fixture B mobile confirmed groups cleanly reduced `3 → 1`), and excludes provable same-destination composite card/stretched-link patterns from noisy `potential_overlap` reporting (`/heavy/` `verifyGroups=0`, while Fixture B real overlapping text cards remain detected).
  - **Heavy local fixture & benchmark:** Added `/heavy/` 8-page local fixture (`fixtures/demo-site/src/heavy.ts`, `~59` local subresources/render) and `npm run benchmark:resources` (`11/11` passed; 8-page Comprehensive completes all 3 modules & `24/24` combos in `1,419/3,000` units).
  - **Dashboard & API (`0.5.0-phase3b11`):** Strategy cards, expandable Advanced Planning & Budget Overrides, live Execution Stage stepper & budget meter, `ScanPlanPanel` (Plan vs. Actual coverage & Resource Accounting), `Correlated Supporting Observations` in `ResponsiveResultsView`, Run History strategy pills & request counts, and fixed 3 WCAG 2.2 AA self-audit findings (`target-size`, `color-contrast`, `scrollable-region-focusable`).
  - **Validation:** `99/99` Vitest tests (`14/14` files), `1/1` E2E, `14/14` Phase 2D benchmark, `19/19` Phase 3A `benchmark:a11y`, `21/21` Phase 3B.1 `benchmark:responsive`, `11/11` Phase 3B.1.1 `benchmark:resources`. All `data/runs/` files remain untouched. Zero new npm dependencies (`$0.00` spent).

## Known Limitations

- Exhaustive multi-module inspection is still bounded by finite budgets; very large or ultra-heavy public sites should use `Balanced` representative sampling or `Custom` scope.
- Fresh isolated `BrowserContext` per secondary viewport profile intentionally avoids cross-context HTTP caching (preserving viewport/initial-load authenticity at higher request counts).
- Proxy connection counts include encrypted HTTPS `CONNECT` tunnels — inner HTTPS HTTP requests are visible only at the browser routing layer.
- Chromium viewport/mobile emulation does **not** establish compatibility with physical iPhones, Android devices, Safari, Firefox, or real touchscreens (Phase 3B.2 adds Firefox/WebKit).
- Automated accessibility rules never certify full WCAG compliance; inherited Phase 2B–2D limits remain.

## Next Steps (Awaiting User Approval)

1. Review `phase_3b11_walkthrough.md` and restart `npm run dev` to verify `v0.5.0-phase3b11` manually.
2. Approve local commit / GitHub push for Phases 3B.1 (`48c538d`) and 3B.1.1 before planning Phase 3B.2 (Firefox & WebKit cross-browser testing).
