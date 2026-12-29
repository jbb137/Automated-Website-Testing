# Project Status — SiteLens QA

**Last Updated:** 2026-12-29  
**Current Milestone:** Phase 2A (Safe Single-Page Real-World Website Testing) — **Complete (Pending User Review & Live Authorized URL Smoke Test)**

## Completed Milestones

- **Phase 0 & Phase 1 (Committed at `d1215b1` → `84ec282` on `main`, synced with `origin/main`):**
  - npm workspaces monorepo (`shared`, `engine`, `demo-site`, `api`, `web`, `tests/e2e`), strict TypeScript `6.0.3`, ESLint `10.17.0`, Prettier `3.10.3`, Vitest `5.1.2`, Playwright `1.66.1`.
  - Controlled local demo fixtures (`/healthy` and `/faulty` on `127.0.0.1:4174`), Express 5 API (`127.0.0.1:3001`), atomic JSON/PNG storage, single-run lock (`409`), dashboard UI, and `.githooks/post-commit` auto-push hook with `SITELENS_SKIP_AUTO_PUSH=1` bypass for agents.

- **Phase 2A — Safe Single-Page Real-World Website Testing (Uncommitted Working Tree — Awaiting Review):**
  - **`packages/shared`:** Added pure `src/url-policy.ts` (syntax validation, port/scheme/credential/local-host checks, apex ↔ `www.` redirect-scope helper, sensitive query-param redaction). Extended `models.ts` with backward-compatible `.default(...)` fields (`sourceType`, `targetId: nullable`, `authorizationConfirmed`, `redirectChain`, `scanLimits`, `limitations`, `observationDurationMs`, `redirectCount`, `access_restricted`, `rate_limited`, `policy_blocked`) and union `CreateRunRequestSchema`.
  - **`packages/engine/src/security`:**
    - `ip-check.ts`: IPv4/IPv6 CIDR classifier (including IPv4-mapped IPv6, NAT64, 6to4, Teredo, CGNAT, link-local metadata) + single DNS validation rejecting mixed public/private records.
    - `guard-proxy.ts`: Authenticated per-run local HTTP + HTTPS `CONNECT` forward proxy on `127.0.0.1:0` with `timingSafeEqual` auth, pinned-IP sockets (zero DNS rebinding), method/port enforcement, and byte/connection caps.
    - `browser-guard.ts`: Hardened Chromium args (`--proxy-bypass-list=<-loopback>`, `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`, `--disable-quic`), popup closer, WebSocket blocker, `serviceWorkers: 'block'`, `acceptDownloads: false`, manual hop-by-hop top-level redirect validation (loop detection, max `5` hops, apex ↔ `www.` scope), observational method restriction (`GET`/`HEAD`/`OPTIONS`), and request cap (`150`).
  - **`packages/engine`:** Added bounded post-load observation window (`2s` external / `0.1s` demo), real-world error classification (`401`/`403` → `access_restricted`, `429` → `rate_limited`, DNS/TLS/timeout/redirect-loop), `abortSignal` cancellation, and deduplication of policy-blocked events.
  - **`apps/api`:** Added `externalScanEnabled` + `externalScanLimits` in config & `/api/health`, synchronous pre-flight URL + DNS validation (`400 URL_POLICY_REJECTED`), `authorized: true` enforcement, redacted URL persistence, and full compatibility with saved Phase 1 JSON records.
  - **`apps/web`:** Added `Demo Fixtures` | `Website URL` mode switch, URL validation feedback, mandatory ownership/permission checkbox (resets on submit/mode switch/history reopen), scope/limit summary panel, `Controlled Demo Fixture` vs `External Website` badges, redirect chain panel, coverage limitations banner, `Nav` vs `Obs` timing readout, `"No issues detected in the executed checks"` wording, new filter tabs (`Restricted`, `Rate Limited`, `Policy Blocked`), and inline Run History `Demo`/`External` pills (zero overflow at `1144px`).
  - **Docs:** Added `docs/NETWORK_SAFETY.md`; updated `AGENTS.md`, `README.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, and this status file.

## Issues Found & Fixed During Phase 2A

1. **Playwright `context.route()` redirect gap:** Real-Chromium loop testing caught that `route.fulfill({ response })` for a `302` hands subsequent hops back to Chromium outside `context.route()`. Updated `browser-guard.ts` to follow top-level `3xx` redirects manually hop-by-hop via `route.fetch({ url, maxRedirects: 0 })` so every hop is re-validated.
2. **Syntax validation port override:** `validateExternalUrlWithDns` called `validateExternalUrlSyntax` without forwarding `options.allowedPorts`, blocking test-server ephemeral ports. Added optional `allowedPorts` parameter and reordered local/private-IP checks before port checks for clearer user error messages.
3. **ESLint 10 rules:** Replaced control-char regex in `url-policy.ts` with a pure `charCodeAt` loop and removed redundant initial assignment.
4. **Run History overflow at `1144px`:** Live browser QA caught an `81px` horizontal overflow from the added `Type` column. Moved `Demo`/`External` inline next to the target name and kept mode-switch + `Run Scan` grouped cleanly (`scrollWidth === clientWidth === 822px` verified at `1144px`).

## Known Limitations / Not Yet Verified

- **No live third-party website has been scanned yet** (automated tests run strictly offline against local fixtures so we never touch unauthorized sites). User should perform a manual smoke test against an authorized public website they own or approve.
- Phase 2B features intentionally excluded: full-site crawling, broken-link traversal, accessibility, performance audits, cross-browser/device suites, visual diffs, AI, auth, DB migration.

## Next Steps (Awaiting User Approval)

1. User runs the manual Phase 2A verification steps (including one authorized public website scan).
2. Create an approved local Git checkpoint commit for Phase 2A (bypassing auto-push unless push is also approved).
3. Plan Phase 2B (same-origin crawling & broken-link detection) once Phase 2A is signed off.
