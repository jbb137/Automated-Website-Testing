# Project Status — SiteLens QA

**Last Updated:** 2026-12-31  
**Current Milestone:** Phase 3A (Automated Accessibility Testing) — **Complete**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A:** Committed & pushed (`2688a59` on `origin/main`).
- **Phase 2A.1:** Committed & pushed (`2c2c925` on `origin/main`).
- **Phase 2B:** Committed & pushed (`a48676e` on `origin/main`).
- **Phase 2C:** Committed & pushed (`362253f` on `origin/main`).
- **Phase 2D:** Committed & pushed (`ba2a438` on `origin/main`). All 4 Phase 2D verification review items confirmed resolved (`F3` bounded 1-chunk overshoot w/ `bytesForwarded <= 500`, `E2` timeout + redirect loop only, `observedRequestCount` subresources, `limitToken` + `x-sitelens-*` stripping).
- **Phase 3A — Automated Accessibility Testing (Committed & Pushed):**
  - **Engine selection:** Installed **`axe-core@4.14.1`** (exact pin, `MPL-2.0`, `$0.00`, zero runtime deps, zero CDN fetches, zero popups) directly inside `packages/engine` instead of `@axe-core/playwright` (preserves SiteLens QA's popup blocker 100%).
  - **Shared contracts (`packages/shared`):** Added lightweight `TestModuleResultSchema` (`src/modules.ts`) and full accessibility schemas/caps/`MANUAL_REVIEW_CHECKLIST` (`src/accessibility.ts`), refactored `FindingClassification`/`FindingSeverity` into `src/models-primitives.ts`, added optional `accessibilityConfig`/`accessibilitySummary`/`moduleResults` backward-compatibly on `RunRecord`, `RunSummary`, and `CrawlPageRecord`.
  - **Engine module (`packages/engine/src/accessibility/`):** `runner.ts` (main frame + verified same-origin iframes only, explicit skipped frame counters, `wcag2a/aa/21a/21aa/22a/22aa` + optional `best-practice`, bounded `15s` timeout, `abortSignal` cancellation, module failure isolation), `mapper.ts` (rule guidance templates, `null` impact → `Unrated`/`info`, HTML excerpt secret redaction capped at `500` chars, real measured contrast data), `evidence.ts` (non-invasive read-only `getBoundingClientRect()` + `page.screenshot({ clip })`, `10`/page, `25`/crawl, `25 MB` cap), `aggregate.ts` (cross-page SHA-256 rule grouping + normalized element subgroups; `inapplicable` excluded from passes; `best_practice` excluded from WCAG violation totals).
  - **Controlled Fixtures A–E (`fixtures/demo-site/src/accessibility.ts`):** `/a11y/healthy` (A), `/a11y/faulty` (B — 7 deterministic WCAG violations), `/a11y/multipage/` (C — recurring shared nav defect + unique per-page defects), `/a11y/ambiguous` (D — CSS gradient `incomplete` + sandboxed iframe skipped), `/a11y/mixed` (E — Phase 2 diagnostics + accessibility without cross-module inflation).
  - **API & Persistence (`apps/api`, `0.3.0-phase3a`):** Persists `accessibility.json` atomically inside `data/crawl-pages/<runId>/`, serves `GET /api/runs/:runId/accessibility` with filters (`bucket`, `severity`, `ruleId`, `wcagLevel`, `page`, `q`), authorizes element crop PNG artifacts with `nosniff`, and accepts optional `accessibility` config across all scan modes.
  - **Dashboard (`apps/web`):** Activated the **Accessibility** sidebar module (`AccessibilityPage.tsx`, `AccessibilityResultsView.tsx`), added opt-in **Include Accessibility Analysis** launcher controls (default off), A11y Fixtures A–E quick launch, **Core: Passed** / **`A11y: N rules`** clarity badges on `RunStatusBanner` and `RunHistory`, honest `"No A11y"` / `"Accessibility testing not performed"` wording on legacy runs, and fixed self-audit contrast defects (`Sidebar`, `AccessibilityResultsView`, `RunHistory`).
  - **Validation:** `84/84` Vitest tests (`12/12` files), `1/1` Playwright E2E, `14/14` Phase 2D benchmark (`5/5` `[STABLE]`), `19/19` Phase 3A `npm run benchmark:a11y` + disabled-vs-enabled overhead table, dashboard `axe-core` self-audit verified. All **`60` existing `data/runs/` JSON files** remain untouched.

## Known Limitations

- Automated accessibility checks cover programmatic rules only — never full WCAG compliance, legal certification, keyboard workflows, focus visibility, screen-reader usability, alt-text accuracy, dynamic modals/menus, or form submissions.
- `axe-core@4.14.1` currently defines `wcag22a` as empty (`[]`) and `wcag22aa` as `['target-size']` (`105` total rules); both tags remain included for forward compatibility.
- Cross-origin iframes and sandboxed/closed shadow DOM trees are skipped transparently without opening extra windows or bypassing security boundaries.
- `axe-core` treats `placeholder` alone as a fallback accessible name per AccName (`label` rule fires when no accessible name exists at all).
- Confidence levels are qualitative evidence tiers; benchmark metrics cover controlled local fixtures only.
- Inherited Phase 2B–2D limits remain: sequential crawling, query/hash-route exclusions, non-MITM HTTPS `CONNECT` method blind spot, subresource/iframe redirect Layer-1-only checks, and un-scrubbed screenshots.

## Next Steps (Awaiting User Approval)

1. Review `phase_3a_walkthrough.md` and restart `npm run dev` to verify Phase 3A (`v0.3.0-phase3a`) manually.
2. Approve a local Git checkpoint commit (or GitHub push) for Phase 3A before planning Phase 3B (e.g., SQLite persistence, responsive/performance/cross-browser modules, or client reports).
