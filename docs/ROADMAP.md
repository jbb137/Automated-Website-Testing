# Roadmap — SiteLens QA

This roadmap outlines the phased evolution of SiteLens QA from a local foundation into a client-service QA platform and potential standalone SaaS product. Each phase must be reviewed and verified before moving to the next.

## Phase 0 — Project Foundation _(Current)_

- npm workspaces monorepo (`shared`, `engine`, `demo-site`, `api`, `web`, `tests/e2e`).
- Strict TypeScript, ESLint, Prettier, Vitest, Playwright Test, and Git setup.
- Core project documentation (`README.md`, `AGENTS.md`, `docs/*`).

## Phase 1 — Minimal Functional Application _(Current)_

- Controlled local demonstration websites (`/healthy` and `/faulty`).
- Reusable Playwright + Chromium engine detecting navigation errors, HTTP errors, network failures, console errors, uncaught JS exceptions, and capturing real PNG screenshots.
- Local Express 5 API with input validation, single-run lock, timeouts, and atomic JSON/PNG persistence.
- Clean React + Tailwind dashboard for launching demo scans, viewing findings, inspecting screenshots, and browsing run history.
- Unit, integration, and end-to-end automated tests + live browser QA.

## Phase 2A — Safe Real-World Single-Page Website Testing _(Current)_

- Dual-mode launcher (**Demonstration Mode** preserved + **Website Scan Mode** for authorized public `http(s)` pages).
- Enforceable two-layer network safety boundary: authenticated per-run local HTTP/CONNECT guard proxy (`--proxy-bypass-list=<-loopback>`, `--host-resolver-rules`, pinned-IP DNS anti-rebinding, IPv4/IPv6 non-public blocking, byte cap) + isolated Playwright browser context (manual redirect-hop re-validation, `GET`/`HEAD`/`OPTIONS` only, WebSockets/downloads/popups/service workers blocked).
- Real-world error classification (`access_restricted`, `rate_limited`, `policy_blocked`, DNS/TLS/timeout/redirect-loop), bounded 2s post-load observation window, and sensitive query-param redaction.

## Phase 2A.1 — Accuracy, Reliability & False-Positive Prevention _(Current)_

- 4-tier finding classification (`detected_issue`, `potential_issue`, `scan_limitation`, `informational`, plus `legacy_unclassified`) alongside technical categories.
- Deterministic correlation and grouping of scanner-induced events (blocked redirects + `ERR_BLOCKED_BY_CLIENT`, aborted scripts after blocked navigation, blocked `POST` → `"Failed to fetch"` exceptions).
- Page inspection coverage model (`full`, `partial`, `blocked`, `unusable`, `legacy_unknown`), multi-signal suspected anti-bot challenge detection, and zero-dep PNG pixel uniformity checks.
- Expanded privacy sanitization (OAuth fragments, token/email/ID path segments, free-text emails/JWTs/Bearer/cookies, ANSI stripping).

## Phase 2B — Full-Site Crawling & Broken-Link Detection _(Current)_

- Pre-validated redirect handoff fixing `window.location`, `document.baseURI`, `<base href>`, and relative URLs without HTML mutation.
- Unified `guard-proxy` + `guarded-fetch.ts` + shared `CrawlBudget` across Chromium, `robots.txt`, and `HEAD → GET` link checks.
- Third-party storage-permission & challenge-widget console error classification (evidence-based, never blind domain suppression) and `"Configured Checks Completed"` coverage wording.
- Bounded sequential BFS crawler (`maxPages` 10/25/50, `maxDepth` 1–3), exact origin+path scope, query-string & unsafe-action exclusions, redirect-alias deduplication, and `429` stop.
- Broken-link checker (`HEAD → GET` confirmation including `404`/`410`, 10 link statuses, reused crawled page results, unique vs. occurrence grouping, source-page traceability).
- Parent/child JSON persistence (`data/crawl-pages/<runId>/`), live progress, functional cancellation, startup crash recovery (`interrupted`), 3-mode dashboard UI, and `/multipage/*` controlled fixture.

## Phase 2C — Advanced Diagnostics, Finding Accuracy & Evidence Quality _(Current)_

- Post-sanitization SHA-256 cross-page finding fingerprinting & grouping (`groups.json`, `GET /api/runs/:runId/groups`) preserving every individual occurrence and affected page.
- Generalizable browser privacy/storage-permission (`requestStorageAccess`) & third-party origin/frame diagnostics (no vendor blacklists).
- Dependency correlation (`ReferenceError` ↔ scanner-blocked or missing `<script>`), same-URL `http_error` + `ERR_ABORTED` absorption, qualitative confidence tiers, context-aware severity rubric, and rule-based actionable diagnostic templates.
- Conservative multi-signal soft-404 heuristic (`potential_issue` only on already-fetched HTTP `200` pages), narrow-only `excludedPaths`, and synchronized live progress counts (`In Progress`, never `"Completed"` mid-scan).

## Phase 2D — Engine Reliability, Diagnostic Accuracy, Validation & Optimization _(Current)_

- Separate `proxy_error` and ambiguous transport limitations from safety-policy blocks (`guard-proxy.ts` explicit `504`/`502` & `X-SiteLens-Proxy-Limit` header; `browser-guard.ts` `onTransportFailure`).
- Strict resource-type JS dependency correlation (`isPlausibleScriptResource`), eliminating CSS-to-`ReferenceError` misattribution.
- Scan-wide `BudgetExhaustionTracker` consolidating `request_limit`, `byte_limit`, `time_limit`, `screenshot_limit`, `url_inventory_limit`, `queue_size_limit`, and `link_check_limit` into single `resource_limit` findings.
- Refined soft-404 heuristic (eliminating `"HEAD 404 Fallback OK"` false positives), specific diagnostic templates, safe crawl optimizations, and 7-group `npm run benchmark` validation + repeatability suite.

## Phase 3A — Automated Accessibility Testing _(Current)_

- Direct local `axe-core@4.14.1` (`MPL-2.0`, exact pin, zero CDN, zero popups, zero DOM mutation) with reusable `TestModuleResult` envelope.
- WCAG 2.0/2.1/2.2 A/AA rule profile + optional `best-practice` extension (separate from WCAG violation totals), honest compliance wording, and `MANUAL_REVIEW_CHECKLIST`.
- Non-invasive read-only element crop screenshots (`10`/page, `25`/crawl, `25 MB` cap), cross-page rule grouping, Fixtures A–E, active **Accessibility** sidebar module, and `npm run benchmark:a11y` (19 scenarios + overhead checks).

## Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis (Chromium) _(Current)_

- Phase 3A accuracy fixes: empty/loading/sandboxed iframe guards, distinct frame identity evidence (`/a11y/iframes`), unified multi-module scan outcomes (`overallOutcome`, `moduleOutcomes`, `"Core Diagnostic Issues"`).
- Chromium-only multi-viewport presets (`desktop` `1280×720`, `tablet` `768×1024`, `mobile` `390×844`, optional `small_mobile` `320×568`, custom viewport, max `4`/scan) with baseline-first crawl scheduling sharing `guard-proxy`, `CrawlBudget`, and `25 MB` screenshot cap.
- Deterministic DOM/geometry checks (`horizontal_overflow`, `oversized_element`, `unbroken_text_overflow`, `fixed_control_overflow`, `clipped_content`, `potential_overlap`, `viewport_meta`), Fixtures A–F, active **Responsive** sidebar module with toggleable SVG overlays, and `npm run benchmark:responsive` (`21/21` + 4-way overhead + 1-vs-3 viewport comparisons).

## Phase 3B.1.1 — Intelligent Scan Planning, Resource Management & Diagnostic Refinement _(Current)_

- Unified `ScanPlan` (`Quick` / `Balanced` / `Comprehensive` / `Custom`), per-module coverage (`all_eligible`, `representative`, `explicit_urls`), deterministic budget reservations with redistribution, pre-scan workload estimator, and finite server hard limits (`4,000` req / `200 MB` / `900s` / `75 MB` shots).
- Structured `ResourceAccounting`, post-responsive finalization fixes, `horizontal_overflow` primary/child correlation, composite card overlap refinement, `/heavy/` 8-page local fixture, and `npm run benchmark:resources`.

## Phase 3B.2 — Cross-Browser Compatibility Analysis (Desktop Engines) _(Current)_

- Genuine Playwright-managed desktop **Chromium**, **Firefox**, and **WebKit** (`1280×720 @1x`) compatibility checks sharing the existing `guard-proxy`, `CrawlBudget`, `ScanPlan`, and Chromium baseline reuse.
- Live availability detection (`GET /api/browsers`, never auto-downloading), Firefox/WebKit safety parity, `X-SiteLens-Proxy-Auth` `407` challenge filtering, WebKit duplicate post-404 abort deduplication, Fixtures A–F (`/xb/*`), active **Cross-Browser** sidebar module with side-by-side comparison & lightbox, Page × Browser Matrix, and `npm run benchmark:cross-browser`.
- Fixed both Phase 3B.1.1 follow-ups (true per-page `fullyAnalyzedPages` / `partiallyAnalyzedPages` / `unattemptedPages` counts, and dynamic strategy screenshot cap label in `ScanLauncher.tsx`).

## Phase 3B.2.1 — Cross-Browser Diagnostic Accuracy & Targeted Refinement _(Current)_

- Engine-independent `requestRecords` outcome attribution (`WeakMap<object>` from `browser-guard.ts` → `network-failures.ts`) normalizing browser-specific failure strings (`net::ERR_FAILED`, `NS_ERROR_FAILURE`, `Blocked by Web Inspector`, etc.) by attributed outcome rather than string suppression.
- Conservative `Needs Verification` classification for ambiguous allowed transport errors, honest `not_observed` vs. HTTP `200` comparison outcomes, explicit `shared_across_engines` vs. `browser_specific` separation (`isDuplicateOfCore`), clarified Accessibility skipped-frame partial wording, `/xb/policy-blocked`, `/xb/ambiguous-transport`, `/xb/conditional-asset` fixtures, and `22/22` cross-browser benchmark suite.

## Phase 3C — Website Performance Analysis _(Current)_

- Dual-mode performance inspection: **Mode A (Lightweight)** zero-extra-HTTP-request `PerformanceObserver` / `NavigationTiming` / `ResourceTiming` collector reusing primary Chromium navigation (session-window CLS, `longtask`, `TTFB`/`FCP`/`LCP`/`DCL`/`Load`, `INP = null`, no fabricated score) + **Mode B (Detailed Lab Audit)** using locally pinned **`lighthouse@13.9.1`** (`Apache-2.0`, `onlyCategories: ['performance']`) guarded by `guard-proxy.ts` (WebSocket `upgrade` hardening) and `cdp-guard.ts` (`Fetch.enable` Request+Response, popup/download/WS blocking, `429` stop, shared `CrawlBudget`, `5 MB` filmstrip evidence cap).
- LH 13 `*-insight` audit mapping, `'opportunity'` module outcome (never turning passing core scans into `issues_found`), `perf_<16hex>` opportunity grouping with **max (never summed)** savings, Fixtures A–F & H (`/perf/*`), `GET /api/performance/status`, `GET /api/runs/:runId/performance`, active **Performance** sidebar module (6 tabs), and `npm run benchmark:performance` (`28/28`).

## Phase 3D+ — SQLite Persistence & Saved Projects _(Next)_

- Swap `JsonRunRepository` for SQLite behind `RunRepository` (preserving zero-cost local execution).
- Saved Projects and reusable scan configurations.
- Core Web Vitals & basic performance timing metrics (`TTFB`, `LCP`, `CLS`, page weight).
- Optional multi-viewport cross-browser extension (desktop-first in Phase 3B.2).

## Phase 4 — Evidence, Journeys, Visual Regression & Client Reports

- Configurable user-journey checks (safe read-only navigation/assertion flows).
- Baseline vs. current visual regression screenshot diffs.
- Historical run comparison (new vs. resolved vs. recurring issues).
- Professional exportable HTML and PDF client QA reports.

## Phase 5 — Optional AI-Assisted Analysis

- Opt-in AI interpretation layer that reads deterministic evidence (findings, stack traces, DOM context, screenshots) to propose prioritized remediation guidance and plain-English client summaries.
- Strictly supplementary: deterministic engine checks remain the source of truth for pass/fail results.
- Explicit budget/API-key controls before enabling any paid external AI provider.

## Phase 6 — Scheduling, Accounts & Commercial Readiness

- Scheduled and recurring scans with notifications.
- Multi-user authentication, tenant isolation, and encrypted secret management.
- Worker queue separation for concurrent multi-browser execution.
- Cloud hosting, billing/subscriptions, and deployment security review.
