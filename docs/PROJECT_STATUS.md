# Project Status — SiteLens QA

**Last Updated:** 2026-12-29  
**Current Milestone:** Phase 2D (Engine Reliability, Diagnostic Accuracy, Validation & Optimization) — **Complete (Pending User Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A:** Committed & pushed (`2688a59` on `origin/main`).
- **Phase 2A.1:** Committed & pushed (`2c2c925` on `origin/main`).
- **Phase 2B:** Committed & pushed (`a48676e` on `origin/main`).
- **Phase 2C:** Committed & pushed (`362253f` on `origin/main`).
- **Phase 2D — Engine Reliability, Diagnostic Accuracy, Validation & Optimization (Uncommitted Working Tree — Awaiting Review):**
  - **Proxy & transport classification:** Separated `onTransportFailure` (`proxy_error` `scan_limitation`) from `onPolicyBlock` in `browser-guard.ts`/`context.ts`, emitted explicit `504`/`502` on pre-CONNECT proxy errors & tagged proxy-cap `429`s with `X-SiteLens-Proxy-Limit` in `guard-proxy.ts`, absorbed duplicate same-URL document failures & redirect-loop hop mismatches (`network-failures.ts` `about:blank` fallback).
  - **JS dependency causal accuracy:** Added `isPlausibleScriptResource()` (`rules.ts`) enforcing `resourceType === 'script'` (explicitly rejecting `.css`, images, fonts, beacons), removed blanket budget matching from `blockedScriptEvents`, and added cautious budget-condition wording when no specific blocked script is identified.
  - **Resource-budget exhaustion aggregation:** Added `BudgetExhaustionTracker` (`diagnostics/budget-summary.ts`) consolidating `request_limit`, `byte_limit`, `time_limit`, `screenshot_limit`, `url_inventory_limit`, `queue_size_limit`, and `link_check_limit` into **1** `resource_limit` finding group per category with exact `blockedAttempts`, `configuredMax`, `countedUsage`, `pagesPartial`, and `pagesUnattempted`.
  - **Soft-404 & diagnostic templates:** Eliminated bare `\b404\b` title false positives (fixes `"HEAD 404 Fallback OK"` with zero URL hardcoding) requiring ≥ 2 contextual signals; tailored `descriptions.ts` for HTTP `404`/`410` (no DNS/TLS/firewall boilerplate), `5xx`, DNS, TLS, redirect loops, timeouts, `proxy_error`, and `resource_limit`.
  - **Safe crawl optimizations:** Dirty-checked `buildFindingGroups()` in `crawler.ts`, throttled `onProgress` disk persistence (`500ms` unless page/link counts changed) in `run-service.ts`, and skipped unnecessary `observationWindowMs`/`afterRender` after immediate transport failures or budget exhaustion.
  - **Diagnostic validation benchmark:** Added `packages/engine/src/benchmark/` (`fixtures.ts`, `runner.ts`, `cli.ts`, `npm run benchmark`) covering Groups `A`–`G` + 3-run repeatability across 5 targets, plus `phase2d-reliability.test.ts` (8 tests). API bumped to `0.2.4-phase2d`. All **58 existing `data/runs/` files** left untouched.

## Known Limitations

- Confidence levels are qualitative evidence tiers, not calibrated probabilities.
- Benchmark metrics reflect deterministic controlled local HTTP fixtures only — not arbitrary real-world websites.
- Inherited Phase 2B/2C limits remain: sequential crawling only, query-string & hash-route exclusion, non-MITM HTTPS `CONNECT` method blind spot (enforced in Layer 2), subresource/iframe redirect Layer-1-only checks, and un-scrubbed screenshots.

## Next Steps (Awaiting User Approval)

1. Review `phase_2d_walkthrough.md` and restart `npm run dev` to verify Phase 2D (`v0.2.4-phase2d`) manually.
2. Approve a local Git checkpoint commit (or GitHub push) for Phase 2D before planning Phase 3.
