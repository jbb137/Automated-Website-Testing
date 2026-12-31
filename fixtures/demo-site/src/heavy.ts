import type { IncomingMessage, ServerResponse } from 'node:http';

const PAGES = [
  {
    path: '/heavy/',
    title: 'Northwind Heavy Demo — Home',
    heading: 'Enterprise Platform Overview',
  },
  {
    path: '/heavy/services',
    title: 'Services — Northwind Heavy',
    heading: 'Consulting & QA Services',
  },
  { path: '/heavy/pricing', title: 'Pricing — Northwind Heavy', heading: 'Plans & Pricing Matrix' },
  { path: '/heavy/about', title: 'About — Northwind Heavy', heading: 'About Our Team' },
  { path: '/heavy/docs', title: 'Docs — Northwind Heavy', heading: 'Documentation & Guides' },
  { path: '/heavy/blog', title: 'Blog — Northwind Heavy', heading: 'Engineering Updates' },
  { path: '/heavy/faq', title: 'FAQ — Northwind Heavy', heading: 'Frequently Asked Questions' },
  {
    path: '/heavy/contact',
    title: 'Contact — Northwind Heavy',
    heading: 'Contact Sales & Support',
  },
] as const;

const CSS_COUNT = 6;
const JS_COUNT = 8;
const FONT_COUNT = 2;
const IMG_COUNT = 42;

function sendBuffer(
  res: ServerResponse,
  statusCode: number,
  contentType: string,
  body: Buffer,
  method: string,
): void {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': body.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(method === 'HEAD' ? undefined : body);
}

function makeIconSvg(idx: number): string {
  const hue = (idx * 37) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="hsl(${hue},45%,88%)"/><circle cx="16" cy="16" r="8" fill="hsl(${hue},55%,40%)"/></svg>`;
}

function renderHeavyPage(pagePath: string, title: string, heading: string): string {
  const navLinks = PAGES.map((p) => `<a href="${p.path}">${p.title.split(' — ')[0]}</a>`).join('');
  const cssTags = Array.from(
    { length: CSS_COUNT },
    (_, i) => `<link rel="stylesheet" href="/heavy/assets/style-${i + 1}.css" />`,
  ).join('\n  ');
  const jsTags = Array.from(
    { length: JS_COUNT },
    (_, i) => `<script src="/heavy/assets/bundle-${i + 1}.js" defer></script>`,
  ).join('\n  ');
  const fontPreloads = Array.from(
    { length: FONT_COUNT },
    (_, i) => `<link rel="stylesheet" href="/heavy/assets/font-${i + 1}.css" />`,
  ).join('\n  ');
  const iconGrid = Array.from(
    { length: IMG_COUNT },
    (_, i) =>
      `<img src="/heavy/assets/icon-${i + 1}.svg" alt="" width="24" height="24" class="tile-icon" />`,
  ).join('');

  // Shared stretched-link composite card pattern (same destination href — verifies overlap deduplication).
  const compositeCards = `
    <section class="card-grid" aria-label="Featured sections">
      <article class="feature-card">
        <a href="/heavy/services" class="card-overlay-link">Explore Services</a>
        <div class="card-media"><a href="/heavy/services"><img src="/heavy/assets/icon-1.svg" alt="Services thumbnail" width="120" height="80" /></a></div>
        <p>Composite card sharing one destination href to exercise overlap refinement.</p>
      </article>
      <article class="feature-card">
        <a href="/heavy/docs" class="card-overlay-link">Read Documentation</a>
        <div class="card-media"><a href="/heavy/docs"><img src="/heavy/assets/icon-2.svg" alt="Docs thumbnail" width="120" height="80" /></a></div>
        <p>Shared local stylesheet and script bundles simulate realistic page asset weight.</p>
      </article>
    </section>
  `;

  // Exactly 1 controlled defect per module across distinct subpages:
  const pageSpecific =
    pagePath === '/heavy/pricing'
      ? `<div class="pricing-overflow-box">Intentionally inflexible 780px pricing matrix overflowing mobile viewports.</div>`
      : pagePath === '/heavy/about'
        ? `<p><img src="/heavy/assets/missing-team-photo.png" alt="Team photo placeholder" width="120" height="60" /></p>`
        : pagePath === '/heavy/services'
          ? `<p><img src="/heavy/assets/icon-3.svg" width="48" height="48" /></p>`
          : pagePath === '/heavy/contact'
            ? `<form aria-label="Contact inquiry"><label for="email">Work email</label><input id="email" type="email" /><button type="button">Submit</button></form>`
            : pagePath === '/heavy/docs'
              ? `<div class="table-scroll"><table><thead><tr><th>Option</th><th>Default</th><th>Notes</th></tr></thead><tbody><tr><td>Strategy</td><td>Balanced</td><td>Bounded budgets</td></tr></tbody></table></div>`
              : `<p>Controlled local resource-heavy page containing ${CSS_COUNT} stylesheets, ${JS_COUNT} scripts, ${FONT_COUNT} font styles, and ${IMG_COUNT} local SVG assets (~${CSS_COUNT + JS_COUNT + FONT_COUNT + IMG_COUNT + 1} requests/render).</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  ${cssTags}
  ${fontPreloads}
  ${jsTags}
</head>
<body>
  <header class="site-header">
    <nav aria-label="Primary navigation" class="site-nav">${navLinks}</nav>
  </header>
  <main class="container">
    <h1>${heading}</h1>
    ${pageSpecific}
    ${compositeCards}
    <section aria-label="Asset strip" class="icon-strip">${iconGrid}</section>
  </main>
</body>
</html>`;
}

/**
 * Controlled local resource-heavy 8-page fixture (~59 HTTP requests per rendered page)
 * for Phase 3B.1.1 scan-planning, budget-allocation, and efficiency benchmarks.
 * Strictly local (127.0.0.1:4174); zero external CDN, analytics, or font traffic.
 */
export function createHeavyFixtureHandler(): {
  handle: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean;
} {
  const handle = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    const pathname = url.pathname;
    if (!pathname.startsWith('/heavy')) {
      return false;
    }
    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/heavy/assets/missing-team-photo.png') {
      sendBuffer(res, 404, 'text/plain; charset=utf-8', Buffer.from('Not found'), method);
      return true;
    }

    if (/^\/heavy\/assets\/style-\d+\.css$/.test(pathname)) {
      const css = pathname.endsWith('style-1.css')
        ? `*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;color:#0f172a;background:#f8fafc;line-height:1.5}.site-header{background:#fff;border-bottom:1px solid #cbd5e1;padding:12px 16px}.site-nav{display:flex;flex-wrap:wrap;gap:12px}.site-nav a{color:#0f766e;font-weight:600;text-decoration:underline}.container{max-width:1100px;margin:0 auto;padding:16px}.card-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-top:16px}.feature-card{position:relative;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:14px}.card-overlay-link::after{content:'';position:absolute;inset:0}.card-media img{display:block;border-radius:6px}.icon-strip{display:flex;flex-wrap:wrap;gap:4px;margin-top:16px}.table-scroll{overflow-x:auto}.pricing-overflow-box{width:780px;padding:14px;background:#fef3c7;border:1px solid #d97706;border-radius:8px}`
        : `/* shared local stylesheet ${pathname} */`;
      sendBuffer(res, 200, 'text/css; charset=utf-8', Buffer.from(css, 'utf8'), method);
      return true;
    }

    if (/^\/heavy\/assets\/font-\d+\.css$/.test(pathname)) {
      sendBuffer(
        res,
        200,
        'text/css; charset=utf-8',
        Buffer.from('/* local font stylesheet placeholder */', 'utf8'),
        method,
      );
      return true;
    }

    if (/^\/heavy\/assets\/bundle-\d+\.js$/.test(pathname)) {
      sendBuffer(
        res,
        200,
        'text/javascript; charset=utf-8',
        Buffer.from(`/* shared local bundle ${pathname} */ window.__heavyReady = true;`, 'utf8'),
        method,
      );
      return true;
    }

    const iconMatch = /^\/heavy\/assets\/icon-(\d+)\.svg$/.exec(pathname);
    if (iconMatch) {
      const idx = Number(iconMatch[1]);
      sendBuffer(res, 200, 'image/svg+xml', Buffer.from(makeIconSvg(idx), 'utf8'), method);
      return true;
    }

    const normalized = pathname === '/heavy' ? '/heavy/' : pathname;
    const match = PAGES.find((p) => p.path === normalized);
    if (match) {
      sendBuffer(
        res,
        200,
        'text/html; charset=utf-8',
        Buffer.from(renderHeavyPage(match.path, match.title, match.heading), 'utf8'),
        method,
      );
      return true;
    }

    sendBuffer(
      res,
      404,
      'text/html; charset=utf-8',
      Buffer.from(
        '<!doctype html><html lang="en"><head><title>404</title></head><body><h1>Not found</h1></body></html>',
        'utf8',
      ),
      method,
    );
    return true;
  };

  return { handle };
}
