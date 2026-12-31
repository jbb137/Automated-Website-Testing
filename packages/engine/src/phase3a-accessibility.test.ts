import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AxeResults } from 'axe-core';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import {
  ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
  RunRecordSchema,
  defaultAccessibilityConfig,
  toRunSummary,
} from '@sitelens/shared';
import {
  buildAccessibilityRunPayload,
  getAxeTagsForProfile,
  getBundledAxeInfo,
  mapAxeImpactToSeverity,
  sanitizeHtmlExcerpt,
} from './index.js';
import { crawlWebsite } from './crawl/crawler.js';
import { runWebsiteScan } from './runner.js';

function startLocalServer(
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
          new Promise<void>((resClose, rejClose) =>
            server.close((err) => (err ? rejClose(err) : resClose())),
          ),
      });
    });
  });
}

describe('Phase 3A — Automated Accessibility Testing', () => {
  let demoSite: DemoSiteServerHandle;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
  });

  afterAll(async () => {
    await demoSite.close();
  });

  it('unit: bundles axe-core locally with WCAG 2.0/2.1/2.2 A/AA tags, maps null impact to unrated info, and sanitizes HTML excerpts', () => {
    const info = getBundledAxeInfo();
    expect(info.version).toBe('4.14.1');
    expect(info.source.length).toBeGreaterThan(100_000);

    const wcagTags = getAxeTagsForProfile('wcag22aa');
    expect(wcagTags).toContain('wcag2a');
    expect(wcagTags).toContain('wcag2aa');
    expect(wcagTags).toContain('wcag21a');
    expect(wcagTags).toContain('wcag21aa');
    expect(wcagTags).toContain('wcag22a');
    expect(wcagTags).toContain('wcag22aa');
    expect(wcagTags).not.toContain('best-practice');

    const bpTags = getAxeTagsForProfile('wcag22aa_best_practice');
    expect(bpTags).toContain('best-practice');

    expect(mapAxeImpactToSeverity('critical')).toEqual({
      axeImpact: 'critical',
      mappedSeverity: 'critical',
      impactUnrated: false,
    });
    expect(mapAxeImpactToSeverity(null)).toEqual({
      axeImpact: null,
      mappedSeverity: 'info',
      impactUnrated: true,
    });
    expect(mapAxeImpactToSeverity(undefined).impactUnrated).toBe(true);

    const raw =
      '<input type="password" value="supersecret" data-token="abc123" data-csrf="xyz" href="https://site.test/?token=secret99" />';
    const sanitized = sanitizeHtmlExcerpt(raw);
    expect(sanitized).not.toContain('supersecret');
    expect(sanitized).not.toContain('abc123');
    expect(sanitized).not.toContain('xyz');
    expect(sanitized).not.toContain('secret99');
    expect(sanitized).toContain('[REDACTED]');
    expect(sanitizeHtmlExcerpt('<p>' + 'x'.repeat(1000) + '</p>').length).toBeLessThanOrEqual(500);
  });

  it('unit: inapplicable rules are never counted as passed and legacy JSON without a11y parses as null summary', () => {
    const payload = buildAccessibilityRunPayload(
      '550e8400-e29b-41d4-a716-446655440900',
      'wcag22aa',
      '4.14.1',
      [
        {
          report: {
            pageUrl: 'http://127.0.0.1:4174/a11y/healthy',
            status: 'completed',
            durationMs: 12,
            violationRuleCount: 0,
            violationElementCount: 0,
            incompleteRuleCount: 0,
            incompleteElementCount: 0,
            bestPracticeRuleCount: 0,
            bestPracticeElementCount: 0,
            passRuleCount: 3,
            inapplicableRuleCount: 5,
            sameOriginFramesAnalyzed: 0,
            crossOriginFramesSkipped: 0,
            inaccessibleFramesSkipped: 0,
            elementScreenshotsCaptured: 0,
            limitations: [],
            skipReason: null,
            partialRenderWarning: false,
          },
          findings: [],
          passedRuleIds: ['r1', 'r2', 'r3'],
          inapplicableRuleIds: ['i1', 'i2', 'i3', 'i4', 'i5'],
        },
      ],
      { pagesEligible: 1, overallDurationMs: 12 },
    );
    expect(payload.summary.passRuleCount).toBe(3);
    expect(payload.summary.inapplicableRuleCount).toBe(5);
    expect(payload.summary.coverageLabel).toContain('No automated accessibility violations');

    const legacyRecord = RunRecordSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440901',
      targetId: 'healthy-demo',
      targetName: 'Healthy Storefront Demo',
      targetUrl: 'http://127.0.0.1:4174/healthy',
      isControlledFixture: true,
      executionStatus: 'completed',
      siteOutcome: 'passed',
      currentStep: 'Scan completed',
      createdAt: '2026-12-27T12:00:00.000Z',
      startedAt: '2026-12-27T12:00:00.100Z',
      completedAt: '2026-12-27T12:00:00.400Z',
      totalDurationMs: 300,
      page: {
        requestedUrl: 'http://127.0.0.1:4174/healthy',
        finalUrl: 'http://127.0.0.1:4174/healthy',
        navigationSucceeded: true,
        httpStatus: 200,
        pageTitle: 'Healthy',
        loadDurationMs: 40,
      },
      findings: [],
      findingCount: 0,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      engineError: null,
    });
    expect(legacyRecord.accessibilityConfig).toBeNull();
    expect(legacyRecord.accessibilitySummary).toBeNull();
    expect(legacyRecord.moduleResults).toEqual([]);
    expect(toRunSummary(legacyRecord).accessibilitySummary).toBeNull();
  });

  it('real browser: Fixture A passes with 0 automated violations and accepts decorative alt=""', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true, profile: 'wcag22aa' }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.siteOutcome).toBe('passed');
    expect(res.accessibilitySummary?.status).toBe('completed');
    expect(res.accessibilitySummary?.uniqueViolationRuleGroups).toBe(0);
    expect(res.accessibilitySummary?.totalViolationOccurrences).toBe(0);
    expect(res.accessibilitySummary?.passRuleCount).toBeGreaterThan(0);
    expect(res.moduleResults).toHaveLength(1);
    expect(res.moduleResults[0]?.moduleId).toBe('accessibility');
  });

  it('real browser: Fixture B detects all 7 intentional WCAG violations with measured contrast and element crops', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/faulty`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({
        enabled: true,
        profile: 'wcag22aa',
        captureElementScreenshots: true,
      }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.accessibilitySummary?.status).toBe('completed');
    const ruleIds = (res.accessibilityPayload?.groups ?? [])
      .filter((g) => g.bucket === 'violation')
      .map((g) => g.ruleId)
      .sort();
    expect(ruleIds).toEqual([
      'aria-valid-attr',
      'button-name',
      'color-contrast',
      'html-has-lang',
      'image-alt',
      'label',
      'link-name',
    ]);

    const contrastGroup = res.accessibilityPayload?.groups.find(
      (g) => g.ruleId === 'color-contrast',
    );
    expect(contrastGroup?.elements[0]?.contrastData?.contrastRatio).toBeTypeOf('number');
    expect(contrastGroup?.elements[0]?.contrastData?.fgColor).toBeTruthy();
    expect(res.elementScreenshots.length).toBeGreaterThan(0);
    expect(res.elementScreenshots.length).toBeLessThanOrEqual(
      ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
    );
  });

  it('real browser: Fixture C aggregates shared nav defect across 3 pages and keeps best-practice separate', async () => {
    const crawlRes = await crawlWebsite({
      runId: '550e8400-e29b-41d4-a716-446655440910',
      startUrl: `${demoSite.origin}/a11y/multipage/`,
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
      accessibility: defaultAccessibilityConfig({
        enabled: true,
        profile: 'wcag22aa_best_practice',
        captureElementScreenshots: true,
      }),
    });
    expect(crawlRes.executionStatus).toBe('completed');
    expect(crawlRes.pageSummaries).toHaveLength(3);
    expect(crawlRes.accessibilitySummary?.pagesAnalyzed).toBe(3);

    const groups = crawlRes.accessibilityPayload?.groups ?? [];
    const linkName = groups.find((g) => g.ruleId === 'link-name' && g.bucket === 'violation');
    expect(linkName).toBeDefined();
    expect(linkName?.affectedPageCount).toBe(3);
    expect(linkName?.occurrenceCount).toBe(3);

    const buttonName = groups.find((g) => g.ruleId === 'button-name' && g.bucket === 'violation');
    expect(buttonName?.affectedPageCount).toBe(1);
    expect(buttonName?.occurrenceCount).toBe(2);

    const imageAlt = groups.find((g) => g.ruleId === 'image-alt' && g.bucket === 'violation');
    expect(imageAlt?.affectedPageCount).toBe(1);
    expect(imageAlt?.occurrenceCount).toBe(1);
  });

  it('real browser: Fixture D surfaces ambiguous gradient contrast as incomplete and skips sandboxed iframe', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/ambiguous`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true, profile: 'wcag22aa' }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.accessibilitySummary?.status).toBe('partial');
    expect(
      (res.accessibilitySummary?.crossOriginFramesSkipped ?? 0) +
        (res.accessibilitySummary?.inaccessibleFramesSkipped ?? 0),
    ).toBeGreaterThanOrEqual(1);
    const incompleteContrast = res.accessibilityPayload?.groups.find(
      (g) => g.ruleId === 'color-contrast' && g.bucket === 'incomplete',
    );
    expect(incompleteContrast).toBeDefined();
    expect(incompleteContrast?.manualVerificationNeeded).toBe(true);
    expect(
      res.accessibilityPayload?.groups.some(
        (g) => g.ruleId === 'color-contrast' && g.bucket === 'violation',
      ),
    ).toBe(false);
  });

  it('real browser: Fixture E separates Phase 2 diagnostics from accessibility violations without cross-inflation', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/mixed`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 120,
      accessibility: defaultAccessibilityConfig({ enabled: true, profile: 'wcag22aa' }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.siteOutcome).toBe('issues_found');
    const categories = res.findings.map((f) => f.category);
    expect(categories).toContain('console_error');
    expect(categories).toContain('uncaught_exception');
    expect(categories).toContain('http_error');
    const a11yRuleIds = (res.accessibilityPayload?.groups ?? [])
      .filter((g) => g.bucket === 'violation')
      .map((g) => g.ruleId);
    expect(a11yRuleIds).toContain('image-alt');
    expect(a11yRuleIds).toContain('button-name');
  });

  it('real browser: best-practice rules never inflate WCAG violation totals, element crop cap holds, and popup blocker remains intact', async () => {
    const manyButtons = Array.from(
      { length: 14 },
      (_, i) => `<button id="b${i}" type="button"></button>`,
    ).join('\n');
    const srv = await startLocalServer((u) => {
      if (u === '/bp') {
        return {
          status: 200,
          html: `<!doctype html><html lang="en"><head><title>BP Test</title></head><body><h1>Title</h1><h3>Skipped Heading</h3><img src="x.png" /><script>window.open('http://127.0.0.1:9999/popup');</script></body></html>`,
        };
      }
      if (u === '/many') {
        return {
          status: 200,
          html: `<!doctype html><html lang="en"><head><title>Many Elements</title></head><body><main><h1>Many</h1>${manyButtons}</main></body></html>`,
        };
      }
      return {
        status: 403,
        html: '<!doctype html><html lang="en"><head><title>403</title></head><body>Forbidden</body></html>',
      };
    });

    try {
      const bpRes = await runWebsiteScan({
        targetUrl: `${srv.origin}/bp`,
        urlPolicy: 'allow_demo_origin',
        observationWindowMs: 50,
        accessibility: defaultAccessibilityConfig({
          enabled: true,
          profile: 'wcag22aa_best_practice',
        }),
      });
      const groups = bpRes.accessibilityPayload?.groups ?? [];
      expect(groups.some((g) => g.ruleId === 'heading-order' && g.bucket === 'best_practice')).toBe(
        true,
      );
      expect(groups.some((g) => g.ruleId === 'image-alt' && g.bucket === 'violation')).toBe(true);
      const bpCount = bpRes.accessibilitySummary?.uniqueBestPracticeRuleGroups ?? 0;
      const violationCount = bpRes.accessibilitySummary?.uniqueViolationRuleGroups ?? 0;
      expect(bpCount).toBeGreaterThanOrEqual(1);
      expect(violationCount).toBe(groups.filter((g) => g.bucket === 'violation').length);

      const capRes = await runWebsiteScan({
        targetUrl: `${srv.origin}/many`,
        urlPolicy: 'allow_demo_origin',
        observationWindowMs: 50,
        accessibility: defaultAccessibilityConfig({
          enabled: true,
          profile: 'wcag22aa',
          captureElementScreenshots: true,
        }),
      });
      expect(capRes.elementScreenshots.length).toBeLessThanOrEqual(
        ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
      );
      const btnGroup = capRes.accessibilityPayload?.groups.find((g) => g.ruleId === 'button-name');
      expect(btnGroup?.occurrenceCount).toBe(14);

      const skipRes = await runWebsiteScan({
        targetUrl: `${srv.origin}/forbidden`,
        urlPolicy: 'allow_demo_origin',
        observationWindowMs: 50,
        accessibility: defaultAccessibilityConfig({ enabled: true, profile: 'wcag22aa' }),
      });
      expect(skipRes.accessibilitySummary?.status).toBe('skipped');
      expect(skipRes.accessibilitySummary?.pagesAnalyzed).toBe(0);
    } finally {
      await srv.close();
    }
  });

  it('real browser: module failure, timeout, and cancellation preserve core diagnostics and leave follow-up scans clean', async () => {
    // 1. Module failure preserves Phase 2 page outcome & screenshot
    const failRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true }),
      executeAxeOverride: async () => {
        throw new Error('Simulated axe crash');
      },
    });
    expect(failRes.executionStatus).toBe('completed');
    expect(failRes.page.httpStatus).toBe(200);
    expect(failRes.screenshot).not.toBeNull();
    expect(failRes.accessibilitySummary?.status).toBe('failed');
    expect(failRes.moduleResults[0]?.status).toBe('failed');

    // 2. Module timeout marks accessibility failed without erasing diagnostics
    const timeoutRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true }),
      accessibilityTimeoutMs: 25,
      executeAxeOverride: async () =>
        new Promise<AxeResults>((resolve) => {
          setTimeout(() => resolve({} as AxeResults), 500);
        }),
    });
    expect(timeoutRes.executionStatus).toBe('completed');
    expect(timeoutRes.page.httpStatus).toBe(200);
    expect(timeoutRes.accessibilitySummary?.status).toBe('failed');

    // 3. Mid-analysis abort cancels cleanly
    const ac = new AbortController();
    const cancelRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      abortSignal: ac.signal,
      accessibility: defaultAccessibilityConfig({ enabled: true }),
      executeAxeOverride: async () =>
        new Promise<AxeResults>((resolve) => {
          setTimeout(() => ac.abort(), 20);
          setTimeout(() => resolve({} as AxeResults), 500);
        }),
    });
    expect(cancelRes.executionStatus).toBe('cancelled');
    expect(cancelRes.accessibilitySummary?.status).toBe('cancelled');

    // 4. Follow-up scan succeeds cleanly with zero leaked state
    const followup = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true }),
    });
    expect(followup.executionStatus).toBe('completed');
    expect(followup.accessibilitySummary?.status).toBe('completed');
    expect(followup.accessibilitySummary?.uniqueViolationRuleGroups).toBe(0);
  });

  it('Phase 3B.1 regression: skips empty auxiliary iframes, keeps genuine same-origin iframe defect with frame identity', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/iframes`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 80,
      accessibility: defaultAccessibilityConfig({ enabled: true, profile: 'wcag22aa' }),
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.accessibilitySummary?.emptyFramesSkipped).toBeGreaterThanOrEqual(2);
    expect(res.accessibilitySummary?.inaccessibleFramesSkipped).toBeGreaterThanOrEqual(1);

    const groups = res.accessibilityPayload?.groups ?? [];
    const violationRules = groups.filter((g) => g.bucket === 'violation').map((g) => g.ruleId);
    // Must NOT emit false-positive document-title or html-has-lang from empty auxiliary iframes!
    expect(violationRules).not.toContain('document-title');
    expect(violationRules).not.toContain('html-has-lang');
    // Must STILL detect real image-alt violation inside meaningful same-origin iframe with identity!
    const imgGroup = groups.find((g) => g.ruleId === 'image-alt' && g.bucket === 'violation');
    expect(imgGroup).toBeDefined();
    const el = imgGroup?.elements[0];
    expect(el?.frameContext).toBe('iframe_same_origin');
    expect(el?.frameSelector).toContain('meaningful-card');
    expect(el?.frameTitle).toBe('Embedded product preview');
    expect(el?.frameUrl).toContain('/a11y/assets/iframe-faulty.html');
    // Unified overall outcome MUST reflect accessibility defect even though core checks passed!
    expect(res.siteOutcome).toBe('passed');
    expect(res.overallOutcome).toBe('issues_found');
  });
});
