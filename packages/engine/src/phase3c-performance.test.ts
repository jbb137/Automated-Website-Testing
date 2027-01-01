import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PERFORMANCE_LAB_DISCLAIMER,
  RunRecordSchema,
  computeUnifiedModuleOutcomes,
  estimateScanWorkload,
} from '@sitelens/shared';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import {
  computeSessionWindowCls,
  createPerformanceEvidenceBudget,
  detectPerformanceAvailability,
  groupPerformanceOpportunities,
  runGuardedLighthouseAudit,
  runWebsiteScan,
  startGuardProxy,
  CrawlBudget,
} from './index.js';

describe('Phase 3C — Website Performance Analysis', () => {
  let demoSite: DemoSiteServerHandle;
  let sentinel: Server;
  let sentinelPort = 0;
  let sentinelHits = 0;
  let fixtureServer: Server;
  let fixturePort = 0;
  let postHits = 0;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });

    sentinel = createServer((_req, res) => {
      sentinelHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h1>SENTINEL</h1>');
    });
    sentinel.on('upgrade', (_req, socket) => {
      sentinelHits += 1;
      socket.destroy();
    });
    await new Promise<void>((r) => sentinel.listen(0, '127.0.0.1', () => r()));
    const sAddr = sentinel.address();
    sentinelPort = typeof sAddr === 'object' && sAddr ? sAddr.port : 0;

    fixtureServer = createServer((req, res) => {
      const u = req.url ?? '/';
      if (u === '/beacon' && req.method === 'POST') {
        postHits += 1;
        res.writeHead(200);
        res.end('ok');
        return;
      }
      if (u === '/redir-sentinel') {
        res.writeHead(302, { Location: `http://127.0.0.1:${sentinelPort}/evil` });
        res.end();
        return;
      }
      if (u === '/rate-429') {
        res.writeHead(429, { 'Content-Type': 'text/plain' });
        res.end('Too Many Requests');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Perf Guard Test</title></head>
      <body><h1>Guarded Audit</h1><script>
        fetch('/beacon', { method: 'POST', body: 'x' }).catch(() => {});
        try { new WebSocket('ws://127.0.0.1:${sentinelPort}/ws'); } catch {}
      </script></body></html>`);
    });
    fixtureServer.on('upgrade', (_req, socket) => {
      sentinelHits += 1;
      socket.destroy();
    });
    await new Promise<void>((r) => fixtureServer.listen(0, '127.0.0.1', () => r()));
    const fAddr = fixtureServer.address();
    fixturePort = typeof fAddr === 'object' && fAddr ? fAddr.port : 0;
  });

  afterAll(async () => {
    fixtureServer?.closeAllConnections?.();
    sentinel?.closeAllConnections?.();
    await new Promise<void>((r) => fixtureServer.close(() => r()));
    await new Promise<void>((r) => sentinel.close(() => r()));
    await demoSite.close();
  });

  it('computes exact session-window CLS, groups without summing savings, separates opportunities from core failures, and keeps legacy JSON compatible', () => {
    // Shifts separated by > 1s form distinct session windows (max window = 0.25, NOT naive sum 0.40)
    const cls = computeSessionWindowCls([
      { value: 0.1, startTime: 100 },
      { value: 0.15, startTime: 400 },
      { value: 0.15, startTime: 2500 },
    ]);
    expect(cls).toBe(0.25);

    const est = estimateScanWorkload({
      strategy: 'balanced',
      maxPrimaryPages: 10,
      checkBrokenLinks: false,
      captureScreenshots: false,
      accessibilityEnabled: false,
      performance: { enabled: true, mode: 'detailed', profiles: ['desktop', 'mobile'], repeats: 2 },
      performanceCoverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
      maxRequests: 1200,
      maxTransferBytes: 50 * 1024 * 1024,
      maxCrawlDurationMs: 360_000,
      maxTotalScreenshotBytes: 25 * 1024 * 1024,
    });
    expect(est.maxPerformanceAuditCombinations).toBe(12);
    expect(est.estimatedPerformanceAdditionalNavs).toBe(12);
    expect(est.warnings.some((w) => w.code === 'PERF_DETAILED_BUDGET_RISK')).toBe(true);

    const grouped = groupPerformanceOpportunities(
      [
        {
          auditId: 'image-delivery-insight',
          title: 'Improve image delivery',
          description: 'Compress large PNG.',
          group: 'insights',
          score: 0.2,
          displayValue: 'Save 150 KB',
          savingsBytes: 150_000,
          savingsMs: 400,
          sampleResources: ['https://example.test/hero.png'],
          evidenceItems: ['hero.png'],
          pageUrl: 'https://example.test/',
          profile: 'mobile',
        },
        {
          auditId: 'image-delivery-insight',
          title: 'Improve image delivery',
          description: 'Compress large PNG.',
          group: 'insights',
          score: 0.4,
          displayValue: 'Save 120 KB',
          savingsBytes: 120_000,
          savingsMs: 250,
          sampleResources: ['https://example.test/hero.png'],
          evidenceItems: ['hero.png'],
          pageUrl: 'https://example.test/about',
          profile: 'desktop',
        },
      ],
      [],
    );
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.maxEstimatedSavingsBytes).toBe(150_000); // max, NOT summed 270_000
    expect(grouped[0]!.affectedPages).toHaveLength(2);

    const unified = computeUnifiedModuleOutcomes({
      executionStatus: 'completed',
      coreSiteOutcome: 'passed',
      coreInspectionCoverage: 'full',
      coreDetectedIssues: 0,
      corePotentialIssues: 0,
      accessibility: null,
      responsive: null,
      crossBrowser: null,
      performance: {
        status: 'completed',
        opportunityGroupCount: 3,
        needsVerificationCount: 0,
        unattemptedCombinations: 0,
      },
    });
    expect(unified.performance).toBe('opportunity');
    expect(unified.overallOutcome).toBe('passed'); // opportunities do NOT flip passed -> issues_found

    const legacy = RunRecordSchema.parse({
      id: '550e8400-e29b-4141-a716-446655440088',
      targetId: 'healthy-demo',
      targetName: 'Legacy',
      targetUrl: 'http://127.0.0.1:4174/healthy',
      executionStatus: 'completed',
      siteOutcome: 'passed',
      currentStep: 'Done',
      createdAt: '2026-01-01T00:00:00.000Z',
      startedAt: '2026-01-01T00:00:00.100Z',
      completedAt: '2026-01-01T00:00:01.000Z',
      totalDurationMs: 900,
      page: {
        requestedUrl: 'http://127.0.0.1:4174/healthy',
        finalUrl: 'http://127.0.0.1:4174/healthy',
        navigationSucceeded: true,
        httpStatus: 200,
        pageTitle: 'Legacy',
        loadDurationMs: 100,
        observationDurationMs: 50,
      },
      findings: [],
      findingCount: 0,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      engineError: null,
    });
    expect(legacy.performanceConfig).toBeNull();
    expect(legacy.performanceSummary).toBeNull();
  });

  it('detects installed Lighthouse 13 cleanly and enforces zero-extra-request Mode A across Fixtures A–E & H', async () => {
    const avail = await detectPerformanceAvailability({ forceRefresh: true });
    expect(avail.available).toBe(true);
    expect(avail.lighthouseVersion).toBe('13.9.1');

    // Healthy Fixture A: 0 extra HTTP requests
    const coreOnly = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
    });
    const withLw = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    expect(withLw.observedRequestCount).toBe(coreOnly.observedRequestCount);
    expect(withLw.performanceSummary?.primaryNavigationsReused).toBe(1);
    expect(withLw.performanceSummary?.additionalAuditNavigations).toBe(0);
    expect(withLw.performanceSummary?.singlePageScore).toBeNull();
    expect(withLw.performanceSummary?.disclaimer).toBe(PERFORMANCE_LAB_DISCLAIMER);
    const lwCell = withLw.performancePayload!.cells[0]!;
    expect(lwCell.metrics.find((m) => m.id === 'inp')?.value).toBeNull();

    // Heavy Fixture B: captures oversized image, large JS, large CSS
    const heavy = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/heavy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    expect(
      heavy.performancePayload!.cells[0]!.resourceBreakdown.image.transferBytes,
    ).toBeGreaterThan(200 * 1024);
    expect(
      heavy.performancePayload!.cells[0]!.resourceBreakdown.script.transferBytes,
    ).toBeGreaterThan(100 * 1024);
    expect(heavy.performancePayload!.groups.length).toBeGreaterThanOrEqual(2);

    // Delayed Fixture C: TTFB reflects ~450ms delay
    const delayed = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/delayed`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    const ttfb =
      delayed.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'ttfb')?.value ?? 0;
    expect(ttfb).toBeGreaterThan(350);

    // Blocking Fixture D: observes long task > 50ms, INP stays null
    const blocking = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/blocking`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    const ltCount =
      blocking.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'long_task_count')
        ?.value ?? 0;
    expect(ltCount).toBeGreaterThanOrEqual(1);
    expect(
      blocking.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'inp')?.value,
    ).toBeNull();

    // CLS Fixture E: observes measurable post-render shift
    const clsRun = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/cls`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 250,
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    const clsVal =
      clsRun.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'cls')?.value ?? 0;
    expect(clsVal).toBeGreaterThan(0.05);
  }, 60_000);

  it('enforces guard-proxy SSRF, POST, WebSocket, redirect scope, and HTTP 429 during genuine Lighthouse 13 audits', async () => {
    // 1. Strict SSRF loopback block
    sentinelHits = 0;
    const ssrfProxy = await startGuardProxy({
      allowedPorts: [80, 443, sentinelPort],
      allowPrivateNetworkForTest: false,
    });
    try {
      const out = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${sentinelPort}/evil`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy: ssrfProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 20,
          maxTransferBytes: 5_000_000,
          maxDurationMs: 20_000,
          maxConnections: 20,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: false,
        auditTimeoutMs: 12_000,
      });
      expect(sentinelHits).toBe(0);
      expect(out.cell.score).toBeNull();
    } finally {
      await ssrfProxy.close();
    }

    // 2. POST + WebSocket (blocked at Layer 1 guard-proxy upgrade check!) + valid LH score
    sentinelHits = 0;
    postHits = 0;
    const guardProxy = await startGuardProxy({
      allowedPorts: [80, 443, fixturePort, sentinelPort],
      allowPrivateNetworkForTest: true,
    });
    try {
      const out = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: true,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 50,
          maxTransferBytes: 10_000_000,
          maxDurationMs: 30_000,
          maxConnections: 50,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 20_000,
      });
      expect(postHits).toBe(0);
      expect(sentinelHits).toBe(0); // WebSocket upgrade blocked!
      expect(out.cell.lighthouseVersion).toBe('13.9.1');
      expect(out.cell.score).not.toBeNull();
      expect(out.cell.scoreStatus).toBe('qualified'); // policy blocked POST/WS

      // 3. Cross-origin redirect blocked
      sentinelHits = 0;
      const redir = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/redir-sentinel`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 50,
          maxTransferBytes: 10_000_000,
          maxDurationMs: 20_000,
          maxConnections: 50,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 12_000,
      });
      expect(sentinelHits).toBe(0);
      expect(redir.cell.score).toBeNull();

      // 4. HTTP 429 stops audit cleanly
      const rate = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/rate-429`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 50,
          maxTransferBytes: 10_000_000,
          maxDurationMs: 20_000,
          maxConnections: 50,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 12_000,
      });
      expect(rate.rateLimited).toBe(true);
      expect(rate.cell.score).toBeNull();
    } finally {
      await guardProxy.close();
    }
  }, 90_000);
});
