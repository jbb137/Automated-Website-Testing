# Testing Strategy — SiteLens QA

## Philosophy

Tests verify real behavior against real local HTTP servers and real Chromium — never mocked-away engine results or weakened assertions.

## Test Layers

| Layer                        | Location                        | Runner                             | What It Verifies                                                                                                                                                                                        |
| ---------------------------- | ------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema & Contract Unit Tests | `packages/shared/src/*.test.ts` | Vitest                             | Zod schemas, UUID validators, `DEMO_TARGETS` allowlist, rejection of arbitrary URLs                                                                                                                     |
| Engine Integration Tests     | `packages/engine/src/*.test.ts` | Vitest + real Chromium             | Navigation, early listener capture, console errors, uncaught exceptions, HTTP 404 vs. transport `requestfailed`, PNG screenshot validity, timeout/error handling, browser cleanup                       |
| API Integration Tests        | `apps/api/src/*.test.ts`        | Vitest + Supertest + real engine   | `/api/health`, `/api/targets`, `POST /api/runs` validation (`400`), duplicate lock (`409`), polling to terminal state, PNG artifact streaming (`nosniff`), path-traversal rejection, persistence reload |
| Frontend Component Tests     | `apps/web/src/*.test.tsx`       | Vitest + Testing Library (`jsdom`) | Loading, empty, passed, issues-found, engine-error, and API-offline states; category filters; launcher interaction                                                                                      |
| End-to-End Dashboard Test    | `tests/e2e/*.spec.ts`           | Playwright Test                    | Full user flow: dashboard health → Healthy Demo scan → Faulty Demo scan → screenshot display → Run History persistence                                                                                  |

## Controlled Demonstration Fixture Expectations

| Target ID      | URL                             | Expected `executionStatus` | Expected `siteOutcome` | Expected HTTP Status | Expected Findings                                                                                                                          | Screenshot                     |
| -------------- | ------------------------------- | -------------------------- | ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `healthy-demo` | `http://127.0.0.1:4174/healthy` | `completed`                | `passed`               | `200`                | `0` findings                                                                                                                               | Valid PNG (`1280×720`)         |
| `faulty-demo`  | `http://127.0.0.1:4174/faulty`  | `completed`                | `issues_found`         | `200`                | `3` findings: `console_error` (medium), `uncaught_exception` (high), `http_error` HTTP `404` on `/assets/missing-hero-banner.png` (medium) | Valid PNG showing broken image |

Note: `packages/engine/src/runner.test.ts` also spins up temporary in-test HTTP endpoints (not exposed in `DEMO_TARGETS`) to test:

- A socket-destroyed request (`requestfailed` transport failure → `network_failure`).
- An unreachable port / navigation failure (`inconclusive`, never `passed`).
- A simulated engine failure inside screenshot capture (`evidence_error` → `inconclusive`).

## Commands

```powershell
# Run typecheck, lint, format check, all Vitest suites, and production build
npm run check

# Run only unit + integration tests
npm run test

# Run dashboard end-to-end tests
npm run test:e2e
```

## Manual Verification Checklist

1. Run `npm run dev` and open http://127.0.0.1:5173.
2. Confirm the sidebar Health Indicator shows **API Online** and **Demo Site Ready**.
3. Select **Healthy Storefront Demo** and click **Run Scan**:
   - Status transitions `Running` → `Passed`.
   - HTTP Status `200 OK`, title `Northwind Books — Healthy Demo`, `0` findings.
   - Real storefront screenshot renders cleanly and expands when clicked.
4. Select **Faulty Diagnostics Demo** and click **Run Scan**:
   - Status transitions `Running` → `Issues Found`.
   - `3` findings appear: `console_error`, `uncaught_exception`, and `http_error` (`404`).
   - Category filter tabs filter accurately; expanding a finding reveals structured evidence.
   - Screenshot shows the broken image matching the HTTP `404` finding.
5. Open **Run History** and confirm both runs appear and can be reopened.
6. Refresh the page and confirm Run History persists from `data/runs/`.
