# Network Safety Policy — SiteLens QA (Phase 2A)

SiteLens QA implements a **defense-in-depth outbound network boundary** before allowing single-page inspections of external websites in **Website Scan Mode**.

## Why Input Validation Alone Is Not Enough

Checking a URL string or doing one DNS lookup before `page.goto()` is vulnerable to:

1. **DNS rebinding / TOCTOU:** Hostname resolves to a public IP during validation, then swaps to `127.0.0.1` when Chromium opens the socket.
2. **Chromium implicit loopback bypass:** Chromium skips proxies for `localhost`, `127.0.0.1`, and `[::1]` unless overridden.
3. **Browser-initiated subresources, scripts, and redirects:** JavaScript `fetch()`, `<img>`, `<iframe>`, or `3xx` redirects can target internal services or unrelated domains.
4. **Playwright route redirect limitation:** `context.route()` is **not** re-invoked for subsequent redirect hops followed internally by Chromium.

## Two-Layer Enforcement Architecture (`urlPolicy: 'strict_public'`)

### Layer 1 — Per-Run Authenticated Local Guard Proxy (`packages/engine/src/security/guard-proxy.ts`)

- Pure Node.js (`node:http`, `node:net`, `node:dns`, `node:crypto`) forward proxy supporting HTTP requests and HTTPS `CONNECT` tunnels.
- Binds strictly to `127.0.0.1:0` with a random per-run `Proxy-Authorization: Basic` credential validated with `crypto.timingSafeEqual` (prevents other local processes from using it as an open relay). Strips `Proxy-Authorization` before forwarding upstream.
- Chromium is launched with:
  - `--proxy-bypass-list=<-loopback>` _(forces even loopback/localhost traffic through the guard proxy)_
  - `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1` _(blocks Chromium from performing direct external DNS lookups outside the proxy)_
  - `--disable-quic`, `--disable-background-networking`, `--disable-sync`, `--disable-component-update`, `--disable-default-apps`, `--no-first-run`
- Validates hostnames and resolves DNS **once** (`dns.lookup(..., { all: true, verbatim: true })`), rejects if **any** returned record is non-public, and opens `net.connect()` / `http.request()` **directly to the exact validated IP** (no secondary lookup).
- Enforces connection/request count cap and total bidirectional transfer byte cap across the scan.

### Layer 2 — Browser Context Isolation & Route Guard (`packages/engine/src/security/browser-guard.ts`)

- Fresh isolated browser context (`1280×720`), strict TLS (`ignoreHTTPSErrors: false`), `serviceWorkers: 'block'`, `acceptDownloads: false`.
- Blocks popup windows (`context.on('page', ...)`) and WebSockets (`context.routeWebSocket('**/*', ...)`).
- Inspects decrypted URLs and methods via `context.route('**/*', ...)`:
  - Allows `GET`, `HEAD`, and `OPTIONS` only (`POST`/`PUT`/`PATCH`/`DELETE` blocked as `policy_blocked` coverage limitations).
  - Permits inline non-network `data:` / `blob:` subresources only (never for top-level navigation).
  - Manually follows top-level `3xx` redirects hop-by-hop via `route.fetch({ url, maxRedirects: 0 })` so **every** hop is re-validated for syntax, DNS/IP, loop detection, max redirect count (`5`), and authorized host scope (exact hostname or `apex ↔ www.`).

## Blocked Destinations

- **Disallowed schemes:** Everything except `http:` and `https:` (`file:`, `javascript:`, `data:` top-level, `ftp:`, `ws:`, `wss:`, etc.).
- **Embedded credentials:** `https://user:pass@example.com` rejected.
- **Disallowed ports:** Everything except `80` and `443` by default.
- **Disallowed hostnames:** `localhost`, `*.localhost`, `*.local`, `*.internal`.
- **Blocked IPv4 ranges:** `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (CGNAT), `127.0.0.0/8`, `169.254.0.0/16` (link-local & cloud metadata), `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`.
- **Blocked IPv6 ranges:** `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `2001:db8::/32`, `2001::/32` (Teredo), `64:ff9b::/96` (NAT64), `2002::/16` (6to4), and **IPv4-mapped IPv6** (`::ffff:127.0.0.1`, hex `::ffff:7f00:1`, etc.).

## Demonstration Mode Isolation

The Phase 1 local fixtures (`healthy-demo` and `faulty-demo` on `127.0.0.1:4174`) run exclusively via **Demonstration Mode** (`urlPolicy: 'allow_demo_origin'`). There is **no** general-purpose exception allowing arbitrary localhost or private-network URLs in Website Scan Mode.

## Default Execution Limits (External Scans)

| Limit                         | Default                           |
| ----------------------------- | --------------------------------- |
| Concurrent scans              | `1`                               |
| Navigation timeout            | `15 s`                            |
| Post-load observation window  | `2 s` (`0.1 s` for demo fixtures) |
| Total scan timeout            | `45 s`                            |
| Max top-level redirects       | `5`                               |
| Max outgoing requests         | `150`                             |
| Max total transferred bytes   | `25 MB`                           |
| Allowed outgoing HTTP methods | `GET`, `HEAD`, `OPTIONS`          |
| Allowed ports                 | `80`, `443`                       |
| Retries                       | `0`                               |

## Sensitive Data Hygiene

- Request/response headers, cookies, and raw bodies are **not** persisted.
- Common sensitive query parameters (`token`, `access_token`, `api_key`, `key`, `secret`, `password`, `auth`, `code`, `session`, `sid`, `sig`, `jwt`, `cookie`, etc.) are redacted to `[REDACTED]` before persisting run URLs, findings, and redirect chains.
- Treated webpage content (titles, logs, errors) is always untrusted plain text.

## Crawl Scope & Exclusions (Phase 2B `mode: 'crawl'`)

- **Exact scope:** Exact `scheme + hostname + port` AND starting path directory prefix (e.g. `https://example.com/docs/intro` → `/docs/`). Does **not** auto-expand `apex ↔ www.` or sibling subdomains.
- **Optional user-configured `excludedPaths` (Phase 2C):** Up to `20` narrow-only path prefixes enforced server-side across crawler navigation, redirect hops, and `HEAD → GET` link checking (`skipReason: 'user_excluded'`). User exclusions **never** override SSRF/private-IP blocks, auth/logout/delete protections, `robots.txt`, or hard resource caps.
- **Excluded without fetching:** External links (`out_of_scope`), `mailto:`/`tel:`/`javascript:`, `<a download>`, non-HTML file extensions, auth/account/state-changing path segments (`logout`, `login`, `delete`, `checkout`, etc.), sensitive tokens/params, query-string links (default conservative policy), and `robots.txt` disallowed paths.
- **Crawl presets & server-side hard caps:** Quick (`10` pages / `400` requests / `50 MB` / `180s`), Standard (`25` / `800` / `50 MB` / `360s`), Extended (`50` / `1,500` / `100 MB` / `600s`), depth `1`–`3`, `500` discovered URLs, `250` pending queue, `150` unique uncrawled link checks, `25 MB` screenshot storage, `300 ms` sequential delay, `0` retries, immediate stop on HTTP `429`.

## Known Limitations & Honest Security Boundaries

- **GET side effects:** Even excluded-keyword filtering cannot guarantee that arbitrary HTTP `GET` links are side-effect-free on poorly designed apps.
- **HTTPS `CONNECT` visibility:** A non-MITM `CONNECT` tunnel proxy **cannot** inspect encrypted HTTP methods (`POST`/`PUT`) or paths inside TLS tunnels. Method restrictions on HTTPS are enforced solely by Layer 2 (`context.route()` for Chromium; `guarded-fetch.ts` for `robots.txt` and link checks), while Layer 1 (`guard-proxy.ts`) enforces auth, port, non-public IP, pinned-IP DNS, TCP connection cap, and total byte caps.
- **Subresource & iframe redirects:** `browser-guard.ts` currently forwards `!isTopLevelNavigation` requests with `route.continue()`, so `3xx` redirect hops on subresources/iframes are enforced at Layer 1 (`guard-proxy.ts` — IP, port, DNS pinning, byte cap) rather than Layer 2 method/hop counters.
- **Unified crawl egress (`packages/engine/src/security/guarded-fetch.ts` + `crawl-budget.ts`):** In Phase 2B–2D Website-Wide Crawl Mode, **100% of outbound traffic** — Chromium pages/subresources, `robots.txt`, and `HEAD → GET` broken-link probes — routes through **one** authenticated local `guard-proxy` and shares **one** `CrawlBudget` (page-level limits never reset crawl-wide request/byte/time caps). HTTPS tunnels opened by `guarded-fetch.ts` upgrade with `node:tls` (`servername` SNI, `rejectUnauthorized: true`). Proxy-generated `429` cap responses carry a per-run secret token (`X-SiteLens-Proxy-Limit: <token>:request|byte`) and `guard-proxy.ts` strips all upstream `x-sitelens-*` headers so external sites cannot spoof internal limit indicators to mask HTTP `429` rate limiting.
- **Transfer byte cap guarantee (`guard-proxy.ts`):** `bytesForwarded` never exceeds `maxTransferBytes` (chunks crossing the cap are dropped and the socket is immediately destroyed). `bytesTransferred` counts upstream wire bytes received before cutoff, so it may exceed `maxTransferBytes` by at most **one** TCP/HTTP chunk (bounded single-chunk overshoot).
- **Explicit proxy error responses (`guard-proxy.ts`):** Pre-CONNECT upstream timeouts/errors emit explicit `HTTP/1.1 504`/`502` responses rather than dropping TCP sockets silently, and `browser-guard.ts` classifies transport/proxy failures separately via `onTransportFailure` (`proxy_error` `scan_limitation`) rather than mislabeling them as intentional safety-policy blocks.
- **Pre-validated redirect handoff (`browser-guard.ts` + `page-load.ts`):** Replaced fulfilling `200` onto the original URL with a pre-validated `route.fetch({ maxRedirects: 0 })` → abort superseded navigation → fresh `page.goto(nextUrl)` handoff. Every hop is validated before Chromium connects, **and** `window.location`, `document.baseURI`, `<base href>`, and relative URLs now resolve accurately at the real destination. Post-load JS/meta redirects are stopped conservatively to preserve scope and document location.
- **Observational coverage:** Blocked `POST` requests (e.g. analytics beacons or GraphQL queries), WebSockets, downloads, popups, and service workers mean interactive SPA behaviors may be incomplete.
- **No anti-bot bypass:** HTTP `401`/`403`, `429`, and suspected challenge pages are classified conservatively as `scan_limitation` (`inconclusive`), never bypassed or falsely reported as confirmed site bugs.
- **Public third-party subresources:** Images/scripts/styles hosted on public CDNs may load if they pass the network policy; top-level navigation remains restricted to the authorized host scope.
- **Screenshots & privacy:** While URL query params, OAuth fragments, token/email/ID path segments, Bearer/Basic headers, JWTs, emails, and cookie pairs are sanitized in text/JSON evidence (and ANSI escape codes are stripped), **screenshots cannot be automatically scrubbed** — do not scan personal, authenticated, or sensitive pages.
- **Accessibility module safety (`axe-core@4.14.1`, Phase 3A–3B.1):** Loaded strictly from local `node_modules/axe-core/axe.min.js` (zero CDN/external network traffic, zero content transmitted externally). Executes in-frame without `@axe-core/playwright`'s extra blank page so `context.on('page')` popup blocking stays 100% intact. Cross-origin and sandboxed/inaccessible iframes are skipped immediately (pure Playwright `sandbox` attribute check without hanging `frame.evaluate()`), while empty auxiliary/loading frames are counted explicitly. Element crops are strictly read-only (`getBoundingClientRect()` + `page.screenshot({ clip })`) with zero DOM mutation, and HTML excerpts redact `value`/`data-token`/`data-csrf`/nonce/sensitive URLs (`<= 500` chars).
- **Responsive module safety (Phase 3B.1–3B.1.1):** Every secondary Chromium viewport profile executes inside a fresh isolated `BrowserContext` configured with `attachBrowserSecurityGuards()`, strict TLS, blocked popups/WebSockets/service-workers/downloads, and the **shared** `guard-proxy`, `CrawlBudget`, and screenshot storage cap (default `25 MB`; explicit operator-selected strategies up to `75 MB` server ceiling). Geometry measurements and SVG overlays are strictly read-only (`<= 1,500` nodes, `<= 250` overlap pairs, sanitized HTML excerpts) and never mutate target DOM styles or emit extra outbound probes.
- **Bounded higher strategy limits (Phase 3B.1.1):** Legacy `CrawlPreset` defaults (`quick: 400`, `standard: 800`, `extended: 1,500`) remain unchanged. Explicit `balanced` (`1,200` req / `75 MB` / `360s` / `35 MB` shots), `comprehensive` (`3,000` req / `150 MB` / `600s` / `50 MB` shots), and `custom` overrides are strictly finite and capped server-side at `50` pages / `4,000` req / `200 MB` / `900s` / `75 MB` shots. Limits are never auto-multiplied by module or viewport count, never reset, and never bypass SSRF/TLS/authorization/`robots.txt`/`429` stops. DNS/scope rejections block before budget consumption (`browserBlockedBeforeSend`) without weakening Layer 1 `guard-proxy` enforcement.
- **Cross-browser engine safety (Phase 3B.2):** Genuine Playwright-managed desktop **Chromium**, **Firefox**, and **WebKit** (`1280×720 @1x`, `en-US`, `America/New_York`, `light`) all route through the shared authenticated `guard-proxy` and `CrawlBudget` with strict TLS, fresh isolated `BrowserContext` per page, and `attachBrowserSecurityGuards()` (blocking loopback/private IPs, `POST`, WebSockets, popups, downloads, and service workers). Empirically verified on all 3 engines (`sentinelHits=0`, `URL_PRIVATE_IP_DISALLOWED`, `METHOD_DISALLOWED`, `WEBSOCKET_BLOCKED`).
  - **Firefox 162 empirical finding:** Setting `'dom.serviceWorkers.enabled': false` in `firefoxUserPrefs` silently disabled `context.route()` / `page.route()` interception in Playwright Firefox 162; it is intentionally omitted in `buildHardenedFirefoxUserPrefs()` while `newContext({ serviceWorkers: 'block' })` enforces service-worker blocking without breaking route guards.
  - **Proxy-auth `407` token hygiene:** `guard-proxy.ts` stamps an unforgeable per-run `X-SiteLens-Proxy-Auth: <limitToken>` header on its own `407` Basic-auth challenges (and strips all upstream `x-sitelens-*` headers). `network-failures.ts` ignores only matching local `407` challenges so Firefox's initial proxy handshake never masquerades as a website defect.
  - **Engine-independent blocked-request attribution (Phase 3B.2.1):** `browser-guard.ts` invokes `onBlockedRequest` with the exact Playwright `Request` object inside `blockRoute()`. `context.ts` stores the exact `reasonCode` and normalized `RequestOutcomeKind` in a `WeakMap<object>` (plus 5s fallback) so `network-failures.ts` classifies Chromium (`net::ERR_BLOCKED_BY_CLIENT`), Firefox (`NS_ERROR_FAILURE`), and WebKit (`Blocked by Web Inspector`) identically as `policy_blocked` / `scan_limitation` without weakening any network policy or relying on blanket error-string suppression.
- **Live external verification:** Automated tests verify policy enforcement strictly offline against local test infrastructure (no unauthorized third-party requests). Test live public sites manually only when you own or have explicit permission to scan them.
- **Performance module & guarded Lighthouse 13 CDP safety (Phase 3C):**
  - **Mode A (Lightweight)** reuses the already-guarded primary Chromium navigation with zero additional HTTP requests.
  - **Mode B (Detailed Lab Audit)** connects locally pinned `lighthouse@13.9.1` (`onlyCategories: ['performance']`, zero CDN/CrUX/PSI) over a `127.0.0.1`-only CDP debugging port protected by **two** independent layers:
    1. **Layer 1 (`guard-proxy.ts`):** Hardened both `handleHttp()` and `server.on('upgrade')` to reject `upgrade: websocket` / `sec-websocket-key` requests with HTTP `403` (`WEBSOCKET_BLOCKED`), in addition to existing auth, pinned-IP DNS, port, non-public IP, connection, and byte caps.
    2. **Layer 2 (`cdp-guard.ts`):** Attaches `Target.setAutoAttach` (closing unexpected popup targets), `Browser.setDownloadBehavior('deny')`, `Fetch.enable` with `handleAuthRequests: true` covering both `Request` (observational method allowlist, SSRF/scope, shared `CrawlBudget`) and `Response` stages (`3xx` redirect hop scope validation + HTTP `429` immediate stop), `Page.addScriptToEvaluateOnNewDocument` WebSocket constructor stub, and `Network.setBlockedURLs`.
  - **Empirical WebSocket finding:** During the Phase 3C spike on Chromium `161`, CDP `Fetch.enable` alone did **not** pause `ws://` WebSocket upgrades and `Network.setBlockedURLs` did not persist across Lighthouse resetting Network state (`sentinelHits=2`). Adding Layer 1 `guard-proxy.ts` upgrade rejection + Layer 2 `Page.addScriptToEvaluateOnNewDocument` stub reduced both `postHits` and `sentinelHits` to **`0`** in Vitest and `benchmark:performance`.
  - **Encrypted `wss://` honesty:** Just like HTTPS `POST` inside non-MITM `CONNECT` tunnels, `wss://` frames cannot be inspected by Layer 1; blocking relies on Layer 2 (`Page.addScriptToEvaluateOnNewDocument` + `Network.setBlockedURLs`).
  - **Separate evidence cap:** Filmstrip thumbnails are capped independently at **`5 MB` per run** (`8` frames max) so screenshot evidence never silently truncates HTTP budget accounting. No unguarded Lighthouse fallback exists.
