import type { IncomingMessage, ServerResponse } from 'node:http';

const HERO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="140" viewBox="0 0 520 140">
  <rect width="520" height="140" rx="10" fill="#0f766e"/>
  <rect x="24" y="28" width="220" height="18" rx="4" fill="#ccfbf1"/>
  <rect x="24" y="60" width="360" height="12" rx="3" fill="#ffffff" opacity="0.85"/>
  <rect x="24" y="84" width="280" height="12" rx="3" fill="#ffffff" opacity="0.7"/>
  <circle cx="456" cy="70" r="32" fill="#14b8a6"/>
</svg>`;

function sendHtml(res: ServerResponse, statusCode: number, html: string, method: string): void {
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(method === 'HEAD' ? undefined : buf);
}

/**
 * Controlled responsive layout fixtures (A–F) strictly separated from real customer results.
 */
export function createResponsiveFixtureHandler(): {
  handle: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean;
} {
  const handle = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    const pathname = url.pathname;
    if (!pathname.startsWith('/responsive')) {
      return false;
    }
    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/responsive/assets/hero.svg') {
      const buf = Buffer.from(HERO_SVG, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Content-Length': buf.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : buf);
      return true;
    }

    // ─── Fixture A: Healthy responsive site (0 confirmed issues across all 4 presets) ───
    if (pathname === '/responsive/healthy' || pathname === '/responsive/healthy/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Northwind Responsive Store — Fixture A</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.5; }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 16px; }
    header { background: #ffffff; border-bottom: 1px solid #cbd5e1; }
    nav { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    nav ul { list-style: none; display: flex; flex-wrap: wrap; gap: 14px; margin: 0; padding: 0; }
    a { color: #0f766e; text-decoration: underline; }
    .hero img { max-width: 100%; height: auto; display: block; border-radius: 10px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-top: 16px; }
    .card { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px; }
    .table-scroll { overflow-x: auto; margin-top: 16px; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; }
    table { border-collapse: collapse; min-width: 680px; width: 100%; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 10px 12px; text-align: left; }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <nav aria-label="Primary">
        <strong>Northwind</strong>
        <ul>
          <li><a href="/responsive/healthy">Home</a></li>
          <li><a href="/responsive/healthy#features">Features</a></li>
          <li><a href="/responsive/healthy#specs">Specs</a></li>
        </ul>
      </nav>
    </div>
  </header>
  <main class="wrap">
    <section class="hero">
      <h1>Fluid Responsive Layout</h1>
      <p>Adapts smoothly across 1280×720, 768×1024, 390×844, and 320×568 emulated viewports.</p>
      <img src="/responsive/assets/hero.svg" alt="Responsive hero graphic" width="520" height="140" />
    </section>
    <section id="features" class="grid">
      <article class="card"><h2>Flexible Grid 1</h2><p>Fluid card content wraps naturally on narrow screens.</p></article>
      <article class="card"><h2>Flexible Grid 2</h2><p>Images scale proportionally with max-width: 100%.</p></article>
      <article class="card"><h2>Flexible Grid 3</h2><p>No fixed minimum widths exceed the smallest preset.</p></article>
    </section>
    <section id="specs" class="table-scroll" aria-label="Scrollable comparison table">
      <table>
        <thead><tr><th>Model</th><th>Width</th><th>Memory</th><th>Storage</th><th>Warranty</th></tr></thead>
        <tbody>
          <tr><td>Standard</td><td>Fluid</td><td>8 GB</td><td>256 GB</td><td>2 Years</td></tr>
          <tr><td>Pro</td><td>Fluid</td><td>16 GB</td><td>512 GB</td><td>3 Years</td></tr>
        </tbody>
      </table>
    </section>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture B: Intentionally faulty responsive page (healthy at 1280x720, faults on narrow mobile) ───
    if (pathname === '/responsive/faulty' || pathname === '/responsive/faulty/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Responsive Faults Demo — Fixture B</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; color: #0f172a; background: #f8fafc; padding: 16px; }
    .product-details { width: 640px; background: #ffffff; border: 1px solid #94a3b8; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
    .oversized-img { width: 520px; height: 140px; display: block; margin-top: 10px; }
    .clipped-box { width: 220px; overflow: hidden; white-space: nowrap; border: 1px solid #94a3b8; padding: 8px; background: #f1f5f9; margin-bottom: 16px; }
    .overlap-stage { position: relative; height: 96px; margin-bottom: 16px; }
    .overlap-card-a { position: absolute; left: 0; top: 0; width: 220px; height: 64px; background: #dbeafe; padding: 10px; margin: 0; }
    .overlap-card-b { position: absolute; left: 60px; top: 20px; width: 220px; height: 64px; background: rgba(254, 202, 202, 0.9); padding: 10px; margin: 0; }
    @media (min-width: 1024px) {
      .overlap-card-b { left: 260px; top: 0; }
      .clipped-box { width: 640px; white-space: normal; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Responsive Layout Faults</h1>
    <div class="product-details">
      <p>Fixed 640px container that fits desktop (1280px) cleanly but overflows tablet/mobile viewports.</p>
      <img class="oversized-img" src="/responsive/assets/hero.svg" alt="Oversized product banner" width="520" height="140" />
    </div>
    <p class="clipped-box">This deliberately wide unbreakable sentence extends horizontally beyond its 220px overflow-hidden container.</p>
    <section class="overlap-stage" aria-label="Overlapping cards">
      <p class="overlap-card-a">First card text that overlaps the second card on narrow screens.</p>
      <p class="overlap-card-b">Second card text overlapping on mobile viewports.</p>
    </section>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture C: Viewport configuration issues (missing meta + fixed-width subpage) ───
    if (pathname === '/responsive/viewport-meta' || pathname === '/responsive/viewport-meta/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Missing Viewport Meta — Fixture C</title>
  <style>body { font-family: system-ui, sans-serif; padding: 16px; color: #0f172a; max-width: 900px; }</style>
</head>
<body>
  <main>
    <h1>Missing Viewport Meta Tag</h1>
    <p>This page omits the viewport meta tag. It demonstrates a configuration observation distinct from directly measured layout breakage.</p>
    <p><a href="/responsive/viewport-fixed">Inspect fixed-width viewport example</a></p>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    if (pathname === '/responsive/viewport-fixed') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=1024" />
  <title>Fixed Width Viewport Meta — Fixture C</title>
  <style>body { font-family: system-ui, sans-serif; padding: 16px; color: #0f172a; }</style>
</head>
<body>
  <main>
    <h1>Fixed-Width Viewport Meta</h1>
    <p>Declares width=1024 instead of device-width.</p>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture D: Ambiguous / intentional responsive UI patterns (0 confirmed defects expected) ───
    if (pathname === '/responsive/ambiguous' || pathname === '/responsive/ambiguous/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Intentional Responsive Patterns — Fixture D</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; color: #0f172a; background: #f8fafc; }
    .sticky-header { position: sticky; top: 0; background: #0f766e; color: #fff; padding: 12px 16px; z-index: 10; }
    main { padding: 16px; max-width: 100%; }
    .table-wrap { overflow-x: auto; border: 1px solid #cbd5e1; background: #fff; border-radius: 8px; margin-bottom: 16px; }
    table { min-width: 780px; width: 100%; border-collapse: collapse; }
    th, td { padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: left; }
    .ellipsis-line { width: 220px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; background: #fff; padding: 6px; border: 1px solid #cbd5e1; }
    .drawer-clip { overflow: hidden; position: relative; height: 24px; }
    .off-canvas { position: absolute; left: -300px; width: 240px; }
    .sr-hidden { display: none; }
    .decorative-overlay { position: relative; background: #e2e8f0; padding: 16px; border-radius: 8px; }
    .decorative-overlay .badge { position: absolute; right: 8px; top: 8px; }
    .subpixel { width: calc(100% + 0.5px); max-width: 100%; }
  </style>
</head>
<body>
  <header class="sticky-header">Sticky Site Navigation</header>
  <main>
    <h1>Intentional Patterns (No Confirmed Defects Expected)</h1>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Column A</th><th>Column B</th><th>Column C</th><th>Column D</th><th>Column E</th></tr></thead>
        <tbody><tr><td>Data 1</td><td>Data 2</td><td>Data 3</td><td>Data 4</td><td>Data 5</td></tr></tbody>
      </table>
    </div>
    <p class="ellipsis-line">Intentional ellipsis truncation for a very long breadcrumb label.</p>
    <div class="drawer-clip"><nav class="off-canvas" aria-hidden="true"><a href="#x">Hidden Drawer</a></nav></div>
    <div class="sr-hidden">Completely hidden section with wide content</div>
    <div class="decorative-overlay">
      <p>Card content with decorative badge overlay marked aria-hidden.</p>
      <span class="badge" aria-hidden="true">★</span>
    </div>
    <p class="subpixel">Ordinary vertical content block extending below fold.</p>
    <div style="height: 900px; display: flex; align-items: flex-end; padding-bottom: 12px;">
      <p>Bottom content accessible via normal vertical scroll.</p>
    </div>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture E: Multi-page responsive site (shared nav overflow across 3 pages) ───
    if (pathname === '/responsive/multipage' || pathname === '/responsive/multipage/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Responsive Multi-Page Home — Fixture E</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; padding: 12px; color: #0f172a; }
    .shared-wide-nav { width: 620px; display: flex; gap: 20px; background: #e2e8f0; padding: 10px 14px; border-radius: 6px; }
    a { color: #0f766e; }
  </style>
</head>
<body>
  <header>
    <nav class="shared-wide-nav" aria-label="Main">
      <a href="/responsive/multipage/">Home</a>
      <a href="/responsive/multipage/pricing">Pricing</a>
      <a href="/responsive/multipage/docs">Docs</a>
    </nav>
  </header>
  <main>
    <h1>Responsive Multi-Page Home</h1>
    <p>Shares an inflexible 620px navigation bar across all 3 pages (overflows on mobile).</p>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    if (pathname === '/responsive/multipage/pricing') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Responsive Pricing — Fixture E</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; padding: 12px; color: #0f172a; }
    .shared-wide-nav { width: 620px; display: flex; gap: 20px; background: #e2e8f0; padding: 10px 14px; border-radius: 6px; }
    .pricing-matrix { width: 820px; background: #fee2e2; padding: 14px; margin-top: 12px; }
    a { color: #0f766e; }
  </style>
</head>
<body>
  <header>
    <nav class="shared-wide-nav" aria-label="Main">
      <a href="/responsive/multipage/">Home</a>
      <a href="/responsive/multipage/pricing">Pricing</a>
      <a href="/responsive/multipage/docs">Docs</a>
    </nav>
  </header>
  <main>
    <h1>Pricing</h1>
    <div class="pricing-matrix">Page-specific 820px pricing table overflowing both tablet (768px) and mobile (390px).</div>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    if (pathname === '/responsive/multipage/docs') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Responsive Docs — Fixture E</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; padding: 12px; color: #0f172a; }
    .shared-wide-nav { width: 620px; display: flex; gap: 20px; background: #e2e8f0; padding: 10px 14px; border-radius: 6px; }
    a { color: #0f766e; }
  </style>
</head>
<body>
  <header>
    <nav class="shared-wide-nav" aria-label="Main">
      <a href="/responsive/multipage/">Home</a>
      <a href="/responsive/multipage/pricing">Pricing</a>
      <a href="/responsive/multipage/docs">Docs</a>
    </nav>
  </header>
  <main>
    <h1>Docs Page</h1>
    <p>Fluid article body — only affected by the shared wide navigation bar.</p>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture F: Mixed 3-module fixture (core diagnostics + a11y + responsive) ───
    if (pathname === '/responsive/mixed' || pathname === '/responsive/mixed/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mixed 3-Module Demo — Fixture F</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, sans-serif; padding: 16px; color: #0f172a; }
    .wide-promo { width: 680px; padding: 14px; background: #fef3c7; border: 1px solid #f59e0b; }
  </style>
</head>
<body>
  <main>
    <h1>Mixed 3-Module Demo</h1>
    <div class="wide-promo">Wide 680px container causing mobile horizontal overflow.</div>
    <p><img src="/responsive/assets/missing-404.png" width="80" height="40" /></p>
    <button id="mixed-btn" type="button"></button>
  </main>
  <script>
    console.error('Intentional mixed 3-module console error');
    setTimeout(() => { throw new TypeError('Intentional mixed 3-module JS error'); }, 15);
  </script>
</body>
</html>`,
        method,
      );
      return true;
    }

    sendHtml(
      res,
      404,
      '<!doctype html><html lang="en"><head><title>404</title></head><body><h1>Not found</h1></body></html>',
      method,
    );
    return true;
  };

  return { handle };
}
