# Project Status — SiteLens QA

**Last Updated:** 2026-12-29  
**Current Milestone:** Phase 2B (Multi-Page Crawling and Broken-Link Detection) — **Complete (Pending User Review)**

## Completed Milestones

- **Phase 0 & Phase 1:** Committed & pushed (`d1215b1` → `84ec282` on `origin/main`).
- **Phase 2A:** Committed & pushed (`2688a59` on `origin/main`).
- **Phase 2A.1:** Committed & pushed (`2c2c925` on `origin/main`).
- **Phase 2B — Multi-Page Crawling & Broken-Link Detection (Uncommitted Working Tree — Awaiting Review):**
  - **Milestone 2B.1 (Inherited Fixes):** Pre-validated redirect handoff (`route.fetch({ maxRedirects: 0 })` → abort superseded request → fresh `page.goto()` fixing `window.location`, `document.baseURI`, `<base href>`, and relative assets/links), unified `CrawlBudget` + `guarded-fetch.ts` routing 100% of crawler/`robots.txt`/`HEAD → GET` egress through `guard-proxy`, evidence-based third-party storage/challenge-widget error classification (no blind suppression), and **`"Configured Checks Completed"`** replacing `"Full Coverage"`.
  - **Milestone 2B.2 (Crawler):** `packages/engine/src/crawl/{url-normalizer,exclusions,robots,link-extractor,crawler}.ts` — deterministic sequential BFS, exact origin+path scope, query-string & unsafe/auth/download/token exclusions, redirect-alias dedup, `robots.txt` politeness, HTTP `429` stop, shared crawl-wide hard caps (Quick 10 / Standard 25 / Extended 50, depth 1–3, 400/800/1500 requests, 50/100 MB, 25 MB PNGs).
  - **Milestone 2B.3 (Broken-Link Detection):** `packages/engine/src/crawl/link-checker.ts` — reuses crawled page results (zero redundant requests), `HEAD` → `GET` confirmation on `400`/`403`/`404`/`405`/`410`/`5xx`/errors, 10 explicit link statuses, unique destination grouping with source pages & link text, zero double-counting.
  - **Milestone 2B.4 (API, Persistence & Dashboard):** Parent/child JSON storage (`data/runs/<runId>.json`, `data/crawl-pages/<runId>/<pageId>.json`, `links.json`), `POST /api/runs/:runId/cancel`, `GET /api/runs/:runId/pages/:pageId`, `GET /api/runs/:runId/links`, startup `recoverInterruptedRuns()` (`queued`/`running` → `interrupted`), `API_VERSION = 0.2.2-phase2b`, 3-mode launcher (`Demo Fixtures` | `Website URL` | `Site Crawl`), live honest progress panel (no fake % or ETA), page table with filter/sort + individual page modal, grouped broken-link & skipped inventory tab, and updated Run History badges (`Demo`, `Single-Page`, `Site Crawl`, `Site Crawl · Demo`, `Legacy`, `Cancelled`, `Interrupted`).
  - **Milestone 2B.5 (Controlled Multi-Page Fixture):** Added isolated `/multipage/*` and `/multipage-ratelimit/*` routes inside `fixtures/demo-site/src/multipage.ts` (leaving `/healthy` and `/faulty` untouched) with test hit counters proving `unsafeActionHits === 0`, `queryParamHits === 0`, and `rateLimitPageCHits === 0`.
  - **Existing `data/runs/` (34 files):** Preserved completely untouched.

## Known Limitations

- Sequential crawling only (no parallel tabs in Phase 2B).
- Query-string links and hash-based SPA routes (`#/route`) are excluded by default.
- Soft-404 pages returning HTTP `200` are not automatically flagged.
- Non-MITM HTTPS `CONNECT` proxy cannot inspect encrypted HTTP methods/paths (enforced in Layer 2 `browser-guard` / `guarded-fetch`).
- Subresource/iframe `3xx` redirects rely on Layer 1 (`guard-proxy`) destination/DNS/port/byte checks.
- Screenshots cannot be automatically scrubbed for sensitive visible data.
- **No live public third-party website has been crawled in automated tests** (strictly offline local fixtures).

## Next Steps (Awaiting User Approval)

1. Review `phase_2b_walkthrough.md` and restart `npm run dev` to verify Phase 2B manually.
2. Optionally supply an explicitly authorized public website URL for a small live smoke crawl.
3. Approve a local Git checkpoint commit (or GitHub push) for Phase 2B before planning Phase 2C.
