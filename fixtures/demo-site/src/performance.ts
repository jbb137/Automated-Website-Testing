import type { IncomingMessage, ServerResponse } from 'node:http';
import { deflateSync } from 'node:zlib';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.byteLength, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Generates a deterministic, valid uncompressed-looking RGB PNG of noisy gradient pixels
 * (~260 KB) strictly in memory — zero large binary assets committed to Git.
 */
function buildLargeFixturePng(width = 640, height = 360): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  let seed = 0x1337beef;
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const off = rowStart + 1 + x * 3;
      raw[off] = (x + (seed & 0x3f)) & 0xff;
      raw[off + 1] = (y + ((seed >>> 8) & 0x3f)) & 0xff;
      raw[off + 2] = ((x ^ y) + ((seed >>> 16) & 0x3f)) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = deflateSync(raw, { level: 0 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildLargeCss(): string {
  const lines: string[] = [
    'body{font-family:system-ui,-apple-system,sans-serif;margin:0;color:#0f172a;background:#f8fafc}',
    '.wrap{max-width:960px;margin:0 auto;padding:32px}',
    '.hero{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;margin-top:16px}',
  ];
  for (let i = 0; i < 2200; i++) {
    lines.push(`.unused-perf-rule-${i}{margin:${i % 12}px;padding:${(i % 8) + 2}px;color:#334155}`);
  }
  return lines.join('\n');
}

function buildLargeJs(): string {
  const lines: string[] = ['window.__perfHeavyLoaded = true;'];
  for (let i = 0; i < 3400; i++) {
    lines.push(`function perfUnusedHelper_${i}(v){return (v+${i})*2-${i % 7};}`);
  }
  lines.push('console.info("Heavy fixture JS initialized:", typeof perfUnusedHelper_0);');
  return lines.join('\n');
}

function sendHtml(res: ServerResponse, html: string, cacheControl = 'no-store'): void {
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': cacheControl,
  });
  res.end(buf);
}

function sendAsset(res: ServerResponse, contentType: string, body: Buffer | string): void {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': buf.byteLength,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

export function createPerformanceFixtureHandler(): {
  handle: (req: IncomingMessage, res: ServerResponse, requestUrl: URL) => boolean;
} {
  let cachedLargePng: Buffer | null = null;
  let cachedLargeCss: string | null = null;
  let cachedLargeJs: string | null = null;

  const getLargePng = () => (cachedLargePng ??= buildLargeFixturePng(420, 260));
  const getLargeCss = () => (cachedLargeCss ??= buildLargeCss());
  const getLargeJs = () => (cachedLargeJs ??= buildLargeJs());

  const handle = (req: IncomingMessage, res: ServerResponse, requestUrl: URL): boolean => {
    const pathname = requestUrl.pathname;
    if (!pathname.startsWith('/perf')) return false;

    // Fixture A: Healthy lightweight baseline
    if (pathname === '/perf/healthy' || pathname === '/perf/healthy/') {
      sendHtml(
        res,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Healthy Performance Demo (Fixture A)</title>
        <style>body{font-family:system-ui,sans-serif;margin:0;background:#f8fafc;color:#0f172a}.wrap{max-width:780px;margin:40px auto;padding:24px;background:#fff;border:1px solid #e2e8f0;border-radius:12px}</style>
        </head><body><main class="wrap">
        <h1>Healthy Performance Baseline</h1>
        <p>Compact document with sized SVG artwork, minimal CSS, zero blocking scripts, and a stable layout.</p>
        <img src="/perf/assets/badge.svg" alt="SiteLens Healthy Performance Badge" width="240" height="80" style="display:block;margin-top:16px">
        </main></body></html>`,
        'public, max-age=3600',
      );
      return true;
    }

    if (pathname === '/perf/assets/badge.svg') {
      sendAsset(
        res,
        'image/svg+xml',
        '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 240 80"><rect width="240" height="80" rx="10" fill="#0f766e"/><text x="20" y="48" fill="#ffffff" font-family="sans-serif" font-size="18" font-weight="bold">SiteLens Fast SVG</text></svg>',
      );
      return true;
    }

    // Fixture B: Resource-heavy page (oversized PNG, large CSS, large JS, extra local assets)
    if (pathname === '/perf/heavy' || pathname === '/perf/heavy/') {
      const extraTags = Array.from(
        { length: 6 },
        (_, i) => `<img src="/perf/assets/tile-${i}.svg" alt="Tile ${i}" width="80" height="40">`,
      ).join('');
      sendHtml(
        res,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Resource-Heavy Performance Demo (Fixture B)</title>
        <link rel="stylesheet" href="/perf/assets/heavy.css">
        </head><body><main class="wrap">
        <h1>Resource-Heavy Storefront</h1>
        <p>Controlled local fixture with oversized PNG bytes, unminified CSS/JS bundles, and multiple image requests.</p>
        <section class="hero">
          <img src="/perf/assets/oversized.png" alt="Oversized uncompressed hero graphic" width="420" height="260">
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${extraTags}</div>
        </section>
        <script src="/perf/assets/heavy.js"></script>
        </main></body></html>`,
      );
      return true;
    }

    if (pathname === '/perf/assets/oversized.png') {
      sendAsset(res, 'image/png', getLargePng());
      return true;
    }

    if (pathname === '/perf/assets/heavy.css') {
      sendAsset(res, 'text/css; charset=utf-8', getLargeCss());
      return true;
    }

    if (pathname === '/perf/assets/heavy.js') {
      sendAsset(res, 'text/javascript; charset=utf-8', getLargeJs());
      return true;
    }

    if (/^\/perf\/assets\/tile-\d+\.svg$/.test(pathname)) {
      sendAsset(
        res,
        'image/svg+xml',
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" rx="6" fill="#0d9488"/></svg>',
      );
      return true;
    }

    // Fixture C: Delayed loading (~450ms server delay on document and asset)
    if (pathname === '/perf/delayed' || pathname === '/perf/delayed/') {
      setTimeout(() => {
        sendHtml(
          res,
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
          <title>Delayed Loading Demo (Fixture C)</title>
          <style>body{font-family:system-ui,sans-serif;margin:40px;background:#f8fafc;color:#0f172a}</style>
          </head><body><main>
          <h1>Controlled Server Delay Fixture</h1>
          <p>Document response delayed by ~450ms and secondary asset delayed by ~350ms for TTFB/waterfall verification.</p>
          <img src="/perf/assets/slow-banner.svg" alt="Delayed local banner" width="320" height="100">
          </main></body></html>`,
        );
      }, 450);
      return true;
    }

    if (pathname === '/perf/assets/slow-banner.svg') {
      setTimeout(() => {
        sendAsset(
          res,
          'image/svg+xml',
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="100"><rect width="320" height="100" rx="8" fill="#0284c7"/><text x="20" y="56" fill="#fff" font-family="sans-serif" font-size="16">Delayed Asset (350ms)</text></svg>',
        );
      }, 350);
      return true;
    }

    // Fixture D: Main-thread blocking (~220ms bounded busy loop)
    if (pathname === '/perf/blocking' || pathname === '/perf/blocking/') {
      sendHtml(
        res,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Main-Thread Blocking Demo (Fixture D)</title>
        <style>body{font-family:system-ui,sans-serif;margin:40px;color:#0f172a}</style>
        </head><body><main>
        <h1>Main-Thread Blocking Fixture</h1>
        <p id="status">Running bounded synchronous task...</p>
        <script>
          const end = performance.now() + 220;
          let acc = 0;
          while (performance.now() < end) { acc += Math.sqrt(acc + 1); }
          document.getElementById('status').textContent = 'Completed bounded 220ms task (' + Math.round(acc) + ').';
        </script>
        </main></body></html>`,
      );
      return true;
    }

    // Fixture E: Layout instability (deterministic post-render unsized banner shift)
    if (pathname === '/perf/cls' || pathname === '/perf/cls/') {
      sendHtml(
        res,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Layout Instability Demo (Fixture E)</title>
        <style>body{font-family:system-ui,sans-serif;margin:0;color:#0f172a}.card{margin:16px;padding:24px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;height:220px}</style>
        </head><body><main id="root">
        <div class="card" id="main-card">
          <h1>Layout Stability Fixture</h1>
          <p>A late banner is injected above this card after first paint to produce a measurable layout shift.</p>
        </div>
        <script>
          requestAnimationFrame(() => {
            setTimeout(() => {
              const banner = document.createElement('div');
              banner.id = 'late-promo-banner';
              banner.style.cssText = 'height:240px;background:#fef3c7;border-bottom:2px solid #f59e0b;padding:20px;font-weight:bold;';
              banner.textContent = 'Late Unsized Banner Inserted Post-Render';
              document.getElementById('root').insertBefore(banner, document.getElementById('main-card'));
            }, 40);
          });
        </script>
        </main></body></html>`,
      );
      return true;
    }

    // Fixture F: Mixed 5-module defect page
    if (pathname === '/perf/mixed' || pathname === '/perf/mixed/') {
      const ua = req.headers['user-agent'] ?? '';
      const isFirefox = ua.toLowerCase().includes('firefox');
      sendHtml(
        res,
        `<!doctype html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Mixed 5-Module Demo (Fixture F)</title>
        <link rel="stylesheet" href="/perf/assets/heavy.css">
        </head><body><main style="padding:20px">
        <h1>Mixed 5-Module Website</h1>
        <div style="width:920px;background:#e0f2fe;padding:12px">Wide overflowing mobile container</div>
        <img src="/perf/assets/missing-core-img.png" width="120" height="80">
        <img src="/perf/assets/oversized.png" alt="Heavy image" width="420" height="260">
        <script src="/perf/assets/heavy.js"></script>
        <script>
          ${isFirefox ? 'const x = undefined; x.xbPerfFirefoxFault();' : ''}
          const end = performance.now() + 90;
          while (performance.now() < end) {}
        </script>
        </main></body></html>`,
      );
      return true;
    }

    // Fixture H: Scanner-influenced policy-blocked POST request
    if (pathname === '/perf/policy-blocked' || pathname === '/perf/policy-blocked/') {
      sendHtml(
        res,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Scanner-Influenced Performance Demo (Fixture H)</title>
        <style>body{font-family:system-ui,sans-serif;margin:40px;color:#0f172a}</style>
        </head><body><main>
        <h1>Scanner-Influenced Performance Measurement</h1>
        <p>Issues a POST telemetry call that SiteLens intentionally blocks under observational policy.</p>
        <script>
          fetch('/perf/api/telemetry', { method: 'POST', body: JSON.stringify({ event: 'view' }) }).catch(() => {});
        </script>
        </main></body></html>`,
      );
      return true;
    }

    if (pathname === '/perf/api/telemetry') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return true;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Performance fixture asset not found: ${pathname}`);
    return true;
  };

  return { handle };
}
