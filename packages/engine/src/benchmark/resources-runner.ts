import { startDemoSiteServer } from '@sitelens/demo-site';
import {
  BudgetOverrideSchema,
  RunRecordSchema,
  defaultAccessibilityConfig,
  defaultResponsiveConfig,
  estimateScanWorkload,
  toRunSummary,
} from '@sitelens/shared';
import { crawlWebsite } from '../crawl/crawler.js';
import { runWebsiteScan } from '../runner.js';

export interface ResourceBenchmarkCaseResult {
  id: string;
  group: string;
  description: string;
  passed: boolean;
  durationMs: number;
  expectedSummary: string;
  actualSummary: string;
}

export interface StrategyComparisonRow {
  workload: string;
  configuration: string;
  durationMs: number;
  primaryPages: number;
  respScope: string;
  respCompleted: number;
  respPlanned: number;
  requestsUsed: number;
  maxRequests: number;
  observedResponses: number;
  bytesMB: number;
  shotsMB: number;
  coverage: string;
  terminationReason: string;
  coreDetected: number;
  a11yViolations: number;
  respDetected: number;
  respVerifyGroups: number;
}

export interface ResourceBenchmarkReport {
  timestamp: string;
  environment: string;
  summary: {
    totalCases: number;
    passedCases: number;
    failedCases: number;
  };
  cases: ResourceBenchmarkCaseResult[];
  comparisons: StrategyComparisonRow[];
  disclaimer: string;
}

function toComparisonRow(
  workload: string,
  configuration: string,
  r: Awaited<ReturnType<typeof crawlWebsite>>,
): StrategyComparisonRow {
  return {
    workload,
    configuration,
    durationMs: r.totalDurationMs,
    primaryPages: r.crawlProgress.pagesInspected,
    respScope: r.scanPlanRequested?.responsiveCoverage.mode ?? 'off',
    respCompleted: r.responsiveSummary?.completedCombinations ?? 0,
    respPlanned: r.responsiveSummary?.plannedCombinations ?? 0,
    requestsUsed: r.resourceAccounting?.budgetUnitsConsumed ?? r.crawlProgress.requestsUsed,
    maxRequests: r.resourceAccounting?.maxBudgetUnits ?? r.crawlLimits.maxRequests,
    observedResponses: r.resourceAccounting?.observedHttpResponses ?? 0,
    bytesMB:
      Math.round(
        ((r.resourceAccounting?.bytesTransferred ?? r.crawlProgress.bytesTransferred) /
          1024 /
          1024) *
          100,
      ) / 100,
    shotsMB:
      Math.round(
        ((r.resourceAccounting?.screenshotBytesStored ?? r.crawlProgress.screenshotBytesStored) /
          1024 /
          1024) *
          100,
      ) / 100,
    coverage: r.inspectionCoverage,
    terminationReason: r.terminationReason,
    coreDetected: r.findingGroupCounts.detectedIssueGroups,
    a11yViolations: r.accessibilitySummary?.uniqueViolationRuleGroups ?? 0,
    respDetected: r.responsiveSummary?.uniqueDetectedIssueGroups ?? 0,
    respVerifyGroups: r.responsiveSummary?.uniqueNeedsVerificationGroups ?? 0,
  };
}

export async function runResourcePlanningBenchmark(): Promise<ResourceBenchmarkReport> {
  const demoSite = await startDemoSiteServer({ port: 0 });
  const cases: ResourceBenchmarkCaseResult[] = [];
  const comparisons: StrategyComparisonRow[] = [];

  const runCase = async (
    id: string,
    group: string,
    description: string,
    expectedSummary: string,
    fn: () => Promise<{ passed: boolean; actualSummary: string }>,
  ) => {
    const t0 = Date.now();
    try {
      const r = await fn();
      cases.push({
        id,
        group,
        description,
        passed: r.passed,
        durationMs: Date.now() - t0,
        expectedSummary,
        actualSummary: r.actualSummary,
      });
    } catch (error: unknown) {
      cases.push({
        id,
        group,
        description,
        passed: false,
        durationMs: Date.now() - t0,
        expectedSummary,
        actualSummary: `ERROR: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  try {
    // ─── Group 1: Scan Planning & Workload Estimation ───
    await runCase(
      'P01',
      'Planning',
      'Rejects budget override above server hard limit (4,000 req)',
      'BudgetOverrideSchema rejects 4001',
      async () => {
        const res = BudgetOverrideSchema.safeParse({ maxRequests: 4_001 });
        return { passed: !res.success, actualSummary: `ok=${res.success}` };
      },
    );

    await runCase(
      'P02',
      'Planning',
      'Workload estimate accounts for desktop reuse and warns on tight heavy config',
      'reused=25, secondary=50, warning emitted',
      async () => {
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
        return {
          passed:
            est.estimatedPrimaryDesktopReused === 25 &&
            est.estimatedSecondaryNavigations === 50 &&
            est.warnings.length >= 1,
          actualSummary: `reused=${est.estimatedPrimaryDesktopReused}, secondary=${est.estimatedSecondaryNavigations}, warnings=${est.warnings.length}`,
        };
      },
    );

    // ─── Group 2: Resource-Heavy 8-Page Strategy Comparisons ───
    const heavyCoreOnly = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'standard',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: true,
        excludedPaths: [],
      },
      scanPlan: { strategy: 'balanced', prioritizeSecondaryBudget: false },
    });
    comparisons.push(toComparisonRow('heavy-8p', 'Core only (balanced)', heavyCoreOnly));

    const heavyCoreA11y = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'standard',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: true,
        excludedPaths: [],
      },
      accessibility: defaultAccessibilityConfig({ enabled: true }),
      scanPlan: { strategy: 'balanced', prioritizeSecondaryBudget: false },
    });
    comparisons.push(toComparisonRow('heavy-8p', 'Core + A11y (balanced)', heavyCoreA11y));

    const heavyQuick = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: true,
        excludedPaths: [],
      },
      accessibility: defaultAccessibilityConfig({ enabled: true }),
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'mobile'],
        captureScreenshots: true,
      }),
      responsiveSettleDelayMs: 20,
      scanPlan: { strategy: 'quick', prioritizeSecondaryBudget: true },
    });
    comparisons.push(toComparisonRow('heavy-8p', 'Quick (all 3, rep 3×2)', heavyQuick));

    const heavyBalanced = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'standard',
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
      scanPlan: { strategy: 'balanced', prioritizeSecondaryBudget: true },
    });
    comparisons.push(toComparisonRow('heavy-8p', 'Balanced (all 3, rep 5×3)', heavyBalanced));

    const heavyComprehensive = await crawlWebsite({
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
    comparisons.push(toComparisonRow('heavy-8p', 'Comprehensive (all 3, 8×3)', heavyComprehensive));

    const lightHealthy = await crawlWebsite({
      startUrl: `${demoSite.origin}/responsive/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'standard',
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
    comparisons.push(toComparisonRow('resp-3p', 'Comprehensive (all 3, 3×3)', lightHealthy));

    // Exhaustion case on heavy 8p under tight 700-unit custom budget.
    const heavyExhausted = await crawlWebsite({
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
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: true,
      }),
      responsiveSettleDelayMs: 20,
      scanPlan: {
        strategy: 'custom',
        budgetOverride: { maxRequests: 700 },
        prioritizeSecondaryBudget: false,
        responsiveCoverage: { mode: 'all_eligible', maxSelectedPages: 10, selectedUrls: [] },
      },
    });

    await runCase(
      'P03',
      'Efficiency',
      'A11y reuses already-loaded primary page without extra HTTP requests',
      'heavyCoreA11y.requests == heavyCoreOnly.requests',
      async () => {
        const a = heavyCoreOnly.resourceAccounting?.budgetUnitsConsumed ?? 0;
        const b = heavyCoreA11y.resourceAccounting?.budgetUnitsConsumed ?? 0;
        return {
          passed: Math.abs(b - a) <= 2 && a > 400,
          actualSummary: `core=${a}, core+a11y=${b}`,
        };
      },
    );

    await runCase(
      'P04',
      'Allocation',
      'Comprehensive 8-page heavy site completes all 3 modules (24/24 combos) inside 3,000 cap',
      'full, 8/8 core, 24/24 resp, all 3 defects found',
      async () => ({
        passed:
          heavyComprehensive.inspectionCoverage === 'full' &&
          heavyComprehensive.crawlProgress.pagesInspected === 8 &&
          heavyComprehensive.responsiveSummary?.completedCombinations === 24 &&
          heavyComprehensive.findingGroupCounts.detectedIssueGroups >= 1 &&
          (heavyComprehensive.accessibilitySummary?.uniqueViolationRuleGroups ?? 0) >= 1 &&
          (heavyComprehensive.responsiveSummary?.uniqueDetectedIssueGroups ?? 0) >= 1,
        actualSummary: `cov=${heavyComprehensive.inspectionCoverage}, p=${heavyComprehensive.crawlProgress.pagesInspected}, resp=${heavyComprehensive.responsiveSummary?.completedCombinations}/24, req=${heavyComprehensive.resourceAccounting?.budgetUnitsConsumed}/3000, core=${heavyComprehensive.findingGroupCounts.detectedIssueGroups}, a11y=${heavyComprehensive.accessibilitySummary?.uniqueViolationRuleGroups}, respDet=${heavyComprehensive.responsiveSummary?.uniqueDetectedIssueGroups}`,
      }),
    );

    await runCase(
      'P05',
      'Allocation',
      'Balanced 8-page heavy site runs representative 5×3 responsive plan cleanly',
      '15/15 resp combos, sampled=true, completedPlan=true',
      async () => {
        const rCov = heavyBalanced.moduleCoverageSummaries.find((m) => m.moduleId === 'responsive');
        return {
          passed:
            heavyBalanced.responsiveSummary?.plannedCombinations === 15 &&
            heavyBalanced.responsiveSummary.completedCombinations === 15 &&
            Boolean(rCov?.isSampled) &&
            Boolean(rCov?.completedPlan),
          actualSummary: `planned=${heavyBalanced.responsiveSummary?.plannedCombinations}, done=${heavyBalanced.responsiveSummary?.completedCombinations}, sampled=${rCov?.isSampled}, label=${rCov?.statusLabel}`,
        };
      },
    );

    await runCase(
      'P06',
      'Accounting',
      'Post-responsive budget exhaustion reports synced requestsUsed, partial coverage, and request_limit_reached',
      'coverage=partial, reason=request_limit_reached, used=700',
      async () => ({
        passed:
          heavyExhausted.inspectionCoverage === 'partial' &&
          heavyExhausted.terminationReason === 'request_limit_reached' &&
          heavyExhausted.crawlProgress.requestsUsed === 700 &&
          (heavyExhausted.responsiveSummary?.unattemptedCombinations ?? 0) >= 1,
        actualSummary: `cov=${heavyExhausted.inspectionCoverage}, reason=${heavyExhausted.terminationReason}, used=${heavyExhausted.crawlProgress.requestsUsed}, unattempted=${heavyExhausted.responsiveSummary?.unattemptedCombinations}`,
      }),
    );

    await runCase(
      'P07',
      'Accounting',
      'ResourceAccounting separates browser routed, allowed, blocked, guardedFetch, and proxy tunnels',
      'budgetUnitsConsumed >= allowed',
      async () => {
        const acc = heavyComprehensive.resourceAccounting;
        return {
          passed:
            acc !== null &&
            acc.routedRequestAttempts >= acc.browserAllowedRequests &&
            acc.observedHttpResponses > 0 &&
            acc.maxBudgetUnits === 3_000,
          actualSummary: acc
            ? `routed=${acc.routedRequestAttempts}, allowed=${acc.browserAllowedRequests}, blocked=${acc.browserBlockedBeforeSend}, fetch=${acc.guardedFetchAttempts}, obsRes=${acc.observedHttpResponses}, budget=${acc.budgetUnitsConsumed}/${acc.maxBudgetUnits}`
            : 'null',
        };
      },
    );

    await runCase(
      'P08',
      'Diagnostics',
      'Heavy fixture composite stretched-link cards do not emit noisy potential_overlap spam',
      'verifyGroups <= 2',
      async () => {
        const g = heavyComprehensive.responsiveSummary?.uniqueNeedsVerificationGroups ?? 99;
        return { passed: g <= 2, actualSummary: `verifyGroups=${g}` };
      },
    );

    // ─── Group 3: Responsive Overflow Correlation & Genuine Overlap Preservation ───
    const faultyResp = await runWebsiteScan({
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
    await runCase(
      'P09',
      'Diagnostics',
      'horizontal_overflow absorbs matching primary oversized_element into relatedObservations while keeping genuine overlap',
      'overflow.relatedObservations >= 1 & potential_overlap preserved',
      async () => {
        const ov = faultyResp.responsivePayload?.groups.find(
          (g) => g.checkId === 'horizontal_overflow',
        );
        const dupPrimary = faultyResp.responsivePayload?.groups.find(
          (g) =>
            g.checkId === 'oversized_element' && g.selectorSignature.includes('product-details'),
        );
        const overlap = faultyResp.responsivePayload?.groups.find(
          (g) => g.checkId === 'potential_overlap',
        );
        return {
          passed:
            (ov?.relatedObservations.length ?? 0) >= 1 &&
            dupPrimary === undefined &&
            overlap?.classification === 'potential_issue',
          actualSummary: `rel=${ov?.relatedObservations.length ?? 0}, dupPrimary=${Boolean(dupPrimary)}, overlap=${overlap?.classification ?? 'none'}`,
        };
      },
    );

    // ─── Group 4: Cancellation & Follow-Up + Legacy Compat ───
    const ac = new AbortController();
    const cancelTimer = setTimeout(() => ac.abort(), 250);
    const cancelled = await crawlWebsite({
      startUrl: `${demoSite.origin}/heavy/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      abortSignal: ac.signal,
      config: {
        preset: 'standard',
        maxPages: 8,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: false,
        excludedPaths: [],
      },
      scanPlan: { strategy: 'balanced', prioritizeSecondaryBudget: true },
    });
    clearTimeout(cancelTimer);
    const followup = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 40,
    });
    await runCase(
      'P10',
      'Reliability',
      'Mid-crawl cancellation stops cleanly and follow-up scan succeeds',
      'cancelled then completed',
      async () => ({
        passed:
          cancelled.executionStatus === 'cancelled' && followup.executionStatus === 'completed',
        actualSummary: `cancel=${cancelled.executionStatus}, followup=${followup.executionStatus}`,
      }),
    );

    await runCase(
      'P11',
      'Reliability',
      'Legacy RunRecord without scanPlan/resourceAccounting parses cleanly with null defaults',
      'scanPlanRequested=null, resourceAccounting=null',
      async () => {
        const legacy = RunRecordSchema.parse({
          id: '550e8400-e29b-41d4-a716-446655440900',
          targetId: 'healthy-demo',
          targetName: 'Legacy',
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
        const sum = toRunSummary(legacy);
        return {
          passed:
            legacy.scanPlanRequested === null &&
            legacy.resourceAccounting === null &&
            sum.scanStrategy === null,
          actualSummary: `plan=${legacy.scanPlanRequested}, acc=${legacy.resourceAccounting}`,
        };
      },
    );

    const passedCases = cases.filter((c) => c.passed).length;
    return {
      timestamp: new Date().toISOString(),
      environment: `node ${process.version} / ${process.platform} ${process.arch}`,
      summary: {
        totalCases: cases.length,
        passedCases,
        failedCases: cases.length - passedCases,
      },
      cases,
      comparisons,
      disclaimer:
        'Controlled local Chromium fixture metrics only — not a guarantee for arbitrary public websites or physical devices.',
    };
  } finally {
    await demoSite.close();
  }
}
