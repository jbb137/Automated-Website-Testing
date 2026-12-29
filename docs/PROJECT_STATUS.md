# Project Status — SiteLens QA

**Last Updated:** 2026-12-29  
**Current Milestone:** Phase 2A.1 (Accuracy, Reliability & False-Positive Prevention) — **Complete (Pending User Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed (`d1215b1` → `84ec282` on `main`, synced with `origin/main`).
- **Phase 2A Checkpoint:** Local-only checkpoint commit **`2688a59`** on `main` (not pushed to GitHub; `SITELENS_SKIP_AUTO_PUSH=1`).
- **Phase 2A.1 — Accuracy, Reliability & False-Positive Prevention (Uncommitted Working Tree — Awaiting Review):**
  - **`packages/shared`:** Extended `redactSensitiveUrl` (OAuth `#` fragments, nested `redirect_uri` params, path tokens/emails/IDs), added `sanitizeEvidenceText` (embedded URLs, Bearer/Basic, JWTs, emails, cookies, ANSI stripping) & `sanitizeEvidenceRecord`, and added backward-compatible 4-tier classification, `relatedEvents`, `groupingReason`, `inspectionCoverage`, `coverageSummary`, `renderSignals`, and `classificationCounts` schemas.
  - **`packages/engine`:**
    - Added `correlation.ts` (deterministic grouping of blocked redirects + `ERR_BLOCKED_BY_CLIENT`, subresource `ERR_BLOCKED_BY_CLIENT.Inspector` under `METHOD_DISALLOWED`, `ERR_ABORTED` after blocked navigation, `"Failed to fetch"` after blocked `POST` reclassified as `potential_issue`, multi-signal suspected challenge detection, non-critical blocked `POST` as `informational`, coexistence of genuine defects).
    - Added `modules/render-assessment.ts` (DOM signals + zero-dependency `node:zlib` PNG uniformity sampler; never flags legitimately minimal pages as defective).
    - Fixed `browser-guard.ts` to record both `sourceUrl` and `affectedUrl` on policy-blocked redirects/requests.
    - Enforced centralized text/record sanitization in `context.ts`, `page-load.ts`, `page-errors.ts`, `console-errors.ts`, and `runner.ts`.
  - **`apps/api` & `apps/web`:** Updated API version (`0.2.1-phase2a1`), `RunService` counts/coverage wiring, dashboard 4-tier overview counts + Coverage badge, grouped findings + collapsible `Related Grouped Events` + correlation notes, incomplete/blank screenshot caption, Run History `Issues` column with `(+N)` secondary count and **`Legacy`** badge for pre-2A.1 records, and privacy advisory.
  - **`tests/e2e`:** Moved E2E servers to dedicated ports (`4184`/`3011`/`5183` with Vite `--bypass-lock`) so `npm run test:e2e` never collides with your active `npm run dev` stack.
  - **Existing `data/runs/` (26 files):** Left completely untouched; older records display cleanly as `Legacy`.

## Root Causes Fixed

1. **Scenario A (HTTP `202` + blocked `POST` + `"Failed to fetch"`):** Reclassified fetch-failure exceptions occurring after a blocked request as `potential_issue` (`low`, linked to the blocked request), added multi-signal challenge detection, and grouped `ERR_BLOCKED_BY_CLIENT.Inspector` under the blocked `POST` limitation.
2. **Scenario B (Blocked auth redirect → 3 findings):** Fixed `browser-guard.ts` to store both `sourceUrl` and `affectedUrl` so `ERR_BLOCKED_BY_CLIENT` and `page-load` errors collapse into `relatedEvents[]` under the single primary `scan_limitation`.
3. **Scenario C (HTTP `200` + blocked auth redirect + aborted scripts):** Correlated `ERR_ABORTED` requests triggered after a blocked top-level navigation under the limitation instead of counting them as high-severity website defects; standalone `ERR_ABORTED` stays `potential_issue`.
4. **Unreachable navigation outcome regression:** Caught by `runner.test.ts` — ensured `inspectionCoverage === 'unusable'` or `httpStatus === null && !navigationSucceeded` resolves to `siteOutcome: 'inconclusive'` rather than `'issues_found'`.

## Known Limitations / Remaining Verification

- **No live public third-party website has been scanned in automated tests** (strictly offline local fixtures). Manual authorized public-site re-test recommended before Phase 2B.
- **Honest network-safety caveats:** Documented in `docs/NETWORK_SAFETY.md` (non-MITM HTTPS `CONNECT` method blind spot, subresource redirect Layer-1-only checking, `route.fetch()` relative-URL caveat).
- **Phase 2B excluded:** Crawling, broken-link traversal, accessibility, performance vitals, AI, auth, DB migration.

## Next Steps (Awaiting User Approval)

1. Review Phase 2A.1 walkthrough and test manually on an authorized public website (plus optionally clean/review older external runs in `data/runs/`).
2. Approve a local Git checkpoint commit for Phase 2A.1 (bypassing auto-push unless push is also approved).
3. Plan Phase 2B after sign-off.
