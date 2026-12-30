# Project Status — SiteLens QA

**Last Updated:** 2026-12-29  
**Current Milestone:** Phase 2C (Advanced Diagnostics, Finding Accuracy & Evidence Quality) — **Complete (Pending User Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A:** Committed & pushed (`2688a59` on `origin/main`).
- **Phase 2A.1:** Committed & pushed (`2c2c925` on `origin/main`).
- **Phase 2B:** Committed & pushed (`a48676e` on `origin/main`).
- **Phase 2C — Advanced Diagnostics, Finding Accuracy & Evidence Quality (Uncommitted Working Tree — Awaiting Review):**
  - **2C.1 (Fingerprinting & Grouping):** `packages/shared/src/diagnostics.ts` & `packages/engine/src/diagnostics/fingerprint.ts` — post-sanitization SHA-256 fingerprints normalizing volatile timestamps/UUIDs/hashes/query strings while preserving script/origin identity (`alpha.js` vs `beta.js` stay separate; inline same-origin storage/permission notices group together). Individual page findings remain untouched.
  - **2C.2 (Classification, Confidence & Dependency Correlation):** `diagnostics/rules.ts`, updated `console-errors.ts`/`page-errors.ts`/`network-failures.ts` (capturing `sourceOrigin`, `sourceResource`, `frameContext`, `isThirdPartySource`, stack-frame script URL), fixed `requestStorageAccess` camelCase gap, added `ReferenceError` ↔ blocked/missing `<script>` correlation, absorbed duplicate same-URL `http_error` + `ERR_ABORTED`, and added qualitative non-numeric `confidence` tiers (`directly_observed`, `supported_by_correlation`, `suspected_relationship`, `requires_manual_verification`, `legacy_unknown`).
  - **2C.3 (Context-Aware Severity, Templates & Soft-404):** `diagnostics/severity-rules.ts` (decoupled from confidence, fixed `isStartingPage: true` on single-page scans and `evidence_error` `high` precedence), `diagnostics/descriptions.ts` (rule-based templates, zero AI), and `diagnostics/soft-404.ts` (conservative multi-signal HTTP `200` check skipping docs articles discussing `404`).
  - **2C.4 (Exclusions, Live Progress Sync & Dashboard):** Optional narrow-only `excludedPaths` (up to `20` prefixes enforced server-side across crawler, redirects, and link checker), single-source-of-truth live `findingGroupCounts` + `classificationCounts` pushed during `onProgress`/`onPageCompleted`, `In Progress` status fix (never `"Completed"` or `"No issues"` mid-scan), `FindingGroupsList.tsx` (5 filter dropdowns + search + expandable diagnostics/affected pages/evidence), `GET /api/runs/:runId/groups`, `groups.json` persistence, and `API_VERSION = 0.2.3-phase2c`.
  - **2C.5 (Controlled Scenarios & Regression):** Added `packages/engine/src/phase2c-diagnostics.test.ts` covering Scenarios A/B, soft-404, dynamic normalization, `excludedPaths` (`0` hits), live progress sync, and pre-2C legacy JSON compatibility. All **50 existing `data/runs/` files** left untouched.

## Known Limitations

- Confidence levels are qualitative evidence tiers, not calibrated probabilities.
- Soft-404 detection is conservative heuristic detection (`potential_issue` only, never probes synthetic URLs).
- Automated tests stay strictly offline against local controlled fixtures (no live calls to Google reCAPTCHA or third-party websites).
- Inherited Phase 2B limits remain: sequential crawling only, query-string & hash-route exclusion, non-MITM HTTPS `CONNECT` method blind spot (enforced in Layer 2), subresource/iframe redirect Layer-1-only checks, and un-scrubbed screenshots.

## Next Steps (Awaiting User Approval)

1. Review `phase_2c_walkthrough.md` and restart `npm run dev` to verify Phase 2C manually.
2. Optionally supply an explicitly authorized public website URL for live verification.
3. Approve a local Git checkpoint commit (or GitHub push) for Phase 2C before planning Phase 2D.
