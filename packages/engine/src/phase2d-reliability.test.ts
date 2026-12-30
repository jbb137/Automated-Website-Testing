import { createServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import { describe, expect, it } from 'vitest';
import { startDemoSiteServer } from '@sitelens/demo-site';
import { createRunContext } from './context.js';
import { correlateAndClassifyRun } from './correlation.js';
import { crawlWebsite } from './crawl/crawler.js';
import { buildDiagnosticDetails } from './diagnostics/descriptions.js';
import { buildFindingGroups } from './diagnostics/fingerprint.js';
import { isPlausibleScriptResource, isProxyTransportErrorMessage } from './diagnostics/rules.js';
import { evaluateSoft404Candidate } from './diagnostics/soft-404.js';
import { runWebsiteScan } from './runner.js';
import { runBrokenLinkChecks } from './crawl/link-checker.js';
import { deriveCrawlScope } from './crawl/url-normalizer.js';
import { CrawlBudget } from './security/crawl-budget.js';
import { guardedFetch } from './security/guarded-fetch.js';
import { startGuardProxy } from './security/guard-proxy.js';

describe('@sitelens/engine Phase 2D reliability & diagnostic accuracy regressions', () => {
  it('classifies proxy CONNECT failure as 1 proxy_error scan_limitation (never "Blocked by safety policy" or detected_issue)', () => {
    const ctx = createRunContext('00000000-0000-4000-8000-000000002d01', 'https://example.test/');
    const ts = new Date().toISOString();

    expect(
      isProxyTransportErrorMessage(
        'route.fetch: Proxy connection ended before receiving CONNECT response',
      ),
    ).toBe(true);

    ctx.addTransportFailureEvent({
      errorKind: 'proxy_error',
      message: 'route.fetch: Proxy connection ended before receiving CONNECT response',
      sourceUrl: 'https://example.test/',
      affectedUrl: 'https://example.test/',
      layer: 'browser_guard',
      timestamp: ts,
      isTopLevel: true,
      resourceType: 'document',
    });
    ctx.addFinding({
      module: 'network-failures',
      category: 'network_failure',
      severity: 'high',
      title: 'Network request failed (document)',
      description: 'Transport-level request failure for https://example.test/: net::ERR_FAILED.',
      affectedUrl: 'https://example.test/',
      evidence: { errorKind: 'connection_failure', resourceType: 'document' },
      timestamp: ts,
    });
    ctx.addFinding({
      module: 'page-load',
      category: 'navigation',
      severity: 'critical',
      title: 'Page failed to load',
      description: 'Browser navigation to https://example.test/ did not complete successfully.',
      affectedUrl: 'https://example.test/',
      evidence: { errorKind: 'connection_failure' },
      timestamp: ts,
    });

    const out = correlateAndClassifyRun({
      findings: ctx.findings,
      policyEvents: ctx.policyEvents,
      renderSignals: null,
      httpStatus: null,
      navigationSucceeded: false,
      hasScreenshot: false,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
      initialUrl: 'https://example.test/',
      isStartingPage: true,
    });

    expect(out.siteOutcome).toBe('inconclusive');
    expect(out.inspectionCoverage).toBe('unusable');
    expect(out.classificationCounts.detectedIssues).toBe(0);
    expect(out.classificationCounts.scanLimitations).toBe(1);
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.category).toBe('proxy_error');
    expect(out.findings[0]?.title).not.toMatch(/blocked by safety policy/i);
    expect(out.findings[0]?.relatedEvents).toHaveLength(2);
    expect(out.findings[0]?.diagnostic?.manualVerificationNeeded).toBe(true);
  });

  it('never correlates a failed CSS stylesheet, image, or font with ReferenceError: wp is not defined', () => {
    expect(
      isPlausibleScriptResource(
        'https://example.test/wp-content/plugins/elementor/assets/lib/animations/styles/e-animation-bounce-in.min.css',
        undefined,
      ),
    ).toBe(false);
    expect(isPlausibleScriptResource('https://example.test/loader', 'stylesheet')).toBe(false);
    expect(isPlausibleScriptResource('https://example.test/loader', 'image')).toBe(false);
    expect(isPlausibleScriptResource('https://example.test/loader', 'script')).toBe(true);
    expect(isPlausibleScriptResource('https://example.test/app.min.js?ver=1.2', undefined)).toBe(
      true,
    );

    const ctx = createRunContext('00000000-0000-4000-8000-000000002d02', 'https://example.test/');
    const t0 = Date.now();
    ctx.addPolicyBlockEvent({
      reasonCode: 'REQUEST_LIMIT_EXCEEDED',
      message: 'Exceeded maximum outgoing request limit (1500).',
      affectedUrl:
        'https://example.test/wp-content/plugins/elementor/assets/lib/animations/styles/e-animation-bounce-in.min.css',
      layer: 'browser_guard',
      severity: 'info',
      timestamp: new Date(t0).toISOString(),
      resourceType: 'stylesheet',
    });
    ctx.addFinding({
      module: 'page-errors',
      category: 'uncaught_exception',
      severity: 'high',
      title: 'Uncaught JavaScript exception: ReferenceError',
      description: 'wp is not defined',
      affectedUrl: 'https://example.test/',
      evidence: { errorName: 'ReferenceError', errorMessage: 'wp is not defined' },
      timestamp: new Date(t0 + 20).toISOString(),
    });

    const out = correlateAndClassifyRun({
      findings: ctx.findings,
      policyEvents: ctx.policyEvents,
      renderSignals: {
        titleLength: 10,
        textLength: 400,
        visibleElementCount: 25,
        hasBodyContent: true,
        screenshotAssessment: 'rendered',
        uniformRatio: 0.2,
        suspectedChallengeSignals: [],
      },
      httpStatus: 200,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: true,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
      initialUrl: 'https://example.test/',
    });

    const wpFinding = out.findings.find((f) => f.description.includes('wp is not defined'));
    expect(wpFinding).toBeDefined();
    expect(wpFinding?.relatedEvents).toHaveLength(0);
    expect(wpFinding?.groupingReason ?? '').not.toMatch(/\.css|elementor/i);
    expect(wpFinding?.groupingReason ?? '').toMatch(/budget exhausted/i);
  });

  it('aggregates repeated REQUEST_LIMIT_EXCEEDED blocks into exactly 1 resource_limit group', () => {
    const ctx = createRunContext('00000000-0000-4000-8000-000000002d03', 'https://example.test/', {
      maxRequests: 1500,
      getBudgetUsage: () => ({ requestsUsed: 1500, bytesTransferred: 4_000_000 }),
    });
    for (let i = 0; i < 12; i += 1) {
      ctx.addPolicyBlockEvent({
        reasonCode: 'REQUEST_LIMIT_EXCEEDED',
        message: 'Exceeded maximum outgoing request limit (1500).',
        affectedUrl: `https://example.test/asset-${i}.js`,
        layer: 'browser_guard',
        severity: 'info',
        timestamp: new Date().toISOString(),
        resourceType: 'script',
      });
    }

    const grouped = buildFindingGroups(ctx.findings);
    expect(grouped.groups).toHaveLength(1);
    expect(grouped.groups[0]?.category).toBe('resource_limit');
    expect(grouped.groups[0]?.classification).toBe('scan_limitation');
    expect(grouped.groups[0]?.representativeEvidence.blockedAttempts).toBe(12);
    expect(grouped.groups[0]?.representativeEvidence.configuredMax).toBe(1500);
    expect(grouped.groups[0]?.representativeEvidence.countedUsage).toBe(1500);
    expect(ctx.budgetTracker.getAll()[0]?.sampleResources).toHaveLength(12);
  });

  it('does not flag "HEAD 404 Fallback OK" or short healthy pages as soft 404, while catching genuine soft 404', () => {
    expect(
      evaluateSoft404Candidate(
        {
          title: 'HEAD 404 Fallback OK',
          headingText: 'GET Confirmed Reachable',
          bodyTextLength: 85,
          bodySnippet:
            'GET Confirmed Reachable Misleadingly returns 404 on HEAD but serves 200 on GET.',
          hasArticleElement: false,
        },
        200,
        'http://127.0.0.1:4174/multipage/head-false-404',
        '00000000-0000-4000-8000-000000002d04',
      ),
    ).toBeNull();

    expect(
      evaluateSoft404Candidate(
        {
          title: 'Status',
          headingText: 'OK',
          bodyTextLength: 10,
          bodySnippet: 'OK',
          hasArticleElement: false,
        },
        200,
        'https://example.test/blank',
        '00000000-0000-4000-8000-000000002d04',
      ),
    ).toBeNull();

    const realSoft = evaluateSoft404Candidate(
      {
        title: '404 - Page Not Found',
        headingText: 'Page Not Found',
        bodyTextLength: 120,
        bodySnippet:
          "Sorry, we couldn't find the page you are looking for. Return to the home page.",
        hasArticleElement: false,
      },
      200,
      'https://example.test/missing',
      '00000000-0000-4000-8000-000000002d04',
    );
    expect(realSoft?.category).toBe('soft_404_suspected');
    expect(realSoft?.classification).toBe('potential_issue');
    expect(realSoft?.confidence).toBe('requires_manual_verification');
  });

  it('gives specific HTTP 404 navigation guidance without DNS/TLS/firewall boilerplate', () => {
    const diag = buildDiagnosticDetails({
      id: '00000000-0000-4000-8000-000000002d05',
      runId: '00000000-0000-4000-8000-000000002d05',
      module: 'page-load',
      category: 'navigation',
      classification: 'detected_issue',
      severity: 'medium',
      severityReason: null,
      confidence: 'directly_observed',
      fingerprint: null,
      sourceOrigin: 'https://example.test',
      sourceResource: 'https://example.test/old',
      pageUrl: 'https://example.test/old',
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
      title: 'Main document returned HTTP 404',
      description: 'The requested page responded with HTTP status 404 Not Found.',
      affectedUrl: 'https://example.test/old',
      evidence: { httpStatus: 404 },
      groupingReason: null,
      relatedEvents: [],
      isConfirmedSiteDefect: true,
      timestamp: new Date().toISOString(),
      screenshotArtifactId: null,
    });

    expect(diag.investigation).toMatch(/source link|routing|redirects/i);
    expect(diag.investigation).not.toMatch(/\bDNS\b|\bTLS\b|firewall/i);
    expect(diag.whyItMayMatter).not.toMatch(/revenue|checkout|SEO penalty/i);
  });

  it('real Chromium: /multipage/ maxDepth=3 passes head-false-404 with 0 soft-404 warnings', async () => {
    const demo = await startDemoSiteServer({ port: 0 });
    try {
      const scan = await runWebsiteScan({
        targetUrl: `${demo.origin}/multipage/head-false-404`,
        urlPolicy: 'allow_demo_origin',
      });
      expect(scan.siteOutcome).toBe('passed');
      expect(scan.findings.filter((f) => f.category === 'soft_404_suspected')).toHaveLength(0);
    } finally {
      await demo.close();
    }
  });

  it('real Chromium: request exhaustion stops cleanly with 1 aggregated resource_limit group and proxy 429 never triggers rate_limited', async () => {
    const server = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const send = (status: number, body: string, ct = 'text/html; charset=utf-8') => {
        res.writeHead(status, { 'Content-Type': ct, 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : body);
      };
      if (p === '/' || p === '/index.html') {
        const scripts = Array.from(
          { length: 8 },
          (_, i) => `<script src="/s-${i}.js"></script>`,
        ).join('');
        send(
          200,
          `<!doctype html><html><head><title>Budget Test</title>${scripts}</head><body><h1>Budget Test</h1><a href="/next-1">Next 1</a><a href="/next-2">Next 2</a></body></html>`,
        );
        return;
      }
      if (p.startsWith('/s-')) {
        send(200, 'window.__ok = true;', 'application/javascript');
        return;
      }
      send(
        200,
        '<!doctype html><html><head><title>Next</title></head><body><h1>Next</h1></body></html>',
      );
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bind failed');
    const origin = `http://127.0.0.1:${addr.port}`;

    try {
      const res = await crawlWebsite({
        startUrl: `${origin}/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [addr.port], maxRequests: 3 },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });

      expect(res.terminationReason).toBe('request_limit_reached');
      expect(res.terminationReason).not.toBe('rate_limited');
      expect(res.siteOutcome).not.toBe('passed');
      const limitGroups = res.findingGroups.filter((g) => g.category === 'resource_limit');
      expect(limitGroups).toHaveLength(1);
      expect(res.findingGroupCounts.scanLimitationGroups).toBe(1);
      expect(res.crawlProgress.budgetExhaustions.some((b) => b.kind === 'request_limit')).toBe(
        true,
      );
      expect(res.crawlProgress.requestsUsed).toBeLessThanOrEqual(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('guard-proxy returns explicit HTTP 502 (not silent TCP drop) when upstream CONNECT fails, and tags cap 429s', async () => {
    // Allocate and immediately close a local port so upstream TCP connect reliably gets ECONNREFUSED.
    const deadServer = createServer();
    await new Promise<void>((resolve) => deadServer.listen(0, '127.0.0.1', resolve));
    const deadAddr = deadServer.address();
    if (!deadAddr || typeof deadAddr === 'string') throw new Error('bind failed');
    const deadPort = deadAddr.port;
    await new Promise<void>((resolve) => deadServer.close(() => resolve()));

    const proxy = await startGuardProxy({
      allowedPorts: [deadPort],
      maxRequests: 1,
      allowPrivateNetworkForTest: true,
    });
    try {
      const auth = Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64');
      const connectOnce = () =>
        new Promise<string>((resolve) => {
          const sock = netConnect({ host: '127.0.0.1', port: proxy.port });
          let data = '';
          sock.on('data', (chunk) => {
            data += chunk.toString('latin1');
          });
          sock.on('end', () => resolve(data));
          sock.on('close', () => resolve(data));
          sock.once('connect', () => {
            sock.write(
              `CONNECT 127.0.0.1:${deadPort} HTTP/1.1\r\nHost: 127.0.0.1:${deadPort}\r\nProxy-Authorization: Basic ${auth}\r\nConnection: close\r\n\r\n`,
            );
          });
        });

      const firstResp = await connectOnce();
      expect(firstResp).toMatch(/^HTTP\/1\.1 502 Bad Gateway/);
      const secondResp = await connectOnce();
      expect(secondResp).toMatch(/^HTTP\/1\.1 429 Too Many Requests/);
      expect(secondResp).toContain(`X-SiteLens-Proxy-Limit: ${proxy.limitToken}:request`);
    } finally {
      await proxy.close();
    }
  });

  it('ignores spoofed X-SiteLens-Proxy-Limit headers from external servers (both direct and proxied)', async () => {
    const spoofServer = createServer((_req, res) => {
      res.writeHead(429, {
        'Content-Type': 'text/plain',
        'X-SiteLens-Proxy-Limit': 'request',
      });
      res.end('Rate limited by upstream');
    });
    await new Promise<void>((resolve) => spoofServer.listen(0, '127.0.0.1', resolve));
    const addr = spoofServer.address();
    if (!addr || typeof addr === 'string') throw new Error('bind failed');
    const origin = `http://127.0.0.1:${addr.port}`;

    const proxy = await startGuardProxy({
      allowedPorts: [addr.port],
      allowPrivateNetworkForTest: true,
    });
    try {
      // 1. Direct scan without proxy: forged header must NOT suppress real 429 rate_limited classification.
      const directScan = await runWebsiteScan({
        targetUrl: `${origin}/`,
        urlPolicy: 'allow_demo_origin',
      });
      expect(directScan.siteOutcome).toBe('inconclusive');
      expect(directScan.findings.some((f) => f.category === 'rate_limited')).toBe(true);

      // 2. Proxied fetch: guard-proxy strips spoofed x-sitelens-* header and returns genuine HTTP 429.
      const proxied = await guardedFetch({
        url: `${origin}/`,
        method: 'GET',
        proxy,
        allowedPorts: [addr.port],
        allowPrivateNetworkForTest: true,
      });
      expect(proxied.ok).toBe(true);
      if (proxied.ok) {
        expect(proxied.statusCode).toBe(429);
      }

      // 3. Proxied browser scan: forged header cannot suppress target-site rate_limited classification.
      const proxiedScan = await runWebsiteScan({
        targetUrl: `${origin}/`,
        urlPolicy: 'strict_public',
        allowPrivateNetworkForTest: true,
        observationWindowMs: 50,
        limits: { allowedPorts: [addr.port] },
      });
      expect(proxiedScan.siteOutcome).toBe('inconclusive');
      expect(proxiedScan.findings.some((f) => f.category === 'rate_limited')).toBe(true);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => spoofServer.close(() => resolve()));
    }
  });

  it('tracks subresource requests accurately in observedRequestCount and bounds forwarded bytes <= maxTransferBytes', async () => {
    const server = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (p === '/healthy') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          '<!doctype html><html><head><link rel="stylesheet" href="/a.css"/><script src="/a.js"></script></head><body><h1>OK</h1></body></html>',
        );
        return;
      }
      if (p === '/a.css') {
        res.writeHead(200, { 'Content-Type': 'text/css' });
        res.end('body { margin: 0; }');
        return;
      }
      if (p === '/a.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end('window.__a = 1;');
        return;
      }
      if (p === '/big') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('X'.repeat(4096));
        return;
      }
      res.writeHead(404);
      res.end('missing');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bind failed');
    const origin = `http://127.0.0.1:${addr.port}`;

    const proxy = await startGuardProxy({
      allowedPorts: [addr.port],
      maxTransferBytes: 500,
      allowPrivateNetworkForTest: true,
    });
    try {
      const scan = await runWebsiteScan({
        targetUrl: `${origin}/healthy`,
        urlPolicy: 'allow_demo_origin',
      });
      // Document + /a.css + /a.js = 3 observed requests (not hardcoded 1).
      expect(scan.observedRequestCount).toBe(3);

      const bigRes = await guardedFetch({
        url: `${origin}/big`,
        method: 'GET',
        proxy,
        allowedPorts: [addr.port],
        allowPrivateNetworkForTest: true,
      });
      expect(bigRes.ok).toBe(false);
      const stats = proxy.getStats();
      expect(stats.byteLimitReached).toBe(true);
      // Received wire bytes stop after the single chunk crossing 500; forwarded bytes NEVER exceed cap.
      expect(stats.bytesTransferred).toBeGreaterThan(500);
      expect(stats.bytesForwarded).toBeLessThanOrEqual(500);
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('covers screenshot_limit, time_limit, and mid-navigation / mid-link-check / mid-screenshot cancellations', async () => {
    const server = createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (p === '/slow') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<!doctype html><html><body><h1>Slow</h1></body></html>');
        }, 600);
        return;
      }
      if (p === '/' || p === '/p2') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          `<!doctype html><html><head><title>Cap</title></head><body><h1>Cap</h1><a href="/p2">P2</a><a href="/slow">Slow</a></body></html>`,
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><body><h1>OK</h1></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bind failed');
    const origin = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. screenshot_limit exhaustion
      const shotCap = await crawlWebsite({
        startUrl: `${origin}/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [addr.port], maxTotalScreenshotBytes: 1 },
        config: {
          preset: 'quick',
          maxPages: 5,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: true,
          excludedPaths: [],
        },
      });
      expect(
        shotCap.crawlProgress.budgetExhaustions.some((b) => b.kind === 'screenshot_limit'),
      ).toBe(true);
      expect(shotCap.findingGroups.some((g) => g.category === 'resource_limit')).toBe(true);

      // 2. time_limit exhaustion
      const timeCap = await crawlWebsite({
        startUrl: `${origin}/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [addr.port], maxCrawlDurationMs: 1 },
        config: {
          preset: 'quick',
          maxPages: 5,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });
      expect(timeCap.terminationReason).toBe('time_limit_reached');
      expect(timeCap.siteOutcome).not.toBe('passed');

      // 3. Mid-navigation cancellation
      const navAbort = new AbortController();
      setTimeout(() => navAbort.abort(), 80);
      const navCancelled = await runWebsiteScan({
        targetUrl: `${origin}/slow`,
        urlPolicy: 'allow_demo_origin',
        abortSignal: navAbort.signal,
      });
      expect(navCancelled.executionStatus).toBe('cancelled');
      expect(navCancelled.engineError?.code).toBe('RUN_CANCELLED');

      // 4. Mid-screenshot/evidence cancellation
      const shotAbort = new AbortController();
      const shotCancelled = await runWebsiteScan({
        targetUrl: `${origin}/p2`,
        urlPolicy: 'allow_demo_origin',
        observationWindowMs: 0,
        abortSignal: shotAbort.signal,
        captureScreenshot: async () => {
          shotAbort.abort();
          await new Promise((resolve) => setTimeout(resolve, 200));
          throw new Error('Should abort cleanly');
        },
      });
      expect(shotCancelled.executionStatus).toBe('cancelled');

      // 5. Mid-link-check cancellation
      const proxy = await startGuardProxy({
        allowedPorts: [addr.port],
        allowPrivateNetworkForTest: true,
      });
      try {
        const linkAbort = new AbortController();
        setTimeout(() => linkAbort.abort(), 50);
        const linkRes = await runBrokenLinkChecks({
          destinations: [
            {
              destinationUrl: `${origin}/slow`,
              normalizedUrl: `${origin}/slow`,
              sourcePages: [{ sourcePageUrl: `${origin}/`, linkText: 'Slow' }],
              occurrenceCount: 1,
            },
            {
              destinationUrl: `${origin}/p2`,
              normalizedUrl: `${origin}/p2`,
              sourcePages: [{ sourcePageUrl: `${origin}/`, linkText: 'P2' }],
              occurrenceCount: 1,
            },
          ],
          crawledPages: new Map(),
          skippedLinks: [],
          outOfScopeLinks: [],
          totalDiscoveredLinks: 2,
          scope: deriveCrawlScope(`${origin}/`),
          proxy,
          budget: new CrawlBudget({ maxRequests: 10, maxTransferBytes: 64 * 1024 }),
          maxUniqueLinkChecks: 10,
          allowedPorts: [addr.port],
          maxRedirects: 5,
          requestDelayMs: 0,
          abortSignal: linkAbort.signal,
        });
        expect(linkRes.groups.some((g) => g.status === 'inconclusive')).toBe(true);
      } finally {
        await proxy.close();
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
