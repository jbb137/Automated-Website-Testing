import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import {
  BudgetOverrideSchema,
  RunRecordSchema,
  defaultAccessibilityConfig,
  defaultResponsiveConfig,
  estimateScanWorkload,
  toRunSummary,
} from '@sitelens/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crawlWebsite } from './crawl/crawler.js';
import { deriveCrawlScope } from './crawl/url-normalizer.js';
import { selectModuleTargetPages } from './crawl/scan-planner.js';
import { runWebsiteScan } from './runner.js';

describe('Phase 3B.1.1 — Scan Planning, Resource Accounting & Diagnostic Refinement', () => {
  let demoSite: DemoSiteServerHandle;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
  });

  afterAll(async () => {
    await demoSite.close();
  });

  it('rejects budget overrides above server hard limits and warns on tight multi-viewport plans', () => {
    expect(BudgetOverrideSchema.safeParse({ maxRequests: 4_001 }).success).toBe(false);
    expect(BudgetOverrideSchema.safeParse({ maxTransferBytes: 250 * 1024 * 1024 }).success).toBe(
      false,
    );
    expect(BudgetOverrideSchema.safeParse({ maxCrawlDurationMs: 1_000_000 }).success).toBe(false);
    expect(BudgetOverrideSchema.safeParse({ maxRequests: 3_000 }).success).toBe(true);

    const est = estimateScanWorkload({
      strategy: 'balanced',
      maxPrimaryPages: 25,
      checkBrokenLinks: true,
      captureScreenshots: true,
      accessibilityEnabled: true,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
      }),
      responsiveCoverage: { mode: 'all_eligible', maxSelectedPages: 25, selectedUrls: [] },
      maxRequests: 1_200,
      maxTransferBytes: 75 * 1024 * 1024,
      maxCrawlDurationMs: 360_000,
      maxTotalScreenshotBytes: 35 * 1024 * 1024,
    });
    expect(est.estimatedPrimaryDesktopReused).toBe(25);
    expect(est.estimatedSecondaryNavigations).toBe(50);
    expect(est.warnings.length).toBeGreaterThanOrEqual(1);
  });

  it('selects explicit URLs strictly inside authorized crawl scope and deterministic representative pages', () => {
    const start = `${demoSite.origin}/heavy/`;
    const scope = deriveCrawlScope(start);
    const eligible = [
      { canonicalUrl: `${demoSite.origin}/heavy/`, depth: 0, pageTitle: 'Home', hasNav: true },
      { canonicalUrl: `${demoSite.origin}/heavy/pricing`, depth: 1, pageTitle: 'Pricing' },
      {
        canonicalUrl: `${demoSite.origin}/heavy/contact`,
        depth: 1,
        pageTitle: 'Contact',
        hasForm: true,
      },
      {
        canonicalUrl: `${demoSite.origin}/heavy/docs`,
        depth: 1,
        pageTitle: 'Docs',
        hasTable: true,
      },
      { canonicalUrl: `${demoSite.origin}/heavy/blog`, depth: 1, pageTitle: 'Blog' },
      { canonicalUrl: `${demoSite.origin}/heavy/faq`, depth: 1, pageTitle: 'FAQ' },
    ];

    const explicit = selectModuleTargetPages({
      eligiblePages: eligible,
      coverage: {
        mode: 'explicit_urls',
        maxSelectedPages: 5,
        selectedUrls: [
          `${demoSite.origin}/heavy/pricing`,
          'https://outside-example.invalid/sneaky',
        ],
      },
      startCanonicalUrl: start,
      scope,
      excludedPaths: [],
    });
    expect(explicit.selected).toEqual([`${demoSite.origin}/heavy/pricing`]);
    expect(explicit.intentionallyExcluded.length).toBe(5);

    const rep = selectModuleTargetPages({
      eligiblePages: eligible,
      coverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
      startCanonicalUrl: start,
      scope,
      excludedPaths: [],
    });
    expect(rep.selected.length).toBe(3);
    expect(rep.selected).toContain(`${demoSite.origin}/heavy/`);
    expect(rep.intentionallyExcluded.length).toBe(3);
  });

  it('correlates horizontal_overflow with matching primary oversized_element while preserving genuine overlap', async () => {
    const res = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/faulty`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 40,
      responsiveSettleDelayMs: 30,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'mobile'],
        captureScreenshots: false,
      }),
    });

    const groups = res.responsivePayload?.groups ?? [];
    const overflow = groups.find((g) => g.checkId === 'horizontal_overflow');
    expect(overflow).toBeDefined();
    expect(overflow!.relatedObservations.length).toBeGreaterThanOrEqual(1);
    expect(overflow!.relatedObservations[0]!.selector).toContain('product-details');
    // Primary culprit must NOT also appear as a separate oversized_element group.
    expect(
      groups.find(
        (g) => g.checkId === 'oversized_element' && g.selectorSignature.includes('product-details'),
      ),
    ).toBeUndefined();
    // Genuine overlapping text cards remain reported conservatively.
    expect(groups.find((g) => g.checkId === 'potential_overlap')?.classification).toBe(
      'potential_issue',
    );
  });

  it('completes heavy 8-page fixture comprehensively (all 3 modules, 24/24 combos) inside 3,000 cap with synced accounting', async () => {
    const res = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'extended',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: true,
        excludedPaths: [],
      },
      accessibility: defaultAccessibilityConfig({ enabled: true }),
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: true,
      }),
      responsiveSettleDelayMs: 20,
      scanPlan: { strategy: 'comprehensive', prioritizeSecondaryBudget: true },
    });

    expect(res.inspectionCoverage).toBe('full');
    expect(res.terminationReason).toBe('queue_exhausted');
    expect(res.crawlProgress.pagesInspected).toBe(8);
    expect(res.responsiveSummary?.completedCombinations).toBe(24);
    expect(res.responsiveSummary?.primaryContextReusedCount).toBe(8);
    expect(res.responsiveSummary?.secondaryNavigationsCount).toBe(16);
    expect(res.resourceAccounting?.budgetUnitsConsumed).toBe(res.crawlProgress.requestsUsed);
    expect(res.resourceAccounting?.budgetUnitsConsumed).toBeGreaterThan(1_000);
    expect(res.resourceAccounting?.budgetUnitsConsumed).toBeLessThanOrEqual(3_000);
    expect(res.resourceAccounting?.observedHttpResponses).toBeGreaterThan(1_000);
    // Composite stretched-link cards must NOT create noisy potential_overlap spam.
    expect(res.responsiveSummary?.uniqueNeedsVerificationGroups ?? 99).toBeLessThanOrEqual(2);
    // All 3 intentional defects found independently.
    expect(res.findingGroupCounts.detectedIssueGroups).toBeGreaterThanOrEqual(1);
    expect(res.accessibilitySummary?.uniqueViolationRuleGroups).toBeGreaterThanOrEqual(1);
    expect(res.responsiveSummary?.uniqueDetectedIssueGroups).toBeGreaterThanOrEqual(1);
  }, 45_000);

  it('syncs final accounting & marks coverage partial when responsive exhausts shared budget', async () => {
    const res = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'extended',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: false,
        excludedPaths: [],
      },
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: false,
      }),
      responsiveSettleDelayMs: 20,
      scanPlan: {
        strategy: 'custom',
        budgetOverride: { maxRequests: 700 },
        prioritizeSecondaryBudget: false,
        responsiveCoverage: { mode: 'all_eligible', maxSelectedPages: 10, selectedUrls: [] },
      },
    });

    expect(res.inspectionCoverage).toBe('partial');
    expect(res.terminationReason).toBe('request_limit_reached');
    expect(res.crawlProgress.requestsUsed).toBe(700);
    expect(res.resourceAccounting?.budgetUnitsConsumed).toBe(700);
    expect(res.responsiveSummary?.status).toBe('partial');
    expect(res.responsiveSummary?.unattemptedCombinations).toBeGreaterThanOrEqual(1);
    expect(res.overallOutcome).not.toBe('passed');
  }, 30_000);

  it('preserves backward compatibility for legacy records without scanPlan/resourceAccounting', () => {
    const parsed = RunRecordSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440911',
      targetId: 'healthy-demo',
      targetName: 'Legacy Run',
      targetUrl: `${demoSite.origin}/healthy`,
      executionStatus: 'completed',
      siteOutcome: 'passed',
      currentStep: 'Done',
      createdAt: '2026-12-27T12:00:00.000Z',
      startedAt: '2026-12-27T12:00:00.100Z',
      completedAt: '2026-12-27T12:00:00.400Z',
      totalDurationMs: 300,
      page: {
        requestedUrl: `${demoSite.origin}/healthy`,
        finalUrl: `${demoSite.origin}/healthy`,
        navigationSucceeded: true,
        httpStatus: 200,
        pageTitle: 'Healthy',
        loadDurationMs: 50,
        observationDurationMs: 50,
        redirectCount: 0,
      },
      findings: [],
      findingCount: 0,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      engineError: null,
    });
    expect(parsed.scanPlanRequested).toBeNull();
    expect(parsed.resourceAccounting).toBeNull();
    expect(parsed.moduleCoverageSummaries).toEqual([]);
    const summary = toRunSummary(parsed);
    expect(summary.scanStrategy).toBeNull();
    expect(summary.requestsUsed).toBeNull();
  });
});
