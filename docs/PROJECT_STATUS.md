# Project Status — SiteLens QA

**Last Updated:** 2026-12-31  
**Current Milestone:** Phase 3B.1 (Responsive Testing & Multi-Viewport Analysis — Chromium) — **Complete (Awaiting Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A:** Committed & pushed (`2688a59` on `origin/main`).
- **Phase 2A.1:** Committed & pushed (`2c2c925` on `origin/main`).
- **Phase 2B:** Committed & pushed (`a48676e` on `origin/main`).
- **Phase 2C:** Committed & pushed (`362253f` on `origin/main`).
- **Phase 2D:** Committed & pushed (`ba2a438` on `origin/main`). All 4 Phase 2D verification review items confirmed resolved.
- **Phase 3A — Automated Accessibility Testing:** Committed & pushed (`c8a37ec` on `origin/main`). Local `axe-core@4.14.1` (`MPL-2.0`), Fixtures A–E, `npm run benchmark:a11y` (`19/19`), `84/84` Vitest tests, `1/1` E2E.
- **Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis (Uncommitted, Awaiting User Review):**
  - **Phase 3A accuracy fixes:** Resolved empty/loading/sandboxed iframe accessibility false positives (`isSameOriginContentFrame()`, `probeFrameMeaningfulness()`, pure Playwright `getHostingFrameMeta()` w/ instant `sandboxBlocksScripts` guard, `emptyFramesSkipped` & `loadingFramesSkipped`, distinct `frameUrl`/`frameSelector`/`frameIndex`/`frameTitle` evidence + `/a11y/iframes` regression fixture). Added unified multi-module scan outcomes (`overallOutcome`, `moduleOutcomes`, renaming `"Detected Website Issues"` → `"Core Diagnostic Issues"` and Run History `Core Issues`).
  - **Shared contracts (`packages/shared`):** Added `src/responsive.ts` (presets `desktop` `1280×720`, `tablet` `768×1024`, `mobile` `390×844`, optional `small_mobile` `320×568`, custom viewport validation, max `4`/scan, geometry/overlay/finding/matrix/summary schemas), `UnifiedModuleOutcomesSchema` & `computeUnifiedModuleOutcomes()` (`src/modules.ts`), moved `SiteOutcomeSchema` into `src/models-primitives.ts`, and added `responsiveConfig`/`responsiveSummary`/`overallOutcome`/`moduleOutcomes` backward-compatibly on `RunRecord`/`RunSummary`.
  - **Engine module (`packages/engine/src/responsive/`):** Read-only bounded DOM/geometry checks (`1,500` nodes, `250` overlap pairs, `2 CSS px` tolerance) covering `horizontal_overflow`, `oversized_element`, `unbroken_text_overflow` (handles non-clipped block `scrollWidth` overflow), `fixed_control_overflow`, `clipped_content`, `potential_overlap` (`elementsFromPoint()`), and `viewport_meta`. Handles Chromium `isMobile: true` auto-expanded `window.innerWidth`. Reuses exact primary `1280×720 @1x` desktop context/PNG and runs secondary profiles inside fresh isolated guarded `BrowserContext`s sharing `resources.browser`, `guard-proxy`, `CrawlBudget`, and the `25 MB` screenshot cap (baseline-first scheduling). Fixed crawl `totalDurationMs` to include the responsive pass.
  - **Controlled Fixtures A–F (`fixtures/demo-site/src/responsive.ts`):** `/responsive/healthy` (A), `/responsive/faulty` (B — neutral slate borders so SVG overlays stand out unambiguously), `/responsive/viewport-meta` + `/responsive/viewport-fixed` (C), `/responsive/ambiguous` (D), `/responsive/multipage/` (E — 3×3 crawl with shared wide nav + pricing matrix), `/responsive/mixed` (F — all 3 modules active independently).
  - **API & Persistence (`apps/api`, `0.4.0-phase3b1`):** Persists `responsive.json` atomically inside `data/crawl-pages/<runId>/`, serves `GET /api/runs/:runId/responsive` (filtered by `viewport`, `severity`, `classification`, `checkId`, `page`, `q`), authorizes viewport PNG artifacts with `nosniff`, and accepts optional `responsive` config across all scan modes.
  - **Dashboard (`apps/web`):** Activated the **Responsive** sidebar module (`ResponsivePage.tsx`, `ResponsiveResultsView.tsx` with Overview, side-by-side Viewport Comparison + toggleable SVG overlays + lightbox, Page-Profile Matrix, and filterable Findings), added opt-in **Include Responsive Analysis** launcher controls (default off), unified multi-module badges on `RunStatusBanner` and `RunHistory` (`No Resp` on legacy runs), and separated `Demo Fixtures` from A11y/Responsive fixture sections without duplicate cards.
  - **Validation:** `93/93` Vitest tests (`13/13` files), `1/1` Playwright E2E, `14/14` Phase 2D benchmark, `19/19` Phase 3A `benchmark:a11y`, `21/21` Phase 3B.1 `benchmark:responsive` (+ 4-way overhead & 1-vs-3 viewport comparisons), `5/5` dashboard views `axe-core` self-audit `0` violations/`0` incomplete. All **`76` existing `data/runs/` JSON files** remain untouched. Zero new npm dependencies (`$0.00` spent).

## Known Limitations

- Chromium viewport/mobile emulation does **not** establish compatibility with physical iPhones, Android devices, Safari, Firefox, or real touchscreens (Phase 3B.2 will add Firefox & WebKit).
- Automated geometry checks use bounded heuristics (`<= 1,500` nodes, `<= 250` overlap pairs, `2 CSS px` tolerance) and do not inspect dynamic hover/modal/scroll-triggered transitions, pinch-zoom usability, or visual aesthetics.
- Automated accessibility checks cover programmatic rules only — never full WCAG compliance or certification. `axe-core@4.14.1` keeps `wcag22a` (`[]`) and `wcag22aa` (`['target-size']`) included.
- Cross-origin iframes and sandboxed/closed shadow DOM trees are skipped transparently without opening extra windows or bypassing security boundaries.
- Inherited Phase 2B–2D limits remain: sequential crawling, query/hash-route exclusions, non-MITM HTTPS `CONNECT` method blind spot, subresource/iframe redirect Layer-1-only checks, and un-scrubbed screenshots.

## Next Steps (Awaiting User Approval)

1. Review `phase_3b1_walkthrough.md` and restart `npm run dev` to verify Phase 3B.1 (`v0.4.0-phase3b1`) manually.
2. Approve a local Git checkpoint commit (or GitHub push) for Phase 3B.1 before planning Phase 3B.2 (cross-browser testing with Firefox and WebKit) or Phase 3C+.
