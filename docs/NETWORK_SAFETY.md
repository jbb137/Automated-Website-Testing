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

## Known Limitations & Honest Security Boundaries

- **HTTPS `CONNECT` visibility:** A non-MITM `CONNECT` tunnel proxy **cannot** inspect encrypted HTTP methods (`POST`/`PUT`) or paths inside TLS tunnels. Method restrictions on HTTPS are enforced solely by Layer 2 (`context.route()`), while Layer 1 (`guard-proxy.ts`) enforces port, non-public IP, pinned-IP DNS, and byte/connection caps on the actual TCP socket.
- **Subresource & iframe redirects:** `browser-guard.ts` currently forwards `!isTopLevelNavigation` requests with `route.continue()`, so `3xx` redirect hops on subresources/iframes are enforced at Layer 1 (`guard-proxy.ts` — IP, port, DNS pinning, byte cap) rather than Layer 2 method/hop counters.
- **Manual `route.fetch()` redirect origin behavior:** Manually following top-level `3xx` redirects keeps `guard-proxy` enforced on every hop (verified in real Chromium), but Chromium keeps `window.location` at the initially requested URL when fulfilled back via `route.fulfill({ response })`, which can affect relative subresource paths if directory depth changes.
- **Observational coverage:** Blocked `POST` requests (e.g. analytics beacons or GraphQL queries), WebSockets, downloads, popups, and service workers mean interactive SPA behaviors may be incomplete.
- **No anti-bot bypass:** HTTP `401`/`403`, `429`, and suspected challenge pages are classified conservatively as `scan_limitation` (`inconclusive`), never bypassed or falsely reported as confirmed site bugs.
- **Public third-party subresources:** Images/scripts/styles hosted on public CDNs may load if they pass the network policy; top-level navigation remains restricted to the authorized host scope.
- **Screenshots & privacy:** While URL query params, OAuth fragments, token/email/ID path segments, Bearer/Basic headers, JWTs, emails, and cookie pairs are sanitized in text/JSON evidence (and ANSI escape codes are stripped), **screenshots cannot be automatically scrubbed** — do not scan personal, authenticated, or sensitive pages.
- **Live external verification:** Automated tests verify policy enforcement strictly offline against local test infrastructure (no unauthorized third-party requests). Test live public sites manually only when you own or have explicit permission to scan them.
