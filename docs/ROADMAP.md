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

## Phase 2 — Safe General URL Targeting & Broken-Link Detection

- Authorized external URL targeting with strict security guardrails:
  - URL scheme allowlist (`http:` / `https:` only).
  - SSRF protection blocking loopback, private RFC1918/IPv6 ranges, link-local metadata endpoints, and unsafe redirects (re-validated on every hop).
  - Explicit "I own or have permission to test this site" acknowledgment.
  - Per-scan request limits, domain scoping, and timeouts.
- Same-origin broken-link checker module (bounded depth/count, respects `HEAD`/`GET` safely).
- Optional target/project metadata persisted alongside runs.

## Phase 3 — SQLite Persistence, Projects & Expanded Check Modules

- Swap `JsonRunRepository` for SQLite behind `RunRepository` (preserving zero-cost local execution).
- Saved Projects and reusable scan configurations.
- Accessibility audits via open-source `axe-core` (`@axe-core/playwright`).
- Core Web Vitals & basic performance timing metrics (`TTFB`, `LCP`, `CLS`, page weight).
- Responsive viewport testing (mobile, tablet, desktop) with per-viewport screenshots.
- Cross-browser testing support (Chromium, Firefox, WebKit).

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
