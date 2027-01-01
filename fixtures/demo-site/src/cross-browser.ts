import type { IncomingMessage, ServerResponse } from 'node:http';

function sendHtml(res: ServerResponse, status: number, html: string): void {
  const buf = Buffer.from(html, 'utf-8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

function sendAsset(res: ServerResponse, status: number, contentType: string, body: string): void {
  const buf = Buffer.from(body, 'utf-8');
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': buf.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

function isFirefoxUa(req: IncomingMessage): boolean {
  const ua = String(req.headers['user-agent'] ?? '');
  return /Firefox\//i.test(ua);
}

function isWebKitNonChromeUa(req: IncomingMessage): boolean {
  const ua = String(req.headers['user-agent'] ?? '');
  return /AppleWebKit\//i.test(ua) && !/Chrome\//i.test(ua) && !/Chromium\//i.test(ua);
}

const BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: #f8fafc;
  color: #0f172a;
  line-height: 1.5;
}
header {
  background: #ffffff;
  border-bottom: 1px solid #cbd5e1;
  padding: 16px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
nav a {
  color: #0f172a;
  text-decoration: none;
  margin-left: 16px;
  font-size: 14px;
  font-weight: 500;
}
nav a:hover { text-decoration: underline; }
main {
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 24px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-top: 20px;
}
.card {
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 18px;
}
.card h2 {
  margin: 0 0 8px 0;
  font-size: 16px;
}
.card p {
  margin: 0;
  font-size: 14px;
  color: #334155;
}
.btn {
  display: inline-block;
  margin-top: 12px;
  padding: 8px 14px;
  border-radius: 6px;
  border: 1px solid #0f172a;
  background: #0f172a;
  color: #ffffff;
  font-size: 13px;
  cursor: pointer;
}
`;

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="48" viewBox="0 0 120 48"><rect width="120" height="48" rx="8" fill="#0f172a"/><text x="60" y="29" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="14">Fixture</text></svg>`;

function wrapPage(title: string, body: string, headExtra = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="/xb/assets/base.css" />
  ${headExtra}
</head>
<body>
${body}
</body>
</html>`;
}

function headerNav(heading: string): string {
  return `<header>
    <strong>${heading}</strong>
    <nav aria-label="Cross-browser fixture navigation">
      <a href="/xb/multipage/">Home</a>
      <a href="/xb/multipage/script-a">Script A</a>
      <a href="/xb/multipage/script-b">Script B</a>
      <a href="/xb/multipage/assets">Assets</a>
      <a href="/xb/multipage/controls">Controls</a>
    </nav>
  </header>`;
}

/**
 * Controlled local cross-browser compatibility fixtures (Phase 3B.2):
 *   A: /xb/healthy           — clean baseline across Chromium, Firefox, WebKit
 *   B: /xb/js-fault          — intentional uncaught TypeError served only to Firefox UA
 *   C: /xb/resource-fault    — intentional HTTP 404 stylesheet served only to WebKit UA
 *   D: /xb/legit-diff        — native controls + system fonts (no confirmed defects)
 *   E: /xb/mixed             — core + a11y + responsive + Firefox-only JS fault
 *   F: /xb/multipage/*       — 4-page multi-page fixture (plus home) for cross-page grouping
 */
export function createCrossBrowserFixtureHandler(): {
  handle: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean;
} {
  const handle = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    const p = url.pathname;
    if (!p.startsWith('/xb/') && p !== '/xb') {
      return false;
    }

    if (p === '/xb/assets/base.css') {
      sendAsset(res, 200, 'text/css; charset=utf-8', BASE_CSS);
      return true;
    }

    if (p === '/xb/assets/badge.svg') {
      sendAsset(res, 200, 'image/svg+xml', SAMPLE_SVG);
      return true;
    }

    if (p === '/xb/assets/healthy.js') {
      sendAsset(res, 200, 'text/javascript; charset=utf-8', `window.__xbFixtureState = "healthy";`);
      return true;
    }

    if (p === '/xb/assets/firefox-only-fault.js') {
      // Genuine Playwright Firefox receives a script that triggers a reproducible TypeError.
      if (isFirefoxUa(req)) {
        sendAsset(
          res,
          200,
          'text/javascript; charset=utf-8',
          `setTimeout(function () { var missing = undefined; missing.xbFirefoxCompatCheck(); }, 10);`,
        );
      } else {
        sendAsset(res, 200, 'text/javascript; charset=utf-8', `window.__xbCompatStatus = "ok";`);
      }
      return true;
    }

    if (p === '/xb/assets/webkit-only.css') {
      // Genuine Playwright WebKit receives HTTP 404 while Chromium and Firefox receive 200.
      if (isWebKitNonChromeUa(req)) {
        sendAsset(res, 404, 'text/plain; charset=utf-8', 'Not found for WebKit engine fixture');
      } else {
        sendAsset(
          res,
          200,
          'text/css; charset=utf-8',
          `.webkit-accent { border-left: 4px solid #0284c7; padding-left: 12px; }`,
        );
      }
      return true;
    }

    if (p === '/xb/assets/drop-conn.css') {
      // Intentionally reset socket with no HTTP status to reproduce an ambiguous allowed transport failure.
      req.socket.destroy();
      return true;
    }

    if (p === '/xb/api/telemetry') {
      sendAsset(res, 200, 'application/json; charset=utf-8', '{"ok":true}');
      return true;
    }

    // Phase 3B.2.1 Regression Test 1: Equivalent policy-blocked POST across all 3 engines
    if (p === '/xb/policy-blocked' || p === '/xb/policy-blocked/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Regression — Policy-Blocked POST',
          `<header><strong>SiteLens Regression: Policy Block</strong></header>
          <main>
            <h1>Equivalent Policy-Blocked Requests</h1>
            <p>Triggers a prohibited HTTP POST request on all engines so Chromium, Firefox, and WebKit emit different browser-native abort messages for the exact same SiteLens policy block.</p>
          </main>
          <script>
            fetch('/xb/api/telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(function () {});
          </script>`,
        ),
      );
      return true;
    }

    // Phase 3B.2.1 Regression Test 3: Ambiguous allowed transport failure (socket reset)
    if (p === '/xb/ambiguous-transport' || p === '/xb/ambiguous-transport/') {
      const onlyChromiumDrop = !isFirefoxUa(req) && !isWebKitNonChromeUa(req);
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Regression — Ambiguous Transport Failure',
          `<header><strong>SiteLens Regression: Transport Failure</strong></header>
          <main>
            <h1>Ambiguous Allowed Transport Failure</h1>
            <p>Requests a stylesheet whose TCP connection resets without an HTTP status response in Chromium only.</p>
          </main>`,
          onlyChromiumDrop ? `<link rel="stylesheet" href="/xb/assets/drop-conn.css" />` : '',
        ),
      );
      return true;
    }

    // Phase 3B.2.1 Regression Test 4: Conditional resource requested ONLY by WebKit (returns HTTP 404)
    if (p === '/xb/conditional-asset' || p === '/xb/conditional-asset/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Regression — Conditional WebKit Resource',
          `<header><strong>SiteLens Regression: Conditional Resource</strong></header>
          <main>
            <h1>Resource Requested Only By WebKit</h1>
            <p>Only WebKit requests <code>/xb/assets/webkit-only.css</code> (HTTP 404). Chromium and Firefox do not request it at all.</p>
          </main>`,
          isWebKitNonChromeUa(req)
            ? `<link rel="stylesheet" href="/xb/assets/webkit-only.css" />`
            : '',
        ),
      );
      return true;
    }

    // Fixture A: Healthy Cross-Browser Site
    if (p === '/xb' || p === '/xb/' || p === '/xb/healthy' || p === '/xb/healthy/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture A — Healthy',
          `<header>
            <strong>SiteLens Fixture A</strong>
            <nav aria-label="Primary"><a href="#overview">Overview</a><a href="#details">Details</a></nav>
          </header>
          <main id="overview">
            <h1>Healthy Cross-Browser Baseline</h1>
            <p>All assets, scripts, layout rules, and interactive controls behave cleanly across Chromium, Firefox, and WebKit.</p>
            <img src="/xb/assets/badge.svg" alt="Fixture badge logo" width="120" height="48" />
            <section id="details" class="grid">
              <article class="card"><h2>Typography</h2><p>Consistent system font stack and readable contrast ratios.</p></article>
              <article class="card"><h2>Flex &amp; Grid</h2><p>Three-column desktop layout aligned within 1280×720.</p></article>
              <article class="card"><h2>Safe Scripts</h2><p>No uncaught errors, missing assets, or browser-specific failures.</p><button class="btn" type="button">Inspect Details</button></article>
            </section>
          </main>`,
          `<script src="/xb/assets/healthy.js" defer></script>`,
        ),
      );
      return true;
    }

    // Fixture B: Browser-Specific JS Fault (Firefox only)
    if (p === '/xb/js-fault' || p === '/xb/js-fault/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture B — JS Fault',
          `<header><strong>SiteLens Fixture B</strong></header>
          <main>
            <h1>Browser-Specific JavaScript Exception</h1>
            <p>This controlled fixture executes a script that throws an uncaught TypeError in Playwright Firefox while running cleanly in Chromium and WebKit.</p>
            <section class="grid">
              <article class="card"><h2>Card 1</h2><p>Baseline content renders across all engines.</p></article>
              <article class="card"><h2>Card 2</h2><p>Diagnostic listeners capture runtime exceptions before load.</p></article>
              <article class="card"><h2>Card 3</h2><p>Engine-specific failures are compared against completed baselines.</p></article>
            </section>
          </main>`,
          `<script src="/xb/assets/firefox-only-fault.js"></script>`,
        ),
      );
      return true;
    }

    // Fixture C: Browser-Specific Resource Failure (WebKit 404 CSS)
    if (p === '/xb/resource-fault' || p === '/xb/resource-fault/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture C — Resource Fault',
          `<header><strong>SiteLens Fixture C</strong></header>
          <main>
            <h1>Browser-Specific Stylesheet 404</h1>
            <p class="webkit-accent">Playwright WebKit receives HTTP 404 for <code>/xb/assets/webkit-only.css</code> while Chromium and Firefox receive HTTP 200.</p>
            <section class="grid">
              <article class="card"><h2>Stylesheet Check</h2><p>HTTP status errors are scoped per engine.</p></article>
              <article class="card"><h2>Zero False Positives</h2><p>Healthy engines do not inherit WebKit's missing stylesheet.</p></article>
              <article class="card"><h2>Evidence</h2><p>Each engine captures its own desktop screenshot.</p></article>
            </section>
          </main>`,
          `<link rel="stylesheet" href="/xb/assets/webkit-only.css" />`,
        ),
      );
      return true;
    }

    // Fixture D: Legitimate Browser Differences (Native Controls + System Fonts)
    if (p === '/xb/legit-diff' || p === '/xb/legit-diff/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture D — Native Controls',
          `<header><strong>SiteLens Fixture D</strong></header>
          <main>
            <h1>Legitimate Native Browser Differences</h1>
            <p>Native form controls, system fonts, and built-in scrollbars naturally differ slightly between Chromium, Firefox, and WebKit and must not be reported as defects.</p>
            <form class="card" style="max-width: 480px; margin-top: 16px;" aria-label="Sample native controls">
              <label for="f-name" style="display:block; margin-bottom:6px;">Full name</label>
              <input id="f-name" type="text" value="Alex Rivera" style="margin-bottom:12px; width:100%; padding:6px;" />
              <label for="f-role" style="display:block; margin-bottom:6px;">Role</label>
              <select id="f-role" style="margin-bottom:12px; width:100%; padding:6px;">
                <option>QA Engineer</option>
                <option>Frontend Developer</option>
                <option>Product Designer</option>
              </select>
              <label for="f-date" style="display:block; margin-bottom:6px;">Target date</label>
              <input id="f-date" type="date" value="2026-06-15" style="margin-bottom:12px; width:100%; padding:6px;" />
              <div style="display:flex; align-items:center; gap:8px;">
                <input id="f-opt" type="checkbox" checked />
                <label for="f-opt">Include native scrollbar &amp; system-ui font stack</label>
              </div>
            </form>
          </main>`,
        ),
      );
      return true;
    }

    // Fixture E: Mixed 4-Module Faults (Core + A11y + Responsive + Firefox JS Fault)
    if (p === '/xb/mixed' || p === '/xb/mixed/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture E — Mixed 4 Modules',
          `<header><strong>SiteLens Fixture E</strong></header>
          <main>
            <h1>Mixed Four-Module Diagnostic Fixture</h1>
            <p>Combines core HTTP/JS faults, an accessibility violation, a mobile horizontal overflow, and a Firefox-specific runtime exception.</p>
            <img src="/xb/assets/missing-core-banner.png" alt="Missing banner image" width="240" height="80" />
            <img src="/xb/assets/badge.svg" width="120" height="48" />
            <div style="width: 520px; background: #e2e8f0; padding: 12px; margin-top: 16px;">
              Fixed 520px block intentionally causes horizontal overflow on 390px mobile emulation while fitting cleanly at 1280px desktop.
            </div>
          </main>`,
          `<script src="/xb/assets/firefox-only-fault.js"></script>`,
        ),
      );
      return true;
    }

    // Fixture F: Multi-Page Cross-Browser Site (home + 4 subpages)
    if (p === '/xb/multipage' || p === '/xb/multipage/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture F — Home',
          `${headerNav('Fixture F Multi-Page')}
          <main>
            <h1>Cross-Browser Multi-Page Home</h1>
            <p>Healthy landing page linking to two pages sharing a Firefox-only script fault, one page with a WebKit-only 404 stylesheet, and one native controls page.</p>
            <section class="grid">
              <article class="card"><h2>Shared JS Fault</h2><p>Pages Script A and Script B share the exact same Firefox-only TypeError for cross-page grouping.</p></article>
              <article class="card"><h2>Unique WebKit 404</h2><p>The Assets page triggers HTTP 404 strictly on Playwright WebKit.</p></article>
              <article class="card"><h2>Native Controls</h2><p>The Controls page exercises legitimate cross-engine rendering differences.</p></article>
            </section>
          </main>`,
          `<script src="/xb/assets/healthy.js" defer></script>`,
        ),
      );
      return true;
    }

    if (p === '/xb/multipage/script-a' || p === '/xb/multipage/script-a/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture F — Script A',
          `${headerNav('Fixture F Multi-Page')}
          <main>
            <h1>Script Page A</h1>
            <p>Loads the shared Firefox-specific faulty script so cross-browser grouping aggregates Script A and Script B together.</p>
          </main>`,
          `<script src="/xb/assets/firefox-only-fault.js"></script>`,
        ),
      );
      return true;
    }

    if (p === '/xb/multipage/script-b' || p === '/xb/multipage/script-b/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture F — Script B',
          `${headerNav('Fixture F Multi-Page')}
          <main>
            <h1>Script Page B</h1>
            <p>Second page loading the same shared Firefox-specific faulty script.</p>
          </main>`,
          `<script src="/xb/assets/firefox-only-fault.js"></script>`,
        ),
      );
      return true;
    }

    if (p === '/xb/multipage/assets' || p === '/xb/multipage/assets/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture F — Assets',
          `${headerNav('Fixture F Multi-Page')}
          <main>
            <h1>WebKit Stylesheet Asset Page</h1>
            <p class="webkit-accent">Loads <code>/xb/assets/webkit-only.css</code> which returns HTTP 404 specifically to WebKit.</p>
          </main>`,
          `<link rel="stylesheet" href="/xb/assets/webkit-only.css" />`,
        ),
      );
      return true;
    }

    if (p === '/xb/multipage/controls' || p === '/xb/multipage/controls/') {
      sendHtml(
        res,
        200,
        wrapPage(
          'Cross-Browser Fixture F — Controls',
          `${headerNav('Fixture F Multi-Page')}
          <main>
            <h1>Native Controls Page</h1>
            <form class="card" style="max-width:460px;">
              <label for="mp-choice" style="display:block; margin-bottom:6px;">Preference</label>
              <select id="mp-choice" style="width:100%; padding:6px;">
                <option>Standard</option>
                <option>Compact</option>
              </select>
            </form>
          </main>`,
        ),
      );
      return true;
    }

    sendAsset(res, 404, 'text/plain; charset=utf-8', `Cross-browser fixture route not found: ${p}`);
    return true;
  };

  return { handle };
}
