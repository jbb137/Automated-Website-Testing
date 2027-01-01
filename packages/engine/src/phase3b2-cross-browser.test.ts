import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import {
  RESPONSIVE_PRESETS,
  RunRecordSchema,
  type BrowserEngineId,
  type CrossBrowserPageEngineCell,
} from '@sitelens/shared';
import {
  attachBrowserSecurityGuards,
  buildBrowserLaunchOptions,
  buildResponsiveRunPayload,
  clearBrowserAvailabilityCache,
  compareCrossBrowserPageCells,
  crawlWebsite,
  detectBrowserAvailability,
  getPlaywrightBrowserType,
  runWebsiteScan,
  startGuardProxy,
  type ResponsiveCellBundle,
} from './index.js';

const ALL_ENGINES: readonly BrowserEngineId[] = ['chromium', 'firefox', 'webkit'];

describe('Phase 3B.2 Cross-Browser Compatibility Analysis', () => {
  let demoSite: DemoSiteServerHandle;
  let sentinelServer: Server;
  let sentinelPort = 0;
  let sentinelHits = 0;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
    sentinelServer = createServer((req, res) => {
      sentinelHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`sentinel:${req.method}`);
    });
    await new Promise<void>((resolve) => {
      sentinelServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = sentinelServer.address();
    sentinelPort = addr && typeof addr !== 'string' ? addr.port : 0;
  });

  afterAll(async () => {
    await demoSite.close();
    await new Promise<void>((resolve) => sentinelServer.close(() => resolve()));
  });

  it('detects installed Playwright Chromium, Firefox, and WebKit binaries without downloading', async () => {
    clearBrowserAvailabilityCache();
    const list = await detectBrowserAvailability({ probeLaunch: false });
    expect(list.map((b) => b.engine)).toEqual(['chromium', 'firefox', 'webkit']);
    for (const item of list) {
      expect(item.status).toBe('available');
      expect(item.executableExists).toBe(true);
      expect(item.installCommand).toContain(item.engine);
    }
  });

  it('never labels a single-engine error as browser-specific and ignores policy-induced/title diffs as defects', () => {
    const singleCell: CrossBrowserPageEngineCell = {
      pageUrl: 'https://example.test/',
      engine: 'chromium',
      engineVersion: '161.0',
      executionStatus: 'completed',
      outcome: 'issues_found',
      reusedPrimaryChromium: true,
      durationMs: 200,
      viewportWidth: 1280,
      viewportHeight: 720,
      deviceScaleFactor: 1,
      requestedUrl: 'https://example.test/',
      finalUrl: 'https://example.test/',
      httpStatus: 200,
      pageTitle: 'Example A',
      documentWidth: 1280,
      documentHeight: 800,
      textLength: 200,
      visibleElementCount: 20,
      detectedIssueCount: 1,
      needsVerificationCount: 0,
      consoleErrorCount: 0,
      uncaughtExceptionCount: 1,
      resourceFailureCount: 0,
      layoutIssueCount: 0,
      screenshotArtifactId: null,
      screenshotUrl: null,
      screenshotWidth: null,
      screenshotHeight: null,
      screenshotSizeBytes: null,
      capturedAt: null,
      observations: [
        {
          checkId: 'js_exception',
          signature: 'js:typeerror: boom',
          title: 'Uncaught exception',
          detail: 'TypeError: boom',
          affectedUrl: 'https://example.test/app.js',
          sourceResource: 'https://example.test/app.js',
          isPolicyOrBudgetInduced: false,
          isConfirmedFailure: true,
          rawSnippet: 'TypeError: boom',
        },
        {
          checkId: 'resource_failure',
          signature: 'res:net:/blocked',
          title: 'Blocked by policy',
          detail: 'Policy blocked POST',
          affectedUrl: 'https://example.test/blocked',
          sourceResource: null,
          isPolicyOrBudgetInduced: true,
          isConfirmedFailure: false,
          rawSnippet: '',
        },
      ],
      requestRecords: [],
      limitations: [],
      errorMessage: null,
    };

    const singleFindings = compareCrossBrowserPageCells('https://example.test/', [singleCell]);
    const detected = singleFindings.filter((f) => f.classification === 'detected_issue');
    const limitations = singleFindings.filter((f) => f.classification === 'scan_limitation');
    expect(detected).toHaveLength(1);
    expect(detected[0]!.title).not.toMatch(/Browser-specific/i);
    expect(limitations).toHaveLength(1);
    expect(limitations[0]!.scopeKind).toBe('policy_or_scanner_limitation');
    expect(limitations[0]!.severity).toBe('info');

    const ffDiffTitle: CrossBrowserPageEngineCell = {
      ...singleCell,
      engine: 'firefox',
      engineVersion: '162.0',
      pageTitle: 'Example B',
      observations: [],
    };
    const twoEngine = compareCrossBrowserPageCells('https://example.test/', [
      singleCell,
      ffDiffTitle,
    ]);
    const js = twoEngine.find((f) => f.checkId === 'js_exception');
    expect(js?.title).toMatch(/Browser-specific/i);
    expect(js?.affectedEngines).toEqual(['chromium']);

    const titleDiff = twoEngine.find((f) => f.checkId === 'document_difference');
    expect(titleDiff?.classification).toBe('informational');
    expect(titleDiff?.severity).toBe('info');
  });

  it('enforces guard proxy, loopback SSRF block, POST block, and WebSocket block on Chromium, Firefox, AND WebKit', async () => {
    for (const engine of ALL_ENGINES) {
      sentinelHits = 0;
      const proxy = await startGuardProxy({
        allowedPorts: [80, 443, sentinelPort],
        allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
        maxRequests: 25,
        maxTransferBytes: 1024 * 1024,
        allowPrivateNetworkForTest: false,
      });
      const browser = await getPlaywrightBrowserType(engine).launch(
        buildBrowserLaunchOptions(engine, proxy),
      );
      const blockedCodes: string[] = [];
      try {
        const ctx = await browser.newContext({
          viewport: { width: 1280, height: 720 },
          ignoreHTTPSErrors: false,
          serviceWorkers: 'block',
          acceptDownloads: false,
        });
        const page = await ctx.newPage();
        await attachBrowserSecurityGuards({
          context: ctx,
          page,
          initialUrl: 'https://public.example.test/',
          limits: {
            navigationTimeoutMs: 5_000,
            observationWindowMs: 0,
            runTimeoutMs: 10_000,
            maxRedirects: 2,
            maxRequests: 25,
            maxTransferBytes: 1024 * 1024,
            allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
            allowedPorts: [80, 443, sentinelPort],
          },
          allowPrivateNetworkForTest: false,
          onPolicyBlock: (ev) => blockedCodes.push(ev.reasonCode),
          onRedirectHop: () => undefined,
          onLimitation: () => undefined,
        });

        await page.goto(`http://127.0.0.1:${sentinelPort}/secret`).catch(() => undefined);
        expect(sentinelHits, `${engine} must not reach unapproved loopback sentinel`).toBe(0);
        expect(blockedCodes.length, `${engine} must record policy block`).toBeGreaterThanOrEqual(1);

        // Verify POST and WebSocket blocked at browser routing layer in a fresh isolated context.
        const ctx2 = await browser.newContext({
          viewport: { width: 1280, height: 720 },
          ignoreHTTPSErrors: false,
          serviceWorkers: 'block',
          acceptDownloads: false,
        });
        const page2 = await ctx2.newPage();
        await attachBrowserSecurityGuards({
          context: ctx2,
          page: page2,
          initialUrl: 'https://public.example.test/',
          limits: {
            navigationTimeoutMs: 5_000,
            observationWindowMs: 0,
            runTimeoutMs: 10_000,
            maxRedirects: 2,
            maxRequests: 25,
            maxTransferBytes: 1024 * 1024,
            allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
            allowedPorts: [80, 443, sentinelPort],
          },
          allowPrivateNetworkForTest: false,
          onPolicyBlock: (ev) => blockedCodes.push(ev.reasonCode),
          onRedirectHop: () => undefined,
          onLimitation: () => undefined,
        });
        await page2.setContent(
          `<script>
            fetch('https://public.example.test/submit', { method: 'POST' }).catch(() => {});
            try { new WebSocket('wss://public.example.test/live'); } catch {}
          </script>`,
        );
        await page2.waitForTimeout(150);
        expect(blockedCodes, `${engine} must block POST`).toContain('METHOD_DISALLOWED');
        expect(blockedCodes, `${engine} must block WebSocket`).toContain('WEBSOCKET_BLOCKED');

        await ctx2.close();
        await ctx.close();
      } finally {
        await browser.close();
        await proxy.close();
      }
    }
  }, 60_000);

  it('validates Fixtures A–E across genuine Chromium, Firefox, and WebKit engines', async () => {
    // Fixture A: Healthy
    const healthy = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/healthy`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    expect(healthy.executionStatus).toBe('completed');
    expect(healthy.overallOutcome).toBe('passed');
    expect(healthy.crossBrowserSummary?.completedCombinations).toBe(3);
    expect(healthy.crossBrowserSummary?.reusedChromiumCount).toBe(1);
    expect(healthy.crossBrowserSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(healthy.crossBrowserPayload?.cells.every((c) => c.engineVersion)).toBe(true);
    expect(healthy.crossBrowserScreenshots).toHaveLength(2); // Chromium reused primary screenshot

    // Fixture B: Firefox-only JS TypeError
    const jsFault = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/js-fault`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    expect(jsFault.overallOutcome).toBe('issues_found');
    const ffJs = jsFault.crossBrowserPayload?.groups.find((g) => g.checkId === 'js_exception');
    expect(ffJs?.affectedEngines).toEqual(['firefox']);
    expect(ffJs?.title).toMatch(/Browser-specific/i);

    // Fixture C: WebKit-only HTTP 404 stylesheet
    const resFault = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/resource-fault`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    expect(resFault.overallOutcome).toBe('issues_found');
    const wkRes = resFault.crossBrowserPayload?.groups.find(
      (g) => g.checkId === 'resource_failure',
    );
    expect(wkRes?.affectedEngines).toEqual(['webkit']);

    // Fixture D: Legitimate native control differences -> 0 confirmed defects
    const legitDiff = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/legit-diff`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    expect(legitDiff.crossBrowserSummary?.uniqueDetectedIssueGroups).toBe(0);

    // Fixture E: Mixed 4-module scan
    const mixed = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/mixed`,
      urlPolicy: 'allow_demo_origin',
      accessibility: {
        enabled: true,
        profile: 'wcag22aa',
        captureElementScreenshots: true,
      },
      responsive: {
        enabled: true,
        profiles: ['desktop', 'mobile'],
        customViewport: null,
        captureScreenshots: true,
      },
      crossBrowser: {
        enabled: true,
        engines: [...ALL_ENGINES],
        captureScreenshots: true,
      },
    });
    expect(mixed.overallOutcome).toBe('issues_found');
    expect(mixed.moduleOutcomes?.coreDiagnostics).toBe('issues_found');
    expect(mixed.moduleOutcomes?.accessibility).toBe('issues_found');
    expect(mixed.moduleOutcomes?.responsive).toBe('issues_found');
    expect(mixed.moduleOutcomes?.crossBrowser).toBe('issues_found');
  }, 90_000);

  it('groups recurring cross-browser faults across pages in Fixture F and handles unavailable engines honestly', async () => {
    const crawlRes = await crawlWebsite({
      startUrl: `${demoSite.origin}/xb/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: true,
        excludedPaths: [],
      },
      crossBrowser: {
        enabled: true,
        engines: [...ALL_ENGINES],
        captureScreenshots: true,
      },
    });
    expect(crawlRes.executionStatus).toBe('completed');
    expect(crawlRes.crossBrowserSummary?.fullyAnalyzedPages).toBe(5);
    expect(crawlRes.crossBrowserSummary?.reusedChromiumCount).toBe(5);
    const sharedJs = crawlRes.crossBrowserPayload?.groups.find((g) => g.checkId === 'js_exception');
    expect(sharedJs?.affectedEngines).toEqual(['firefox']);
    expect(sharedJs?.affectedPageCount).toBe(2);
    const wkCss = crawlRes.crossBrowserPayload?.groups.find(
      (g) => g.checkId === 'resource_failure',
    );
    expect(wkCss?.affectedEngines).toEqual(['webkit']);
    expect(wkCss?.affectedPageCount).toBe(1);

    // Simulated launch failure on Firefox never counts as a website defect and preserves Chromium + WebKit.
    const partial = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/healthy`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
      launchCrossBrowser: async (engine) => {
        if (engine === 'firefox') {
          throw new Error('Simulated missing Firefox binary');
        }
        return getPlaywrightBrowserType(engine).launch({ headless: true });
      },
    });
    expect(partial.crossBrowserSummary?.status).toBe('partial');
    expect(partial.crossBrowserSummary?.unavailableCombinations).toBe(1);
    expect(partial.crossBrowserSummary?.completedCombinations).toBe(2);
    expect(partial.crossBrowserSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(partial.overallOutcome).toBe('inconclusive');
    const ffCell = partial.crossBrowserPayload?.cells.find((c) => c.engine === 'firefox');
    expect(ffCell?.executionStatus).toBe('unavailable');
    expect(ffCell?.outcome).toBe('none');
  }, 60_000);

  it('fixes Section 19 uneven responsive matrix counts and honors shared budget/cancellation/legacy JSON', async () => {
    // 1. Uneven matrix: Page A (2/3 profiles done), Page B (1/3 profiles done) => 3/6 combos = 0 fully analyzed pages (NOT floor(3/3)=1!)
    const mkBundle = (
      url: string,
      profileId: 'desktop' | 'tablet' | 'mobile',
      status: ResponsiveCellBundle['cell']['status'],
    ): ResponsiveCellBundle => ({
      cell: {
        pageUrl: url,
        profile: RESPONSIVE_PRESETS[profileId],
        status,
        reusedPrimaryContext: profileId === 'desktop',
        durationMs: 100,
        browserEngine: 'chromium',
        browserVersion: '161.0',
        geometry: null,
        detectedIssueCount: 0,
        needsVerificationCount: 0,
        informationalCount: 0,
        inspectedNodeCount: 10,
        nodeCapReached: false,
        overlapPairCapReached: false,
        screenshotArtifactId: null,
        screenshotUrl: null,
        screenshotWidth: null,
        screenshotHeight: null,
        overlayBoxes: [],
        limitations: [],
        errorMessage: null,
      },
      observations: [],
    });

    const resp = buildResponsiveRunPayload(
      '550e8400-e29b-41d4-a716-446655440099',
      [RESPONSIVE_PRESETS.desktop, RESPONSIVE_PRESETS.tablet, RESPONSIVE_PRESETS.mobile],
      [
        mkBundle('https://a.test/', 'desktop', 'passed'),
        mkBundle('https://a.test/', 'tablet', 'passed'),
        mkBundle('https://a.test/', 'mobile', 'unattempted'),
        mkBundle('https://b.test/', 'desktop', 'passed'),
        mkBundle('https://b.test/', 'tablet', 'unattempted'),
        mkBundle('https://b.test/', 'mobile', 'unattempted'),
      ],
      {
        browserEngine: 'chromium',
        browserVersion: '161.0',
        uniquePagesDiscovered: 2,
        primaryPagesInspected: 2,
        plannedCombinations: 6,
        durationMs: 300,
      },
    );
    expect(resp.summary.completedCombinations).toBe(3);
    expect(resp.summary.fullyAnalyzedPages).toBe(0);
    expect(resp.summary.partiallyAnalyzedPages).toBe(2);
    expect(resp.summary.unattemptedPages).toBe(0);

    // 2. Shared request budget stops cross-browser cleanly without claiming full coverage
    const budgeted = await crawlWebsite({
      startUrl: `${demoSite.origin}/xb/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: false,
        excludedPaths: [],
      },
      limitsOverride: { maxRequests: 12 },
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
    });
    expect(budgeted.inspectionCoverage).not.toBe('full');
    expect(budgeted.crossBrowserSummary?.unattemptedCombinations).toBeGreaterThan(0);

    // 3. Cancellation stops cleanly
    const ac = new AbortController();
    ac.abort();
    const cancelled = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/healthy`,
      urlPolicy: 'allow_demo_origin',
      abortSignal: ac.signal,
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
    });
    expect(cancelled.executionStatus).toBe('cancelled');

    // 4. Legacy RunRecord without crossBrowser fields parses cleanly
    const parsedLegacy = RunRecordSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440077',
      targetId: 'healthy-demo',
      targetName: 'Legacy Run',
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
    expect(parsedLegacy.crossBrowserConfig).toBeNull();
    expect(parsedLegacy.crossBrowserSummary).toBeNull();
  }, 60_000);

  it('Phase 3B.2.1: attributes policy-blocked POST identically across Chromium, Firefox, and WebKit with 0 confirmed defects', async () => {
    const res = await crawlWebsite({
      startUrl: `${demoSite.origin}/xb/policy-blocked`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 1,
        maxDepth: 1,
        checkBrokenLinks: false,
        captureScreenshots: true,
        excludedPaths: [],
      },
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    expect(res.executionStatus).toBe('completed');
    expect(res.crossBrowserSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(res.crossBrowserSummary?.uniqueLimitationGroups).toBeGreaterThanOrEqual(1);
    const policyGroup = res.crossBrowserPayload?.groups.find(
      (g) => g.classification === 'scan_limitation' && g.affectedEngines.length === 3,
    );
    expect(policyGroup).toBeTruthy();
    expect(policyGroup?.scopeKind).toBe('policy_or_scanner_limitation');
    expect(
      policyGroup?.comparisonOutcomes.every((o) => o.outcome === 'blocked_method_policy'),
    ).toBe(true);
  }, 60_000);

  it('Phase 3B.2.1: classifies ambiguous allowed transport failure as Needs Verification, preserves conditional 404 without fake 200, and separates shared Fixture E defects', async () => {
    // 1. Ambiguous transport failure (TCP reset in Chromium; not requested by Firefox/WebKit)
    const amb = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/ambiguous-transport`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    const ambGroup = amb.crossBrowserPayload?.groups.find((g) => g.checkId === 'resource_failure');
    expect(ambGroup?.classification).toBe('potential_issue');
    expect(ambGroup?.confidence).toBe('requires_manual_verification');
    expect(amb.crossBrowserSummary?.uniqueDetectedIssueGroups).toBe(0);
    expect(ambGroup?.comparisonOutcomes.find((o) => o.engine === 'firefox')?.outcome).toBe(
      'not_observed',
    );

    // 2. Conditional WebKit-only HTTP 404 (Chromium & Firefox never requested it -> not_observed!)
    const cond = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/conditional-asset`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    const condGroup = cond.crossBrowserPayload?.groups.find(
      (g) => g.checkId === 'resource_failure',
    );
    expect(condGroup?.classification).toBe('detected_issue');
    expect(condGroup?.affectedEngines).toEqual(['webkit']);
    expect(condGroup?.comparisonOutcomes.find((o) => o.engine === 'chromium')?.outcome).toBe(
      'not_observed',
    );
    expect(condGroup?.comparisonOutcomes.find((o) => o.engine === 'firefox')?.outcome).toBe(
      'not_observed',
    );

    // 3. Shared defect across all 3 engines in Fixture E separated from browser-specific defect
    const mixed = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/xb/mixed`,
      urlPolicy: 'allow_demo_origin',
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
    });
    expect(mixed.crossBrowserSummary?.browserSpecificIssueGroups).toBe(1);
    expect(mixed.crossBrowserSummary?.sharedIssueGroups).toBeGreaterThanOrEqual(1);
    const shared404 = mixed.crossBrowserPayload?.groups.find(
      (g) => g.checkId === 'resource_failure' && g.scopeKind === 'shared_across_engines',
    );
    expect(shared404?.isDuplicateOfCore).toBe(true);
    expect(shared404?.affectedEngines).toEqual(['chromium', 'firefox', 'webkit']);

    // 4. Resource-limited /heavy/ 8-page cross-browser scan stays partial with zero fake compatibility defects
    const limited = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'standard',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: true,
        excludedPaths: [],
      },
      scanPlan: {
        strategy: 'custom',
        crossBrowserCoverage: { mode: 'all_eligible', maxSelectedPages: 10, selectedUrls: [] },
        budgetOverride: { maxRequests: 650 },
        prioritizeSecondaryBudget: true,
      },
      crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
    });
    expect(limited.inspectionCoverage).toBe('partial');
    expect(limited.crossBrowserSummary?.unattemptedCombinations ?? 0).toBeGreaterThan(0);
    expect(limited.crossBrowserSummary?.uniqueDetectedIssueGroups).toBe(0);
  }, 90_000);
});
