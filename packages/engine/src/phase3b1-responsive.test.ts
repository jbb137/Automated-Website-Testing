import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import {
  RunRecordSchema,
  defaultAccessibilityConfig,
  defaultResponsiveConfig,
  toRunSummary,
} from '@sitelens/shared';
import { crawlWebsite } from './crawl/crawler.js';
import { runWebsiteScan } from './runner.js';

function startLocalHtmlServer(
  handler: (reqUrl: string) => { status: number; html: string },
): Promise<{ origin: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server: Server = createServer((req, res) => {
      const result = handler(req.url ?? '/');
      const buf = Buffer.from(result.html, 'utf8');
      res.writeHead(result.status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        origin: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((ok, fail) => server.close((err) => (err ? fail(err) : ok()))),
      });
    });
  });
}

describe('Phase 3B.1 — Responsive Testing & Multi-Viewport Analysis', () => {
  let demoSite: DemoSiteServerHandle;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
  });

  afterAll(async () => {
    await demoSite.close();
  });

  it('Fixture A: healthy responsive page passes all 4 emulated viewport profiles with 0 confirmed defects', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 50,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile', 'small_mobile'],
        captureScreenshots: true,
      }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.responsiveSummary?.status).toBe('completed');
    expect(res.responsiveSummary?.plannedCombinations).toBe(4);
    expect(res.responsiveSummary?.completedCombinations).toBe(4);
    expect(res.responsiveSummary?.primaryContextReusedCount).toBe(1);
    expect(res.responsiveSummary?.secondaryNavigationsCount).toBe(3);
    expect(res.responsiveSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(res.overallOutcome).toBe('passed');
    // 3 secondary PNGs (desktop screenshot reused from primary!)
    expect(res.responsiveScreenshots).toHaveLength(3);
  });

  it('Fixture B: desktop clean, mobile/tablet detect overflow, oversized element, clipping, and overlap with SVG overlays', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/faulty`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 50,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: true,
      }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.responsiveSummary?.status).toBe('completed');
    expect(res.siteOutcome).toBe('passed'); // 0 core runtime/HTTP faults
    expect(res.overallOutcome).toBe('issues_found'); // unified outcome reflects responsive faults!

    const cells = res.responsivePayload?.cells ?? [];
    const desktopCell = cells.find((c) => c.profile.id === 'desktop');
    const mobileCell = cells.find((c) => c.profile.id === 'mobile');
    expect(desktopCell?.detectedIssueCount).toBe(0);
    expect(mobileCell?.detectedIssueCount ?? 0).toBeGreaterThanOrEqual(1);
    expect(mobileCell?.overlayBoxes.length ?? 0).toBeGreaterThanOrEqual(1);

    const checkIds = new Set(
      (res.responsivePayload?.groups ?? []).flatMap((g) => [
        g.checkId,
        ...g.relatedObservations.map((r) => r.checkId),
      ]),
    );
    expect(checkIds.has('horizontal_overflow')).toBe(true);
    expect(checkIds.has('oversized_element')).toBe(true);
    expect(checkIds.has('clipped_content')).toBe(true);
    expect(checkIds.has('potential_overlap')).toBe(true);
  });

  it('Fixture C & D: separates viewport_meta observation and ignores intentional UI patterns', async () => {
    const metaRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/viewport-meta`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 50,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'mobile'],
        captureScreenshots: false,
      }),
    });
    const metaGroup = metaRes.responsivePayload?.groups.find((g) => g.checkId === 'viewport_meta');
    expect(metaGroup).toBeDefined();
    expect(metaGroup?.classification).toBe('potential_issue');
    expect(metaRes.responsiveSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(metaRes.overallOutcome).toBe('inconclusive');

    const ambRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/ambiguous`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 50,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: false,
      }),
    });
    expect(ambRes.responsiveSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(ambRes.overallOutcome).toBe('passed');
  });

  it('Fixture E: multi-page baseline-first crawl aggregates shared nav overflow across 3 pages and multiple viewports', async () => {
    const crawlRes = await crawlWebsite({
      runId: '550e8400-e29b-41d4-a716-446655440950',
      startUrl: `${demoSite.origin}/responsive/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: true,
        excludedPaths: [],
      },
      responsiveSettleDelayMs: 50,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: true,
      }),
    });
    expect(crawlRes.executionStatus).toBe('completed');
    expect(crawlRes.pageSummaries).toHaveLength(3);
    expect(crawlRes.responsiveSummary?.plannedCombinations).toBe(9);
    expect(crawlRes.responsiveSummary?.completedCombinations).toBe(9);
    expect(crawlRes.responsiveSummary?.primaryContextReusedCount).toBe(3);

    const groups = crawlRes.responsivePayload?.groups ?? [];
    const overflowPages = new Set(
      groups.filter((g) => g.checkId === 'horizontal_overflow').flatMap((g) => g.affectedPages),
    );
    expect(overflowPages.size).toBe(3);
    const sharedNavGroup = groups.find((g) => g.selectorSignature.includes('shared-wide-nav'));
    expect(sharedNavGroup).toBeDefined();
    expect(sharedNavGroup?.affectedPageCount).toBeGreaterThanOrEqual(2);
    expect(sharedNavGroup?.affectedViewports).toContain('mobile');
    expect(crawlRes.overallOutcome).toBe('issues_found');
  });

  it('Fixture F: mixed 3-module run reports core, accessibility, and responsive independently', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/mixed`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 120,
      responsiveSettleDelayMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true, profile: 'wcag22aa' }),
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'mobile'],
        captureScreenshots: true,
      }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.moduleOutcomes?.coreDiagnostics).toBe('issues_found');
    expect(res.moduleOutcomes?.accessibility).toBe('issues_found');
    expect(res.moduleOutcomes?.responsive).toBe('issues_found');
    expect(res.overallOutcome).toBe('issues_found');
    expect(res.moduleResults).toHaveLength(2);
  });

  it('handles shared budget exhaustion (unattempted matrix cells), cancellation + follow-up scan, disabled module, and legacy records', async () => {
    // 1. Disabled module yields null summary
    const offRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/faulty`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsive: defaultResponsiveConfig({ enabled: false }),
    });
    expect(offRes.responsiveSummary).toBeNull();
    expect(offRes.moduleOutcomes?.responsive).toBe('not_run');

    // 2. Shared request budget exhaustion marks unattempted matrix combinations honestly
    const srv = await startLocalHtmlServer(() => ({
      status: 200,
      html: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Budget</title></head><body><main><h1>Hi</h1></main></body></html>',
    }));
    try {
      const budgetRes = await crawlWebsite({
        startUrl: `${srv.origin}/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        config: {
          preset: 'quick',
          maxPages: 5,
          maxDepth: 1,
          checkBrokenLinks: false,
          captureScreenshots: false,
          excludedPaths: [],
        },
        limitsOverride: { maxRequests: 2 },
        responsiveSettleDelayMs: 30,
        responsive: defaultResponsiveConfig({
          enabled: true,
          profiles: ['desktop', 'tablet', 'mobile'],
          captureScreenshots: false,
        }),
      });
      expect(budgetRes.responsiveSummary?.status).toBe('partial');
      expect(budgetRes.responsiveSummary?.unattemptedCombinations ?? 0).toBeGreaterThanOrEqual(1);
    } finally {
      await srv.close();
    }

    // 3. Cancellation followed by clean follow-up scan
    const ac = new AbortController();
    ac.abort();
    const cancelRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/healthy`,
      urlPolicy: 'allow_demo_origin',
      abortSignal: ac.signal,
      responsive: defaultResponsiveConfig({ enabled: true, profiles: ['desktop', 'mobile'] }),
    });
    expect(cancelRes.executionStatus).toBe('cancelled');

    const followup = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 40,
      responsive: defaultResponsiveConfig({ enabled: true, profiles: ['desktop', 'mobile'] }),
    });
    expect(followup.executionStatus).toBe('completed');
    expect(followup.responsiveSummary?.status).toBe('completed');

    // 4. Legacy record without responsive fields stays null (never 0)
    const legacy = RunRecordSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440977',
      targetId: 'healthy-demo',
      targetName: 'Legacy Demo',
      targetUrl: `${demoSite.origin}/healthy`,
      isControlledFixture: true,
      executionStatus: 'completed',
      siteOutcome: 'passed',
      currentStep: 'Scan completed',
      createdAt: '2026-12-27T12:00:00.000Z',
      startedAt: '2026-12-27T12:00:00.000Z',
      completedAt: '2026-12-27T12:00:00.500Z',
      totalDurationMs: 500,
      page: {
        requestedUrl: `${demoSite.origin}/healthy`,
        finalUrl: `${demoSite.origin}/healthy`,
        navigationSucceeded: true,
        httpStatus: 200,
        pageTitle: 'Legacy',
        loadDurationMs: 40,
      },
      findings: [],
      findingCount: 0,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      engineError: null,
    });
    expect(legacy.responsiveSummary).toBeNull();
    expect(toRunSummary(legacy).responsiveSummary).toBeNull();
  });
});
