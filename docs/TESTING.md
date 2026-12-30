# Testing Strategy — SiteLens QA

## Philosophy

Tests verify real behavior against real local HTTP servers and real Chromium — never mocked-away engine results or weakened assertions. Automated tests never hit arbitrary third-party websites.

## Test Layers

| Layer                                   | Location                                                       | Runner                             | What It Verifies                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------- | -------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema, URL Policy & Privacy Unit Tests | `packages/shared/src/*.test.ts`                                | Vitest                             | Zod schemas, UUID validators, `DEMO_TARGETS`, URL syntax validation, apex ↔ `www.` scope, query/fragment/path/nested-URL/JWT/Bearer/email/cookie/ANSI sanitization, Phase 1 legacy JSON compatibility                                                                                                                                                                                                                       |
| Guard Proxy & Security Tests            | `packages/engine/src/security/guard-proxy.test.ts`             | Vitest + real Chromium             | IPv4/IPv6/IPv4-mapped/NAT64 blocking, mixed DNS rejection, HTTP `407` proxy auth, loopback bypass prevention (`0` hits on local server), DNS-rebinding prevention                                                                                                                                                                                                                                                           |
| Engine Core Integration Tests           | `packages/engine/src/runner.test.ts`, `phase2a-engine.test.ts` | Vitest + real Chromium             | Healthy/Faulty fixtures, `requestfailed` vs `http_error`, delayed JS errors, `403`/`429` classification, browser-initiated `fetch`/`img`/`iframe` blocking, redirect chains/loops/cross-domain blocks, `POST` blocking, request cap, `abortSignal` cancellation cleanup                                                                                                                                                     |
| Phase 2A.1 Correlation & Scenario Tests | `packages/engine/src/phase2a1-scenarios.test.ts`               | Vitest + real Chromium             | Standalone `ERR_ABORTED` (`potential_issue`), HTTP `202` alone vs. multi-signal challenge, Scenarios A/B/C grouping, coexistence of genuine JS `TypeError` & HTTP `404` alongside blocked `POST`, minimal legit page, non-critical analytics `POST`, console privacy sanitization, subresource/iframe redirect & `route.fetch()` guard-proxy proof                                                                          |
| Phase 2B Crawl & Link-Checker Tests     | `packages/engine/src/phase2b-crawl.test.ts`                    | Vitest + real Chromium             | Exact origin+path scope, relative/base normalization, exclusions, `robots.txt`, third-party storage/challenge error classification, redirect `window.location` fix, `guardedFetch` proxy loopback block, full `/multipage/` BFS crawl (`unsafeActionHits === 0`, `queryParamHits === 0`, `HEAD → GET` fallbacks, duplicate broken-link grouping, `429` stop, `maxPages`, mid-crawl cancellation preserving partial results) |
| Phase 2C Diagnostics & Grouping Tests   | `packages/engine/src/phase2c-diagnostics.test.ts`              | Vitest + real Chromium             | Recurring `requestStorageAccess` grouping, first-party vs third-party & distinct script separation, `ReferenceError: wp is not defined` (missing script, blocked script, standalone), critical start-page vs medium secondary `404`, soft-404 vs healthy docs article, dynamic fingerprint normalization, `excludedPaths` (`0` hits), live progress sync, pre-2C legacy JSON compatibility                                  |
| Phase 2D Reliability & Accuracy Tests   | `packages/engine/src/phase2d-reliability.test.ts`              | Vitest + real Chromium             | Proxy `CONNECT` failure consolidation (`proxy_error`), `isPlausibleScriptResource` CSS rejection, `BudgetExhaustionTracker` aggregation (`resource_limit`), `"HEAD 404 Fallback OK"` soft-404 regression, HTTP `404` non-boilerplate templates, `guard-proxy` explicit `502` + `X-SiteLens-Proxy-Limit` `429` tag, request-budget exhaustion crawl                                                                          |
| Phase 2D Diagnostic Benchmark Suite     | `packages/engine/src/benchmark/` (`npm run benchmark`)         | tsx + real Chromium                | 7 groups (`A`–`G`): healthy, known defects, recurring defects, false-positive resistance, network/scanner failures, resource exhaustion/cancellation + follow-up scan, scope/exclusions; 3-run repeatability across 5 targets; precision/recall, classification/grouping/occurrence accuracy                                                                                                                                |
| API Integration Tests                   | `apps/api/src/*.test.ts`                                       | Vitest + Supertest + real engine   | `/api/health`, `/api/targets`, `POST /api/runs` (demo, external URL, `mode: 'crawl'`), `authorized: true`, `URL_POLICY_REJECTED` (`400`), duplicate lock (`409`), `POST /api/runs/:id/cancel`, `GET /api/runs/:id/pages/:pageId`, `GET /api/runs/:id/links`, startup `recoverInterruptedRuns()`, PNG streaming (`nosniff`), legacy JSON backward compatibility                                                              |
| Frontend Component Tests                | `apps/web/src/*.test.tsx`                                      | Vitest + Testing Library (`jsdom`) | 3-mode switching (`Demo Fixtures`, `Website URL`, `Site Crawl`), validation/checkbox gating, privacy advisory, grouped findings, `Configured Checks Completed`, `Site Crawl` page inspection modal & broken-link grouping, `engine_error`, API-offline state                                                                                                                                                                |
| End-to-End Dashboard Test               | `tests/e2e/*.spec.ts`                                          | Playwright Test                    | Full workflow on isolated ports (`4184`/`3011`/`5183`): Healthy → Faulty → Website URL loopback rejection → full `multipage-demo` Site Crawl → inspect crawled page modal → Broken Links tab → Run History & reload persistence                                                                                                                                                                                             |

## Controlled Demonstration Fixture Expectations

| Target ID        | URL                                | Expected `executionStatus` | Expected `siteOutcome` | Expected Coverage         | Expected Key Metrics                                                                                                                                                                  |
| ---------------- | ---------------------------------- | -------------------------- | ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `healthy-demo`   | `http://127.0.0.1:4174/healthy`    | `completed`                | `passed`               | `full`                    | `0` detected issues                                                                                                                                                                   |
| `faulty-demo`    | `http://127.0.0.1:4174/faulty`     | `completed`                | `issues_found`         | `full`                    | `3` detected issues (`console_error`, `uncaught_exception`, `http_error` 404)                                                                                                         |
| `multipage-demo` | `http://127.0.0.1:4174/multipage/` | `completed`                | `issues_found`         | `partial` (`depth_limit`) | `11` discovered/attempted (`7` inspected, `4` failed/restricted/loop), `5` unique detected issues, `2` limitations, `3` unique broken destinations (`4` occurrences), `0` unsafe hits |

### `/multipage/` Expected Deterministic BFS Discovery Order (`maxDepth: 2`, `maxPages: 25`)

- **Depth 0:** `/multipage/`
- **Depth 1:** `/multipage/about`, `/multipage/docs/guide` (`<base href="/multipage/docs/">`), `/multipage/old-path` (`302` → `/multipage/nested/deep/target.html`; alias NOT re-crawled)
- **Depth 2:** `/multipage/missing-404` (`404`), `/multipage/docs/sub/page.html`, `/multipage/faulty-page` (JS `TypeError` + missing image `404`), `/multipage/gone-410` (`410`), `/multipage/redirect-loop-a` (stopped loop), `/multipage/restricted-403` (`403` limitation), `/multipage/nested/deep/sibling.html` (reached via relative link from redirected deep target)
- **Depth 3 (checked as links only, not crawled):** `/multipage/depth-3` (`200`), `/multipage/uncrawled-broken-404` (`404` confirmed via `GET`), `/multipage/head-lie-405` (`405` → `200` `GET` fallback), `/multipage/head-false-404` (`404` → `200` `GET` confirmation)
- **Excluded / Skipped:** `/multipage/search?q=books&sort=asc` (`query_string_skipped`), `/multipage/download.pdf` (`non_html_extension`), `/multipage/logout` & `/multipage/action/delete-item?id=1` (`excluded_auth_or_action`, `0` hits), `mailto:`/`tel:`/`javascript:` (`unsupported_scheme`), `https://external-example.invalid/info` (`out_of_scope`)

## Commands

```powershell
# Run typecheck, lint, format check, all Vitest suites, and production build
npm run check

# Run only unit + integration tests
npm run test

# Run dashboard end-to-end tests (uses dedicated ports 4184 / 3011 / 5183)
npm run test:e2e
```

## Manual Verification Checklist (Phase 2B)

1. Restart `npm run dev` (so the running server picks up Phase 2B changes) and open http://127.0.0.1:5173.
2. Confirm sidebar shows `Local Alpha · Phase 2B` and footer shows `v0.2.2-phase2b`.
3. Run **Healthy Storefront Demo** → `Passed`, **`Configured Checks Completed`**, `0` Detected Website Issues.
4. Run **Faulty Diagnostics Demo** → `Issues Found`, **`Configured Checks Completed`**, `3` Detected Website Issues.
5. Switch to **Site Crawl**, keep **Controlled Multi-Page Fixture (Local)** selected, choose **Standard (25 pages max)** and **Depth 2**, and click **Run Scan**.
6. Verify **Completed to Depth Limit**, `7 / 11` inspected/discovered, `5` Unique Detected Issues, `2` Limits, `3 / 4` Broken Links (Unique / Total).
7. Click **Inspect Page** on `/multipage/faulty-page` to verify its screenshot, `Discovered From`, and `2` genuine findings.
8. Open **Broken Links & Inventory** → expand `/multipage/missing-404` (`2` source pages) and check `head-lie-405` / `head-false-404` (`Reachable`, confirmed via `GET`), `restricted-403` (`Restricted`), and skipped/out-of-scope entries.
9. Open **Run History** → confirm **`Site Crawl · Demo`**, **`Demo`**, and pre-2A.1 **`Legacy`** badges render cleanly without horizontal overflow.
