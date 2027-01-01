# Architecture — SiteLens QA

## System Overview

SiteLens QA uses an **npm workspaces monorepo** separating browser UI, API orchestration, browser automation engine, shared validation contracts, and controlled demo fixtures into distinct packages.

```mermaid
flowchart LR
    UI["apps/web\nReact 19 + Vite + Tailwind\n127.0.0.1:5173"] -->|"/api/* proxy"| API["apps/api\nExpress 5 + Zod\n127.0.0.1:3001"]
    API --> Store["JsonRunRepository\ndata/runs/*.json\ndata/artifacts/*/*.png"]
    API --> Engine["packages/engine\nPlaywright + Chromium"]
    Engine --> Demo["fixtures/demo-site\nNode http server\n127.0.0.1:4174"]
    Shared["packages/shared\nZod Schemas + Types\nDEMO_TARGETS"] -.-> UI
    Shared -.-> API
    Shared -.-> Engine
    Shared -.-> Demo
```

## Package Responsibilities

### `packages/shared` (`@sitelens/shared`)

- Single source of truth for Zod schemas, inferred TypeScript types, and API contracts.
- Defines `DEMO_TARGETS` — the Phase 1 allowlist (`healthy-demo`, `faulty-demo`).
- Defines `RunRecord`, `RunSummary`, `Finding`, `ArtifactMetadata`, `HealthResponse`, and error envelope schemas.
- Contains zero Node/browser runtime dependencies beyond `zod`.

### `fixtures/demo-site` (`@sitelens/demo-site`)

- Standalone Node `node:http` server serving static demo pages on `127.0.0.1:4174` (supports `port: 0` for isolated tests).
- `/healthy`: Clean demo storefront ("Northwind Books") with valid assets and explicit SVG favicon.
- `/faulty`: Controlled diagnostics demo ("Harborline Apparel") with deterministic intentional issues (console error, uncaught exception, HTTP 404 image).
- Physically isolated from `apps/api` so fixture output can never be confused with real customer websites.

### `packages/engine` (`@sitelens/engine`)

- Reusable, framework-agnostic browser automation library built on `playwright` (Chromium).
- **Lifecycle (`runner.ts`):**
  1. Launches Chromium with a hard overall run timeout.
  2. Creates an isolated browser context (`1280×720`, `ignoreHTTPSErrors: false`) and fresh page.
  3. Initializes `RunContext` and attaches all check module event listeners **before** `page.goto()`.
  4. Executes navigation (`waitUntil: 'load'`, explicit navigation timeout).
  5. Collects finalized findings from each check module.
  6. Captures a real viewport PNG screenshot via `modules/screenshot.ts`.
  7. Guarantees `page.close()`, `context.close()`, and `browser.close()` in `finally` blocks.
- **Check Modules (`src/modules/`):**
  - `page-load.ts` — navigation success/failure, final URL, main document HTTP status, title, duration, `401`/`403` (`access_restricted`), `429` (`rate_limited`), DNS/TLS/timeout/redirect-loop classification.
  - `console-errors.ts` — captures `console.error(...)` messages (deduplicates synthetic resource logs already recorded by `network-failures` or `policy-guard`).
  - `page-errors.ts` — captures uncaught JS exceptions (`pageerror`).
  - `network-failures.ts` — captures subresource HTTP errors (`http_error`), `401`/`403` (`access_restricted`), `429` (`rate_limited`), and transport/network failures (`network_failure`).
  - `screenshot.ts` — captures real PNG evidence (`Buffer` + byte size + dimensions).
- **Network Safety Layer (`src/security/`, see `docs/NETWORK_SAFETY.md`):**
  - `ip-check.ts` — IPv4/IPv6 CIDR classification + single DNS resolution & URL validation.
  - `guard-proxy.ts` — authenticated local HTTP + HTTPS `CONNECT` forward proxy with pinned-IP sockets and transfer/connection caps.
  - `browser-guard.ts` — hardened Chromium args (`--proxy-bypass-list=<-loopback>`, `--host-resolver-rules`), manual top-level redirect hop validation, method allowlist (`GET`/`HEAD`/`OPTIONS`), WebSocket/popup/service-worker/download blocking.

### `apps/api` (`@sitelens/api`)

- Express 5 server bound strictly to `127.0.0.1:3001`.
- Validates every request body and URL param with Zod (`packages/shared`).
- `RunService` manages execution state, enforces a **single-run concurrency lock** (HTTP `409 Conflict` when busy), and converts engine output into persisted records and PNG artifacts.
- `RunRepository` interface decouples routes/services from storage; `JsonRunRepository` implements atomic JSON writes (`.tmp` → `rename`) and UUID-validated path containment checks inside `data/`.
- Express error middleware emits structured `{ error: { code, message, details? } }` responses without leaking stack traces.
- Graceful shutdown closes HTTP server cleanly on `SIGINT`/`SIGTERM`.

### `apps/web` (`@sitelens/web`)

- React 19 + Vite + Tailwind CSS v4 single-page dashboard on `127.0.0.1:5173`.
- Proxies `/api/*` to `http://127.0.0.1:3001` during development (same-origin requests).
- Views: `New Scan` (launcher, status banner, overview strip, filterable findings, screenshot viewer with zoom lightbox) and `Run History` (persisted runs list).
- Polls `GET /api/runs/:runId` every `750ms` while a run is `queued` or `running`, stopping immediately on terminal state.
- Future features are displayed explicitly as disabled **Planned** navigation items.

## Outcome & 4-Tier Classification Model (Phase 2A.1)

Three orthogonal fields prevent engine errors, scanner-induced blocks, and incomplete pages from masquerading as website defects:

| Field | Allowed Values | Meaning |
| ----- | -------------- | ------- |

- **`executionStatus`** | `queued`, `running`, `completed`, `cancelled`, `interrupted`, `engine_error` | Status of the testing engine / orchestration |
  | `siteOutcome` | `null`, `passed`, `issues_found`, `inconclusive` | Overall inspection outcome (only set once terminal) |
  | `inspectionCoverage` | `full`, `partial`, `blocked`, `unusable`, `legacy_unknown` | Whether the intended page was meaningfully inspected |

Every finding also carries a complementary **`classification`** alongside its technical `category`:

- **`detected_issue`** — Directly observed defect not attributable to scanner restrictions (counts toward the primary website issue count).
- **`potential_issue`** — Observed error with uncertain cause/impact (e.g., `"Failed to fetch"` after a blocked `POST`, or standalone `ERR_ABORTED`). Does **not** inflate confirmed defects.
- **`scan_limitation`** — Condition limiting coverage (auth redirect, suspected anti-bot challenge, HTTP `401`/`403`/`429`, blocked top-level navigation, request/byte/time caps, incomplete render).
- **`informational`** — Normal redirects, expected behavior, or non-critical blocked analytics/WebSocket requests.
- **`legacy_unclassified`** — Applied **only** to pre-2A.1 saved JSON records so older results are labeled `Legacy` rather than reclassified retroactively.

### Deterministic Correlation (`packages/engine/src/correlation.ts`)

1. Records **both** requested `sourceUrl` and blocked `affectedUrl` on policy-blocked redirects/requests so Chromium's `ERR_BLOCKED_BY_CLIENT` and `page-load` errors attach cleanly under `relatedEvents[]` with a `groupingReason`.
2. Groups `ERR_ABORTED` requests triggered during/after a top-level policy block under that limitation; standalone `ERR_ABORTED` stays visible as `potential_issue`.
3. Reclassifies `"Failed to fetch"` / `NetworkError` / `Load failed` exceptions occurring **after** a blocked `POST`/fetch as `potential_issue` (`low`, linked to the blocked request). Unrelated genuine JS errors and HTTP `404`/`5xx` responses always stay `detected_issue`.
4. Uses multi-signal suspected challenge detection (never domain names, never HTTP `202` alone) plus pure Node `zlib` PNG pixel uniformity checks (`render-assessment.ts`, never flagging legitimately minimal pages as defective).
5. Non-critical blocked `POST`/WebSocket requests on a healthy rendered page become `informational` without invalidating the inspection.

### Legacy Outcome Rules

- `engine_error` always has `siteOutcome: null` (never `"passed"`).
- `inspectionCoverage === "unusable"` or unreachable navigation (`httpStatus === null && !navigationSucceeded`) → `siteOutcome: "inconclusive"`.
- `detectedIssues > 0` → `siteOutcome: "issues_found"` (even alongside limitations).
- `detectedIssues === 0` and (`potentialIssues > 0` or `inspectionCoverage` is `blocked`/`partial`) → `siteOutcome: "inconclusive"`.
- `siteOutcome` is `"passed"` **only** when `executionStatus === "completed"`, `inspectionCoverage === "full"`, and both `detectedIssues === 0` and `potentialIssues === 0`.

## Deterministic Severity Rubric

| Finding Category     | Condition                                                              | Severity                                                         |
| -------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `navigation`         | Navigation error/timeout or main document HTTP `>= 500` or `>= 400`    | `critical`                                                       |
| `uncaught_exception` | Uncaught runtime JS exception (`pageerror`)                            | `high`                                                           |
| `network_failure`    | Transport-level failed request (`requestfailed` — abort, refused, DNS) | `high` (for main document/script/XHR) or `medium` (other assets) |
| `http_error`         | Subresource HTTP `>= 500`                                              | `high`                                                           |
| `http_error`         | Subresource HTTP `400–499` (e.g. `404` missing image)                  | `medium`                                                         |
| `console_error`      | `console.error(...)` output                                            | `medium`                                                         |
| `evidence_error`     | Screenshot capture failed                                              | `high`                                                           |

## Phase 2B Architecture Additions (Multi-Page Crawling & Broken-Link Detection)

### Crawler & Link-Checking Modules (`packages/engine/src/crawl/`)

- **`url-normalizer.ts`** — Derives strict **exact origin + starting path prefix** scope (no automatic `www.` ↔ apex or subdomain expansion). Resolves relative links against `document.baseURI` (honoring post-redirect `window.location` and `<base href>`), strips `#fragments`, normalizes scheme/host casing & default ports, and preserves trailing slashes conservatively.
- **`exclusions.ts`** — Conservatively skips `mailto:`/`tel:`/`javascript:`, `<a download>`, non-HTML extensions, auth/account/state-changing path segments (`logout`, `login`, `delete`, `checkout`, etc.), sensitive tokens/params, query-string links (default anti-explosion & safety policy), and out-of-scope URLs.
- **`robots.ts`** — Zero-dependency `robots.txt` fetcher (`guarded-fetch.ts`) supporting `User-agent: *` and `SiteLensQA`, longest-match `Allow`/`Disallow`, basic `*`/`$`, and clamped `Crawl-delay`. Politeness layer only — never replaces explicit user authorization.
- **`link-extractor.ts`** — Extracts up to 500 `<a href>` elements and `document.baseURI` from the live rendered page.
- **`link-checker.ts`** — Reuses crawled page results (`reusedFromPageInspection: true`, zero duplicate probing) and checks remaining unique internal links via `guarded-fetch.ts`: `HEAD` first, with one safe `GET` confirmation (≤ 64 KB) on `400`, `403`, `404`, `405`, `410`, `5xx`, or transport errors. Classifies into 10 distinct statuses and groups duplicate broken destinations while preserving every source page reference.
- **`crawler.ts`** — Deterministic sequential BFS orchestrator sharing **one** `guard-proxy`, **one** Chromium `Browser`, and **one** `CrawlBudget` across the entire crawl, while creating a fresh isolated `BrowserContext` + `Page` per crawled page via `inspectPageInBrowser()`. Tracks redirect aliases to avoid re-crawling targets, stops immediately on HTTP `429` or cancellation, and never lets a single failed page crash the crawl.

### Redirect Handoff Fix (`browser-guard.ts` + `page-load.ts`)

Instead of calling `route.fulfill({ response })` directly onto the original URL (which left Chromium's `window.location` stuck at the pre-redirect path), `browser-guard.ts` validates every top-level `3xx` hop via `route.fetch({ maxRedirects: 0 })`, records the hop, marks the aborted URL as an internal handoff, and hands the validated target URL back to `runPageLoadCheck()` for a fresh `page.goto(nextUrl)`. Chromium now genuinely lands on the final URL, fixing relative links, relative assets, `document.baseURI`, and `<base href>` resolution without mutating HTML or weakening hop validation.

### Parent / Child Persistence (`data/`)

- `data/runs/<runId>.json` — Compact parent `RunRecord` (single history entry per crawl with `crawlConfig`, `crawlLimits`, `crawlProgress`, `terminationReason`, `crawlPages` summaries, `linkSummary`, and deduplicated aggregated findings).
- `data/crawl-pages/<runId>/<pageId>.json` — Full child `CrawlPageRecord` (findings, evidence, `renderSignals`, `redirectChain`, `baseUri`, screenshot reference).
- `data/crawl-pages/<runId>/links.json` — Full grouped `LinkCheckGroup[]`, `skippedLinks[]`, and `outOfScopeLinks[]`.
- `data/artifacts/<runId>/<artifactId>.png` — Viewport PNG screenshots (25 MB crawl cap).
- All 34+ pre-2B records load unchanged as `scanKind: 'single_page'` (and `Legacy` if pre-2A.1).

## Phase 2C Diagnostic Architecture (`packages/engine/src/diagnostics/`)

- **`rules.ts`** — Generalizable vendor-agnostic rules (no reCAPTCHA/domain blacklists) handling camelCase `requestStorageAccess`, storage/cookie/sandbox/permission/activation denials, source/frame origin derivation (`main` vs `iframe_same_origin` vs `iframe_third_party`), and stack-frame script extraction.
- **`fingerprint.ts`** — Post-sanitization SHA-256 fingerprinting (16 hex chars) normalizing volatile timestamps, UUIDs, long hex hashes, and query strings while preserving script/origin identity so identical messages from distinct scripts (`alpha.js` vs `beta.js`) never merge. Inline storage/permission console notices sharing the same origin group cleanly together. Preserves every individual page-level finding ID and affected page URL.
- **`severity-rules.ts`** — Context-aware deterministic severity (`critical`–`info`) strictly decoupled from qualitative evidence confidence (`directly_observed`, `supported_by_correlation`, `suspected_relationship`, `requires_manual_verification`, `legacy_unknown`), with human-readable `severityReason`.
- **`descriptions.ts`** — Rule-based deterministic diagnostic templates (`observed`, `where`, `whyItMayMatter`, `investigation`, `manualVerificationNeeded`, `scannerLimitationsNote` — zero AI).
- **`soft-404.ts`** — Conservative multi-signal soft-404 detector run only on already-fetched HTTP `200` pages (`potential_issue` + `requires_manual_verification`, never probing synthetic URLs, ignoring long help/docs articles mentioning HTTP `404`).
- **Dependency correlation (`correlation.ts`)** — Correlates `ReferenceError: <ident> is not defined` / initialization `TypeError`s against preceding scanner-blocked `<script>` events (`suspected_relationship`) or missing HTTP `404`/`410`/`5xx` `<script>` loads (`supported_by_correlation`, keeping the missing script as `detected_issue` promoted to `high`); standalone exceptions without script failures remain `detected_issue` (`directly_observed`). Also absorbs secondary `ERR_ABORTED` on the exact same URL as an `http_error`.
- **Persistence:** Grouped payloads stored in `data/crawl-pages/<runId>/groups.json` (served via `GET /api/runs/:runId/groups`), keeping compact `findingGroupCounts` on parent `data/runs/<runId>.json` and leaving all pre-2C records intact.
- **Single-source-of-truth live metrics:** `crawler.ts` publishes provisional `findingGroupCounts` + `classificationCounts` on every `onProgress`/`onPageCompleted` callback; `terminationReasonLabel(reason, executionStatus)` reports `'In Progress'` (never `'Completed'`) during active runs.

## Phase 2D Reliability, Budget Aggregation & Benchmark Additions

- **Proxy vs. policy separation (`guard-proxy.ts`, `browser-guard.ts`, `context.ts`, `correlation.ts`):**
  - `guard-proxy.ts` tracks `tunnelEstablished` in `handleConnect()` (emitting explicit HTTP `504`/`502` instead of silent socket drops before `200 Connection Established`), uses a `10s` default upstream `connectTimeoutMs`, and tags proxy-generated `429` cap responses with `X-SiteLens-Proxy-Limit: request|byte` so downstream checks never confuse scanner caps with target-site rate limiting.
  - `browser-guard.ts` routes `route.fetch()` failures through `onTransportFailure` (producing `proxy_error` or ambiguous `navigation` `scan_limitation`, never `"Blocked by safety policy"`). `correlation.ts` absorbs duplicate same-URL document `network_failure` + `page-load` failures (including redirect-loop hop mismatches via `context.requestedUrl` fallback in `network-failures.ts`) into `relatedEvents[]`.
- **Resource-type JS dependency correlation (`diagnostics/rules.ts`, `correlation.ts`):** `isPlausibleScriptResource()` enforces browser `resourceType === 'script'` (or explicit `.js`/`.mjs`/`.cjs` extension when absent), explicitly rejecting `.css`, images, fonts, and beacons so unrelated resource failures can never downgrade or explain `ReferenceError`. Budget exhaustion without an identified script reports inspection conditions cautiously instead of fabricating a dependency cause.
- **Scan-wide budget exhaustion aggregation (`diagnostics/budget-summary.ts`, `crawler.ts`, `fingerprint.ts`):** `BudgetExhaustionTracker` aggregates `request_limit`, `byte_limit`, `time_limit`, `screenshot_limit`, `url_inventory_limit`, `queue_size_limit`, and `link_check_limit` into **one** `resource_limit` limitation per category (with exact `blockedAttempts`, `configuredMax`, `countedUsage`, `firstAffectedPage`, capped `affectedPages`/`sampleResources`, and `pagesPartial`/`pagesUnattempted` on `CrawlProgress`).
- **Refined soft-404 & specific diagnostic templates (`soft-404.ts`, `descriptions.ts`):** Eliminated bare `\b404\b` title false positives (e.g., `"HEAD 404 Fallback OK"`) with zero hardcoded URL exceptions, requiring ≥ 2 contextual missing-page signals and excluding incomplete renders (`< 25` chars) and docs/fallback pages. Specialized `descriptions.ts` templates for HTTP `404`/`410`, `5xx`, DNS, TLS, redirect loops, timeouts, `proxy_error`, and `resource_limit`.
- **Safe crawl optimizations:** Dirty-checked `buildFindingGroups()` inside `crawler.ts`, throttled `onProgress` writes (`500ms` unless page/link counts changed) in `run-service.ts`, and skipping `observationWindowMs`/`afterRender` after immediate transport-level nav failure or budget exhaustion.
- **Diagnostic benchmark suite (`packages/engine/src/benchmark/`):** 7-group (`A`–`G`) controlled local fixture suite + 3-run repeatability across 5 targets, runnable via `npm run benchmark` (`--out <path>` for JSON report).

## Phase 3A Accessibility Module Architecture (`packages/engine/src/accessibility/`)

- **Reusable module envelope (`packages/shared/src/modules.ts`):** `TestModuleResultSchema` records per-module `moduleId`, `enabled`, `config`, `version`, `status`, `durationMs`, `coverage`, `findingCount`, `limitations`, `summary`, and `failureReason` so future Phase 3B+ modules reuse one uniform contract.
- **Direct local `axe-core@4.14.1` execution (`runner.ts`):** Reads `node_modules/axe-core/axe.min.js` once in memory and executes inside the already-loaded guarded page via `frame.evaluate()` — zero CDN requests, zero extra pages/popups (keeping `browser-guard.ts`'s popup blocker 100% intact). Runs main frame + verified same-origin iframes only (`iframes: false`), counting `crossOriginFramesSkipped` and `inaccessibleFramesSkipped`. Enforces independent `15s` timeout + `abortSignal` cancellation; failures never erase core diagnostic findings.
- **Mapping & sanitization (`mapper.ts`):** Maps `violations` → `detected_issue`, `incomplete` → `potential_issue`, `best-practice`-only rules → `informational` (never inflating WCAG violation totals). Preserves raw `axeImpact` (`null` → `info` / `Unrated`), extracts real measured contrast ratios directly from axe check `data`, attaches deterministic remediation templates + generic HTML examples (always rendered as plain text), and sanitizes HTML excerpts (`value`/`data-token`/`data-csrf`/URLs redacted, `<= 500` chars).
- **Non-invasive element evidence (`evidence.ts`):** Read-only `getBoundingClientRect()` + `page.screenshot({ clip })` inside the current viewport without mutating target DOM styles/attributes. Caps at `10` crops/page, `25`/crawl, and `25 MB` total crawl screenshots; skips ambiguous/nested-frame/shadow-DOM/off-screen elements cleanly.
- **Cross-page aggregation (`aggregate.ts`):** SHA-256 rule grouping + normalized element subgroups (`a11y_<fingerprint>`), excluding `inapplicable` rules from pass counts.
- **Persistence & endpoints (`apps/api` `0.4.0-phase3b1`):** Stores `accessibility.json` atomically in `data/crawl-pages/<runId>/`, compact `accessibilitySummary` & `moduleResults` on parent `data/runs/<runId>.json`, and serves `GET /api/runs/:runId/accessibility` (`bucket`, `severity`, `ruleId`, `wcagLevel`, `page`, `q`) plus element crop PNGs via `/api/runs/:runId/artifacts/:artifactId`.

## Phase 3B.1 Responsive Module, Iframe Accuracy & Unified Outcomes

- **Empty/loading/sandboxed iframe handling (`packages/engine/src/accessibility/`):** `isSameOriginContentFrame()` and `probeFrameMeaningfulness()` avoid blind `about:blank` bypasses and skip empty auxiliary/loading frames (`emptyFramesSkipped`, `loadingFramesSkipped`). Pure Playwright `getHostingFrameMeta()` checks `ElementHandle.getAttribute('sandbox')` immediately so `<iframe sandbox="">` never hangs `frame.evaluate()`. Meaningful same-origin iframes record `frameUrl`, `frameSelector`, `frameIndex`, and `frameTitle` and stay separated during cross-page aggregation.
- **Unified multi-module outcomes (`packages/shared/src/modules.ts`):** `computeUnifiedModuleOutcomes()` emits `overallOutcome` and `moduleOutcomes` (`core`, `accessibility`, `responsive`) alongside `executionStatus` and `inspectionCoverage`, preventing an enabled failing module from being masked by a passing core scan. UI summaries rename `"Detected Website Issues"` → `"Core Diagnostic Issues"`.
- **Responsive testing engine (`packages/engine/src/responsive/`):**
  - `checks.ts` — Read-only bounded DOM/geometry inspection (`1,500` nodes, `250` overlap pairs, `2 CSS px` tolerance) covering `horizontal_overflow`, `oversized_element`, `unbroken_text_overflow` (catching non-clipped block elements whose `scrollWidth` spills past the layout viewport), `fixed_control_overflow`, `clipped_content`, `potential_overlap` (`elementsFromPoint()` hit-testing), and `viewport_meta`. Accounts for Chromium `isMobile: true` auto-expanded `window.innerWidth` via `effectiveVpW = Math.min(vpW, PROFILE_W, visVpW)` when `metaStatus === 'present_responsive'`.
  - `runner.ts` — `isExactPrimaryDesktopMatch()` reuses the primary `1280×720 @1x` desktop page and PNG without re-navigating; secondary profiles launch fresh isolated guarded `BrowserContext`s sharing `resources.browser`, `resources.guardProxy`, `CrawlBudget`, and the `25 MB` screenshot storage cap via baseline-first scheduling.
  - `aggregate.ts` — SHA-256 `resp_<16hex>` fingerprinting across pages and viewports, building `ResponsiveRunPayload`, matrix stats, and `TestModuleResult`.
- **Persistence & endpoints (`apps/api` `0.4.0-phase3b1`):** Stores `responsive.json` atomically in `data/crawl-pages/<runId>/`, compact `responsiveSummary`/`overallOutcome`/`moduleOutcomes` on parent `data/runs/<runId>.json`, and serves `GET /api/runs/:runId/responsive` (`viewport`, `severity`, `classification`, `checkId`, `page`, `q`) plus viewport PNGs via `/api/runs/:runId/artifacts/:artifactId`.
- **Dashboard overlays (`apps/web`):** `ResponsiveResultsView.tsx` renders unmodified PNG screenshots with toggleable read-only SVG bounding-box overlays (`viewBox` in CSS px matching the profile dimensions) and an expandable lightbox.

## Phase 3B.1.1 Scan Planning, Accounting & Diagnostic Refinement

- **Unified scan plan (`packages/shared/src/scan-plan.ts`, `packages/engine/src/crawl/scan-planner.ts`):** `Quick` (`400` req), `Balanced` (`1,200` req), `Comprehensive` (`3,000` req), and `Custom` strategies inside finite server-enforced hard limits (`50` pages / `3` depth / `4,000` req / `200 MB` / `900s` / `75 MB` screenshots). Supports per-module coverage (`all_eligible`, `representative`, `explicit_urls` strictly constrained to scope), deterministic planning reservations with unused-allowance redistribution, and `estimateScanWorkload()`.
- **Structured resource accounting (`CrawlBudget.toResourceAccounting()`):** Tracks `topLevelNavigationAttempts`, `routedRequestAttempts`, `browserAllowedRequests`, `browserBlockedBeforeSend`, `guardedFetchAttempts`, `observedHttpResponses`, `redirectHopsFollowed`, `proxyConnectionsAccepted/Blocked`, `budgetUnitsConsumed`, `bytesTransferred/Forwarded`, and `screenshotBytesStored`. DNS/scope validation now precedes budget consumption in `browser-guard.ts`; final `syncProgressStats(true)`, `terminationReason`, `inspectionCoverage`, and `coverageSummary` run strictly **after** responsive completes.
- **Responsive diagnostic refinement (`packages/engine/src/responsive/checks.ts`):** Correlates `horizontal_overflow` with its matching primary `oversized_element` and inheriting descendant text blocks under `relatedObservations[]` (leaving independent media/containers separate) and skips provably same-destination composite card/stretched-link overlaps.
- **API (`0.5.0-phase3b11`):** Accepts optional `scanPlan` on `POST /api/runs`, syncs strategy limits immediately on queued crawl records, persists `scanPlanRequested`, `moduleCoverageSummaries`, and `resourceAccounting` backward-compatibly (`null`/`[]` defaults on legacy records).

## Phase 3B.2–3B.2.1 Cross-Browser Compatibility Architecture (`packages/engine/src/cross-browser/`)

- **Contracts (`packages/shared/src/cross-browser.ts`, `CROSS_BROWSER_MODULE_VERSION = '1.1.0'`):** `BrowserEngineId` (`chromium | firefox | webkit`), `BrowserEngineAvailability`, `CrossBrowserConfig`, `RequestOutcomeKind`, `CrossBrowserFindingScope`, `CrossBrowserRequestRecord`, `ComparisonEngineOutcome`, `CrossBrowserPageEngineCell` (`requestRecords`), `CrossBrowserFindingGroup` (`scopeKind`, `classificationReason`, `comparisonOutcomes`, `isDuplicateOfCore`), `CrossBrowserSummary` (independent per-page `fullyAnalyzedPages` / `partiallyAnalyzedPages` / `unattemptedPages`, plus `browserSpecificIssueGroups` and `sharedIssueGroups`), `CrossBrowserEngineMetrics` (honest `bytesTransferred: null` shared proxy attribution), and `CrossBrowserRunPayload`.
- **Availability (`availability.ts`):** Checks local Playwright executable existence (with optional `probeLaunch: true` real launch probe, 60s cache, zero auto-downloads). Distinguishes `available`, `not_installed`, `launch_failed`, and `unsupported_host`.
- **Outcome attribution (`context.ts`, `browser-guard.ts`, `network-failures.ts`, `runner.ts`):** `browser-guard.ts` fires `onBlockedRequest` with the exact Playwright `Request` object inside `blockRoute()`. `context.ts` stores `reasonCode` + normalized `RequestOutcomeKind` in a `WeakMap<object>` (plus 5s fallback), records `requestRecords` (capped at `400`/page, never overwriting `blocked_*` outcomes), and tracks teardown phase (`cancelled`/`timeout`).
- **Comparison & grouping (`checks.ts`, `aggregate.ts`):** Extracts normalized observations from each engine's findings and desktop geometry, compares only completed cells, never labels single-engine errors as browser-specific, treats document-title differences as `informational`, normalizes engine-specific error strings (`net::ERR_FAILED`, `NS_ERROR_FAILURE`, `Blocked by Web Inspector`, etc.) by attributed outcome into single `scan_limitation` groups (`policy_or_scanner_limitation`, `severity: 'info'`), classifies ambiguous allowed transport errors conservatively as `potential_issue` (`Needs Verification`), marks absent comparison requests as `not_observed` (never assumed HTTP `200`), separates `shared_across_engines` (`isDuplicateOfCore`) from `browser_specific` compatibility findings, and groups cross-page signatures under SHA-256 `xb_<16hex>` IDs.
- **Accessibility partial-coverage wording (`accessibility/aggregate.ts`, `scan-planner.ts`, `crawler.ts`):** Distinguishes skipped cross-origin/inaccessible frames on fully scanned pages (`"All N page(s) analyzed (M cross-origin/inaccessible frame(s) skipped)"`) from unattempted pages.
- **Execution (`runner.ts`, `runner.ts` top-level, `crawler.ts`):** Reuses primary Chromium `1280×720 @1x` results/screenshots when matched; launches each secondary engine `Browser` once per run with fresh isolated `BrowserContext` per page (`en-US`, `America/New_York`, `light`, `ignoreHTTPSErrors: false`, `serviceWorkers: 'block'`, `acceptDownloads: false`) sharing `guard-proxy`, `CrawlBudget`, and screenshot storage cap.
- **API (`0.6.1-phase3b21`):** Stores `cross-browser.json` atomically in `data/crawl-pages/<runId>/`, serves `GET /api/browsers` (`?probe=true`) and `GET /api/runs/:runId/cross-browser` (`engine`, `severity`, `classification`, `checkId`, `page`, `q`), and authorizes PNG artifacts in `getArtifactFilePath()`.

## Phase 3C Website Performance Architecture (`packages/engine/src/performance/`)

- **Contracts (`packages/shared/src/performance.ts`, `PERFORMANCE_MODULE_VERSION = '1.0.0'`):** `PerformanceConfig` (`mode: 'lightweight' | 'detailed'`, `profiles`, `repeats` 1–3, `includeFilmstrip`), `PerformanceScoreStatus` (`valid | qualified | withheld | incomplete | unavailable | failed`), `PerformanceRunPayload`, `PerformancePageProfileResult`, `PerformanceOpportunityGroup` (`perf_<16hex>` IDs with **max — never summed** savings), `PerformanceSummary`, `PERFORMANCE_LAB_DISCLAIMER`, `PERFORMANCE_INP_NOTE`, `PERFORMANCE_MAX_RESOURCES_PER_PAGE = 250`, `PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN = 5 MB`, and `PERFORMANCE_MAX_FILMSTRIP_FRAMES = 8`. Extends `ModuleOutcomeStatusSchema` with `'opportunity'` so performance opportunities do not flip passing core scans to `issues_found`.
- **Mode A — Lightweight (`lightweight.ts`):** Zero-extra-HTTP-request instrumentation registered before primary Chromium navigation via `addInitScript` (`PerformanceObserver` for `paint`, `largest-contentful-paint`, `layout-shift`, `longtask`, plus `NavigationTiming` and `ResourceTiming`). Computes exact session-window CLS (`computeSessionWindowCls()`), resource category breakdowns (`transfer` vs `decoded` bytes), and waterfall entries correlated with `requestRecords` (keeping `INP = null` and `lighthouseScore = null`).
- **Mode B — Detailed Lab Audit (`cdp-guard.ts`, `lighthouse-runner.ts`):** Detects locally installed `lighthouse@13.9.1` (`onlyCategories: ['performance']`, `Apache-2.0`, exact pin; zero CDN/CrUX/PSI). Launches Chromium with a `127.0.0.1`-only CDP port protected at **both** Layer 1 (`guard-proxy.ts` HTTP `upgrade` / `sec-websocket-key` `403` `WEBSOCKET_BLOCKED`) and Layer 2 (`cdp-guard.ts` `Target.setAutoAttach`, `Fetch.enable` with `handleAuthRequests: true` + `Request`/`Response` stages for `3xx` hop scope validation, `Browser.setDownloadBehavior('deny')`, popup closure, `Page.addScriptToEvaluateOnNewDocument` WebSocket stub + `Network.setBlockedURLs`, `429` stop, shared `CrawlBudget`, and `5 MB` filmstrip evidence cap). Uses LH 13 consolidated `*-insight` audit IDs (`render-blocking-insight`, `image-delivery-insight`, `document-latency-insight`, etc.) + diagnostics, supports `repeats` median + min/max, and returns `score: null` (never `0`) on budget exhaustion, rate limit, cancellation, or error.
- **API (`0.7.0-phase3c`):** Stores `performance.json` atomically in `data/crawl-pages/<runId>/`, persists nullable `performanceConfig`/`performanceSummary` on parent `data/runs/<runId>.json`, and serves `GET /api/performance/status` and `GET /api/runs/:runId/performance`.

## API Endpoints

- `GET /api/health` — Live server health, active run ID, `externalScanEnabled`, `siteCrawlEnabled`, and real demo fixture reachability probe.
- `GET /api/browsers` — Local Playwright Chromium, Firefox, and WebKit availability (`?probe=true` for live launch verification; never auto-downloads).
- `GET /api/performance/status` — Local Lighthouse 13 availability, module version, and honest laboratory disclaimers (zero auto-downloads).
- `GET /api/targets` — Authorized single-page demo targets (`24` total: `healthy-demo`, `faulty-demo`, Accessibility Fixtures A/B/D/E + `a11y-iframes-demo`, Responsive Fixtures A/B/C/D/F, Cross-Browser Fixtures A–E, and Performance Fixtures A–F & H).
- `POST /api/runs` — Queue and execute `mode: 'demo'`, `mode: 'url'`, `mode: 'crawl'` (`url` + `authorized: true` or `fixtureId: 'multipage-demo' | 'a11y-multipage-demo' | 'responsive-multipage-demo' | 'heavy-multipage-demo' | 'xb-multipage-demo'`), or legacy `{ targetId }`, with optional `accessibility`, `responsive`, `crossBrowser`, `performance`, and `scanPlan` configs (`202 Accepted`, `400` invalid/rejected, `409` scan active).
- `POST /api/runs/:runId/cancel` — Abort the active run, trigger resource cleanup, preserve completed pages, and mark `executionStatus: 'cancelled'` (`siteOutcome: 'inconclusive'` if partial pages exist).
- `GET /api/runs` — List persisted run summaries (newest first).
- `GET /api/runs/:runId` — Fetch full run record.
- `GET /api/runs/:runId/pages/:pageId` — Fetch full child `CrawlPageRecord`.
- `GET /api/runs/:runId/links` — Fetch grouped broken-link & skipped inventory (optional `?status=` and `?q=`).
- `GET /api/runs/:runId/groups` — Fetch grouped diagnostic findings (optional filters).
- `GET /api/runs/:runId/accessibility` — Fetch aggregated accessibility report, rule groups, page reports, passed/inapplicable rule IDs, and manual review checklist.
- `GET /api/runs/:runId/responsive` — Fetch aggregated responsive layout report, page-profile matrix, overlay coordinates, and filtered viewport finding groups.
- `GET /api/runs/:runId/cross-browser` — Fetch desktop cross-browser comparison report, engine availability/metrics, Page × Browser matrix, and filtered finding groups.
- `GET /api/runs/:runId/performance` — Fetch performance audit report (Mode A lightweight metrics / Mode B Lighthouse 13 results, opportunities, resource breakdown, waterfall, and filmstrip evidence).
- `GET /api/runs/:runId/artifacts/:artifactId` — Stream PNG screenshot (`image/png`, `X-Content-Type-Options: nosniff`).

## Future Database Migration Path

`apps/api/src/storage/repository.ts` defines the `RunRepository` interface (`createRun`, `updateRun`, `getRun`, `listRuns`, `saveArtifact`, `getArtifactPath`). Moving from JSON files to SQLite (or Postgres for SaaS) requires implementing this interface in a new repository class without changing `packages/engine`, API routes, or `apps/web`.
