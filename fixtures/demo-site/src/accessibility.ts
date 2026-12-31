import type { IncomingMessage, ServerResponse } from 'node:http';

const VALID_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="48" viewBox="0 0 80 48">
  <rect width="80" height="48" rx="8" fill="#0f766e"/>
  <circle cx="24" cy="24" r="10" fill="#ffffff"/>
  <rect x="42" y="18" width="26" height="4" rx="2" fill="#ffffff"/>
  <rect x="42" y="26" width="18" height="4" rx="2" fill="#ccfbf1"/>
</svg>`;

const BASE_CSS = `
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 780px; margin: 32px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; line-height: 1.6; }
  header, main, footer, nav { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 18px 22px; margin-bottom: 16px; }
  h1 { margin: 0 0 8px; font-size: 24px; color: #0f172a; }
  h2 { margin: 16px 0 8px; font-size: 18px; color: #0f172a; }
  label { display: block; font-weight: 600; margin-bottom: 4px; color: #0f172a; }
  input[type="email"], input[type="text"], select { display: block; width: 100%; max-width: 340px; padding: 8px 10px; border: 1px solid #64748b; border-radius: 6px; margin-bottom: 12px; color: #0f172a; background: #ffffff; }
  button { padding: 8px 16px; border-radius: 6px; border: 1px solid #0f766e; background: #0f766e; color: #ffffff; font-weight: 600; cursor: pointer; min-width: 32px; min-height: 32px; }
  a { color: #0f766e; text-decoration: underline; }
  .low-contrast { color: #cbd5e1; background: #ffffff; }
  .gradient-bg { background: linear-gradient(90deg, #0f766e 0%, #f8fafc 100%); color: #1e293b; padding: 14px; border-radius: 8px; }
  nav ul { list-style: none; padding: 0; margin: 0; display: flex; gap: 16px; }
`;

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
 * Controlled accessibility demonstration fixtures (A–E) strictly separated from real customer data.
 */
export function createAccessibilityFixtureHandler(): {
  handle: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean;
} {
  const handle = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    const pathname = url.pathname;
    if (!pathname.startsWith('/a11y')) {
      return false;
    }
    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/a11y/assets/product.svg') {
      const buf = Buffer.from(BADGE_SVG, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Content-Length': buf.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : buf);
      return true;
    }

    if (pathname === '/a11y/assets/pixel.png') {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': VALID_PNG_1X1.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : VALID_PNG_1X1);
      return true;
    }

    // ─── Fixture A: Clean accessible page (expected: 0 automated WCAG violations) ───
    if (pathname === '/a11y/healthy' || pathname === '/a11y/healthy/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Northwind Accessible Storefront — Fixture A</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>${BASE_CSS}</style>
</head>
<body>
  <header>
    <nav aria-label="Primary navigation">
      <ul>
        <li><a href="/a11y/healthy">Home</a></li>
        <li><a href="/a11y/healthy#contact">Contact Form</a></li>
      </ul>
    </nav>
  </header>
  <main>
    <h1>Accessible Demo Storefront</h1>
    <p>Controlled healthy fixture with semantic landmarks, valid document language, labeled inputs, accessible buttons and links, informative alt text, decorative empty alt, and strong contrast.</p>
    <p>
      <img src="/a11y/assets/product.svg" alt="Northwind verification badge" width="80" height="48" />
      <img src="/a11y/assets/pixel.png" alt="" width="16" height="16" />
    </p>
    <h2 id="contact">Newsletter Signup (Do Not Submit)</h2>
    <form action="/a11y/healthy" method="get">
      <label for="newsletter-email">Email address</label>
      <input id="newsletter-email" name="email" type="email" autocomplete="email" />
      <label for="topic-select">Preferred topic</label>
      <select id="topic-select" name="topic">
        <option value="releases">Release Notes</option>
        <option value="guides">Testing Guides</option>
      </select>
      <button type="button" aria-label="Subscribe to newsletter">Subscribe</button>
    </form>
  </main>
  <footer>
    <p>SiteLens QA Controlled Fixture A — zero automated violations expected.</p>
  </footer>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture B: Intentionally faulty accessibility page (7 deterministic WCAG violations) ───
    if (pathname === '/a11y/faulty' || pathname === '/a11y/faulty/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Accessibility Faults Demo — Fixture B</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>
    <h1>Intentionally Defective Accessibility Fixture</h1>
    <p>This controlled fixture intentionally contains 7 automated WCAG A/AA defects for verification.</p>
    <p><img src="/a11y/assets/product.svg" width="80" height="48" /></p>
    <p class="low-contrast">Low contrast promotional text that fails WCAG 4.5:1 ratio.</p>
    <form>
      <input id="unlabeled-email" type="email" />
      <button id="empty-btn" type="button" aria-notvalid="true"></button>
    </form>
    <p><a id="empty-link" href="/a11y/healthy"></a></p>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture C: Multi-page recurring accessibility site ───
    if (pathname === '/a11y/multipage' || pathname === '/a11y/multipage/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>A11y Multi-Page Home — Fixture C</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <header>
    <nav aria-label="Fixture navigation">
      <ul>
        <li><a href="/a11y/multipage/">Home</a></li>
        <li><a href="/a11y/multipage/products">Products</a></li>
        <li><a href="/a11y/multipage/clean">Clean Page</a></li>
        <li><a class="shared-unnamed-link" href="/a11y/multipage/products"></a></li>
      </ul>
    </nav>
  </header>
  <main>
    <h1>Multi-Page Accessibility Home</h1>
    <p>Shares an unnamed navigation link across all 3 pages and has 2 unlabeled buttons on Home.</p>
    <button id="home-btn-1" type="button"></button>
    <button id="home-btn-2" type="button"></button>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    if (pathname === '/a11y/multipage/products') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>A11y Products — Fixture C</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <header>
    <nav aria-label="Fixture navigation">
      <ul>
        <li><a href="/a11y/multipage/">Home</a></li>
        <li><a href="/a11y/multipage/products">Products</a></li>
        <li><a href="/a11y/multipage/clean">Clean Page</a></li>
        <li><a class="shared-unnamed-link" href="/a11y/multipage/clean"></a></li>
      </ul>
    </nav>
  </header>
  <main>
    <h1>Products Page</h1>
    <p>Contains a unique missing-alt image alongside the shared unnamed nav link.</p>
    <img id="prod-img" src="/a11y/assets/product.svg" width="80" height="48" />
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    if (pathname === '/a11y/multipage/clean') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>A11y Clean Subpage — Fixture C</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <header>
    <nav aria-label="Fixture navigation">
      <ul>
        <li><a href="/a11y/multipage/">Home</a></li>
        <li><a href="/a11y/multipage/products">Products</a></li>
        <li><a href="/a11y/multipage/clean">Clean Page</a></li>
        <li><a class="shared-unnamed-link" href="/a11y/multipage/"></a></li>
      </ul>
    </nav>
  </header>
  <main>
    <h1>Clean Subpage</h1>
    <p>No unique content defects — only the shared header navigation link defect.</p>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture D: Ambiguous contrast & cross-origin/sandboxed iframe skipped ───
    if (pathname === '/a11y/ambiguous' || pathname === '/a11y/ambiguous/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Ambiguous Accessibility Demo — Fixture D</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>
    <h1>Ambiguous &amp; Incomplete Checks</h1>
    <p class="gradient-bg">Text placed over a CSS linear gradient requires manual contrast verification (axe incomplete result).</p>
    <p>Sandboxed iframe below simulates inaccessible third-party content that is skipped safely without opening extra windows:</p>
    <iframe title="Third-party sandboxed widget" sandbox="" srcdoc="<p>Sandboxed widget content</p>" width="320" height="80"></iframe>
  </main>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Fixture E: Mixed Phase 2 diagnostic + accessibility defects ───
    if (pathname === '/a11y/mixed' || pathname === '/a11y/mixed/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Mixed Diagnostics &amp; A11y — Fixture E</title>
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>
    <h1>Mixed Diagnostics &amp; Accessibility Demo</h1>
    <p>Combines Phase 2 runtime/HTTP defects with independent accessibility violations.</p>
    <p><img src="/a11y/assets/does-not-exist.png" width="60" height="40" /></p>
    <button id="mixed-unnamed" type="button"></button>
  </main>
  <script>
    console.error('Intentional mixed fixture console error');
    setTimeout(() => { throw new TypeError('Intentional mixed fixture JS error'); }, 15);
  </script>
</body>
</html>`,
        method,
      );
      return true;
    }

    // ─── Phase 3B.1 Iframes Regression Fixture ───
    if (pathname === '/a11y/assets/iframe-faulty.html') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Embedded Product Card</title><style>${BASE_CSS}</style></head>
<body>
  <p>Embedded same-origin product preview with an intentional missing alt defect.</p>
  <img id="iframe-missing-alt" src="/a11y/assets/product.svg" width="80" height="48" />
</body>
</html>`,
        method,
      );
      return true;
    }

    if (pathname === '/a11y/iframes' || pathname === '/a11y/iframes/') {
      sendHtml(
        res,
        200,
        `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Iframes Accessibility Regression — Phase 3B.1</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>${BASE_CSS}</style>
</head>
<body>
  <main>
    <h1>Iframes Accessibility Regression Fixture</h1>
    <p>Contains empty auxiliary about:blank iframes (must be skipped cleanly without document-title or html-has-lang false positives) plus a meaningful same-origin iframe containing a genuine image-alt violation.</p>
    <iframe id="empty-aux-1" title="Empty auxiliary helper 1" src="about:blank" width="0" height="0" style="display:none"></iframe>
    <iframe id="empty-aux-2" title="Empty auxiliary helper 2" width="120" height="40"></iframe>
    <iframe id="meaningful-card" title="Embedded product preview" src="/a11y/assets/iframe-faulty.html" width="420" height="160"></iframe>
    <iframe id="sandboxed-frame" title="Sandboxed widget" sandbox="" srcdoc="<p>Sandboxed content</p>" width="260" height="60"></iframe>
  </main>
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
