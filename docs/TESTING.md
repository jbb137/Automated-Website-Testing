# Testing Strategy — SiteLens QA

## Philosophy

Tests verify real behavior against real local HTTP servers and real Chromium — never mocked-away engine results or weakened assertions. Automated tests never hit arbitrary third-party websites.

## Test Layers

| Layer                          | Location                                                       | Runner                             | What It Verifies                                                                                                                                                                                                                                                                     |
| ------------------------------ | -------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schema & URL Policy Unit Tests | `packages/shared/src/*.test.ts`                                | Vitest                             | Zod schemas, UUID validators, `DEMO_TARGETS`, URL syntax validation, apex ↔ `www.` scope, query redaction, Phase 1 legacy JSON compatibility                                                                                                                                         |
| Guard Proxy & Security Tests   | `packages/engine/src/security/guard-proxy.test.ts`             | Vitest + real Chromium             | IPv4/IPv6/IPv4-mapped/NAT64 blocking, mixed DNS rejection, HTTP `407` proxy auth, loopback bypass prevention (`0` hits on local server), DNS-rebinding prevention                                                                                                                    |
| Engine Integration Tests       | `packages/engine/src/runner.test.ts`, `phase2a-engine.test.ts` | Vitest + real Chromium             | Healthy/Faulty fixtures, `requestfailed` vs `http_error`, delayed JS errors during observation window, `403`/`429` classification, browser-initiated `fetch`/`img`/`iframe` blocking, redirect chains/loops/cross-domain blocks, `POST` blocking, request cap, `abortSignal` cleanup |
| API Integration Tests          | `apps/api/src/*.test.ts`                                       | Vitest + Supertest + real engine   | `/api/health`, `/api/targets`, `POST /api/runs` (demo & external URL), `authorized: true` requirement, `URL_POLICY_REJECTED` (`400`), duplicate lock (`409`), PNG streaming (`nosniff`), query redaction, Phase 1 JSON backward compatibility                                        |
| Frontend Component Tests       | `apps/web/src/*.test.tsx`                                      | Vitest + Testing Library (`jsdom`) | Demo & Website URL mode switching, validation & checkbox gating, `External Website` badge, redirect chain/limitations display, `Policy Blocked` tab, `engine_error`, API-offline state                                                                                               |
| End-to-End Dashboard Test      | `tests/e2e/*.spec.ts`                                          | Playwright Test                    | Full workflow: health → Healthy scan → Faulty scan → expand evidence → filter → modal → Website URL loopback rejection → mode isolation → Run History `Demo` badge & reload persistence                                                                                              |

## Controlled Demonstration Fixture Expectations

| Target ID      | URL                             | Expected `executionStatus` | Expected `siteOutcome` | Expected HTTP Status | Expected Findings                                                                                                                          | Screenshot                     |
| -------------- | ------------------------------- | -------------------------- | ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `healthy-demo` | `http://127.0.0.1:4174/healthy` | `completed`                | `passed`               | `200`                | `0` findings                                                                                                                               | Valid PNG (`1280×720`)         |
| `faulty-demo`  | `http://127.0.0.1:4174/faulty`  | `completed`                | `issues_found`         | `200`                | `3` findings: `console_error` (medium), `uncaught_exception` (high), `http_error` HTTP `404` on `/assets/missing-hero-banner.png` (medium) | Valid PNG showing broken image |

Note: `packages/engine/src/runner.test.ts` and `phase2a-engine.test.ts` spin up temporary in-test HTTP endpoints (not exposed in `DEMO_TARGETS`) to test:

- Socket-destroyed transport failure (`requestfailed` → `network_failure`).
- Unreachable port (`inconclusive`, never `passed`) and simulated screenshot failure (`evidence_error` → `inconclusive`).
- Delayed JS errors during bounded observation window (`2s` external default).
- `401`/`403` (`access_restricted`), `429` (`rate_limited`), `POST` block (`policy_blocked`), redirect chains/loops/cross-domain blocks, request cap, and `abortSignal` cancellation.

## Commands

```powershell
# Run typecheck, lint, format check, all Vitest suites, and production build
npm run check

# Run only unit + integration tests
npm run test

# Run dashboard end-to-end tests
npm run test:e2e
```

## Manual Verification Checklist (Phase 2A)

1. Run `npm run dev` and open http://127.0.0.1:5173.
2. Confirm sidebar shows `Local Alpha · Phase 2A` and bottom-left **Local Environment** shows **Online** and **Ready**.
3. Run **Healthy Storefront Demo** → confirm `Passed`, `Controlled Demo Fixture`, `Nav: ... · Obs: ...`, `"No issues detected in the executed checks"`, and Northwind Books screenshot.
4. Run **Faulty Diagnostics Demo** → confirm `Issues Found`, `3` findings, category filters, JSON evidence expansion, and broken-image screenshot.
5. Switch to **Website URL** mode:
   - Enter `http://127.0.0.1:4174/healthy` → confirm red validation error and **Run Scan** stays disabled even if checked.
   - Enter `https://your-authorized-site.com` (a public site you own or have explicit permission to scan) → check authorization box → click **Run Scan**.
   - Confirm `External Website` badge, redirect chain (if redirected), coverage notes/limitations, findings (if any), and genuine screenshot.
6. Open **Run History** → confirm inline `Demo` and `External` pills, zero horizontal clipping at laptop widths, old Phase 1 records still load, and refreshing preserves history.
