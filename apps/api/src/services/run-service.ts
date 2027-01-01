import { randomUUID } from 'node:crypto';
import {
  A11Y_MULTI_PAGE_DEMO_TARGET,
  DEFAULT_EXTERNAL_SCAN_LIMITS,
  HEAVY_MULTI_PAGE_DEMO_TARGET,
  MULTI_PAGE_DEMO_TARGET,
  RESPONSIVE_MULTI_PAGE_DEMO_TARGET,
  SCAN_STRATEGY_DEFAULTS,
  XB_MULTI_PAGE_DEMO_TARGET,
  countClassifications,
  countSeverities,
  emptyClassificationCounts,
  emptyCrawlProgress,
  emptyFindingGroupCounts,
  emptyLinkCheckSummary,
  emptySeverityCounts,
  getDemoTargetById,
  redactSensitiveUrl,
  resolveCrawlLimitsSnapshot,
  resolveDemoTargetUrl,
  resolveMultiPageFixtureUrl,
  type AccessibilityConfig,
  type AccessibilityRunPayload,
  type ArtifactMetadata,
  type CrawlConfig,
  type CrawlGroupsPayload,
  type CrawlLinksPayload,
  type CrawlPageRecord,
  type CrossBrowserConfig,
  type CrossBrowserRunPayload,
  type DemoTargetId,
  type MultiPageFixtureId,
  type PerformanceConfig,
  type PerformanceRunPayload,
  type ResponsiveConfig,
  type ResponsiveRunPayload,
  type RunRecord,
  type RunSummary,
  type ScanLimitsSnapshot,
  type ScanPlanRequest,
} from '@sitelens/shared';
import {
  DEFAULT_DEMO_OBSERVATION_MS,
  buildFindingGroups,
  crawlWebsite,
  runWebsiteScan,
  validateExternalUrlWithDns,
  type CrawlWebsiteInput,
  type CrawlWebsiteResult,
  type DnsLookupFn,
  type EngineRunInput,
  type EngineRunResult,
  type UrlPolicyMode,
} from '@sitelens/engine';
import { HttpError } from '../middleware/error-handler.js';
import type { RunRepository } from '../storage/repository.js';

export type ScanExecutor = (input: EngineRunInput) => Promise<EngineRunResult>;
export type CrawlExecutor = (input: CrawlWebsiteInput) => Promise<CrawlWebsiteResult>;

export interface RunServiceOptions {
  repository: RunRepository;
  demoSiteOrigin: string;
  navigationTimeoutMs: number;
  screenshotTimeoutMs: number;
  runTimeoutMs: number;
  externalScanEnabled?: boolean;
  siteCrawlEnabled?: boolean;
  externalScanLimits?: ScanLimitsSnapshot;
  lookupFn?: DnsLookupFn;
  scanExecutor?: ScanExecutor;
  crawlExecutor?: CrawlExecutor;
}

export class RunService {
  private readonly repository: RunRepository;
  private readonly demoSiteOrigin: string;
  private readonly navigationTimeoutMs: number;
  private readonly screenshotTimeoutMs: number;
  private readonly runTimeoutMs: number;
  private readonly externalScanEnabled: boolean;
  private readonly siteCrawlEnabled: boolean;
  private readonly externalScanLimits: ScanLimitsSnapshot;
  private readonly lookupFn: DnsLookupFn | undefined;
  private readonly scanExecutor: ScanExecutor;
  private readonly crawlExecutor: CrawlExecutor;
  private activeRunId: string | null = null;
  private activeAbortController: AbortController | null = null;
  private activeRunPromise: Promise<void> | null = null;

  constructor(options: RunServiceOptions) {
    this.repository = options.repository;
    this.demoSiteOrigin = options.demoSiteOrigin;
    this.navigationTimeoutMs = options.navigationTimeoutMs;
    this.screenshotTimeoutMs = options.screenshotTimeoutMs;
    this.runTimeoutMs = options.runTimeoutMs;
    this.externalScanEnabled = options.externalScanEnabled ?? true;
    this.siteCrawlEnabled = options.siteCrawlEnabled ?? true;
    this.externalScanLimits = options.externalScanLimits ?? {
      navigationTimeoutMs: DEFAULT_EXTERNAL_SCAN_LIMITS.navigationTimeoutMs,
      observationWindowMs: DEFAULT_EXTERNAL_SCAN_LIMITS.observationWindowMs,
      runTimeoutMs: DEFAULT_EXTERNAL_SCAN_LIMITS.runTimeoutMs,
      maxRedirects: DEFAULT_EXTERNAL_SCAN_LIMITS.maxRedirects,
      maxRequests: DEFAULT_EXTERNAL_SCAN_LIMITS.maxRequests,
      maxTransferBytes: DEFAULT_EXTERNAL_SCAN_LIMITS.maxTransferBytes,
      allowedMethods: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods],
      allowedPorts: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
    };
    this.lookupFn = options.lookupFn;
    this.scanExecutor = options.scanExecutor ?? runWebsiteScan;
    this.crawlExecutor = options.crawlExecutor ?? crawlWebsite;
  }

  /**
   * Marks any runs left in `queued` or `running` state after an unexpected server restart/crash
   * as `interrupted` without auto-resuming them or reporting them as passed.
   */
  async recoverInterruptedRuns(): Promise<number> {
    if (!this.repository.listRawRuns) {
      return 0;
    }
    const rawRuns = await this.repository.listRawRuns();
    let recovered = 0;
    for (const run of rawRuns) {
      if (run.executionStatus === 'queued' || run.executionStatus === 'running') {
        const hasPartial = run.crawlPages.length > 0;
        const now = new Date().toISOString();
        const updated: RunRecord = {
          ...run,
          executionStatus: 'interrupted',
          terminationReason: 'interrupted',
          siteOutcome: hasPartial ? 'inconclusive' : null,
          inspectionCoverage: hasPartial ? 'partial' : 'unusable',
          coverageSummary:
            'API server stopped or restarted before this scan finished. Available partial results were preserved (auto-resume disabled).',
          currentStep: 'Interrupted by unexpected server restart',
          completedAt: now,
          totalDurationMs: run.startedAt ? Math.max(0, Date.now() - Date.parse(run.startedAt)) : 0,
        };
        await this.repository.updateRun(updated);
        recovered += 1;
      }
    }
    return recovered;
  }

  async cancelRun(runId: string): Promise<RunRecord> {
    const existing = await this.repository.getRun(runId);
    if (!existing) {
      throw new HttpError(404, 'RUN_NOT_FOUND', `Run ${runId} was not found.`);
    }
    if (this.activeRunId !== runId || !this.activeAbortController) {
      throw new HttpError(
        409,
        'RUN_NOT_ACTIVE',
        'Only the currently active scan can be cancelled.',
      );
    }
    this.activeAbortController.abort();
    const updated: RunRecord = {
      ...existing,
      currentStep: 'Cancelling active scan and cleaning up browser resources...',
    };
    await this.repository.updateRun(updated).catch(() => undefined);
    return updated;
  }

  getActiveRunId(): string | null {
    return this.activeRunId;
  }

  async waitForIdle(): Promise<void> {
    if (this.activeRunPromise) {
      await this.activeRunPromise;
    }
  }

  private assertNoActiveRun(): void {
    if (this.activeRunId !== null) {
      throw new HttpError(
        409,
        'SCAN_IN_PROGRESS',
        'Another scan is currently executing. Wait for it to finish before starting a new one.',
        { activeRunId: this.activeRunId },
      );
    }
  }

  async startDemoRun(
    targetId: DemoTargetId,
    accessibility?: AccessibilityConfig,
    responsive?: ResponsiveConfig,
    _scanPlan?: ScanPlanRequest,
    crossBrowser?: CrossBrowserConfig,
    performance?: PerformanceConfig,
  ): Promise<RunRecord> {
    this.assertNoActiveRun();

    const target = getDemoTargetById(targetId);
    const targetUrl = resolveDemoTargetUrl(targetId, this.demoSiteOrigin);
    const runId = randomUUID();
    const createdAt = new Date().toISOString();
    const demoLimits: ScanLimitsSnapshot = {
      ...this.externalScanLimits,
      navigationTimeoutMs: this.navigationTimeoutMs,
      observationWindowMs: DEFAULT_DEMO_OBSERVATION_MS,
      runTimeoutMs: this.runTimeoutMs,
    };

    const initialRun: RunRecord = {
      id: runId,
      scanKind: 'single_page',
      sourceType: 'demo_fixture',
      targetId: target.id,
      crawlFixtureId: null,
      targetName: target.name,
      targetUrl,
      isControlledFixture: true,
      authorizationConfirmed: false,
      executionStatus: 'queued',
      siteOutcome: null,
      inspectionCoverage: 'legacy_unknown',
      coverageSummary: null,
      terminationReason: null,
      renderSignals: null,
      currentStep: 'Queued for browser execution',
      createdAt,
      startedAt: null,
      completedAt: null,
      totalDurationMs: null,
      page: {
        requestedUrl: targetUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs: null,
        observationDurationMs: 0,
        redirectCount: 0,
      },
      redirectChain: [],
      scanLimits: demoLimits,
      crawlConfig: null,
      crawlLimits: null,
      crawlProgress: null,
      crawlPages: [],
      linkSummary: null,
      limitations: [],
      findings: [],
      findingCount: 0,
      classificationCounts: emptyClassificationCounts(),
      findingGroupCounts: emptyFindingGroupCounts(),
      severityCounts: emptySeverityCounts(),
      accessibilityConfig: accessibility ?? null,
      accessibilitySummary: null,
      responsiveConfig: responsive ?? null,
      responsiveSummary: null,
      crossBrowserConfig: crossBrowser ?? null,
      crossBrowserSummary: null,
      performanceConfig: performance ?? null,
      performanceSummary: null,
      overallOutcome: null,
      moduleOutcomes: null,
      moduleResults: [],
      scanPlanRequested: null,
      moduleCoverageSummaries: [],
      resourceAccounting: null,
      artifacts: [],
      engineError: null,
    };

    // Reserve the lock before the first await so concurrent requests cannot race past it.
    this.activeRunId = runId;
    this.activeAbortController = new AbortController();
    try {
      await this.repository.createRun(initialRun);
    } catch (error) {
      this.activeRunId = null;
      this.activeAbortController = null;
      throw error;
    }

    this.activeRunPromise = this.executeRunInBackground(
      initialRun,
      targetUrl,
      'allow_demo_origin',
      demoLimits,
      this.activeAbortController.signal,
      accessibility,
      responsive,
      crossBrowser,
      performance,
    );
    return initialRun;
  }

  async startExternalUrlRun(
    rawUrl: string,
    authorized: boolean,
    accessibility?: AccessibilityConfig,
    responsive?: ResponsiveConfig,
    _scanPlan?: ScanPlanRequest,
    crossBrowser?: CrossBrowserConfig,
    performance?: PerformanceConfig,
  ): Promise<RunRecord> {
    if (!this.externalScanEnabled) {
      throw new HttpError(
        503,
        'EXTERNAL_SCANS_DISABLED',
        'External website scanning is currently disabled by server configuration.',
      );
    }

    if (!authorized) {
      throw new HttpError(
        400,
        'AUTHORIZATION_REQUIRED',
        'You must confirm that you own or have explicit permission to scan this website.',
      );
    }

    this.assertNoActiveRun();

    // Synchronous pre-flight validation + DNS check before queueing or launching Chromium.
    const validation = await validateExternalUrlWithDns(rawUrl, {
      allowedPorts: this.externalScanLimits.allowedPorts,
      lookupFn: this.lookupFn,
    });

    if (!validation.ok) {
      throw new HttpError(400, 'URL_POLICY_REJECTED', validation.reason, {
        reasonCode: validation.code,
      });
    }

    // Re-check lock after DNS await so two simultaneous external requests cannot race.
    this.assertNoActiveRun();

    const runId = randomUUID();
    const createdAt = new Date().toISOString();
    const redactedTargetUrl = redactSensitiveUrl(validation.url.toString());

    const initialRun: RunRecord = {
      id: runId,
      scanKind: 'single_page',
      sourceType: 'custom_url',
      targetId: null,
      crawlFixtureId: null,
      targetName: validation.hostname,
      targetUrl: redactedTargetUrl,
      isControlledFixture: false,
      authorizationConfirmed: true,
      executionStatus: 'queued',
      siteOutcome: null,
      inspectionCoverage: 'legacy_unknown',
      coverageSummary: null,
      terminationReason: null,
      renderSignals: null,
      currentStep: 'Queued for guarded external browser scan',
      createdAt,
      startedAt: null,
      completedAt: null,
      totalDurationMs: null,
      page: {
        requestedUrl: redactedTargetUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs: null,
        observationDurationMs: 0,
        redirectCount: 0,
      },
      redirectChain: [],
      scanLimits: this.externalScanLimits,
      crawlConfig: null,
      crawlLimits: null,
      crawlProgress: null,
      crawlPages: [],
      linkSummary: null,
      limitations: [],
      findings: [],
      findingCount: 0,
      classificationCounts: emptyClassificationCounts(),
      findingGroupCounts: emptyFindingGroupCounts(),
      severityCounts: emptySeverityCounts(),
      accessibilityConfig: accessibility ?? null,
      accessibilitySummary: null,
      responsiveConfig: responsive ?? null,
      responsiveSummary: null,
      crossBrowserConfig: crossBrowser ?? null,
      crossBrowserSummary: null,
      performanceConfig: performance ?? null,
      performanceSummary: null,
      overallOutcome: null,
      moduleOutcomes: null,
      moduleResults: [],
      scanPlanRequested: null,
      moduleCoverageSummaries: [],
      resourceAccounting: null,
      artifacts: [],
      engineError: null,
    };

    this.activeRunId = runId;
    this.activeAbortController = new AbortController();
    try {
      await this.repository.createRun(initialRun);
    } catch (error) {
      this.activeRunId = null;
      this.activeAbortController = null;
      throw error;
    }

    this.activeRunPromise = this.executeRunInBackground(
      initialRun,
      validation.url.toString(),
      'strict_public',
      this.externalScanLimits,
      this.activeAbortController.signal,
      accessibility,
      responsive,
      crossBrowser,
      performance,
    );
    return initialRun;
  }

  async startCrawlFixtureRun(
    fixtureId: MultiPageFixtureId,
    config: CrawlConfig,
    accessibility?: AccessibilityConfig,
    responsive?: ResponsiveConfig,
    scanPlan?: ScanPlanRequest,
    crossBrowser?: CrossBrowserConfig,
    performance?: PerformanceConfig,
  ): Promise<RunRecord> {
    this.assertNoActiveRun();
    if (
      fixtureId !== 'multipage-demo' &&
      fixtureId !== 'a11y-multipage-demo' &&
      fixtureId !== 'responsive-multipage-demo' &&
      fixtureId !== 'heavy-multipage-demo' &&
      fixtureId !== 'xb-multipage-demo'
    ) {
      throw new HttpError(400, 'INVALID_FIXTURE', `Unknown crawl fixture: ${fixtureId}`);
    }
    const fixtureMeta =
      fixtureId === 'a11y-multipage-demo'
        ? A11Y_MULTI_PAGE_DEMO_TARGET
        : fixtureId === 'responsive-multipage-demo'
          ? RESPONSIVE_MULTI_PAGE_DEMO_TARGET
          : fixtureId === 'heavy-multipage-demo'
            ? HEAVY_MULTI_PAGE_DEMO_TARGET
            : fixtureId === 'xb-multipage-demo'
              ? XB_MULTI_PAGE_DEMO_TARGET
              : MULTI_PAGE_DEMO_TARGET;
    const startUrl = resolveMultiPageFixtureUrl(this.demoSiteOrigin, fixtureId);
    const stratDefaults = scanPlan?.strategy ? SCAN_STRATEGY_DEFAULTS[scanPlan.strategy] : null;
    const limits = resolveCrawlLimitsSnapshot(config, {
      isDemoFixture: true,
      budgetOverride: scanPlan?.budgetOverride,
      strategyMaxRequests: stratDefaults?.maxRequests,
      strategyMaxTransferBytes: stratDefaults?.maxTransferBytes,
      strategyMaxCrawlDurationMs: stratDefaults?.maxCrawlDurationMs,
      strategyMaxScreenshotBytes: stratDefaults?.maxTotalScreenshotBytes,
    });
    const runId = randomUUID();
    const createdAt = new Date().toISOString();

    const initialRun: RunRecord = {
      id: runId,
      scanKind: 'site_crawl',
      sourceType: 'demo_fixture',
      targetId: null,
      crawlFixtureId: fixtureId,
      targetName: fixtureMeta.name,
      targetUrl: startUrl,
      isControlledFixture: true,
      authorizationConfirmed: false,
      executionStatus: 'queued',
      siteOutcome: null,
      inspectionCoverage: 'legacy_unknown',
      coverageSummary: null,
      terminationReason: null,
      renderSignals: null,
      currentStep: 'Queued for multi-page controlled fixture crawl',
      createdAt,
      startedAt: null,
      completedAt: null,
      totalDurationMs: null,
      page: {
        requestedUrl: startUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs: null,
        observationDurationMs: 0,
        redirectCount: 0,
      },
      redirectChain: [],
      scanLimits: null,
      crawlConfig: config,
      crawlLimits: limits,
      crawlProgress: emptyCrawlProgress(),
      crawlPages: [],
      linkSummary: emptyLinkCheckSummary(),
      limitations: [],
      findings: [],
      findingCount: 0,
      classificationCounts: emptyClassificationCounts(),
      findingGroupCounts: emptyFindingGroupCounts(),
      severityCounts: emptySeverityCounts(),
      accessibilityConfig: accessibility ?? null,
      accessibilitySummary: null,
      responsiveConfig: responsive ?? null,
      responsiveSummary: null,
      crossBrowserConfig: crossBrowser ?? null,
      crossBrowserSummary: null,
      performanceConfig: performance ?? null,
      performanceSummary: null,
      overallOutcome: null,
      moduleOutcomes: null,
      moduleResults: [],
      scanPlanRequested: null,
      moduleCoverageSummaries: [],
      resourceAccounting: null,
      artifacts: [],
      engineError: null,
    };

    this.activeRunId = runId;
    this.activeAbortController = new AbortController();
    try {
      await this.repository.createRun(initialRun);
    } catch (error) {
      this.activeRunId = null;
      this.activeAbortController = null;
      throw error;
    }

    this.activeRunPromise = this.executeCrawlInBackground(
      initialRun,
      startUrl,
      'allow_demo_origin',
      config,
      true,
      this.activeAbortController.signal,
      accessibility,
      responsive,
      scanPlan,
      crossBrowser,
      performance,
    );
    return initialRun;
  }

  async startExternalCrawlRun(
    rawUrl: string,
    authorized: boolean,
    config: CrawlConfig,
    accessibility?: AccessibilityConfig,
    responsive?: ResponsiveConfig,
    scanPlan?: ScanPlanRequest,
    crossBrowser?: CrossBrowserConfig,
    performance?: PerformanceConfig,
  ): Promise<RunRecord> {
    if (!this.externalScanEnabled || !this.siteCrawlEnabled) {
      throw new HttpError(
        503,
        'SITE_CRAWL_DISABLED',
        'External website-wide crawling is currently disabled by server configuration.',
      );
    }
    if (!authorized) {
      throw new HttpError(
        400,
        'AUTHORIZATION_REQUIRED',
        'You must confirm authorization covering the full intended crawl scope.',
      );
    }
    this.assertNoActiveRun();

    const stratDefaults = scanPlan?.strategy ? SCAN_STRATEGY_DEFAULTS[scanPlan.strategy] : null;
    const limits = resolveCrawlLimitsSnapshot(config, {
      isDemoFixture: false,
      budgetOverride: scanPlan?.budgetOverride,
      strategyMaxRequests: stratDefaults?.maxRequests,
      strategyMaxTransferBytes: stratDefaults?.maxTransferBytes,
      strategyMaxCrawlDurationMs: stratDefaults?.maxCrawlDurationMs,
      strategyMaxScreenshotBytes: stratDefaults?.maxTotalScreenshotBytes,
    });
    const validation = await validateExternalUrlWithDns(rawUrl, {
      allowedPorts: limits.allowedPorts,
      lookupFn: this.lookupFn,
    });
    if (!validation.ok) {
      throw new HttpError(400, 'URL_POLICY_REJECTED', validation.reason, {
        reasonCode: validation.code,
      });
    }
    this.assertNoActiveRun();

    const runId = randomUUID();
    const createdAt = new Date().toISOString();
    const redactedTargetUrl = redactSensitiveUrl(validation.url.toString());

    const initialRun: RunRecord = {
      id: runId,
      scanKind: 'site_crawl',
      sourceType: 'custom_url',
      targetId: null,
      crawlFixtureId: null,
      targetName: validation.hostname,
      targetUrl: redactedTargetUrl,
      isControlledFixture: false,
      authorizationConfirmed: true,
      executionStatus: 'queued',
      siteOutcome: null,
      inspectionCoverage: 'legacy_unknown',
      coverageSummary: null,
      terminationReason: null,
      renderSignals: null,
      currentStep: 'Queued for guarded website-wide crawl',
      createdAt,
      startedAt: null,
      completedAt: null,
      totalDurationMs: null,
      page: {
        requestedUrl: redactedTargetUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs: null,
        observationDurationMs: 0,
        redirectCount: 0,
      },
      redirectChain: [],
      scanLimits: null,
      crawlConfig: config,
      crawlLimits: limits,
      crawlProgress: emptyCrawlProgress(),
      crawlPages: [],
      linkSummary: emptyLinkCheckSummary(),
      limitations: [],
      findings: [],
      findingCount: 0,
      classificationCounts: emptyClassificationCounts(),
      findingGroupCounts: emptyFindingGroupCounts(),
      severityCounts: emptySeverityCounts(),
      accessibilityConfig: accessibility ?? null,
      accessibilitySummary: null,
      responsiveConfig: responsive ?? null,
      responsiveSummary: null,
      crossBrowserConfig: crossBrowser ?? null,
      crossBrowserSummary: null,
      performanceConfig: performance ?? null,
      performanceSummary: null,
      overallOutcome: null,
      moduleOutcomes: null,
      moduleResults: [],
      scanPlanRequested: null,
      moduleCoverageSummaries: [],
      resourceAccounting: null,
      artifacts: [],
      engineError: null,
    };

    this.activeRunId = runId;
    this.activeAbortController = new AbortController();
    try {
      await this.repository.createRun(initialRun);
    } catch (error) {
      this.activeRunId = null;
      this.activeAbortController = null;
      throw error;
    }

    this.activeRunPromise = this.executeCrawlInBackground(
      initialRun,
      validation.url.toString(),
      'strict_public',
      config,
      false,
      this.activeAbortController.signal,
      accessibility,
      responsive,
      scanPlan,
      crossBrowser,
      performance,
    );
    return initialRun;
  }

  private async executeCrawlInBackground(
    initialRun: RunRecord,
    startUrl: string,
    urlPolicy: UrlPolicyMode,
    config: CrawlConfig,
    isDemoFixture: boolean,
    abortSignal: AbortSignal,
    accessibility?: AccessibilityConfig,
    responsive?: ResponsiveConfig,
    scanPlan?: ScanPlanRequest,
    crossBrowser?: CrossBrowserConfig,
    performance?: PerformanceConfig,
  ): Promise<void> {
    const startedAt = new Date().toISOString();
    let latestRun: RunRecord = {
      ...initialRun,
      executionStatus: 'running',
      startedAt,
      currentStep: 'Initializing website-wide crawl',
    };
    let finished = false;
    let lastProgressWriteMs = 0;
    let lastPersistedAttempted = -1;
    let lastPersistedLinks = -1;

    try {
      await this.repository.updateRun(latestRun);

      const crawlResult = await this.crawlExecutor({
        runId: initialRun.id,
        startUrl,
        urlPolicy,
        config,
        accessibility,
        responsive,
        crossBrowser,
        performance,
        scanPlan,
        isDemoFixture,
        respectRobotsTxt: true,
        lookupFn: this.lookupFn,
        abortSignal,
        onProgress: (progress, step, liveCounts) => {
          if (finished) return;
          latestRun = {
            ...latestRun,
            crawlProgress: progress,
            currentStep: step,
            ...(liveCounts
              ? {
                  classificationCounts: liveCounts.classificationCounts,
                  findingGroupCounts: liveCounts.findingGroupCounts,
                }
              : {}),
          };
          const now = Date.now();
          const meaningfulChange =
            progress.pagesAttempted !== lastPersistedAttempted ||
            progress.linksChecked !== lastPersistedLinks;
          if (meaningfulChange || now - lastProgressWriteMs >= 500) {
            lastProgressWriteMs = now;
            lastPersistedAttempted = progress.pagesAttempted;
            lastPersistedLinks = progress.linksChecked;
            void this.repository.updateRun(latestRun).catch((err: unknown) => {
              console.warn('[api] Failed to persist crawl progress:', err);
            });
          }
        },
        onPageCompleted: async (
          pageRecord,
          screenshot,
          progress,
          liveCounts,
          elementScreenshots,
        ) => {
          if (finished) return;
          if (screenshot) {
            await this.repository
              .saveScreenshotArtifact({
                runId: initialRun.id,
                artifactId: screenshot.id,
                buffer: screenshot.buffer,
                width: screenshot.width,
                height: screenshot.height,
                capturedAt: screenshot.capturedAt,
              })
              .catch((err: unknown) => {
                console.warn('[api] Failed to persist crawled page screenshot:', err);
              });
          }
          if (elementScreenshots && elementScreenshots.length > 0) {
            for (const crop of elementScreenshots) {
              await this.repository
                .saveScreenshotArtifact({
                  runId: initialRun.id,
                  artifactId: crop.id,
                  buffer: crop.buffer,
                  width: crop.width,
                  height: crop.height,
                  capturedAt: crop.capturedAt,
                })
                .catch(() => undefined);
            }
          }
          await this.repository.saveCrawlPage(pageRecord).catch((err: unknown) => {
            console.warn('[api] Failed to persist crawled page record:', err);
          });
          latestRun = {
            ...latestRun,
            crawlProgress: progress,
            ...(liveCounts
              ? {
                  classificationCounts: liveCounts.classificationCounts,
                  findingGroupCounts: liveCounts.findingGroupCounts,
                }
              : {}),
            crawlPages: [
              ...latestRun.crawlPages,
              {
                pageId: pageRecord.pageId,
                requestedUrl: pageRecord.requestedUrl,
                finalUrl: pageRecord.finalUrl,
                depth: pageRecord.depth,
                sourceUrls: pageRecord.sourceUrls,
                pageTitle: pageRecord.pageTitle,
                httpStatus: pageRecord.httpStatus,
                executionStatus: pageRecord.executionStatus,
                siteOutcome: pageRecord.siteOutcome,
                inspectionCoverage: pageRecord.inspectionCoverage,
                detectedIssues: pageRecord.detectedIssues,
                potentialIssues: pageRecord.potentialIssues,
                scanLimitations: pageRecord.scanLimitations,
                informational: pageRecord.informational,
                brokenLinksOnPage: pageRecord.brokenLinksOnPage,
                loadDurationMs: pageRecord.loadDurationMs,
                totalDurationMs: pageRecord.totalDurationMs,
                redirectCount: pageRecord.redirectCount,
                hasScreenshot: pageRecord.hasScreenshot,
                screenshotArtifactId: pageRecord.screenshotArtifactId,
                errorMessage: pageRecord.errorMessage,
              },
            ],
          };
          await this.repository.updateRun(latestRun).catch(() => undefined);
        },
      });

      finished = true;
      await this.repository.saveCrawlLinks(crawlResult.linksPayload);
      await this.repository.saveCrawlGroups({
        runId: initialRun.id,
        counts: crawlResult.findingGroupCounts,
        groups: crawlResult.findingGroups,
      });
      if (crawlResult.accessibilityPayload) {
        await this.repository.saveAccessibilityReport(crawlResult.accessibilityPayload);
      }
      if (crawlResult.responsiveScreenshots && crawlResult.responsiveScreenshots.length > 0) {
        for (const shot of crawlResult.responsiveScreenshots) {
          await this.repository
            .saveScreenshotArtifact({
              runId: initialRun.id,
              artifactId: shot.id,
              buffer: shot.buffer,
              width: shot.width,
              height: shot.height,
              capturedAt: shot.capturedAt,
            })
            .catch(() => undefined);
        }
      }
      if (crawlResult.responsivePayload) {
        await this.repository.saveResponsiveReport(crawlResult.responsivePayload);
      }
      if (crawlResult.crossBrowserScreenshots && crawlResult.crossBrowserScreenshots.length > 0) {
        for (const shot of crawlResult.crossBrowserScreenshots) {
          await this.repository
            .saveScreenshotArtifact({
              runId: initialRun.id,
              artifactId: shot.id,
              buffer: shot.buffer,
              width: shot.width,
              height: shot.height,
              capturedAt: shot.capturedAt,
            })
            .catch(() => undefined);
        }
      }
      if (crawlResult.crossBrowserPayload) {
        await this.repository.saveCrossBrowserReport(crawlResult.crossBrowserPayload);
      }
      if (crawlResult.performancePayload) {
        await this.repository.savePerformanceReport(crawlResult.performancePayload);
      }

      const firstPage = crawlResult.pageSummaries[0];
      const finalRun: RunRecord = {
        ...latestRun,
        executionStatus: crawlResult.executionStatus,
        siteOutcome: crawlResult.siteOutcome,
        inspectionCoverage: crawlResult.inspectionCoverage,
        coverageSummary: crawlResult.coverageSummary,
        terminationReason: crawlResult.terminationReason,
        currentStep:
          crawlResult.executionStatus === 'cancelled'
            ? 'Crawl cancelled (partial results saved)'
            : crawlResult.executionStatus === 'engine_error'
              ? 'Stopped due to crawler engine error'
              : `Crawl finished (${crawlResult.terminationReason.replace(/_/g, ' ')})`,
        startedAt: crawlResult.startedAt,
        completedAt: crawlResult.completedAt,
        totalDurationMs: crawlResult.totalDurationMs,
        page: {
          requestedUrl: latestRun.targetUrl,
          finalUrl: firstPage?.finalUrl ?? null,
          navigationSucceeded: Boolean(
            firstPage && firstPage.httpStatus !== null && firstPage.httpStatus < 400,
          ),
          httpStatus: firstPage?.httpStatus ?? null,
          pageTitle: firstPage?.pageTitle ?? null,
          loadDurationMs: firstPage?.loadDurationMs ?? null,
          observationDurationMs: 0,
          redirectCount: firstPage?.redirectCount ?? 0,
        },
        crawlConfig: crawlResult.crawlConfig,
        crawlLimits: crawlResult.crawlLimits,
        crawlProgress: crawlResult.crawlProgress,
        crawlPages: crawlResult.pageSummaries,
        linkSummary: crawlResult.linksPayload.summary,
        limitations: crawlResult.limitations,
        findings: crawlResult.findings,
        findingCount: crawlResult.findings.length,
        classificationCounts: crawlResult.classificationCounts,
        findingGroupCounts: crawlResult.findingGroupCounts,
        severityCounts: countSeverities(crawlResult.findings),
        accessibilitySummary: crawlResult.accessibilitySummary,
        responsiveSummary: crawlResult.responsiveSummary,
        crossBrowserSummary: crawlResult.crossBrowserSummary,
        performanceSummary: crawlResult.performanceSummary,
        overallOutcome: crawlResult.overallOutcome,
        moduleOutcomes: crawlResult.moduleOutcomes,
        moduleResults: crawlResult.moduleResults,
        scanPlanRequested: crawlResult.scanPlanRequested,
        moduleCoverageSummaries: crawlResult.moduleCoverageSummaries,
        resourceAccounting: crawlResult.resourceAccounting,
        engineError: crawlResult.engineError,
      };
      await this.repository.updateRun(finalRun);
    } catch (error: unknown) {
      finished = true;
      const completedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      const hasPartial = latestRun.crawlPages.length > 0;
      await this.repository
        .updateRun({
          ...latestRun,
          executionStatus: 'engine_error',
          terminationReason: 'engine_error',
          siteOutcome: hasPartial ? 'inconclusive' : null,
          inspectionCoverage: hasPartial ? 'partial' : 'unusable',
          coverageSummary: 'Crawler orchestration failed unexpectedly.',
          currentStep: 'Stopped due to unexpected API error',
          completedAt,
          totalDurationMs: Date.now() - Date.parse(startedAt),
          engineError: {
            code: 'API_CRAWL_ORCHESTRATION_ERROR',
            message: message.slice(0, 1000),
            timestamp: completedAt,
          },
        })
        .catch((err: unknown) => {
          console.error('[api] Failed to persist failed crawl record:', err);
        });
    } finally {
      this.activeRunId = null;
      this.activeAbortController = null;
      this.activeRunPromise = null;
    }
  }

  private async executeRunInBackground(
    initialRun: RunRecord,
    executionUrl: string,
    urlPolicy: UrlPolicyMode,
    limits: ScanLimitsSnapshot,
    abortSignal: AbortSignal,
    accessibility?: AccessibilityConfig,
    responsive?: ResponsiveConfig,
    crossBrowser?: CrossBrowserConfig,
    performance?: PerformanceConfig,
  ): Promise<void> {
    const startedAt = new Date().toISOString();
    let latestRun: RunRecord = {
      ...initialRun,
      executionStatus: 'running',
      startedAt,
      currentStep: 'Starting testing engine',
    };

    let finished = false;
    const persistStep = (step: string) => {
      if (finished) {
        return;
      }
      latestRun = { ...latestRun, currentStep: step };
      void this.repository.updateRun(latestRun).catch((err: unknown) => {
        console.warn('[api] Failed to persist step update:', err);
      });
    };

    try {
      await this.repository.updateRun(latestRun);

      const engineResult = await this.scanExecutor({
        runId: initialRun.id,
        targetUrl: executionUrl,
        urlPolicy,
        navigationTimeoutMs: limits.navigationTimeoutMs,
        observationWindowMs: limits.observationWindowMs,
        screenshotTimeoutMs: this.screenshotTimeoutMs,
        runTimeoutMs: limits.runTimeoutMs,
        limits,
        accessibility,
        responsive,
        crossBrowser,
        performance,
        lookupFn: this.lookupFn,
        abortSignal,
        onStep: persistStep,
      });

      finished = true;

      const artifacts: ArtifactMetadata[] = [];
      const findings = [...engineResult.findings];
      let siteOutcome = engineResult.siteOutcome;

      if (engineResult.elementScreenshots.length > 0) {
        for (const crop of engineResult.elementScreenshots) {
          await this.repository
            .saveScreenshotArtifact({
              runId: initialRun.id,
              artifactId: crop.id,
              buffer: crop.buffer,
              width: crop.width,
              height: crop.height,
              capturedAt: crop.capturedAt,
            })
            .catch(() => undefined);
        }
      }
      if (engineResult.accessibilityPayload) {
        await this.repository.saveAccessibilityReport(engineResult.accessibilityPayload);
      }
      if (engineResult.responsiveScreenshots && engineResult.responsiveScreenshots.length > 0) {
        for (const shot of engineResult.responsiveScreenshots) {
          await this.repository
            .saveScreenshotArtifact({
              runId: initialRun.id,
              artifactId: shot.id,
              buffer: shot.buffer,
              width: shot.width,
              height: shot.height,
              capturedAt: shot.capturedAt,
            })
            .catch(() => undefined);
        }
      }
      if (engineResult.responsivePayload) {
        await this.repository.saveResponsiveReport(engineResult.responsivePayload);
      }
      if (engineResult.crossBrowserScreenshots && engineResult.crossBrowserScreenshots.length > 0) {
        for (const shot of engineResult.crossBrowserScreenshots) {
          await this.repository
            .saveScreenshotArtifact({
              runId: initialRun.id,
              artifactId: shot.id,
              buffer: shot.buffer,
              width: shot.width,
              height: shot.height,
              capturedAt: shot.capturedAt,
            })
            .catch(() => undefined);
        }
      }
      if (engineResult.crossBrowserPayload) {
        await this.repository.saveCrossBrowserReport(engineResult.crossBrowserPayload);
      }
      if (engineResult.performancePayload) {
        await this.repository.savePerformanceReport(engineResult.performancePayload);
      }

      if (engineResult.screenshot) {
        try {
          const savedArtifact = await this.repository.saveScreenshotArtifact({
            runId: initialRun.id,
            artifactId: engineResult.screenshot.id,
            buffer: engineResult.screenshot.buffer,
            width: engineResult.screenshot.width,
            height: engineResult.screenshot.height,
            capturedAt: engineResult.screenshot.capturedAt,
          });
          artifacts.push(savedArtifact);
        } catch (storageError: unknown) {
          const message =
            storageError instanceof Error ? storageError.message : String(storageError);
          findings.push({
            id: randomUUID(),
            runId: initialRun.id,
            module: 'screenshot',
            category: 'evidence_error',
            classification: 'scan_limitation',
            severity: 'high',
            severityReason: 'Required screenshot evidence could not be written to local storage.',
            confidence: 'directly_observed',
            fingerprint: null,
            sourceOrigin: null,
            sourceResource: initialRun.targetUrl,
            pageUrl: initialRun.targetUrl,
            frameContext: 'main',
            isThirdPartySource: false,
            diagnostic: null,
            title: 'Failed to persist screenshot evidence',
            description: 'Screenshot was captured but could not be written to local storage.',
            affectedUrl: initialRun.targetUrl,
            evidence: { errorMessage: message.slice(0, 500) },
            groupingReason: null,
            relatedEvents: [],
            isConfirmedSiteDefect: false,
            timestamp: new Date().toISOString(),
            screenshotArtifactId: null,
          });
          if (engineResult.executionStatus === 'completed') {
            siteOutcome = findings.some((f) => f.classification === 'detected_issue')
              ? 'issues_found'
              : 'inconclusive';
          }
        }
      }

      const finalRun: RunRecord = {
        ...latestRun,
        executionStatus: engineResult.executionStatus,
        siteOutcome,
        inspectionCoverage: engineResult.inspectionCoverage,
        coverageSummary: engineResult.coverageSummary,
        renderSignals: engineResult.renderSignals,
        currentStep:
          engineResult.executionStatus === 'cancelled'
            ? 'Scan cancelled'
            : engineResult.executionStatus === 'engine_error'
              ? 'Stopped due to engine error'
              : 'Scan completed',
        terminationReason:
          engineResult.executionStatus === 'cancelled'
            ? 'cancelled'
            : engineResult.executionStatus === 'engine_error'
              ? 'engine_error'
              : 'queue_exhausted',
        startedAt: engineResult.startedAt,
        completedAt: engineResult.completedAt,
        totalDurationMs: engineResult.totalDurationMs,
        page: engineResult.page,
        redirectChain: engineResult.redirectChain,
        scanLimits: engineResult.scanLimits,
        limitations: engineResult.limitations,
        findings,
        findingCount: findings.length,
        classificationCounts: countClassifications(findings),
        findingGroupCounts: buildFindingGroups(findings, initialRun.targetUrl).counts,
        severityCounts: countSeverities(findings),
        accessibilitySummary: engineResult.accessibilitySummary,
        responsiveSummary: engineResult.responsiveSummary,
        crossBrowserSummary: engineResult.crossBrowserSummary,
        performanceSummary: engineResult.performanceSummary,
        overallOutcome: engineResult.overallOutcome,
        moduleOutcomes: engineResult.moduleOutcomes,
        moduleResults: engineResult.moduleResults,
        resourceAccounting: engineResult.resourceAccounting,
        artifacts,
        engineError: engineResult.engineError,
      };

      await this.repository.updateRun(finalRun);
    } catch (error: unknown) {
      finished = true;
      const completedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      const failedRun: RunRecord = {
        ...latestRun,
        executionStatus: 'engine_error',
        siteOutcome: null,
        inspectionCoverage: 'unusable',
        coverageSummary: 'Testing engine orchestration stopped due to an unexpected API error.',
        currentStep: 'Stopped due to unexpected API error',
        completedAt,
        totalDurationMs: Date.now() - Date.parse(startedAt),
        engineError: {
          code: 'API_ORCHESTRATION_ERROR',
          message: message.slice(0, 1000),
          timestamp: completedAt,
        },
      };
      await this.repository.updateRun(failedRun).catch((persistErr: unknown) => {
        console.error('[api] Failed to persist engine_error record:', persistErr);
      });
    } finally {
      this.activeRunId = null;
      this.activeAbortController = null;
      this.activeRunPromise = null;
    }
  }

  async listRuns(): Promise<RunSummary[]> {
    return this.repository.listRuns();
  }

  async getRun(runId: string): Promise<RunRecord | null> {
    return this.repository.getRun(runId);
  }

  async getCrawlPage(runId: string, pageId: string): Promise<CrawlPageRecord | null> {
    return this.repository.getCrawlPage(runId, pageId);
  }

  async getCrawlLinks(
    runId: string,
    filters: { status?: string; q?: string } = {},
  ): Promise<CrawlLinksPayload | null> {
    const payload = await this.repository.getCrawlLinks(runId);
    if (!payload) return null;
    const statusFilter = filters.status?.trim().toLowerCase();
    const queryFilter = filters.q?.trim().toLowerCase();
    const match = (item: { destinationUrl: string; status: string; skipReason: string | null }) => {
      if (statusFilter && statusFilter !== 'all') {
        if (statusFilter === 'out_of_scope') {
          if (item.skipReason !== 'out_of_scope') return false;
        } else if (item.status !== statusFilter) {
          return false;
        }
      }
      if (queryFilter && !item.destinationUrl.toLowerCase().includes(queryFilter)) {
        return false;
      }
      return true;
    };
    return {
      ...payload,
      groups: payload.groups.filter(match),
      skippedLinks: payload.skippedLinks.filter(match),
      outOfScopeLinks: payload.outOfScopeLinks.filter(match),
    };
  }

  async getCrawlGroups(
    runId: string,
    filters: {
      classification?: string;
      severity?: string;
      category?: string;
      confidence?: string;
      page?: string;
      q?: string;
    } = {},
  ): Promise<CrawlGroupsPayload | null> {
    const payload = await this.repository.getCrawlGroups(runId);
    if (!payload) return null;
    const clsFilter = filters.classification?.trim().toLowerCase();
    const sevFilter = filters.severity?.trim().toLowerCase();
    const catFilter = filters.category?.trim().toLowerCase();
    const confFilter = filters.confidence?.trim().toLowerCase();
    const pageFilter = filters.page?.trim().toLowerCase();
    const q = filters.q?.trim().toLowerCase();
    const filtered = payload.groups.filter((g) => {
      if (clsFilter && clsFilter !== 'all' && g.classification.toLowerCase() !== clsFilter) {
        return false;
      }
      if (sevFilter && sevFilter !== 'all' && g.severity.toLowerCase() !== sevFilter) return false;
      if (catFilter && catFilter !== 'all' && g.category.toLowerCase() !== catFilter) return false;
      if (confFilter && confFilter !== 'all' && g.confidence.toLowerCase() !== confFilter) {
        return false;
      }
      if (
        pageFilter &&
        pageFilter !== 'all' &&
        !g.affectedPages.some((p) => p.toLowerCase().includes(pageFilter))
      ) {
        return false;
      }
      if (q && !`${g.title} ${g.description} ${g.sourceResource ?? ''}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    return {
      ...payload,
      groups: filtered,
    };
  }

  async getAccessibilityReport(
    runId: string,
    filters: {
      bucket?: string;
      severity?: string;
      ruleId?: string;
      wcagLevel?: string;
      page?: string;
      q?: string;
    } = {},
  ): Promise<AccessibilityRunPayload | null> {
    const payload = await this.repository.getAccessibilityReport(runId);
    if (!payload) return null;
    const bucket = filters.bucket?.trim().toLowerCase();
    const sev = filters.severity?.trim().toLowerCase();
    const ruleId = filters.ruleId?.trim().toLowerCase();
    const wcagLevel = filters.wcagLevel?.trim().toUpperCase();
    const page = filters.page?.trim().toLowerCase();
    const q = filters.q?.trim().toLowerCase();

    const groups = payload.groups.filter((g) => {
      if (bucket && bucket !== 'all' && g.bucket !== bucket) return false;
      if (sev && sev !== 'all' && g.mappedSeverity !== sev) return false;
      if (ruleId && ruleId !== 'all' && g.ruleId.toLowerCase() !== ruleId) return false;
      if (wcagLevel && wcagLevel !== 'ALL' && (g.wcagLevel ?? '') !== wcagLevel) return false;
      if (page && page !== 'all' && !g.affectedPages.some((p) => p.toLowerCase().includes(page))) {
        return false;
      }
      if (
        q &&
        !`${g.ruleId} ${g.title} ${g.description} ${g.wcagCriteria.join(' ')}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
    return { ...payload, groups };
  }

  async getResponsiveReport(
    runId: string,
    filters: {
      viewport?: string;
      severity?: string;
      classification?: string;
      checkId?: string;
      page?: string;
      q?: string;
    } = {},
  ): Promise<ResponsiveRunPayload | null> {
    const payload = await this.repository.getResponsiveReport(runId);
    if (!payload) return null;
    const viewport = filters.viewport?.trim().toLowerCase();
    const sev = filters.severity?.trim().toLowerCase();
    const cls = filters.classification?.trim().toLowerCase();
    const checkId = filters.checkId?.trim().toLowerCase();
    const page = filters.page?.trim().toLowerCase();
    const q = filters.q?.trim().toLowerCase();

    const groups = payload.groups.filter((g) => {
      if (viewport && viewport !== 'all' && !g.affectedViewports.includes(viewport as never)) {
        return false;
      }
      if (sev && sev !== 'all' && g.severity !== sev) return false;
      if (cls && cls !== 'all' && g.classification !== cls) return false;
      if (checkId && checkId !== 'all' && g.checkId !== checkId) return false;
      if (page && page !== 'all' && !g.affectedPages.some((p) => p.toLowerCase().includes(page))) {
        return false;
      }
      if (
        q &&
        !`${g.checkId} ${g.title} ${g.description} ${g.selectorSignature}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return { ...payload, groups };
  }

  async getCrossBrowserReport(
    runId: string,
    filters: {
      engine?: string;
      severity?: string;
      classification?: string;
      checkId?: string;
      page?: string;
      q?: string;
    } = {},
  ): Promise<CrossBrowserRunPayload | null> {
    const payload = await this.repository.getCrossBrowserReport(runId);
    if (!payload) return null;
    const engine = filters.engine?.trim().toLowerCase();
    const sev = filters.severity?.trim().toLowerCase();
    const cls = filters.classification?.trim().toLowerCase();
    const checkId = filters.checkId?.trim().toLowerCase();
    const page = filters.page?.trim().toLowerCase();
    const q = filters.q?.trim().toLowerCase();

    const groups = payload.groups.filter((g) => {
      if (engine && engine !== 'all' && !g.affectedEngines.includes(engine as never)) {
        return false;
      }
      if (sev && sev !== 'all' && g.severity !== sev) return false;
      if (cls && cls !== 'all' && g.classification !== cls) return false;
      if (checkId && checkId !== 'all' && g.checkId !== checkId) return false;
      if (page && page !== 'all' && !g.affectedPages.some((p) => p.toLowerCase().includes(page))) {
        return false;
      }
      if (
        q &&
        !`${g.checkId} ${g.title} ${g.description} ${g.signature}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return { ...payload, groups };
  }

  async getPerformanceReport(
    runId: string,
    filters: {
      profile?: string;
      category?: string;
      classification?: string;
      severity?: string;
      page?: string;
      q?: string;
    } = {},
  ): Promise<PerformanceRunPayload | null> {
    const payload = await this.repository.getPerformanceReport(runId);
    if (!payload) return null;
    const profile = filters.profile?.trim().toLowerCase();
    const category = filters.category?.trim().toLowerCase();
    const cls = filters.classification?.trim().toLowerCase();
    const sev = filters.severity?.trim().toLowerCase();
    const page = filters.page?.trim().toLowerCase();
    const q = filters.q?.trim().toLowerCase();

    const groups = payload.groups.filter((g) => {
      if (profile && profile !== 'all' && !g.affectedProfiles.includes(profile as never)) {
        return false;
      }
      if (category && category !== 'all' && g.category !== category) return false;
      if (cls && cls !== 'all' && g.classification !== cls) return false;
      if (sev && sev !== 'all' && g.severity !== sev) return false;
      if (page && page !== 'all' && !g.affectedPages.some((p) => p.toLowerCase().includes(page))) {
        return false;
      }
      if (
        q &&
        !`${g.auditId} ${g.title} ${g.description} ${g.sampleResources.join(' ')}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
    return { ...payload, groups };
  }

  async getArtifactFilePath(runId: string, artifactId: string): Promise<string | null> {
    const run = await this.repository.getRun(runId);
    if (!run) {
      return null;
    }
    let hasArtifact =
      run.artifacts.some((artifact) => artifact.id === artifactId) ||
      run.crawlPages.some((page) => page.screenshotArtifactId === artifactId);
    if (!hasArtifact && (run.accessibilitySummary?.elementScreenshotsCaptured ?? 0) > 0) {
      const a11y = await this.repository.getAccessibilityReport(runId);
      if (a11y) {
        hasArtifact = a11y.groups.some(
          (g) =>
            g.elements.some((el) => el.elementArtifactId === artifactId) ||
            g.elementSubgroups.some((s) => s.sampleArtifactId === artifactId),
        );
      }
    }
    if (!hasArtifact && (run.responsiveSummary?.screenshotsCaptured ?? 0) > 0) {
      const resp = await this.repository.getResponsiveReport(runId);
      if (resp) {
        hasArtifact = resp.cells.some((c) => c.screenshotArtifactId === artifactId);
      }
    }
    if (!hasArtifact && (run.crossBrowserSummary?.screenshotsCaptured ?? 0) > 0) {
      const xb = await this.repository.getCrossBrowserReport(runId);
      if (xb) {
        hasArtifact = xb.cells.some((c) => c.screenshotArtifactId === artifactId);
      }
    }
    if (!hasArtifact) {
      return null;
    }
    return this.repository.resolveArtifactFilePath(runId, artifactId);
  }
}
