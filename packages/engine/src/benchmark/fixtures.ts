import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export interface BenchmarkFixtureServer {
  origin: string;
  port: number;
  getHits: (pathname: string) => number;
  resetHits: () => void;
  close: () => Promise<void>;
}

function send(
  res: ServerResponse,
  status: number,
  body: string,
  method: string,
  contentType = 'text/html; charset=utf-8',
  extraHeaders: Record<string, string> = {},
): void {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': buf.byteLength,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(method === 'HEAD' ? undefined : buf);
}

function page(title: string, body: string, headExtra = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>${title}</title>${headExtra}</head><body><main>${body}</main></body></html>`;
}

/**
 * Isolated ephemeral HTTP fixture server on 127.0.0.1:0 hosting deterministic websites
 * for Phase 2D diagnostic benchmark groups A–G and repeatability/efficiency runs.
 */
export async function startBenchmarkFixtureServer(): Promise<BenchmarkFixtureServer> {
  const hits = new Map<string, number>();

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const p = url.pathname;
    hits.set(p, (hits.get(p) ?? 0) + 1);

    // ─── Shared static assets ─────────────────────────────────────────────────
    if (p === '/assets/site.css') {
      send(res, 200, 'body { font-family: sans-serif; color: #0f172a; }', method, 'text/css');
      return;
    }
    if (p === '/assets/site.js') {
      send(res, 200, 'window.__siteReady = true;', method, 'application/javascript');
      return;
    }
    if (p === '/assets/missing.js') {
      send(res, 404, 'not found', method, 'application/javascript');
      return;
    }
    if (p === '/assets/missing.png') {
      send(res, 404, 'not found', method, 'image/png');
      return;
    }
    if (p === '/assets/alpha.js') {
      send(
        res,
        200,
        'setTimeout(() => { throw new Error("Duplicate module error"); }, 5);',
        method,
        'application/javascript',
      );
      return;
    }
    if (p === '/assets/beta.js') {
      send(
        res,
        200,
        'setTimeout(() => { throw new Error("Duplicate module error"); }, 5);',
        method,
        'application/javascript',
      );
      return;
    }
    if (p === '/assets/throw-shared.js') {
      send(
        res,
        200,
        'setTimeout(() => { throw new TypeError("Shared runtime failure"); }, 5);',
        method,
        'application/javascript',
      );
      return;
    }
    if (p === '/assets/heavy.txt') {
      send(res, 200, 'A'.repeat(4096), method, 'text/plain; charset=utf-8');
      return;
    }

    // ─── Group A: Healthy multi-page site ─────────────────────────────────────
    if (p === '/grp-a' || p === '/grp-a/') {
      send(
        res,
        200,
        page(
          'Healthy Benchmark Home',
          `<h1>Healthy Home</h1><p>Clean multi-page site with nested links, shared assets, redirect, minimal page, and HTTP 404 docs.</p>
           <nav>
             <a href="/grp-a/nested/page">Nested Page</a>
             <a href="/grp-a/old-url">Moved URL</a>
             <a href="/grp-a/short">Short Page</a>
             <a href="/grp-a/docs-404">HTTP 404 Guide</a>
           </nav>`,
          '<link rel="stylesheet" href="/assets/site.css"/><script src="/assets/site.js"></script>',
        ),
        method,
      );
      return;
    }
    if (p === '/grp-a/nested/page') {
      send(
        res,
        200,
        page(
          'Nested Healthy Page',
          '<h1>Nested Content</h1><p>Uses relative navigation back to home.</p><a href="../">Back Home</a>',
          '<link rel="stylesheet" href="/assets/site.css"/><script src="/assets/site.js"></script>',
        ),
        method,
      );
      return;
    }
    if (p === '/grp-a/old-url') {
      res.writeHead(302, { Location: '/grp-a/nested/page', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (p === '/grp-a/short') {
      send(
        res,
        200,
        page('Status Note', '<h1>Status</h1><p>All services operational today.</p>'),
        method,
      );
      return;
    }
    if (p === '/grp-a/docs-404') {
      send(
        res,
        200,
        page(
          'Understanding HTTP 404 Status Codes',
          `<article><h1>HTTP 404 Status Code Guide</h1><p>${'HTTP 404 indicates a missing resource when servers cannot locate a requested path. '.repeat(12)}</p></article>`,
        ),
        method,
      );
      return;
    }

    // ─── Group B: Known website defects ───────────────────────────────────────
    if (p === '/grp-b' || p === '/grp-b/') {
      send(
        res,
        200,
        page(
          'Defects Benchmark Home',
          `<h1>Known Defects Fixture</h1>
           <p><img src="/assets/missing.png" alt="Missing asset"/></p>
           <ul>
             <li><a href="/grp-b/broken-404">Broken 404</a></li>
             <li><a href="/grp-b/gone-410">Gone 410</a></li>
             <li><a href="/grp-b/error-500">Server 500</a></li>
             <li><a href="/grp-b/soft-404">Soft 404 Page</a></li>
           </ul>`,
          '<script src="/assets/missing.js"></script><script>setTimeout(() => { throw new TypeError("First-party benchmark defect"); }, 5);</script>',
        ),
        method,
      );
      return;
    }
    if (p === '/grp-b/broken-404') {
      send(res, 404, page('404 Not Found', '<h1>Not Found</h1><p>Missing page.</p>'), method);
      return;
    }
    if (p === '/grp-b/gone-410') {
      send(res, 410, page('410 Gone', '<h1>Gone</h1><p>Removed page.</p>'), method);
      return;
    }
    if (p === '/grp-b/error-500') {
      send(
        res,
        500,
        page('Server Error', '<h1>Internal Server Error</h1><p>Faulty handler.</p>'),
        method,
      );
      return;
    }
    if (p === '/grp-b/soft-404') {
      send(
        res,
        200,
        page(
          '404 - Page Not Found',
          "<h1>Page Not Found</h1><p>Sorry, we couldn't find the page you are looking for. Return to the home page.</p>",
        ),
        method,
      );
      return;
    }

    // ─── Group C: Recurring defects & distinct script separation ──────────────
    if (p === '/grp-c' || p === '/grp-c/') {
      send(
        res,
        200,
        page(
          'Recurring Home',
          `<h1>Recurring Home</h1><a href="/grp-c/page-a">A</a> <a href="/grp-c/page-b">B</a> <a href="/grp-c/shared-broken">Shared Broken</a>`,
          '<script src="/assets/missing.js"></script><script src="/assets/throw-shared.js"></script>',
        ),
        method,
      );
      return;
    }
    if (p === '/grp-c/page-a' || p === '/grp-c/page-b') {
      send(
        res,
        200,
        page(
          `Recurring ${p}`,
          `<h1>${p}</h1><a href="/grp-c/shared-broken">Shared Broken</a>`,
          '<script src="/assets/missing.js"></script><script src="/assets/throw-shared.js"></script>',
        ),
        method,
      );
      return;
    }
    if (p === '/grp-c/shared-broken') {
      send(res, 404, page('404 Not Found', '<h1>Not Found</h1>'), method);
      return;
    }
    if (p === '/grp-c-distinct') {
      send(
        res,
        200,
        page(
          'Distinct Scripts',
          '<h1>Distinct Scripts</h1><p>Identical messages from alpha.js and beta.js must stay separate.</p>',
          '<script src="/assets/alpha.js"></script><script src="/assets/beta.js"></script>',
        ),
        method,
      );
      return;
    }

    // ─── Group D: False-positive resistance ───────────────────────────────────
    if (p === '/grp-d-storage') {
      send(
        res,
        200,
        page(
          'Storage Permission Notice',
          '<h1>Storage Notice</h1><p>Logs requestStorageAccess permission notice and also triggers one genuine site defect.</p>',
          `<script>
            console.error('requestStorageAccess: Permission denied.');
            setTimeout(() => { throw new TypeError('Genuine site-owned error'); }, 5);
          </script>`,
        ),
        method,
      );
      return;
    }
    if (p === '/grp-d-css-ref') {
      send(
        res,
        200,
        page(
          'CSS Failure With ReferenceError',
          '<h1>Unrelated CSS</h1><p>Missing stylesheet must not explain ReferenceError: wp is not defined.</p>',
          `<link rel="stylesheet" href="/wp-content/plugins/elementor/assets/lib/animations/styles/e-animation-bounce-in.min.css"/>
           <script>setTimeout(() => { throw new ReferenceError('wp is not defined'); }, 10);</script>`,
        ),
        method,
      );
      return;
    }
    if (p.endsWith('.min.css')) {
      send(res, 404, 'missing css', method, 'text/css');
      return;
    }
    if (p === '/grp-d-missing-script-ref') {
      send(
        res,
        200,
        page(
          'Missing Script With ReferenceError',
          '<h1>Missing Script Dependency</h1><p>Preceding HTTP 404 script supports ReferenceError correlation.</p>',
          `<script src="/assets/missing.js"></script>
           <script>setTimeout(() => { throw new ReferenceError('missingLib is not defined'); }, 20);</script>`,
        ),
        method,
      );
      return;
    }

    // ─── Group E: Network & scanner failures ──────────────────────────────────
    if (p === '/grp-e-restricted') {
      send(res, 403, page('Forbidden', '<h1>403 Forbidden</h1><p>Access denied.</p>'), method);
      return;
    }
    if (p === '/grp-e-ratelimit') {
      send(res, 429, page('Too Many Requests', '<h1>429</h1><p>Slow down.</p>'), method);
      return;
    }
    if (p === '/grp-e-loop-a') {
      res.writeHead(302, { Location: '/grp-e-loop-b', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (p === '/grp-e-loop-b') {
      res.writeHead(302, { Location: '/grp-e-loop-a', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (p === '/grp-e-slow') {
      setTimeout(() => {
        send(res, 200, page('Slow Page', '<h1>Delayed</h1><p>Too slow.</p>'), method);
      }, 900);
      return;
    }

    // ─── Group F: Resource exhaustion & cancellation ──────────────────────────
    if (p === '/grp-f-heavy' || p === '/grp-f-heavy/') {
      const links = Array.from(
        { length: 6 },
        (_, i) => `<a href="/grp-f-heavy/p${i + 1}">P${i + 1}</a>`,
      ).join(' ');
      const imgs = Array.from(
        { length: 8 },
        (_, i) => `<script src="/assets/missing-${i}.js"></script>`,
      ).join('');
      send(res, 200, page('Heavy Exhaustion Home', `<h1>Heavy</h1>${links}`, imgs), method);
      return;
    }
    if (p.startsWith('/grp-f-heavy/p')) {
      send(res, 200, page('Heavy Child', '<h1>Heavy Child</h1><p>Extra page.</p>'), method);
      return;
    }
    if (p.startsWith('/assets/missing-')) {
      send(res, 404, 'missing', method, 'application/javascript');
      return;
    }
    if (p === '/grp-f-bytes') {
      send(
        res,
        200,
        page(
          'Bytes Cap',
          `<h1>Bytes</h1><p>${'B'.repeat(2048)}</p><iframe src="/assets/heavy.txt"></iframe>`,
        ),
        method,
      );
      return;
    }

    // ─── Group G: Scope & exclusions ──────────────────────────────────────────
    if (p === '/grp-g' || p === '/grp-g/') {
      send(
        res,
        200,
        page(
          'Scope Root',
          `<h1>Scope Root</h1>
           <ul>
             <li><a href="/grp-g/private/secret">Excluded Secret</a></li>
             <li><a href="/grp-g/private-notes">Allowed Adjacent Page</a></li>
             <li><a href="/grp-g/redirect-to-private">Redirect Into Excluded Path</a></li>
           </ul>`,
        ),
        method,
      );
      return;
    }
    if (p === '/grp-g/private/secret') {
      send(res, 200, page('Secret', '<h1>MUST NOT BE VISITED</h1>'), method);
      return;
    }
    if (p === '/grp-g/private-notes') {
      send(res, 200, page('Private Notes', '<h1>Adjacent Allowed Page</h1><p>OK.</p>'), method);
      return;
    }
    if (p === '/grp-g/redirect-to-private') {
      res.writeHead(302, { Location: '/grp-g/private/secret', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    // ─── Standalone healthy/faulty/fallback-404 pages for repeatability & soft-404 regression ───
    if (p === '/healthy-single') {
      send(
        res,
        200,
        page(
          'Healthy Benchmark Page',
          '<h1>Healthy Page</h1><p>Valid page with zero introduced errors.</p>',
          '<link rel="stylesheet" href="/assets/site.css"/><script src="/assets/site.js"></script>',
        ),
        method,
      );
      return;
    }
    if (p === '/faulty-single') {
      send(
        res,
        200,
        page(
          'Faulty Benchmark Page',
          '<h1>Faulty Page</h1><p><img src="/assets/missing.png" alt="Missing graphic"/></p>',
          `<script>console.error('Intentional benchmark console defect'); setTimeout(() => { throw new TypeError('Intentional benchmark JS defect'); }, 5);</script>`,
        ),
        method,
      );
      return;
    }
    if (p === '/head-false-404') {
      if (method === 'HEAD') {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      send(
        res,
        200,
        page(
          'HEAD 404 Fallback OK',
          '<h1>GET Confirmed Reachable</h1><p>Misleadingly returns 404 on HEAD but serves 200 on GET.</p>',
        ),
        method,
      );
      return;
    }

    // ─── 12-page controlled fixture for efficiency & repeatability ────────────
    if (p === '/twelve' || p === '/twelve/') {
      const links = Array.from(
        { length: 11 },
        (_, i) => `<a href="/twelve/page-${i + 1}">Page ${i + 1}</a>`,
      ).join(' ');
      send(
        res,
        200,
        page(
          '12-Page Home',
          `<h1>12-Page Home</h1><p>Controlled efficiency fixture.</p><nav>${links}</nav>`,
          '<link rel="stylesheet" href="/assets/site.css"/><script src="/assets/missing.js"></script>',
        ),
        method,
      );
      return;
    }
    if (p.startsWith('/twelve/page-')) {
      const extra =
        p.endsWith('3') || p.endsWith('6') || p.endsWith('9')
          ? '<a href="/twelve/broken-shared">Broken Shared</a>'
          : '';
      send(
        res,
        200,
        page(
          `Twelve ${p}`,
          `<h1>${p}</h1><p>Controlled content.</p>${extra}<a href="/twelve/">Home</a>`,
          '<link rel="stylesheet" href="/assets/site.css"/><script src="/assets/missing.js"></script>',
        ),
        method,
      );
      return;
    }

    send(res, 404, page('404 Not Found', '<h1>Not Found</h1>'), method);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind benchmark fixture server.');
  }

  return {
    origin: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    getHits: (pathname: string) => hits.get(pathname) ?? 0,
    resetHits: () => hits.clear(),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
