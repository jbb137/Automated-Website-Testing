import { createServer, type Server } from 'node:http';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWebsiteScan } from './runner.js';
import {
  attachBrowserSecurityGuards,
  buildHardenedChromiumArgs,
} from './security/browser-guard.js';
import { startGuardProxy } from './security/guard-proxy.js';

describe('@sitelens/engine Phase 2A reliability & policy enforcement', () => {
  let server: Server;
  let port: number;
  let origin: string;
  let secretHits = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0];

      if (path === '/secret') {
        secretHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('LOCAL_SECRET_EXPOSED');
        return;
      }

      if (path === '/delayed-error') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Delayed JS Error</title><body><p>Loaded</p>
          <script>
            window.addEventListener('load', () => {
              setTimeout(() => { throw new Error('Delayed boom after load'); }, 250);
            });
          </script></body>`);
        return;
      }

      if (path === '/restricted-403') {
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Forbidden</title><p>Access denied</p>');
        return;
      }

      if (path === '/rate-limit-429') {
        res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Too Many Requests</title><p>Slow down</p>');
        return;
      }

      if (path === '/redirect-start') {
        res.writeHead(302, { Location: '/redirect-dest' });
        res.end();
        return;
      }

      if (path === '/redirect-dest') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Redirect Destination</title><p>Arrived cleanly</p>');
        return;
      }

      if (path === '/loop-a') {
        res.writeHead(302, { Location: '/loop-b' });
        res.end();
        return;
      }

      if (path === '/loop-b') {
        res.writeHead(302, { Location: '/loop-a' });
        res.end();
        return;
      }

      if (path === '/cross-origin-redirect') {
        res.writeHead(302, { Location: `http://other-domain.test:${port}/redirect-dest` });
        res.end();
        return;
      }

      if (path === '/post-attempt') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>POST Attempt</title><body><p>Testing method policy</p>
          <script>
            fetch('/submit-action', { method: 'POST', body: 'hi' }).catch(() => {});
          </script></body>`);
        return;
      }

      if (path === '/submit-action') {
        secretHits += 1;
        res.writeHead(200);
        res.end('SUBMITTED');
        return;
      }

      if (path === '/many-images') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        const imgs = Array.from(
          { length: 6 },
          (_, i) => `<img src="/img-${i}.svg" alt="i${i}">`,
        ).join('');
        res.end(`<!doctype html><title>Request Limit Page</title><body>${imgs}</body>`);
        return;
      }

      if (path?.startsWith('/img-')) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        res.end('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>');
        return;
      }

      if (path === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind Phase 2A test server');
    }
    port = address.port;
    origin = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('captures delayed JS exceptions fired during the bounded observation window', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${origin}/delayed-error`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 650,
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('issues_found');
    expect(result.page.observationDurationMs).toBeGreaterThanOrEqual(550);
    expect(
      result.findings.some(
        (f) => f.category === 'uncaught_exception' && f.description.includes('Delayed boom'),
      ),
    ).toBe(true);
  });

  it('classifies HTTP 403 as access_restricted and HTTP 429 as rate_limited (inconclusive, never passed)', async () => {
    const res403 = await runWebsiteScan({
      targetUrl: `${origin}/restricted-403`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
    });
    expect(res403.executionStatus).toBe('completed');
    expect(res403.siteOutcome).toBe('inconclusive');
    expect(res403.findings.some((f) => f.category === 'access_restricted')).toBe(true);

    const res429 = await runWebsiteScan({
      targetUrl: `${origin}/rate-limit-429`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
    });
    expect(res429.executionStatus).toBe('completed');
    expect(res429.siteOutcome).toBe('inconclusive');
    expect(res429.findings.some((f) => f.category === 'rate_limited')).toBe(true);
  });

  it('blocks browser-generated fetch, img, and iframe attempts to local services via strict proxy', async () => {
    secretHits = 0;
    const blockedReasons: string[] = [];
    const proxy = await startGuardProxy({
      allowedPorts: [80, 443, port],
      onPolicyBlock: (event) => blockedReasons.push(event.reasonCode),
    });

    const browser = await chromium.launch({
      headless: true,
      args: buildHardenedChromiumArgs(),
      proxy: {
        server: proxy.serverUrl,
        username: proxy.username,
        password: proxy.password,
      },
    });

    try {
      const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
      const page = await context.newPage();

      await attachBrowserSecurityGuards({
        context,
        page,
        initialUrl: 'https://public-example.test/',
        limits: {
          navigationTimeoutMs: 5000,
          observationWindowMs: 200,
          runTimeoutMs: 10000,
          maxRedirects: 5,
          maxRequests: 50,
          maxTransferBytes: 5_000_000,
          allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
          allowedPorts: [80, 443, port],
        },
        onPolicyBlock: (event) => blockedReasons.push(event.reasonCode),
        onRedirectHop: () => undefined,
        onLimitation: () => undefined,
      });

      await page.setContent(`
        <!doctype html>
        <title>External Page Probe</title>
        <img src="${origin}/secret" alt="probe-img" />
        <iframe src="${origin}/secret"></iframe>
        <script>
          fetch('${origin}/secret').catch(() => {});
        </script>
      `);
      await page.waitForTimeout(400);

      expect(secretHits).toBe(0);
      expect(blockedReasons).toContain('URL_PRIVATE_IP_DISALLOWED');
      await context.close();
    } finally {
      await browser.close();
      await proxy.close();
    }
  });

  it('tracks valid redirects, stops redirect loops, blocks cross-domain redirects, blocks POST, and enforces request cap', async () => {
    secretHits = 0;

    // Valid same-scope redirect
    const okRedirect = await runWebsiteScan({
      targetUrl: `${origin}/redirect-start`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 50,
      limits: { allowedPorts: [port] },
    });
    expect(okRedirect.executionStatus).toBe('completed');
    expect(okRedirect.siteOutcome).toBe('passed');
    expect(okRedirect.page.pageTitle).toBe('Redirect Destination');
    expect(okRedirect.page.redirectCount).toBe(1);
    expect(okRedirect.redirectChain[0]?.statusCode).toBe(302);

    // Redirect loop
    const loopResult = await runWebsiteScan({
      targetUrl: `${origin}/loop-a`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 50,
      limits: { allowedPorts: [port], maxRedirects: 5 },
    });
    expect(loopResult.siteOutcome).toBe('inconclusive');
    expect(
      loopResult.findings.some(
        (f) => f.category === 'policy_blocked' && f.evidence.reasonCode === 'REDIRECT_LOOP',
      ),
      JSON.stringify(loopResult.findings, null, 2),
    ).toBe(true);

    // Cross-domain redirect
    const crossResult = await runWebsiteScan({
      targetUrl: `${origin}/cross-origin-redirect`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 50,
      limits: { allowedPorts: [port] },
    });
    expect(crossResult.siteOutcome).toBe('inconclusive');
    expect(
      crossResult.findings.some(
        (f) => f.category === 'policy_blocked' && f.evidence.reasonCode === 'REDIRECT_OUT_OF_SCOPE',
      ),
    ).toBe(true);

    // POST request blocked by observational method policy
    const postResult = await runWebsiteScan({
      targetUrl: `${origin}/post-attempt`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 250,
      limits: { allowedPorts: [port] },
    });
    expect(secretHits).toBe(0);
    expect(
      postResult.findings.some(
        (f) => f.category === 'policy_blocked' && f.evidence.reasonCode === 'METHOD_DISALLOWED',
      ),
    ).toBe(true);

    // Request cap reached -> inconclusive, never passed
    const capResult = await runWebsiteScan({
      targetUrl: `${origin}/many-images`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 150,
      limits: { allowedPorts: [port], maxRequests: 2 },
    });
    expect(capResult.siteOutcome).toBe('inconclusive');
    expect(capResult.limitations.some((l) => l.code === 'REQUEST_LIMIT_REACHED')).toBe(true);
  });

  it('aborts cleanly via abortSignal and returns engine_error RUN_CANCELLED', async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await runWebsiteScan({
      targetUrl: `${origin}/delayed-error`,
      urlPolicy: 'allow_demo_origin',
      abortSignal: controller.signal,
    });
    expect(result.executionStatus).toBe('engine_error');
    expect(result.siteOutcome).toBeNull();
    expect(result.engineError?.code).toBe('RUN_CANCELLED');
  });
});
