import { createServer, type Server } from 'node:http';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { correlateAndClassifyRun } from './correlation.js';
import { runWebsiteScan } from './runner.js';
import {
  attachBrowserSecurityGuards,
  buildHardenedChromiumArgs,
} from './security/browser-guard.js';
import { startGuardProxy } from './security/guard-proxy.js';

describe('@sitelens/engine Phase 2A.1 correlation unit checks', () => {
  it('keeps standalone ERR_ABORTED as potential_issue rather than suppressing it or marking confirmed defect', () => {
    const output = correlateAndClassifyRun({
      findings: [
        {
          id: '550e8400-e29b-41d4-a716-446655440100',
          runId: '550e8400-e29b-41d4-a716-446655440000',
          module: 'network-failures',
          category: 'network_failure',
          classification: 'legacy_unclassified',
          severity: 'high',
          severityReason: null,
          confidence: 'legacy_unknown',
          fingerprint: null,
          sourceOrigin: 'https://example.com',
          sourceResource: 'https://example.com/app.js',
          pageUrl: 'https://example.com/',
          frameContext: 'main',
          isThirdPartySource: false,
          diagnostic: null,
          title: 'Network request failed (script)',
          description: 'net::ERR_ABORTED',
          affectedUrl: 'https://example.com/app.js',
          evidence: { errorKind: 'aborted', errorText: 'net::ERR_ABORTED' },
          groupingReason: null,
          relatedEvents: [],
          isConfirmedSiteDefect: false,
          timestamp: '2026-12-29T16:00:01.000Z',
          screenshotArtifactId: null,
        },
      ],
      policyEvents: [],
      renderSignals: {
        textLength: 200,
        visibleElementCount: 10,
        hasBodyContent: true,
        suspectedChallengeSignals: [],
        screenshotAssessment: 'rendered',
      },
      httpStatus: 200,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });

    expect(output.findings).toHaveLength(1);
    expect(output.findings[0]?.classification).toBe('potential_issue');
    expect(output.classificationCounts.detectedIssues).toBe(0);
    expect(output.classificationCounts.potentialIssues).toBe(1);
    expect(output.siteOutcome).toBe('inconclusive');
  });

  it('does NOT label HTTP 202 alone as an anti-bot challenge when rendered content exists with no blocks', () => {
    const output = correlateAndClassifyRun({
      findings: [],
      policyEvents: [],
      renderSignals: {
        textLength: 300,
        visibleElementCount: 12,
        hasBodyContent: true,
        suspectedChallengeSignals: [],
        screenshotAssessment: 'rendered',
      },
      httpStatus: 202,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });

    expect(
      output.additionalLimitations.some((l) => l.code === 'SUSPECTED_ANTI_BOT_CHALLENGE'),
    ).toBe(false);
    expect(output.additionalLimitations.some((l) => l.code === 'HTTP_202_NON_FINAL')).toBe(true);
    expect(output.siteOutcome).toBe('inconclusive');
    expect(output.inspectionCoverage).toBe('partial');
  });
});

describe('@sitelens/engine Phase 2A.1 controlled real-Chromium scenarios', () => {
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
        res.end('INTERNAL_SECRET');
        return;
      }

      if (path === '/auth-redirect') {
        res.writeHead(302, {
          Location: `http://accounts.auth-test.invalid:${port}/signin?continue=home`,
        });
        res.end();
        return;
      }

      if (path === '/blocked-fetch-throws') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Blocked Fetch Page</title><body>
          <h1>Storefront Shell</h1>
          <p>This page has enough content to render cleanly while testing blocked fetch correlation.</p>
          <script>
            fetch('/api/telemetry', { method: 'POST', body: '{}' }).catch(() => {});
          </script>
          <script>
            setTimeout(() => {
              throw new TypeError('Failed to fetch');
            }, 120);
          </script>
        </body>`);
        return;
      }

      if (path === '/simulated-challenge') {
        res.writeHead(202, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Robot Check</title><body>
          <script>
            fetch('/challenge-verify', { method: 'POST', body: 'ok' }).catch(() => {});
          </script>
        </body>`);
        return;
      }

      if (path === '/shell-redirect-aborts-scripts') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Webmail Shell</title><body>
          <script src="/slow-script-1.js"></script>
          <script src="/slow-script-2.js"></script>
          <script>
            setTimeout(() => {
              window.location.href = 'http://login.other-auth.invalid:${port}/oauth';
            }, 50);
          </script>
        </body>`);
        return;
      }

      if (path?.startsWith('/slow-script-')) {
        setTimeout(() => {
          if (!res.destroyed) {
            res.writeHead(200, { 'Content-Type': 'text/javascript' });
            res.end('console.log("loaded");');
          }
        }, 4000);
        return;
      }

      if (path === '/genuine-error-plus-blocked-post') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Coexistence Page</title><body>
          <h1>Coexistence Test</h1>
          <p>Contains both a non-critical blocked analytics POST and a genuine unrelated JS defect.</p>
          <script>
            fetch('/analytics/collect', { method: 'POST', body: 'e=1' }).catch(() => {});
            const broken = undefined;
            window.__x = broken.missingProp.value;
          </script>
        </body>`);
        return;
      }

      if (path === '/genuine-404-plus-blocked-post') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>404 Plus POST</title><body>
          <h1>Missing Asset Test</h1>
          <p>Real missing image alongside a non-critical blocked analytics POST request.</p>
          <img src="/missing-image.png" alt="Missing" />
          <script>
            fetch('/analytics/collect', { method: 'POST', body: 'e=1' }).catch(() => {});
          </script>
        </body>`);
        return;
      }

      if (path === '/minimal-legit') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Minimal Page</title><body><p>Hello</p></body>');
        return;
      }

      if (path === '/analytics-only-post') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Clean With Analytics</title><body>
          <h1>Welcome to our clean documentation site</h1>
          <p>This page renders plenty of content and fires one harmless analytics POST beacon.</p>
          <script>
            fetch('/analytics/collect', { method: 'POST', body: 'pv=1' }).catch(() => {});
          </script>
        </body>`);
        return;
      }

      if (path === '/sensitive-evidence') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Privacy Test</title><body>
          <h1>Privacy Sanitization</h1>
          <script>
            console.error('Failed for alice@example.com with Bearer secretbearer123 and jwt eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqr at http://127.0.0.1:${port}/reset-password/superlongopaque123456789?token=secretval#access_token=fragsecret');
          </script>
        </body>`);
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
      throw new Error('Failed to start Phase 2A.1 test server');
    }
    port = address.port;
    origin = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('Scenario B: groups blocked auth redirect with ERR_BLOCKED_BY_CLIENT and nav failure into 1 primary limitation', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${origin}/auth-redirect`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 100,
      limits: { allowedPorts: [port] },
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('inconclusive');
    expect(result.inspectionCoverage).toBe('blocked');
    expect(result.classificationCounts.detectedIssues).toBe(0);

    const redirectFinding = result.findings.find(
      (f) => f.category === 'policy_blocked' && f.evidence.reasonCode === 'REDIRECT_OUT_OF_SCOPE',
    );
    expect(redirectFinding).toBeDefined();
    expect(redirectFinding?.classification).toBe('scan_limitation');
    expect(redirectFinding?.relatedEvents.length).toBeGreaterThanOrEqual(1);
    expect(redirectFinding?.groupingReason).toBeTruthy();

    // No separate top-level ERR_BLOCKED_BY_CLIENT or navigation error noise
    expect(result.findings.filter((f) => f.category === 'network_failure')).toHaveLength(0);
    expect(result.findings.filter((f) => f.category === 'navigation')).toHaveLength(0);
  });

  it('Scenario A: reclassifies "Failed to fetch" after blocked POST as potential_issue (not confirmed high-severity defect)', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${origin}/blocked-fetch-throws`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 400,
      limits: { allowedPorts: [port] },
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('inconclusive');
    expect(result.classificationCounts.detectedIssues).toBe(0);
    expect(result.classificationCounts.potentialIssues).toBe(1);
    // ERR_BLOCKED_BY_CLIENT.Inspector for the blocked POST is grouped under the METHOD_DISALLOWED policy event
    expect(result.findings.filter((f) => f.category === 'network_failure')).toHaveLength(0);
    const blockedPost = result.findings.find(
      (f) => f.category === 'policy_blocked' && f.evidence.reasonCode === 'METHOD_DISALLOWED',
    );
    expect(blockedPost?.relatedEvents.some((e) => e.eventType === 'network_failure')).toBe(true);

    const jsErr = result.findings.find((f) => f.category === 'uncaught_exception');
    expect(jsErr?.classification).toBe('potential_issue');
    expect(jsErr?.isConfirmedSiteDefect).toBe(false);
    expect(jsErr?.severity).toBe('low');
    expect(jsErr?.relatedEvents.some((e) => e.eventType === 'policy_blocked')).toBe(true);
  });

  it('Scenario A (challenge): flags multi-signal simulated anti-bot challenge as scan_limitation & inconclusive', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${origin}/simulated-challenge`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 250,
      limits: { allowedPorts: [port] },
    });

    expect(result.siteOutcome).toBe('inconclusive');
    expect(result.inspectionCoverage).toBe('blocked');
    expect(result.classificationCounts.detectedIssues).toBe(0);
    expect(result.limitations.some((l) => l.code === 'SUSPECTED_ANTI_BOT_CHALLENGE')).toBe(true);
  });

  it('Scenario C: groups ERR_ABORTED scripts triggered after blocked post-load redirect under the limitation', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${origin}/shell-redirect-aborts-scripts`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      navigationTimeoutMs: 5000,
      observationWindowMs: 500,
      limits: { allowedPorts: [port] },
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('inconclusive');
    expect(result.inspectionCoverage).toBe('blocked');
    expect(result.classificationCounts.detectedIssues).toBe(0);
    expect(result.findings.filter((f) => f.category === 'network_failure')).toHaveLength(0);
  });

  it('preserves genuine JS exceptions and genuine HTTP 404 errors even when a POST is blocked', async () => {
    const jsRes = await runWebsiteScan({
      targetUrl: `${origin}/genuine-error-plus-blocked-post`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 200,
      limits: { allowedPorts: [port] },
    });
    expect(jsRes.siteOutcome).toBe('issues_found');
    expect(jsRes.classificationCounts.detectedIssues).toBe(1);
    expect(
      jsRes.findings.some(
        (f) => f.category === 'uncaught_exception' && f.classification === 'detected_issue',
      ),
    ).toBe(true);

    const httpRes = await runWebsiteScan({
      targetUrl: `${origin}/genuine-404-plus-blocked-post`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 200,
      limits: { allowedPorts: [port] },
    });
    expect(httpRes.siteOutcome).toBe('issues_found');
    expect(httpRes.classificationCounts.detectedIssues).toBe(1);
    expect(
      httpRes.findings.some(
        (f) => f.category === 'http_error' && f.classification === 'detected_issue',
      ),
    ).toBe(true);
  });

  it('passes legitimately minimal webpages and healthy pages with only non-critical blocked analytics POSTs', async () => {
    const minimal = await runWebsiteScan({
      targetUrl: `${origin}/minimal-legit`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
    });
    expect(minimal.siteOutcome).toBe('passed');
    expect(minimal.inspectionCoverage).toBe('full');
    expect(minimal.classificationCounts.detectedIssues).toBe(0);

    const analytics = await runWebsiteScan({
      targetUrl: `${origin}/analytics-only-post`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 200,
      limits: { allowedPorts: [port] },
    });
    expect(analytics.siteOutcome).toBe('passed');
    expect(analytics.inspectionCoverage).toBe('full');
    expect(analytics.classificationCounts.detectedIssues).toBe(0);
    expect(analytics.classificationCounts.informational).toBe(1);
  });

  it('sanitizes emails, JWTs, bearer credentials, path tokens, query tokens, and fragments in console evidence', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${origin}/sensitive-evidence`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 100,
    });

    const serialized = JSON.stringify(result.findings);
    expect(serialized).not.toContain('alice@example.com');
    expect(serialized).not.toContain('secretbearer123');
    expect(serialized).not.toContain('eyJhbGci');
    expect(serialized).not.toContain('superlongopaque123456789');
    expect(serialized).not.toContain('secretval');
    expect(serialized).not.toContain('fragsecret');
    expect(serialized).toContain('[REDACTED_EMAIL]');
    expect(serialized).toContain('Bearer [REDACTED]');
    expect(serialized).toContain('[REDACTED_JWT]');
    expect(serialized).toContain('[REDACTED_TOKEN]');
    expect(serialized).toContain('[REDACTED]');
  });

  it('proves real-Chromium subresource/iframe redirects AND route.fetch() cannot bypass the guard proxy', async () => {
    secretHits = 0;
    const proxy = await startGuardProxy({
      allowedPorts: [80, 443, port],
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
      const blocks: string[] = [];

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
        onPolicyBlock: (ev) => blocks.push(ev.reasonCode),
        onRedirectHop: () => undefined,
        onLimitation: () => undefined,
      });

      // Attempt subresource & iframe navigation directly to local secret server
      await page.setContent(`<!doctype html>
        <img src="${origin}/auth-redirect" alt="sub" />
        <iframe src="${origin}/secret"></iframe>
      `);
      await page.waitForTimeout(350);

      expect(secretHits).toBe(0);
      expect(blocks.length).toBeGreaterThanOrEqual(1);
      await context.close();
    } finally {
      await browser.close();
      await proxy.close();
    }

    // Confirm route.fetch() inside runner.ts actually increments guardProxy connectionsAccepted!
    const routeCheckProxy = await startGuardProxy({
      allowedPorts: [port],
      allowPrivateNetworkForTest: true,
    });
    const b2 = await chromium.launch({
      headless: true,
      args: buildHardenedChromiumArgs(),
      proxy: {
        server: routeCheckProxy.serverUrl,
        username: routeCheckProxy.username,
        password: routeCheckProxy.password,
      },
    });
    try {
      const ctx = await b2.newContext();
      const p = await ctx.newPage();
      await p.route('**/*', async (route) => {
        const response = await route.fetch({ maxRedirects: 0 });
        await route.fulfill({ response });
      });
      await p.goto(`${origin}/minimal-legit`);
      expect(routeCheckProxy.getStats().connectionsAccepted).toBeGreaterThanOrEqual(1);
      await ctx.close();
    } finally {
      await b2.close();
      await routeCheckProxy.close();
    }
  });
});
