import type { IncomingMessage, ServerResponse } from 'node:http';

export interface MultiPageTestStats {
  unsafeActionHits: number;
  queryParamHits: number;
  rateLimitPageCHits: number;
  headRequests: number;
  getRequests: number;
}

const BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <rect width="48" height="48" rx="10" fill="#0f766e"/>
  <path d="M14 25l6 6 14-14" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const PAGE_STYLES = `
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 760px; margin: 40px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; line-height: 1.55; }
  main { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; }
  h1 { margin: 0 0 8px; font-size: 24px; color: #0f172a; }
  .eyebrow { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #0f766e; font-weight: 700; margin-bottom: 6px; }
  ul { padding-left: 20px; }
  a { color: #0f766e; text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-size: 12px; }
`;

function renderHtml(title: string, heading: string, bodyHtml: string, headExtra = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  ${headExtra}
  <style>${PAGE_STYLES}</style>
</head>
<body>
  <main>
    <div class="eyebrow">SiteLens QA · Controlled Multi-Page Fixture</div>
    <h1>${heading}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;
}

function sendHtml(res: ServerResponse, statusCode: number, html: string, method: string): void {
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  res.end(buf);
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function createMultiPageFixtureHandler(): {
  handle: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean;
  getStats: () => MultiPageTestStats;
  resetStats: () => void;
} {
  const stats: MultiPageTestStats = {
    unsafeActionHits: 0,
    queryParamHits: 0,
    rateLimitPageCHits: 0,
    headRequests: 0,
    getRequests: 0,
  };

  const resetStats = () => {
    stats.unsafeActionHits = 0;
    stats.queryParamHits = 0;
    stats.rateLimitPageCHits = 0;
    stats.headRequests = 0;
    stats.getRequests = 0;
  };

  const handle = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    const pathname = url.pathname;
    if (!pathname.startsWith('/multipage')) {
      return false;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'HEAD') stats.headRequests += 1;
    else if (method === 'GET') stats.getRequests += 1;

    if (pathname === '/multipage/__test/stats') {
      sendJson(res, 200, stats);
      return true;
    }
    if (pathname === '/multipage/__test/reset') {
      resetStats();
      sendJson(res, 200, { ok: true, stats });
      return true;
    }

    // Separate rate-limit fixture tree for deterministic 429 stop verification.
    if (pathname === '/multipage-ratelimit' || pathname === '/multipage-ratelimit/') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Rate Limit Test Home',
          'Rate Limit Fixture',
          `<p>Links to a 429 endpoint followed by a page that must not be fetched after rate limiting.</p>
           <ul>
             <li><a href="/multipage-ratelimit/page-b">Rate-Limited Page (429)</a></li>
             <li><a href="/multipage-ratelimit/page-c">Unvisited Page C</a></li>
           </ul>`,
        ),
        method,
      );
      return true;
    }
    if (pathname === '/multipage-ratelimit/page-b') {
      sendHtml(
        res,
        429,
        renderHtml('Too Many Requests', 'HTTP 429 Rate Limited', '<p>Slow down.</p>'),
        method,
      );
      return true;
    }
    if (pathname === '/multipage-ratelimit/page-c') {
      stats.rateLimitPageCHits += 1;
      sendHtml(
        res,
        200,
        renderHtml('Page C', 'Page C', '<p>Should not be crawled after 429.</p>'),
        method,
      );
      return true;
    }

    // Home (Depth 0)
    if (pathname === '/multipage' || pathname === '/multipage/') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Multi-Page Diagnostics Home',
          'Northwind QA Sandbox',
          `<p>Controlled multi-page fixture designed to validate BFS crawling, redirect location handling, exclusions, and broken-link grouping.</p>
           <ul>
             <li><a href="/multipage/about">About Page</a></li>
             <li><a href="/multipage/about">Repeated About Link</a></li>
             <li><a href="/multipage/docs/guide">Documentation Guide</a></li>
             <li><a href="/multipage/old-path">Moved Legacy Path (302)</a></li>
             <li><a href="/multipage/search?q=books&amp;sort=asc">Search With Query</a></li>
             <li><a href="/multipage/download.pdf">Download Brochure PDF</a></li>
             <li><a href="/multipage/logout">Log Out</a></li>
             <li><a href="/multipage/action/delete-item?id=1">Delete Item</a></li>
             <li><a href="https://external-example.invalid/info">External Reference</a></li>
             <li><a href="mailto:qa@example.invalid">Email Support</a></li>
             <li><a href="tel:+15551234567">Call Support</a></li>
             <li><a href="javascript:void(0)">No-Op Script Link</a></li>
           </ul>`,
        ),
        method,
      );
      return true;
    }

    // Depth 1: About (healthy, circular link back home, duplicate broken link source #1)
    if (pathname === '/multipage/about') {
      sendHtml(
        res,
        200,
        renderHtml(
          'About Northwind Sandbox',
          'About Us',
          `<p>Healthy page with circular link back home and a broken destination link.</p>
           <ul>
             <li><a href="/multipage/">Back Home</a></li>
             <li><a href="/multipage/docs/guide">Read Docs</a></li>
             <li><a href="/multipage/missing-404">Broken Handbook (404)</a></li>
           </ul>`,
        ),
        method,
      );
      return true;
    }

    // Depth 1: Docs Guide with <base href="/multipage/docs/">
    if (pathname === '/multipage/docs/guide') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Documentation Guide',
          'Documentation Guide',
          `<p>Uses <code>&lt;base href="/multipage/docs/"&gt;</code> for relative link resolution.</p>
           <ul>
             <li><a href="sub/page.html">Nested Subpage</a></li>
             <li><a href="../about">Relative Parent About</a></li>
             <li><a href="/multipage/gone-410">Removed Notice (410)</a></li>
             <li><a href="/multipage/faulty-page">Faulty Diagnostics Subpage</a></li>
             <li><a href="/multipage/restricted-403">Restricted Area (403)</a></li>
             <li><a href="/multipage/redirect-loop-a">Loop Trap</a></li>
           </ul>`,
          '<base href="/multipage/docs/" />',
        ),
        method,
      );
      return true;
    }

    // Depth 2: Docs Subpage linking to depth-3 & uncrawled HEAD->GET & uncrawled 404 & redirect alias
    if (pathname === '/multipage/docs/sub/page.html') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Nested Documentation Subpage',
          'Nested Subpage',
          `<p>Depth-2 page referencing depth-3 targets (checked as links when maxDepth=2) and a redirect alias.</p>
           <ul>
             <li><a href="/multipage/nested/deep/target.html">Direct Alias To Redirected Target</a></li>
             <li><a href="/multipage/depth-3">Depth 3 Page</a></li>
             <li><a href="/multipage/uncrawled-broken-404">Uncrawled Broken Page (404)</a></li>
             <li><a href="/multipage/head-lie-405">HEAD 405 / GET 200 Page</a></li>
             <li><a href="/multipage/head-false-404">HEAD 404 / GET 200 Page</a></li>
           </ul>`,
        ),
        method,
      );
      return true;
    }

    // Depth 1 -> Redirect to deeper directory /multipage/nested/deep/target.html
    if (pathname === '/multipage/old-path') {
      res.writeHead(302, {
        Location: '/multipage/nested/deep/target.html',
        'Cache-Control': 'no-store',
      });
      res.end();
      return true;
    }

    if (pathname === '/multipage/nested/deep/target.html') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Redirected Deep Target',
          'Deep Redirect Destination',
          `<p>Verifies <code>window.location</code> updates accurately so relative assets and links resolve inside <code>/multipage/nested/deep/</code>.</p>
           <p><img src="badge.svg" alt="Deep directory badge" width="48" height="48" /></p>
           <ul>
             <li><a href="sibling.html">Relative Sibling Page</a></li>
           </ul>`,
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/nested/deep/badge.svg') {
      const buf = Buffer.from(BADGE_SVG, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Content-Length': buf.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : buf);
      return true;
    }

    if (pathname === '/multipage/nested/deep/sibling.html') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Deep Sibling Page',
          'Sibling Reached Cleanly',
          '<p>Reached via relative link <code>sibling.html</code> from the redirected deep target.</p>',
        ),
        method,
      );
      return true;
    }

    // Faulty subpage (genuine uncaught JS TypeError + missing image 404 + duplicate broken link source #2)
    if (pathname === '/multipage/faulty-page') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Faulty Subpage',
          'Intentional Faults Page',
          `<p>Contains one uncaught JS exception, one HTTP 404 image, and a duplicate link to the missing handbook.</p>
           <p><img src="/multipage/missing-asset.png" alt="Missing product graphic" /></p>
           <ul>
             <li><a href="/multipage/missing-404">Handbook Missing Copy</a></li>
           </ul>
           <script>
             setTimeout(() => { throw new TypeError('Intentional multipage runtime defect'); }, 20);
           </script>`,
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/restricted-403') {
      sendHtml(
        res,
        403,
        renderHtml(
          'Restricted Area',
          'Access Denied (403)',
          '<p>Intentionally restricted page — must not be classified as a confirmed broken link.</p>',
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/gone-410') {
      sendHtml(
        res,
        410,
        renderHtml(
          'Removed Resource',
          'Permanently Gone (410)',
          '<p>Confirmed removed page returning HTTP 410.</p>',
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/missing-404' || pathname === '/multipage/uncrawled-broken-404') {
      sendHtml(
        res,
        404,
        renderHtml('Not Found', 'HTTP 404 Not Found', '<p>Missing page fixture.</p>'),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/head-lie-405') {
      if (method === 'HEAD') {
        res.writeHead(405, { 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
      sendHtml(
        res,
        200,
        renderHtml(
          'HEAD 405 Fallback OK',
          'GET Succeeded',
          '<p>Rejects HEAD with 405 but serves 200 on GET.</p>',
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/head-false-404') {
      if (method === 'HEAD') {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
      sendHtml(
        res,
        200,
        renderHtml(
          'HEAD 404 Fallback OK',
          'GET Confirmed Reachable',
          '<p>Misleadingly returns 404 on HEAD but serves 200 on GET.</p>',
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/redirect-loop-a') {
      res.writeHead(302, { Location: '/multipage/redirect-loop-b', 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    if (pathname === '/multipage/redirect-loop-b') {
      res.writeHead(302, { Location: '/multipage/redirect-loop-a', 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }

    if (pathname === '/multipage/depth-3') {
      sendHtml(
        res,
        200,
        renderHtml(
          'Depth 3 Page',
          'Depth 3',
          '<ul><li><a href="/multipage/depth-4">Depth 4 Page</a></li></ul>',
        ),
        method,
      );
      return true;
    }
    if (pathname === '/multipage/depth-4') {
      sendHtml(
        res,
        200,
        renderHtml('Depth 4 Page', 'Depth 4', '<p>Beyond maxDepth=3.</p>'),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/search') {
      stats.queryParamHits += 1;
      sendHtml(
        res,
        200,
        renderHtml('Search Results', 'Search Page', '<p>Query-string page.</p>'),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/logout' || pathname === '/multipage/action/delete-item') {
      stats.unsafeActionHits += 1;
      sendHtml(
        res,
        200,
        renderHtml(
          'State Change Executed',
          'EXCLUDED ENDPOINT HIT',
          '<p>This route must never be visited by the crawler or link checker.</p>',
        ),
        method,
      );
      return true;
    }

    if (pathname === '/multipage/download.pdf') {
      const fakePdf = Buffer.from('%PDF-1.4\n% SiteLens test PDF\n', 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': fakePdf.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(method === 'HEAD' ? undefined : fakePdf);
      return true;
    }

    sendHtml(res, 404, renderHtml('Not Found', '404', '<p>Unknown fixture route.</p>'), method);
    return true;
  };

  return {
    handle,
    getStats: () => ({ ...stats }),
    resetStats,
  };
}
