# Testing Strategy — SiteLens QA

## Philosophy

Tests verify real behavior against real local HTTP servers and real Chromium — never mocked-away engine results or weakened assertions. Automated tests never hit arbitrary third-party websites.

## Test Layers

| Layer                                   | Location                                                       | Runner                             | What It Verifies                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema, URL Policy & Privacy Unit Tests | `packages/shared/src/*.test.ts`                                | Vitest                             | Zod schemas, UUID validators, `DEMO_TARGETS`, URL syntax validation, apex ↔ `www.` scope, query/fragment/path/nested-URL/JWT/Bearer/email/cookie/ANSI sanitization, Phase 1 legacy JSON compatibility                                                                                                                                                                                                                      |
| Guard Proxy & Security Tests            | `packages/engine/src/security/guard-proxy.test.ts`             | Vitest + real Chromium             | IPv4/IPv6/IPv4-mapped/NAT64 blocking, mixed DNS rejection, HTTP `407` proxy auth, loopback bypass prevention (`0` hits on local server), DNS-rebinding prevention                                                                                                                                                                                                                                                          |
| Engine Core Integration Tests           | `packages/engine/src/runner.test.ts`, `phase2a-engine.test.ts` | Vitest + real Chromium             | Healthy/Faulty fixtures, `requestfailed` vs `http_error`, delayed JS errors during observation window, `403`/`429` classification, browser-initiated `fetch`/`img`/`iframe` blocking, redirect chains/loops/cross-domain blocks, `POST` blocking, request cap, `abortSignal` cleanup                                                                                                                                       |
| Phase 2A.1 Correlation & Scenario Tests | `packages/engine/src/phase2a1-scenarios.test.ts`               | Vitest + real Chromium             | Standalone `ERR_ABORTED` (`potential_issue`), HTTP `202` alone vs. multi-signal challenge, Scenarios A/B/C grouping (including `ERR_BLOCKED_BY_CLIENT.Inspector` under `METHOD_DISALLOWED`), coexistence of genuine JS `TypeError` & HTTP `404` alongside blocked `POST`, minimal legit page, non-critical analytics `POST`, console privacy sanitization, subresource/iframe redirect & `route.fetch()` guard-proxy proof |
| API Integration Tests                   | `apps/api/src/*.test.ts`                                       | Vitest + Supertest + real engine   | `/api/health`, `/api/targets`, `POST /api/runs` (demo & external URL), `authorized: true` requirement, `URL_POLICY_REJECTED` (`400`), duplicate lock (`409`), PNG streaming (`nosniff`), query redaction, Phase 1 JSON backward compatibility                                                                                                                                                                              |
| Frontend Component Tests                | `apps/web/src/*.test.tsx`                                      | Vitest + Testing Library (`jsdom`) | Demo & Website URL mode switching, validation/checkbox gating, privacy advisory, grouped findings expansion & `Related Grouped Events`, `Needs Verification` / `Limitations` tabs, `engine_error`, API-offline state                                                                                                                                                                                                       |
| End-to-End Dashboard Test               | `tests/e2e/*.spec.ts`                                          | Playwright Test                    | Full workflow on isolated ports (`4184`/`3011`/`5183`): health → Healthy scan → Faulty scan → expand evidence → `Detected Issues` filter → modal → Website URL loopback rejection → mode isolation → Run History `Demo` badge & reload persistence                                                                                                                                                                         |

## Controlled Demonstration Fixture Expectations

| Target ID      | URL                             | Expected `executionStatus` | Expected `siteOutcome` | Expected Coverage | Expected `detectedIssues`                                     |
| -------------- | ------------------------------- | -------------------------- | ---------------------- | ----------------- | ------------------------------------------------------------- |
| `healthy-demo` | `http://127.0.0.1:4174/healthy` | `completed`                | `passed`               | `full`            | `0`                                                           |
| `faulty-demo`  | `http://127.0.0.1:4174/faulty`  | `completed`                | `issues_found`         | `full`            | `3` (`console_error`, `uncaught_exception`, `http_error` 404) |

## Commands

```powershell
# Run typecheck, lint, format check, all Vitest suites, and production build
npm run check

# Run only unit + integration tests
npm run test

# Run dashboard end-to-end tests (uses dedicated ports 4184 / 3011 / 5183)
npm run test:e2e
```

## Manual Verification Checklist (Phase 2A.1)

1. Restart `npm run dev` (so the running server picks up Phase 2A.1 changes) and open http://127.0.0.1:5173.
2. Confirm sidebar shows `Local Alpha · Phase 2A.1`.
3. Run **Healthy Storefront Demo** → `Passed`, `Full Coverage`, `0` Detected Website Issues.
4. Run **Faulty Diagnostics Demo** → `Issues Found`, `Full Coverage`, `3` Detected Website Issues; expand a row to see sanitized evidence.
5. Open **Run History** → confirm previously saved pre-2A.1 records show **`Legacy`** rather than invented classifications.
6. Switch to **Website URL** mode → confirm privacy note is displayed; optionally scan an **authorized public website** you own and inspect **Detected Issues**, **Needs Verification**, **Limitations**, **Info**, and any **Related Grouped Events**.
