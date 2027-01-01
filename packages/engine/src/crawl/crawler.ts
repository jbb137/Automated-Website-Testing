import { randomUUID } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import {
  ACCESSIBILITY_ELEMENT_SCREENSHOT_CRAWL_CAP,
  computeUnifiedModuleOutcomes,
  countClassifications,
  countSeverities,
  emptyCrawlProgress,
  emptyFindingGroupCounts,
  emptyLinkCheckSummary,
  redactSensitiveUrl,
  resolveResponsiveProfiles,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  type AccessibilityConfig,
  type AccessibilityRunPayload,
  type AccessibilitySummary,
  type BrowserEngineAvailability,
  type BrowserEngineId,
  type BudgetExhaustionKind,
  type ClassificationCounts,
  type CrawlConfig,
  type CrawlLimitsSnapshot,
  type CrawlLinksPayload,
  type CrawlPageRecord,
  type CrawlPageSummary,
  type CrawlProgress,
  type CrossBrowserConfig,
  type CrossBrowserEngineMetrics,
  type CrossBrowserPageEngineCell,
  type CrossBrowserRunPayload,
  type CrossBrowserSummary,
  type EngineError,
  type ExecutionStatus,
  type Finding,
  type FindingGroup,
  type FindingGroupCounts,
  type InspectionCoverage,
  type LinkCheckGroup,
  type LinkSkipReason,
  type LinkSourceRef,
  type ModuleCoverageSummary,
  type PerformanceConfig,
  type PerformancePageProfileCell,
  type PerformanceRunPayload,
  type PerformanceSummary,
  type ResolvedScanPlan,
  type ResourceAccounting,
  type ResponsiveConfig,
  type ResponsiveRunPayload,
  type ResponsiveSummary,
  type RobotsStatus,
  type ScanLimitation,
  type ScanPlanRequest,
  type SiteOutcome,
  type TerminationReason,
  type TestModuleResult,
  type UnifiedModuleOutcomes,
} from '@sitelens/shared';
import {
  buildCrossBrowserRunPayload,
  buildReusedChromiumCell,
  createEmptyEngineMetrics,
  crossBrowserSummaryToModuleResult,
  detectBrowserAvailability,
  getPlaywrightBrowserType,
  makeUnattemptedXbCell,
  makeUnavailableXbCell,
  runCrossBrowserEnginePage,
} from '../cross-browser/index.js';
import {
  buildPerformanceRunPayload,
  createPerformanceEvidenceBudget,
  detectPerformanceAvailability,
  performanceSummaryToModuleResult,
  runGuardedLighthouseAudit,
  type RawLighthouseOpportunity,
} from '../performance/index.js';
import {
  accessibilitySummaryToModuleResult,
  buildAccessibilityRunPayload,
  type AccessibilityPageBundle,
} from '../accessibility/aggregate.js';
import type { ElementCropBudget } from '../accessibility/evidence.js';
import { getBundledAxeInfo } from '../accessibility/runner.js';
import {
  buildResponsiveRunPayload,
  responsiveSummaryToModuleResult,
  type ResponsiveCellBundle,
} from '../responsive/aggregate.js';
import {
  makeUnattemptedCell,
  runSecondaryViewportInspection,
  type ResponsiveScreenshotBudget,
} from '../responsive/runner.js';
import { BudgetExhaustionTracker, budgetExhaustionTitle } from '../diagnostics/budget-summary.js';
import { buildDiagnosticDetails } from '../diagnostics/descriptions.js';
import { buildFindingGroups, computeFindingFingerprint } from '../diagnostics/fingerprint.js';
import { extractOriginSafe } from '../diagnostics/rules.js';
import { assessFindingSeverity } from '../diagnostics/severity-rules.js';
import type { CapturedScreenshot } from '../modules/screenshot.js';
import { inspectPageInBrowser, type EngineRunResult, type UrlPolicyMode } from '../runner.js';
import { buildBrowserLaunchOptions, buildHardenedChromiumArgs } from '../security/browser-guard.js';
import { CrawlBudget } from '../security/crawl-budget.js';
import { startGuardProxy, type GuardProxyHandle } from '../security/guard-proxy.js';
import { validateExternalUrlWithDns, type DnsLookupFn } from '../security/ip-check.js';
import { evaluateLinkEligibility, isUserExcludedPath, safeLinkLabel } from './exclusions.js';
import {
  runBrokenLinkChecks,
  type CrawledDestinationRecord,
  type DiscoveredLinkEntry,
} from './link-checker.js';
import { extractPageLinks, type PageLinksExtraction } from './link-extractor.js';
import { fetchRobotsPolicy, type ParsedRobotsPolicy } from './robots.js';
import {
  buildModuleCoverageSummary,
  resolveScanPlan,
  selectModuleTargetPages,
  type CandidatePageMeta,
} from './scan-planner.js';
import { deriveCrawlScope, isWithinCrawlScope, normalizeDiscoveredUrl } from './url-normalizer.js';

export interface CrawlWebsiteInput {
  runId?: string;
  startUrl: string;
  urlPolicy?: UrlPolicyMode;
  config: CrawlConfig;
  accessibility?: AccessibilityConfig;
  accessibilityTimeoutMs?: number;
  responsive?: ResponsiveConfig;
  responsiveTimeoutMs?: number;
  responsiveSettleDelayMs?: number;
  crossBrowser?: CrossBrowserConfig;
  crossBrowserTimeoutMs?: number;
  crossBrowserObservationMs?: number;
  launchCrossBrowser?: (engine: BrowserEngineId) => Promise<Browser>;
  performance?: PerformanceConfig;
  performanceAuditTimeoutMs?: number;
  scanPlan?: ScanPlanRequest;
  limitsOverride?: Partial<CrawlLimitsSnapshot>;
  abortSignal?: AbortSignal;
  isDemoFixture?: boolean;
  respectRobotsTxt?: boolean;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  onProgress?: (
    progress: CrawlProgress,
    step: string,
    liveCounts?: {
      classificationCounts: ClassificationCounts;
      findingGroupCounts: FindingGroupCounts;
    },
  ) => void | Promise<void>;
  onPageCompleted?: (
    pageRecord: CrawlPageRecord,
    screenshot: CapturedScreenshot | null,
    progress: CrawlProgress,
    liveCounts?: {
      classificationCounts: ClassificationCounts;
      findingGroupCounts: FindingGroupCounts;
    },
    elementScreenshots?: CapturedScreenshot[],
  ) => void | Promise<void>;
}

export interface CrawlWebsiteResult {
  runId: string;
  executionStatus: ExecutionStatus;
  siteOutcome: SiteOutcome | null;
  inspectionCoverage: InspectionCoverage;
  coverageSummary: string;
  terminationReason: TerminationReason;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  crawlConfig: CrawlConfig;
  crawlLimits: CrawlLimitsSnapshot;
  crawlProgress: CrawlProgress;
  pageSummaries: CrawlPageSummary[];
  pageRecords: CrawlPageRecord[];
  linksPayload: CrawlLinksPayload;
  findings: Finding[];
  findingGroups: FindingGroup[];
  findingGroupCounts: FindingGroupCounts;
  classificationCounts: ClassificationCounts;
  limitations: ScanLimitation[];
  accessibilityPayload: AccessibilityRunPayload | null;
  accessibilitySummary: AccessibilitySummary | null;
  elementScreenshots: CapturedScreenshot[];
  responsivePayload: ResponsiveRunPayload | null;
  responsiveSummary: ResponsiveSummary | null;
  responsiveScreenshots: CapturedScreenshot[];
  crossBrowserPayload: CrossBrowserRunPayload | null;
  crossBrowserSummary: CrossBrowserSummary | null;
  crossBrowserScreenshots: CapturedScreenshot[];
  performancePayload: PerformanceRunPayload | null;
  performanceSummary: PerformanceSummary | null;
  overallOutcome: SiteOutcome | null;
  moduleOutcomes: UnifiedModuleOutcomes | null;
  moduleResults: TestModuleResult[];
  scanPlanRequested: ResolvedScanPlan | null;
  moduleCoverageSummaries: ModuleCoverageSummary[];
  resourceAccounting: ResourceAccounting | null;
  engineError: EngineError | null;
}

interface QueueItem {
  url: string;
  normalizedUrl: string;
  depth: number;
  sourceUrls: string[];
}

function delay(ms: number, abortSignal?: AbortSignal): Promise<void> {
  if (ms <= 0 || abortSignal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolveDelay) => {
    const timer = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolveDelay();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolveDelay();
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

function addSourceRef(target: LinkSourceRef[], sourcePageUrl: string, linkText: string): void {
  const existing = target.some(
    (item) => item.sourcePageUrl === sourcePageUrl && item.linkText === linkText,
  );
  if (!existing) {
    target.push({ sourcePageUrl, linkText });
  }
}

export async function crawlWebsite(input: CrawlWebsiteInput): Promise<CrawlWebsiteResult> {
  const runId = input.runId ?? randomUUID();
  const urlPolicy: UrlPolicyMode = input.urlPolicy ?? 'strict_public';
  const isStrictPublic = urlPolicy === 'strict_public';
  const isDemoFixture = input.isDemoFixture ?? !isStrictPublic;
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  const planResult = resolveScanPlan({
    startUrl: input.startUrl,
    config: input.config,
    accessibilityEnabled: Boolean(input.accessibility?.enabled),
    responsive: input.responsive,
    crossBrowser: input.crossBrowser,
    performance: input.performance,
    scanPlanRequest: input.scanPlan,
    isDemoFixture,
    limitsOverride: input.limitsOverride,
  });
  const {
    scanPlan,
    crawlLimits,
    accessibilityCoverage,
    responsiveCoverage,
    crossBrowserCoverage,
    performanceCoverage,
  } = planResult;

  const budget = new CrawlBudget({
    maxRequests: crawlLimits.maxRequests,
    maxTransferBytes: crawlLimits.maxTransferBytes,
    maxDurationMs: crawlLimits.maxCrawlDurationMs,
    maxConnections: Math.max(crawlLimits.maxRequests * 2, 120),
  });

  const budgetTracker = new BudgetExhaustionTracker();
  const budgetFindingByKind = new Map<BudgetExhaustionKind, Finding>();
  const progress: CrawlProgress = emptyCrawlProgress();
  progress.executionStage = 'planning';
  progress.remainingRequests = crawlLimits.maxRequests;
  progress.remainingBytes = crawlLimits.maxTransferBytes;
  progress.remainingDurationMs = crawlLimits.maxCrawlDurationMs;
  const pageSummaries: CrawlPageSummary[] = [];
  const pageRecords: CrawlPageRecord[] = [];
  const aggregatedFindings: Finding[] = [];
  let findingsVersion = 0;
  let groupedVersion = -1;
  const limitationsMap = new Map<string, ScanLimitation>();
  const addLimitation = (lim: ScanLimitation) => {
    limitationsMap.set(lim.code, {
      ...lim,
      message: sanitizeEvidenceText(lim.message),
    });
  };

  if (isStrictPublic) {
    addLimitation({
      code: 'OBSERVATIONAL_ONLY',
      message:
        'Website-wide crawl is observational only: no logins, forms, button clicks, or state-changing requests. Query-string links and hash-based SPA routes are excluded by default.',
    });
  }

  let normalizedStartUrl = input.startUrl;
  let preflightError: string | null = null;
  try {
    const parsedStart = new URL(input.startUrl);
    parsedStart.hash = '';
    if (
      (parsedStart.protocol === 'http:' && parsedStart.port === '80') ||
      (parsedStart.protocol === 'https:' && parsedStart.port === '443')
    ) {
      parsedStart.port = '';
    }
    normalizedStartUrl = parsedStart.toString();
  } catch {
    preflightError = 'Start URL could not be parsed as a valid http:// or https:// address.';
  }

  if (!preflightError && isStrictPublic) {
    const preflight = await validateExternalUrlWithDns(normalizedStartUrl, {
      allowedPorts: crawlLimits.allowedPorts,
      lookupFn: input.lookupFn,
      allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
    });
    if (!preflight.ok) {
      preflightError = preflight.reason;
    }
  }

  if (preflightError) {
    const completedAt = new Date().toISOString();
    addLimitation({ code: 'START_URL_BLOCKED', message: preflightError });
    return {
      runId,
      executionStatus: 'completed',
      siteOutcome: 'inconclusive',
      inspectionCoverage: 'blocked',
      coverageSummary: preflightError,
      terminationReason: 'engine_error',
      startedAt,
      completedAt,
      totalDurationMs: Date.now() - startedAtMs,
      crawlConfig: input.config,
      crawlLimits,
      crawlProgress: progress,
      pageSummaries: [],
      pageRecords: [],
      linksPayload: {
        runId,
        summary: emptyLinkCheckSummary(),
        groups: [],
        skippedLinks: [],
        outOfScopeLinks: [],
      },
      findings: [],
      findingGroups: [],
      findingGroupCounts: emptyFindingGroupCounts(),
      classificationCounts: countClassifications([]),
      limitations: Array.from(limitationsMap.values()),
      accessibilityPayload: null,
      accessibilitySummary: null,
      elementScreenshots: [],
      responsivePayload: null,
      responsiveSummary: null,
      responsiveScreenshots: [],
      crossBrowserPayload: null,
      crossBrowserSummary: null,
      crossBrowserScreenshots: [],
      performancePayload: null,
      performanceSummary: null,
      overallOutcome: 'inconclusive',
      moduleOutcomes: computeUnifiedModuleOutcomes({
        executionStatus: 'completed',
        coreSiteOutcome: 'inconclusive',
        coreInspectionCoverage: 'blocked',
        coreDetectedIssues: 0,
        corePotentialIssues: 0,
        accessibility: null,
        responsive: null,
        crossBrowser: null,
        performance: null,
      }),
      moduleResults: [],
      scanPlanRequested: scanPlan,
      moduleCoverageSummaries: [],
      resourceAccounting: null,
      engineError: null,
    };
  }

  const scope = deriveCrawlScope(normalizedStartUrl);
  const effectiveAllowedPorts = isStrictPublic
    ? crawlLimits.allowedPorts
    : Array.from(new Set([...crawlLimits.allowedPorts, scope.port]));
  const resources: { guardProxy: GuardProxyHandle | null; browser: Browser | null } = {
    guardProxy: null,
    browser: null,
  };

  const queue: QueueItem[] = [
    {
      url: normalizedStartUrl,
      normalizedUrl: normalizedStartUrl,
      depth: 0,
      sourceUrls: [],
    },
  ];
  const queuedOrVisited = new Set<string>([normalizedStartUrl]);
  const redirectAliasToCanonical = new Map<string, string>();
  const crawledDestinationMap = new Map<string, CrawledDestinationRecord>();
  const internalLinkInventory = new Map<string, DiscoveredLinkEntry>();
  const skippedLinkGroups = new Map<string, LinkCheckGroup>();
  const outOfScopeGroups = new Map<string, LinkCheckGroup>();
  let totalDiscoveredLinks = 0;
  let skippedForDepthCount = 0;
  let terminationReason: TerminationReason = 'queue_exhausted';
  let executionStatus: ExecutionStatus = 'completed';
  let engineError: EngineError | null = null;
  let screenshotBytesStored = 0;
  let screenshotLimitNoted = false;
  let extractionTruncatedNoted = false;
  const a11yPageBundles: AccessibilityPageBundle[] = [];
  const a11yAnalyzedCanonicals = new Set<string>();
  const allElementScreenshots: CapturedScreenshot[] = [];
  const responsiveBundles: ResponsiveCellBundle[] = [];
  const responsiveScreenshots: CapturedScreenshot[] = [];
  const responsivePrimaryByCanonical = new Map<string, ResponsiveCellBundle>();
  const responsiveEligibleCandidates: CandidatePageMeta[] = [];
  const responsiveSeenCanonicals = new Set<string>();
  const crossBrowserScreenshots: CapturedScreenshot[] = [];
  const xbPrimaryResultByCanonical = new Map<string, EngineRunResult>();
  const xbEligibleCandidates: CandidatePageMeta[] = [];
  const xbSeenCanonicals = new Set<string>();
  const perfLightweightByCanonical = new Map<string, PerformancePageProfileCell>();
  const perfEligibleCandidates: CandidatePageMeta[] = [];
  const perfSeenCanonicals = new Set<string>();
  const perfEvidenceBudget = createPerformanceEvidenceBudget();
  let perfEvidenceBytesStored = 0;
  let a11yEligibleCount = 0;
  let a11yIntentionallyExcludedCount = 0;
  const a11yExplicitNormalized = new Set<string>();
  if (input.accessibility?.enabled && accessibilityCoverage.mode === 'explicit_urls') {
    for (const raw of accessibilityCoverage.selectedUrls) {
      const n = normalizeDiscoveredUrl(raw, normalizedStartUrl);
      if (n.ok && isWithinCrawlScope(n.url, scope)) {
        a11yExplicitNormalized.add(n.normalizedUrl);
      }
    }
  }
  const elementCropBudget: ElementCropBudget = {
    remainingForCrawl: ACCESSIBILITY_ELEMENT_SCREENSHOT_CRAWL_CAP,
    remainingBytes: crawlLimits.maxTotalScreenshotBytes,
  };

  const recordSkipGroup = (
    map: Map<string, LinkCheckGroup>,
    destinationUrl: string,
    skipReason: LinkSkipReason,
    message: string,
    sourcePageUrl: string,
    linkText: string,
  ) => {
    const redacted = redactSensitiveUrl(destinationUrl);
    const key = `${skipReason}|${redacted}`;
    const existing = map.get(key);
    if (existing) {
      existing.occurrenceCount += 1;
      addSourceRef(existing.sourcePages, sourcePageUrl, linkText);
      return;
    }
    map.set(key, {
      destinationUrl: redacted,
      status: 'skipped',
      skipReason,
      httpStatus: null,
      methodUsed: 'none',
      reusedFromPageInspection: false,
      redirectChain: [],
      sourcePages: [{ sourcePageUrl, linkText }],
      occurrenceCount: 1,
      message,
      timestamp: new Date().toISOString(),
      diagnostic: {},
    });
  };

  let latestGroups: FindingGroup[] = [];
  let latestGroupCounts: FindingGroupCounts = emptyFindingGroupCounts();

  const syncProgressStats = (forceRegroup = false) => {
    const stats = budget.getStats();
    const proxyStats = resources.guardProxy?.getStats();
    progress.elapsedMs = Date.now() - startedAtMs;
    progress.pagesPending = queue.length;
    progress.requestsUsed = stats.requestsUsed;
    progress.bytesTransferred = stats.bytesTransferred;
    progress.screenshotBytesStored = screenshotBytesStored;
    progress.remainingRequests = budget.remainingRequests();
    progress.remainingBytes = budget.remainingBytes();
    progress.remainingDurationMs = budget.remainingMs();
    progress.a11yAnalyzed = a11yAnalyzedCanonicals.size;
    progress.resourceAccounting = budget.toResourceAccounting({
      proxyConnectionsAccepted: proxyStats?.connectionsAccepted ?? 0,
      proxyConnectionsBlocked: proxyStats?.connectionsBlocked ?? 0,
      bytesForwarded: proxyStats?.bytesForwarded ?? 0,
      screenshotBytesStored,
      maxScreenshotBytes: crawlLimits.maxTotalScreenshotBytes,
      performanceEvidenceBytes: perfEvidenceBytesStored,
    });
    progress.budgetExhaustions = budgetTracker.getAll();
    if (forceRegroup || groupedVersion !== findingsVersion) {
      const grouped = buildFindingGroups(aggregatedFindings);
      latestGroups = grouped.groups;
      latestGroupCounts = grouped.counts;
      groupedVersion = findingsVersion;
      progress.detectedIssuesSoFar = latestGroupCounts.detectedIssueGroups;
      progress.potentialIssuesSoFar = latestGroupCounts.potentialIssueGroups;
      progress.limitationsSoFar = latestGroupCounts.scanLimitationGroups;
    }
  };

  const getLiveCounts = () => ({
    classificationCounts: countClassifications(aggregatedFindings),
    findingGroupCounts: { ...latestGroupCounts },
  });

  const upsertBudgetFinding = (
    kind: BudgetExhaustionKind,
    configuredMax: number,
    countedUsage: number,
    affectedPageUrl: string | null,
    resourceUrl: string | null,
    impactSummary: string,
    reasonCode: string,
  ) => {
    const summary = budgetTracker.record({
      kind,
      configuredMax,
      countedUsage,
      affectedPageUrl,
      resourceUrl,
      impactSummary,
    });
    const description = `${summary.impactSummary} (${summary.blockedAttempts} blocked attempt(s) across ${summary.affectedPages.length} page(s)).`;
    const evidence = sanitizeEvidenceRecord({
      reasonCode,
      kind,
      configuredMax: summary.configuredMax,
      countedUsage: summary.countedUsage,
      blockedAttempts: summary.blockedAttempts,
      firstAffectedPage: summary.firstAffectedPage,
      affectedPages: summary.affectedPages,
      sampleResources: summary.sampleResources,
      firstTimestamp: summary.firstTimestamp,
      latestTimestamp: summary.latestTimestamp,
      impactSummary: summary.impactSummary,
      isConfirmedSiteDefect: false,
    });
    const existing = budgetFindingByKind.get(kind);
    if (existing) {
      existing.description = description;
      existing.evidence = evidence;
      existing.diagnostic = buildDiagnosticDetails(existing);
      findingsVersion += 1;
      return;
    }
    const created: Finding = {
      id: randomUUID(),
      runId,
      module: 'policy-guard',
      category: 'resource_limit',
      classification: 'scan_limitation',
      severity: 'info',
      severityReason:
        'Scan-wide resource budget limit reached; related blocked attempts are aggregated as a coverage limitation rather than website defects.',
      confidence: 'directly_observed',
      fingerprint: null,
      sourceOrigin: scope.origin,
      sourceResource: null,
      pageUrl: summary.firstAffectedPage ?? redactSensitiveUrl(normalizedStartUrl),
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
      title: budgetExhaustionTitle(kind),
      description,
      affectedUrl: redactSensitiveUrl(normalizedStartUrl),
      evidence,
      groupingReason:
        'Aggregated scan-wide budget exhaustion limitation so repeated blocked attempts do not inflate finding counts.',
      relatedEvents: [],
      isConfirmedSiteDefect: false,
      timestamp: summary.firstTimestamp,
      screenshotArtifactId: null,
    };
    created.fingerprint = computeFindingFingerprint(created);
    created.diagnostic = buildDiagnosticDetails(created);
    budgetFindingByKind.set(kind, created);
    aggregatedFindings.push(created);
    findingsVersion += 1;
  };

  const addFindingOccurrence = (finding: Finding) => {
    if (finding.category === 'resource_limit') {
      const kind = String(finding.evidence.kind ?? 'request_limit') as BudgetExhaustionKind;
      const existing = budgetFindingByKind.get(kind);
      const summary = budgetTracker.getAll().find((s) => s.kind === kind);
      if (existing && summary) {
        existing.description = `${summary.impactSummary} (${summary.blockedAttempts} blocked attempt(s) across ${summary.affectedPages.length} page(s)).`;
        existing.evidence = sanitizeEvidenceRecord({
          ...existing.evidence,
          configuredMax: summary.configuredMax,
          countedUsage: summary.countedUsage,
          blockedAttempts: summary.blockedAttempts,
          firstAffectedPage: summary.firstAffectedPage,
          affectedPages: summary.affectedPages,
          sampleResources: summary.sampleResources,
          firstTimestamp: summary.firstTimestamp,
          latestTimestamp: summary.latestTimestamp,
          impactSummary: summary.impactSummary,
          isConfirmedSiteDefect: false,
        });
        existing.diagnostic = buildDiagnosticDetails(existing);
        findingsVersion += 1;
        return;
      }
      budgetFindingByKind.set(kind, finding);
    }
    if (!finding.fingerprint) {
      finding.fingerprint = computeFindingFingerprint(finding);
    }
    if (!finding.diagnostic) {
      finding.diagnostic = buildDiagnosticDetails(finding);
    }
    aggregatedFindings.push(finding);
    findingsVersion += 1;
  };

  progress.pagesDiscovered = 1;
  progress.pagesPending = 1;

  try {
    await input.onProgress?.({ ...progress }, 'Starting crawl guard proxy and isolated browser');

    // ALWAYS route BOTH strict_public external crawls AND controlled multi-page fixture crawls
    // through the single guard-proxy + CrawlBudget choke point (fixture uses allowPrivateNetworkForTest=true).
    resources.guardProxy = await startGuardProxy({
      allowedPorts: effectiveAllowedPorts,
      allowedMethods: crawlLimits.allowedMethods,
      maxRequests: crawlLimits.maxRequests,
      maxTransferBytes: crawlLimits.maxTransferBytes,
      budget,
      lookupFn: input.lookupFn,
      allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
    });

    resources.browser = await chromium.launch({
      headless: true,
      args: buildHardenedChromiumArgs(),
      proxy: {
        server: resources.guardProxy.serverUrl,
        username: resources.guardProxy.username,
        password: resources.guardProxy.password,
      },
    });

    // Optional robots.txt fetch (politeness layer on top of explicit authorization).
    let robotsPolicy: ParsedRobotsPolicy = {
      rules: [],
      crawlDelayMs: null,
      isAllowed: () => true,
    };
    let robotsStatus: RobotsStatus = 'not_checked';
    if (input.respectRobotsTxt !== false && !input.abortSignal?.aborted) {
      const robotsRes = await fetchRobotsPolicy({
        origin: scope.origin,
        proxy: resources.guardProxy,
        budget,
        allowedPorts: effectiveAllowedPorts,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
        abortSignal: input.abortSignal,
      });
      robotsStatus = robotsRes.status;
      robotsPolicy = robotsRes.policy;
      progress.robotsStatus = robotsStatus;
      if (robotsRes.message) {
        addLimitation({
          code: `ROBOTS_${robotsRes.status.toUpperCase()}`,
          message: robotsRes.message,
        });
      }
      if (robotsStatus === 'rate_limited') {
        terminationReason = 'rate_limited';
      }
    }

    const effectiveDelayMs = Math.max(
      crawlLimits.requestDelayMs,
      isStrictPublic ? (robotsPolicy.crawlDelayMs ?? 0) : 0,
    );

    // Deterministic sequential BFS crawl loop.
    while (queue.length > 0 && terminationReason === 'queue_exhausted') {
      if (input.abortSignal?.aborted) {
        terminationReason = 'cancelled';
        executionStatus = 'cancelled';
        break;
      }
      if (budget.isTimeExpired()) {
        terminationReason = 'time_limit_reached';
        const msg = `Crawl stopped after reaching the ${Math.round(crawlLimits.maxCrawlDurationMs / 1000)}s duration limit.`;
        addLimitation({ code: 'TIME_LIMIT_REACHED', message: msg });
        upsertBudgetFinding(
          'time_limit',
          crawlLimits.maxCrawlDurationMs,
          budget.getStats().elapsedMs,
          progress.currentPageUrl,
          null,
          msg,
          'TIME_LIMIT_REACHED',
        );
        break;
      }
      if (progress.pagesAttempted >= crawlLimits.maxPagesAttempted) {
        terminationReason = 'page_limit_reached';
        addLimitation({
          code: 'PAGE_LIMIT_REACHED',
          message: `Crawl stopped after attempting the configured maximum of ${crawlLimits.maxPagesAttempted} page(s).`,
        });
        break;
      }
      if (budget.getStats().requestLimitReached) {
        terminationReason = 'request_limit_reached';
        const msg = `Crawl stopped after reaching the crawl-wide limit of ${crawlLimits.maxRequests} outgoing requests.`;
        addLimitation({ code: 'REQUEST_LIMIT_REACHED', message: msg });
        if (!budgetFindingByKind.has('request_limit')) {
          upsertBudgetFinding(
            'request_limit',
            crawlLimits.maxRequests,
            budget.getStats().requestsUsed,
            progress.currentPageUrl,
            null,
            msg,
            'REQUEST_LIMIT_EXCEEDED',
          );
        }
        break;
      }
      if (budget.getStats().byteLimitReached) {
        terminationReason = 'byte_limit_reached';
        const msg = `Crawl stopped after reaching the crawl-wide transfer cap of ${crawlLimits.maxTransferBytes} bytes.`;
        addLimitation({ code: 'BYTE_LIMIT_REACHED', message: msg });
        if (!budgetFindingByKind.has('byte_limit')) {
          upsertBudgetFinding(
            'byte_limit',
            crawlLimits.maxTransferBytes,
            budget.getStats().bytesTransferred,
            progress.currentPageUrl,
            null,
            msg,
            'TRANSFER_LIMIT_EXCEEDED',
          );
        }
        break;
      }

      const item = queue.shift()!;
      if (redirectAliasToCanonical.has(item.normalizedUrl)) {
        progress.pagesSkipped += 1;
        recordSkipGroup(
          skippedLinkGroups,
          item.url,
          'duplicate_alias',
          'URL already visited via redirect alias.',
          item.sourceUrls[0] ?? item.url,
          '',
        );
        continue;
      }

      if (progress.pagesAttempted > 0 && effectiveDelayMs > 0) {
        await delay(effectiveDelayMs, input.abortSignal);
        if (input.abortSignal?.aborted) {
          terminationReason = 'cancelled';
          executionStatus = 'cancelled';
          break;
        }
      }

      progress.executionStage = 'primary_discovery';
      progress.activeModule = 'core';
      progress.activeViewportLabel = null;

      if (
        scanPlan.strategy !== 'comprehensive' &&
        scanPlan.prioritizeSecondaryBudget &&
        scanPlan.budgetReservations.responsiveReserve > 0 &&
        progress.pagesAttempted >= 1 &&
        budget.getStats().requestsUsed >= scanPlan.budgetReservations.primaryDiscoveryAllowance
      ) {
        addLimitation({
          code: 'PRIMARY_RESERVATION_PAUSED',
          message: `Paused primary discovery at ${budget.getStats().requestsUsed}/${crawlLimits.maxRequests} units to preserve planned headroom for secondary checks (unused allowance redistributes automatically).`,
        });
        break;
      }

      progress.pagesAttempted += 1;
      progress.currentPageUrl = redactSensitiveUrl(item.url);
      syncProgressStats();
      await input.onProgress?.(
        { ...progress },
        `Inspecting page ${progress.pagesAttempted}/${crawlLimits.maxPagesAttempted}: ${redactSensitiveUrl(item.url)}`,
        getLiveCounts(),
      );

      let extraction: PageLinksExtraction | null = null;
      let layoutFlags: { hasForm: boolean; hasTable: boolean; hasNav: boolean } = {
        hasForm: false,
        hasTable: false,
        hasNav: false,
      };
      const shouldSkipA11yForScope =
        Boolean(input.accessibility?.enabled) &&
        ((accessibilityCoverage.mode === 'representative' &&
          a11yAnalyzedCanonicals.size >= accessibilityCoverage.maxSelectedPages) ||
          (accessibilityCoverage.mode === 'explicit_urls' &&
            !a11yExplicitNormalized.has(item.normalizedUrl)));
      if (shouldSkipA11yForScope) {
        a11yIntentionallyExcludedCount += 1;
      }
      const shouldCaptureScreenshot =
        input.config.captureScreenshots &&
        screenshotBytesStored < crawlLimits.maxTotalScreenshotBytes;

      const pageId = randomUUID();
      const pageResult = await inspectPageInBrowser({
        runId,
        targetUrl: item.url,
        // Always run through strict_public browser-guard (using allowPrivateNetworkForTest=true for demo fixture)
        // so redirects, methods, WebSockets, downloads, popups, and CrawlBudget work identically everywhere.
        urlPolicy: 'strict_public',
        browser: resources.browser,
        guardProxy: resources.guardProxy,
        budget,
        budgetTracker,
        pageDepth: item.depth,
        isStartingPage: item.depth === 0,
        scopePredicate: (candidate) =>
          isWithinCrawlScope(candidate, scope) &&
          (item.depth === 0 ||
            isUserExcludedPath(candidate.pathname, input.config.excludedPaths) === null),
        limits: {
          navigationTimeoutMs: crawlLimits.pageNavigationTimeoutMs,
          observationWindowMs: crawlLimits.pageObservationWindowMs,
          runTimeoutMs: crawlLimits.pageRunTimeoutMs,
          maxRedirects: crawlLimits.maxRedirects,
          maxRequests: crawlLimits.maxRequests,
          maxTransferBytes: crawlLimits.maxTransferBytes,
          allowedMethods: crawlLimits.allowedMethods,
          allowedPorts: effectiveAllowedPorts,
        },
        screenshotTimeoutMs: 10_000,
        captureScreenshotEnabled: shouldCaptureScreenshot,
        accessibility: input.accessibility,
        accessibilityTimeoutMs: input.accessibilityTimeoutMs,
        skipAccessibility: shouldSkipA11yForScope,
        skipAccessibilityReason: shouldSkipA11yForScope
          ? 'Outside selected accessibility coverage scope.'
          : undefined,
        elementCropBudget: {
          remainingForCrawl: elementCropBudget.remainingForCrawl,
          remainingBytes: Math.max(0, crawlLimits.maxTotalScreenshotBytes - screenshotBytesStored),
        },
        responsive: input.responsive,
        responsiveTimeoutMs: input.responsiveTimeoutMs,
        responsiveSettleDelayMs: input.responsiveSettleDelayMs,
        responsiveScreenshotBudget: {
          remainingBytes: Math.max(0, crawlLimits.maxTotalScreenshotBytes - screenshotBytesStored),
        },
        collectCrossBrowserBaseline: Boolean(
          input.crossBrowser?.enabled && input.crossBrowser.engines.includes('chromium'),
        ),
        collectLightweightPerformance: Boolean(input.performance?.enabled),
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
        abortSignal: input.abortSignal,
        afterRender: async (livePage) => {
          extraction = await extractPageLinks(livePage);
          layoutFlags = (await livePage
            .evaluate(
              '({ hasForm: Boolean(document.querySelector("form")), hasTable: Boolean(document.querySelector("table")), hasNav: Boolean(document.querySelector("nav")) })',
            )
            .catch(() => ({ hasForm: false, hasTable: false, hasNav: false }))) as {
            hasForm: boolean;
            hasTable: boolean;
            hasNav: boolean;
          };
        },
      });

      if (pageResult.executionStatus === 'cancelled' || input.abortSignal?.aborted) {
        terminationReason = 'cancelled';
        executionStatus = 'cancelled';
        break;
      }

      if (pageResult.screenshot) {
        if (
          screenshotBytesStored + pageResult.screenshot.buffer.byteLength <=
          crawlLimits.maxTotalScreenshotBytes
        ) {
          screenshotBytesStored += pageResult.screenshot.buffer.byteLength;
        } else {
          const msg = `Stopped storing additional screenshots after reaching ${Math.round(crawlLimits.maxTotalScreenshotBytes / (1024 * 1024))} MB limit.`;
          if (!screenshotLimitNoted) {
            screenshotLimitNoted = true;
            addLimitation({ code: 'SCREENSHOT_STORAGE_LIMIT_REACHED', message: msg });
          }
          upsertBudgetFinding(
            'screenshot_limit',
            crawlLimits.maxTotalScreenshotBytes,
            screenshotBytesStored,
            redactSensitiveUrl(item.url),
            null,
            msg,
            'SCREENSHOT_STORAGE_LIMIT_REACHED',
          );
        }
      }

      if (pageResult.accessibilityPageBundle) {
        const finalCanon = pageResult.page.finalUrl ?? item.url;
        const alreadyAnalyzed = a11yAnalyzedCanonicals.has(finalCanon);
        if (!alreadyAnalyzed) {
          if (pageResult.accessibilityPageBundle.report.status !== 'skipped') {
            a11yEligibleCount += 1;
            a11yAnalyzedCanonicals.add(finalCanon);
          }
          a11yPageBundles.push(pageResult.accessibilityPageBundle);
        }
        for (const crop of pageResult.elementScreenshots) {
          if (
            screenshotBytesStored + crop.buffer.byteLength <=
            crawlLimits.maxTotalScreenshotBytes
          ) {
            screenshotBytesStored += crop.buffer.byteLength;
            elementCropBudget.remainingForCrawl = Math.max(
              0,
              elementCropBudget.remainingForCrawl - 1,
            );
            allElementScreenshots.push(crop);
          }
        }
      }

      if (
        input.responsive?.enabled &&
        pageResult.executionStatus === 'completed' &&
        pageResult.page.navigationSucceeded &&
        pageResult.page.httpStatus === 200
      ) {
        const respCanon = pageResult.page.finalUrl ?? item.url;
        if (!responsiveSeenCanonicals.has(respCanon)) {
          responsiveSeenCanonicals.add(respCanon);
          responsiveEligibleCandidates.push({
            canonicalUrl: respCanon,
            depth: item.depth,
            pageTitle: pageResult.page.pageTitle,
            hasForm: layoutFlags.hasForm,
            hasTable: layoutFlags.hasTable,
            hasNav: layoutFlags.hasNav,
          });
          if (pageResult.responsivePrimaryBundle) {
            responsivePrimaryByCanonical.set(respCanon, pageResult.responsivePrimaryBundle);
          }
        }
      }

      if (
        input.crossBrowser?.enabled &&
        pageResult.executionStatus === 'completed' &&
        pageResult.page.navigationSucceeded &&
        pageResult.page.httpStatus === 200
      ) {
        const xbCanon = pageResult.page.finalUrl ?? item.url;
        if (!xbSeenCanonicals.has(xbCanon)) {
          xbSeenCanonicals.add(xbCanon);
          xbEligibleCandidates.push({
            canonicalUrl: xbCanon,
            depth: item.depth,
            pageTitle: pageResult.page.pageTitle,
            hasForm: layoutFlags.hasForm,
            hasTable: layoutFlags.hasTable,
            hasNav: layoutFlags.hasNav,
          });
          xbPrimaryResultByCanonical.set(xbCanon, pageResult);
        }
      }

      if (
        input.performance?.enabled &&
        pageResult.executionStatus === 'completed' &&
        pageResult.page.navigationSucceeded &&
        pageResult.page.httpStatus === 200
      ) {
        const perfCanon = pageResult.page.finalUrl ?? item.url;
        if (!perfSeenCanonicals.has(perfCanon)) {
          perfSeenCanonicals.add(perfCanon);
          perfEligibleCandidates.push({
            canonicalUrl: perfCanon,
            depth: item.depth,
            pageTitle: pageResult.page.pageTitle,
            hasForm: layoutFlags.hasForm,
            hasTable: layoutFlags.hasTable,
            hasNav: layoutFlags.hasNav,
          });
          if (pageResult.performanceLightweightCell) {
            perfLightweightByCanonical.set(perfCanon, pageResult.performanceLightweightCell);
          }
        }
      }

      const finalUrl = pageResult.page.finalUrl ?? item.url;
      let canonicalKey = item.normalizedUrl;
      if (pageResult.page.finalUrl) {
        const normalizedFinal = normalizeDiscoveredUrl(pageResult.page.finalUrl, item.url);
        if (normalizedFinal.ok) {
          canonicalKey = normalizedFinal.normalizedUrl;
          if (canonicalKey !== item.normalizedUrl) {
            redirectAliasToCanonical.set(canonicalKey, canonicalKey);
            redirectAliasToCanonical.set(item.normalizedUrl, canonicalKey);
          }
        }
      }

      const destRecord: CrawledDestinationRecord = {
        httpStatus: pageResult.page.httpStatus,
        finalUrl: pageResult.page.finalUrl,
        redirectChain: pageResult.redirectChain,
        navigationSucceeded: pageResult.page.navigationSucceeded,
        errorMessage: pageResult.engineError?.message ?? pageResult.findings[0]?.title ?? null,
      };
      crawledDestinationMap.set(item.normalizedUrl, destRecord);
      crawledDestinationMap.set(canonicalKey, destRecord);

      if (pageResult.executionStatus === 'completed' && pageResult.page.navigationSucceeded) {
        progress.pagesInspected += 1;
        if (pageResult.inspectionCoverage === 'partial') {
          progress.pagesPartial += 1;
        }
      } else {
        progress.pagesFailed += 1;
      }

      // Build child page record & summary.
      const artifacts = pageResult.screenshot
        ? [
            {
              id: pageResult.screenshot.id,
              runId,
              kind: 'screenshot' as const,
              mimeType: 'image/png' as const,
              fileName: `${pageResult.screenshot.id}.png`,
              sizeBytes: pageResult.screenshot.buffer.byteLength,
              width: pageResult.screenshot.width,
              height: pageResult.screenshot.height,
              capturedAt: pageResult.screenshot.capturedAt,
              url: `/api/runs/${runId}/artifacts/${pageResult.screenshot.id}`,
            },
          ]
        : [];

      const pageFindings = pageResult.findings;
      for (const finding of pageFindings) {
        addFindingOccurrence(finding);
      }

      const extracted = extraction as PageLinksExtraction | null;
      const pageSummary: CrawlPageSummary = {
        pageId,
        requestedUrl: redactSensitiveUrl(item.url),
        finalUrl: pageResult.page.finalUrl ? redactSensitiveUrl(pageResult.page.finalUrl) : null,
        depth: item.depth,
        sourceUrls: item.sourceUrls.map((u) => redactSensitiveUrl(u)),
        pageTitle: pageResult.page.pageTitle,
        httpStatus: pageResult.page.httpStatus,
        executionStatus: pageResult.executionStatus,
        siteOutcome: pageResult.siteOutcome,
        inspectionCoverage: pageResult.inspectionCoverage,
        detectedIssues: pageResult.classificationCounts.detectedIssues,
        potentialIssues: pageResult.classificationCounts.potentialIssues,
        scanLimitations: pageResult.classificationCounts.scanLimitations,
        informational: pageResult.classificationCounts.informational,
        brokenLinksOnPage: 0,
        loadDurationMs: pageResult.page.loadDurationMs,
        totalDurationMs: pageResult.totalDurationMs,
        redirectCount: pageResult.redirectChain.length,
        hasScreenshot: artifacts.length > 0,
        screenshotArtifactId: artifacts[0]?.id ?? null,
        errorMessage: pageResult.engineError?.message ?? null,
      };

      const pageRecord: CrawlPageRecord = {
        ...pageSummary,
        runId,
        baseUri: extracted ? redactSensitiveUrl(extracted.baseUri) : null,
        discoveredLinkCount: extracted?.links.length ?? 0,
        coverageSummary: pageResult.coverageSummary,
        renderSignals: pageResult.renderSignals,
        redirectChain: pageResult.redirectChain,
        limitations: pageResult.limitations,
        findings: pageFindings,
        classificationCounts: pageResult.classificationCounts,
        severityCounts: countSeverities(pageFindings),
        artifacts,
        accessibilityReport: pageResult.accessibilityPageBundle?.report ?? null,
        startedAt: pageResult.startedAt,
        completedAt: pageResult.completedAt,
        engineError: pageResult.engineError,
      };

      pageSummaries.push(pageSummary);
      pageRecords.push(pageRecord);
      syncProgressStats();
      await input.onPageCompleted?.(
        pageRecord,
        pageResult.screenshot,
        { ...progress },
        getLiveCounts(),
        pageResult.elementScreenshots,
      );

      // Immediately stop crawl if origin returned HTTP 429 rate limiting OR a crawl budget exhausted mid-page.
      if (pageResult.page.httpStatus === 429) {
        terminationReason = 'rate_limited';
        addLimitation({
          code: 'RATE_LIMITED_STOP',
          message:
            'Stopped crawling remaining pages after target returned HTTP 429 Too Many Requests.',
        });
        break;
      }
      if (budget.getStats().requestLimitReached) {
        terminationReason = 'request_limit_reached';
        const msg = `Crawl stopped after reaching the crawl-wide limit of ${crawlLimits.maxRequests} outgoing requests.`;
        addLimitation({ code: 'REQUEST_LIMIT_REACHED', message: msg });
        if (!budgetFindingByKind.has('request_limit')) {
          upsertBudgetFinding(
            'request_limit',
            crawlLimits.maxRequests,
            budget.getStats().requestsUsed,
            redactSensitiveUrl(item.url),
            null,
            msg,
            'REQUEST_LIMIT_EXCEEDED',
          );
        }
        break;
      }
      if (budget.getStats().byteLimitReached) {
        terminationReason = 'byte_limit_reached';
        const msg = `Crawl stopped after reaching the crawl-wide transfer cap of ${crawlLimits.maxTransferBytes} bytes.`;
        addLimitation({ code: 'BYTE_LIMIT_REACHED', message: msg });
        if (!budgetFindingByKind.has('byte_limit')) {
          upsertBudgetFinding(
            'byte_limit',
            crawlLimits.maxTransferBytes,
            budget.getStats().bytesTransferred,
            redactSensitiveUrl(item.url),
            null,
            msg,
            'TRANSFER_LIMIT_EXCEEDED',
          );
        }
        break;
      }
      if (budget.isTimeExpired()) {
        terminationReason = 'time_limit_reached';
        const msg = `Crawl stopped after reaching the ${Math.round(crawlLimits.maxCrawlDurationMs / 1000)}s duration limit.`;
        addLimitation({ code: 'TIME_LIMIT_REACHED', message: msg });
        upsertBudgetFinding(
          'time_limit',
          crawlLimits.maxCrawlDurationMs,
          budget.getStats().elapsedMs,
          redactSensitiveUrl(item.url),
          null,
          msg,
          'TIME_LIMIT_REACHED',
        );
        break;
      }

      // Extract, normalize, filter, inventory, and deterministically enqueue discovered links.
      if (extracted) {
        if (extracted.truncated && !extractionTruncatedNoted) {
          extractionTruncatedNoted = true;
          addLimitation({
            code: 'LINK_EXTRACTION_TRUNCATED',
            message:
              'At least one page contained more than 500 links; excess links were skipped to bound memory.',
          });
        }

        const sourcePageRedacted = redactSensitiveUrl(finalUrl);
        const candidatesToEnqueue: { url: string; normalizedUrl: string }[] = [];

        for (const rawLink of extracted.links) {
          totalDiscoveredLinks += 1;
          const linkText = safeLinkLabel(rawLink.text);
          const normalized = normalizeDiscoveredUrl(rawLink.rawHref, extracted.baseUri);

          if (!normalized.ok) {
            if (normalized.reason === 'fragment_only' || normalized.reason === 'empty') {
              continue;
            }
            recordSkipGroup(
              skippedLinkGroups,
              normalized.rawHref,
              normalized.reason === 'credentials' ? 'sensitive_url' : 'unsupported_scheme',
              normalized.reason === 'credentials'
                ? 'Skipped URL containing embedded credentials.'
                : `Skipped unsupported link scheme or malformed URL (${normalized.reason}).`,
              sourcePageRedacted,
              linkText,
            );
            continue;
          }

          const inScope = isWithinCrawlScope(normalized.url, scope);
          const isRobotsDisallowed = inScope && !robotsPolicy.isAllowed(normalized.url.pathname);
          const eligibility = evaluateLinkEligibility({
            link: normalized,
            scope,
            hasDownloadAttribute: rawLink.hasDownload,
            isRobotsDisallowed,
            excludedPaths: input.config.excludedPaths,
          });

          if (eligibility.action === 'skip') {
            const targetMap =
              eligibility.skipReason === 'out_of_scope' ? outOfScopeGroups : skippedLinkGroups;
            recordSkipGroup(
              targetMap,
              normalized.normalizedUrl,
              eligibility.skipReason,
              eligibility.message,
              sourcePageRedacted,
              linkText,
            );
            continue;
          }

          // Eligible same-scope link -> add to broken-link inventory (preserving all source pages!).
          const existingInv = internalLinkInventory.get(normalized.normalizedUrl);
          if (existingInv) {
            existingInv.occurrenceCount += 1;
            addSourceRef(existingInv.sourcePages, sourcePageRedacted, linkText);
          } else {
            internalLinkInventory.set(normalized.normalizedUrl, {
              destinationUrl: normalized.normalizedUrl,
              normalizedUrl: normalized.normalizedUrl,
              sourcePages: [{ sourcePageUrl: sourcePageRedacted, linkText }],
              occurrenceCount: 1,
            });
          }

          candidatesToEnqueue.push({
            url: normalized.normalizedUrl,
            normalizedUrl: normalized.normalizedUrl,
          });
        }

        // Sort deterministically before BFS enqueueing so discovery order never depends on map hashing.
        candidatesToEnqueue.sort((a, b) => a.normalizedUrl.localeCompare(b.normalizedUrl));

        for (const candidate of candidatesToEnqueue) {
          if (
            queuedOrVisited.has(candidate.normalizedUrl) ||
            redirectAliasToCanonical.has(candidate.normalizedUrl)
          ) {
            continue;
          }
          if (item.depth + 1 > crawlLimits.maxDepth) {
            skippedForDepthCount += 1;
            continue;
          }
          if (queuedOrVisited.size >= crawlLimits.maxDiscoveredUrls) {
            const msg = `Reached maximum discovered URL cap (${crawlLimits.maxDiscoveredUrls}).`;
            addLimitation({ code: 'DISCOVERED_URL_LIMIT_REACHED', message: msg });
            upsertBudgetFinding(
              'url_inventory_limit',
              crawlLimits.maxDiscoveredUrls,
              queuedOrVisited.size,
              sourcePageRedacted,
              candidate.url,
              msg,
              'DISCOVERED_URL_LIMIT_REACHED',
            );
            break;
          }
          if (queue.length >= crawlLimits.maxQueueSize) {
            const msg = `Reached maximum pending queue size (${crawlLimits.maxQueueSize}).`;
            addLimitation({ code: 'QUEUE_SIZE_LIMIT_REACHED', message: msg });
            upsertBudgetFinding(
              'queue_size_limit',
              crawlLimits.maxQueueSize,
              queue.length,
              sourcePageRedacted,
              candidate.url,
              msg,
              'QUEUE_SIZE_LIMIT_REACHED',
            );
            break;
          }

          queuedOrVisited.add(candidate.normalizedUrl);
          progress.pagesDiscovered += 1;
          queue.push({
            url: candidate.url,
            normalizedUrl: candidate.normalizedUrl,
            depth: item.depth + 1,
            sourceUrls: [sourcePageRedacted],
          });
        }
      }

      syncProgressStats();
    }

    if (terminationReason === 'queue_exhausted' && skippedForDepthCount > 0) {
      terminationReason = 'depth_limit_reached';
      addLimitation({
        code: 'DEPTH_LIMIT_REACHED',
        message: `Skipped ${skippedForDepthCount} deeper internal link(s) beyond maxDepth=${crawlLimits.maxDepth}.`,
        count: skippedForDepthCount,
      });
    }

    // Broken-link pass (reusing already-crawled page results, zero redundant requests!).
    const shouldCheckLinks =
      input.config.checkBrokenLinks &&
      terminationReason !== 'cancelled' &&
      terminationReason !== 'rate_limited' &&
      !input.abortSignal?.aborted &&
      resources.guardProxy !== null;

    let linkGroups: LinkCheckGroup[] = [];
    let finalSkippedLinks = Array.from(skippedLinkGroups.values());
    let finalOutOfScopeLinks = Array.from(outOfScopeGroups.values());
    let linkSummary = emptyLinkCheckSummary();
    linkSummary.totalDiscoveredLinks = totalDiscoveredLinks;
    linkSummary.uniqueInternalDestinations = internalLinkInventory.size;
    linkSummary.skippedLinksCount = finalSkippedLinks.reduce(
      (acc, g) => acc + Math.max(1, g.occurrenceCount),
      0,
    );
    linkSummary.outOfScopeLinksCount = finalOutOfScopeLinks.reduce(
      (acc, g) => acc + Math.max(1, g.occurrenceCount),
      0,
    );

    if (shouldCheckLinks && resources.guardProxy) {
      progress.executionStage = 'link_checking';
      progress.activeModule = 'links';
      progress.activeViewportLabel = null;
      progress.totalUniqueLinks = internalLinkInventory.size;
      syncProgressStats();
      await input.onProgress?.(
        { ...progress },
        `Checking ${internalLinkInventory.size} unique internal link destination(s)`,
        getLiveCounts(),
      );

      const linkCheckOutcome = await runBrokenLinkChecks({
        destinations: Array.from(internalLinkInventory.values()),
        crawledPages: crawledDestinationMap,
        skippedLinks: finalSkippedLinks,
        outOfScopeLinks: finalOutOfScopeLinks,
        totalDiscoveredLinks,
        scope,
        excludedPaths: input.config.excludedPaths,
        proxy: resources.guardProxy,
        budget,
        maxUniqueLinkChecks: crawlLimits.maxUniqueLinkChecks,
        allowedPorts: effectiveAllowedPorts,
        maxRedirects: crawlLimits.maxRedirects,
        requestDelayMs: effectiveDelayMs,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
        abortSignal: input.abortSignal,
        onProgress: (checked, total, brokenUnique) => {
          progress.linksChecked = checked;
          progress.totalUniqueLinks = total;
          progress.uniqueBrokenLinksSoFar = brokenUnique;
        },
      });

      linkGroups = linkCheckOutcome.groups;
      finalSkippedLinks = linkCheckOutcome.skippedLinks;
      finalOutOfScopeLinks = linkCheckOutcome.outOfScopeLinks;
      linkSummary = linkCheckOutcome.summary;

      if (linkCheckOutcome.linkCheckLimitReached) {
        const msg = `Skipped ${linkCheckOutcome.skippedDueToLinkCapCount} link check(s) after reaching maxUniqueLinkChecks (${crawlLimits.maxUniqueLinkChecks}).`;
        addLimitation({ code: 'LINK_CHECK_LIMIT_REACHED', message: msg });
        upsertBudgetFinding(
          'link_check_limit',
          crawlLimits.maxUniqueLinkChecks,
          crawlLimits.maxUniqueLinkChecks,
          null,
          null,
          msg,
          'LINK_CHECK_LIMIT_REACHED',
        );
      }
      if (linkCheckOutcome.skippedDueToBudgetCount > 0) {
        addLimitation({
          code: 'LINK_CHECKS_STOPPED_BY_BUDGET',
          message: `Skipped ${linkCheckOutcome.skippedDueToBudgetCount} remaining link check(s) because the crawl-wide budget was exhausted.`,
          count: linkCheckOutcome.skippedDueToBudgetCount,
        });
      }

      if (linkCheckOutcome.rateLimited && terminationReason === 'queue_exhausted') {
        terminationReason = 'rate_limited';
        addLimitation({
          code: 'RATE_LIMITED_LINK_CHECK',
          message: 'Stopped remaining link checks after destination returned HTTP 429.',
        });
      }

      // Compute brokenLinksOnPage counts + emit ONE unique detected_issue per uncrawled confirmed broken link.
      const brokenBySourcePage = new Map<string, number>();
      for (const group of linkGroups) {
        if (group.status !== 'broken') continue;
        for (const src of group.sourcePages) {
          brokenBySourcePage.set(
            src.sourcePageUrl,
            (brokenBySourcePage.get(src.sourcePageUrl) ?? 0) + 1,
          );
        }

        // Only emit a new finding if the broken destination was NOT already inspected as a crawled page (avoid double counting!).
        if (!group.reusedFromPageInspection) {
          const brokenFinding: Finding = {
            id: randomUUID(),
            runId,
            module: 'crawler',
            category: 'broken_link',
            classification: 'detected_issue',
            severity: 'medium',
            severityReason: null,
            confidence: 'directly_observed',
            fingerprint: null,
            sourceOrigin: extractOriginSafe(group.destinationUrl),
            sourceResource: group.destinationUrl,
            pageUrl: group.sourcePages[0]?.sourcePageUrl ?? group.destinationUrl,
            frameContext: 'main',
            isThirdPartySource: false,
            diagnostic: null,
            title: `Broken internal link (HTTP ${group.httpStatus ?? '404'})`,
            description: `${group.message} Referenced from ${group.sourcePages.length} source page(s).`,
            affectedUrl: group.destinationUrl,
            evidence: sanitizeEvidenceRecord({
              httpStatus: group.httpStatus,
              methodUsed: group.methodUsed,
              occurrenceCount: group.occurrenceCount,
              sourcePages: group.sourcePages,
              redirectChain: group.redirectChain,
              diagnostic: group.diagnostic,
            }),
            groupingReason:
              group.occurrenceCount > 1
                ? `Grouped ${group.occurrenceCount} link occurrences pointing to the same broken destination.`
                : null,
            relatedEvents: [],
            isConfirmedSiteDefect: true,
            timestamp: group.timestamp,
            screenshotArtifactId: null,
          };
          const assessed = assessFindingSeverity(brokenFinding, {
            affectedPageCount: group.sourcePages.length,
          });
          brokenFinding.severity = assessed.severity;
          brokenFinding.severityReason = assessed.severityReason;
          brokenFinding.fingerprint = computeFindingFingerprint(brokenFinding);
          brokenFinding.diagnostic = buildDiagnosticDetails(brokenFinding);
          addFindingOccurrence(brokenFinding);
        }
      }

      for (const summary of pageSummaries) {
        const key = summary.finalUrl ?? summary.requestedUrl;
        const count =
          brokenBySourcePage.get(key) ?? brokenBySourcePage.get(summary.requestedUrl) ?? 0;
        summary.brokenLinksOnPage = count;
        const record = pageRecords.find((r) => r.pageId === summary.pageId);
        if (record) record.brokenLinksOnPage = count;
      }
    }

    // Recompute cross-page groups and apply context-aware severity promotion for shared scripts/assets/errors.
    const initialGrouped = buildFindingGroups(aggregatedFindings);
    const affectedCountByFp = new Map<string, number>();
    for (const grp of initialGrouped.groups) {
      affectedCountByFp.set(grp.fingerprint, grp.affectedPageCount);
    }
    for (const finding of aggregatedFindings) {
      const fp = finding.fingerprint ?? computeFindingFingerprint(finding);
      const count = affectedCountByFp.get(fp) ?? 1;
      if (count >= 2 && finding.category !== 'navigation') {
        const promoted = assessFindingSeverity(finding, { affectedPageCount: count });
        finding.severity = promoted.severity;
        finding.severityReason = promoted.severityReason;
      }
    }
    syncProgressStats(true);
    if (queue.length > 0) {
      progress.pagesUnattempted = queue.length;
      progress.pagesPending = 0;
    }
    progress.budgetExhaustions = budgetTracker.getAll();

    let accessibilityPayload: AccessibilityRunPayload | null = null;
    let accessibilitySummary: AccessibilitySummary | null = null;
    const moduleResults: TestModuleResult[] = [];
    if (input.accessibility?.enabled) {
      const { version: axeVersion } = getBundledAxeInfo();
      const totalA11yMs = a11yPageBundles.reduce((acc, b) => acc + b.report.durationMs, 0);
      accessibilityPayload = buildAccessibilityRunPayload(
        runId,
        input.accessibility.profile,
        axeVersion,
        a11yPageBundles,
        {
          pagesEligible: a11yEligibleCount,
          overallDurationMs: totalA11yMs,
          cancelled: executionStatus === 'cancelled',
        },
      );
      accessibilitySummary = accessibilityPayload.summary;
      moduleResults.push(
        accessibilitySummaryToModuleResult(
          accessibilitySummary,
          input.accessibility.profile,
          input.accessibility.captureElementScreenshots,
        ),
      );
    }

    // Baseline-first responsive multi-viewport pass sharing the exact same browser, proxy, and CrawlBudget.
    let responsivePayload: ResponsiveRunPayload | null = null;
    let responsiveSummary: ResponsiveSummary | null = null;
    let respSelectedCanonicals: string[] = [];
    let respIntentionallyExcludedCount = 0;
    if (input.responsive?.enabled && resources.browser) {
      const respStartMs = Date.now();
      const profiles = resolveResponsiveProfiles(input.responsive);
      const browserVersion = resources.browser.version();
      const respScreenshotBudget: ResponsiveScreenshotBudget = {
        remainingBytes: Math.max(0, crawlLimits.maxTotalScreenshotBytes - screenshotBytesStored),
      };
      const respLimitations: string[] = [];
      const respSelection = selectModuleTargetPages({
        eligiblePages: responsiveEligibleCandidates,
        coverage: responsiveCoverage,
        startCanonicalUrl: normalizedStartUrl,
        scope,
        excludedPaths: input.config.excludedPaths,
      });
      respSelectedCanonicals = respSelection.selected;
      respIntentionallyExcludedCount = respSelection.intentionallyExcluded.length;

      progress.executionStage = 'responsive';
      progress.activeModule = 'responsive';
      progress.responsivePlanned = respSelectedCanonicals.length * profiles.length;
      progress.responsiveCompleted = 0;
      syncProgressStats();

      for (const pageUrl of respSelectedCanonicals) {
        const reusedDesktop = responsivePrimaryByCanonical.get(pageUrl) ?? null;
        for (const profile of profiles) {
          progress.activeViewportLabel = profile.label;
          progress.currentPageUrl = redactSensitiveUrl(pageUrl);
          if (reusedDesktop && reusedDesktop.cell.profile.id === profile.id) {
            responsiveBundles.push(reusedDesktop);
            progress.responsiveCompleted += 1;
            continue;
          }

          if (input.abortSignal?.aborted || executionStatus === 'cancelled') {
            responsiveBundles.push(
              makeUnattemptedCell(
                pageUrl,
                profile,
                browserVersion,
                'Crawl was cancelled before this viewport combination ran.',
                'unattempted',
              ),
            );
            continue;
          }

          if (budget.hasAnyLimitReached() || terminationReason === 'rate_limited') {
            const bStats = budget.getStats();
            if (terminationReason === 'queue_exhausted') {
              if (bStats.requestLimitReached) terminationReason = 'request_limit_reached';
              else if (bStats.byteLimitReached) terminationReason = 'byte_limit_reached';
              else if (bStats.timeLimitReached) terminationReason = 'time_limit_reached';
            }
            const reason =
              terminationReason === 'rate_limited'
                ? 'Stopped after HTTP 429 rate limiting.'
                : 'Shared crawl budget exhausted before completing this viewport combination.';
            if (!respLimitations.includes(reason)) respLimitations.push(reason);
            responsiveBundles.push(
              makeUnattemptedCell(pageUrl, profile, browserVersion, reason, 'unattempted'),
            );
            continue;
          }

          syncProgressStats();
          await input.onProgress?.(
            { ...progress },
            `Responsive check (${profile.label}): ${redactSensitiveUrl(pageUrl)}`,
            getLiveCounts(),
          );
          const out = await runSecondaryViewportInspection({
            runId,
            browser: resources.browser,
            targetUrl: pageUrl,
            urlPolicy: 'strict_public',
            profile,
            limits: {
              navigationTimeoutMs: crawlLimits.pageNavigationTimeoutMs,
              observationWindowMs: 0,
              runTimeoutMs: crawlLimits.pageRunTimeoutMs,
              maxRedirects: crawlLimits.maxRedirects,
              maxRequests: crawlLimits.maxRequests,
              maxTransferBytes: crawlLimits.maxTransferBytes,
              allowedMethods: crawlLimits.allowedMethods,
              allowedPorts: effectiveAllowedPorts,
            },
            captureScreenshots: input.responsive.captureScreenshots,
            screenshotTimeoutMs: 10_000,
            screenshotBudget: respScreenshotBudget,
            guardProxy: resources.guardProxy,
            budget,
            lookupFn: input.lookupFn,
            allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
            abortSignal: input.abortSignal,
            settleDelayMs: input.responsiveSettleDelayMs,
          });
          responsiveBundles.push(out.bundle);
          if (
            out.bundle.cell.status === 'passed' ||
            out.bundle.cell.status === 'issues_found' ||
            out.bundle.cell.status === 'needs_verification'
          ) {
            progress.responsiveCompleted += 1;
          }
          if (out.screenshot) {
            screenshotBytesStored += out.screenshot.buffer.byteLength;
            responsiveScreenshots.push(out.screenshot);
          }
          if (budget.hasAnyLimitReached()) {
            const bStats = budget.getStats();
            if (bStats.requestLimitReached) {
              if (terminationReason === 'queue_exhausted')
                terminationReason = 'request_limit_reached';
              upsertBudgetFinding(
                'request_limit',
                bStats.maxRequests,
                bStats.requestsUsed,
                redactSensitiveUrl(pageUrl),
                null,
                `Shared request budget (${bStats.maxRequests}) exhausted during responsive multi-viewport analysis.`,
                'REQUEST_LIMIT_REACHED',
              );
            } else if (bStats.byteLimitReached) {
              if (terminationReason === 'queue_exhausted') terminationReason = 'byte_limit_reached';
              upsertBudgetFinding(
                'byte_limit',
                bStats.maxTransferBytes,
                bStats.bytesTransferred,
                redactSensitiveUrl(pageUrl),
                null,
                `Shared transfer budget (${bStats.maxTransferBytes} bytes) exhausted during responsive multi-viewport analysis.`,
                'BYTE_LIMIT_REACHED',
              );
            } else if (bStats.timeLimitReached) {
              if (terminationReason === 'queue_exhausted') terminationReason = 'time_limit_reached';
              upsertBudgetFinding(
                'time_limit',
                bStats.maxDurationMs,
                bStats.elapsedMs,
                redactSensitiveUrl(pageUrl),
                null,
                `Shared duration budget (${Math.round(bStats.maxDurationMs / 1000)}s) exhausted during responsive multi-viewport analysis.`,
                'TIME_LIMIT_REACHED',
              );
            }
          }
        }
      }

      responsivePayload = buildResponsiveRunPayload(runId, profiles, responsiveBundles, {
        browserEngine: 'chromium',
        browserVersion,
        uniquePagesDiscovered: progress.pagesDiscovered,
        primaryPagesInspected: progress.pagesInspected,
        plannedCombinations: respSelectedCanonicals.length * profiles.length,
        durationMs: Date.now() - respStartMs,
        cancelled: executionStatus === 'cancelled',
        extraLimitations: respLimitations,
      });
      responsiveSummary = responsivePayload.summary;
      moduleResults.push(
        responsiveSummaryToModuleResult(responsiveSummary, input.responsive.captureScreenshots),
      );
    }

    // Cross-browser compatibility pass (desktop 1280×720 @1x), reusing Chromium baseline and launching
    // each secondary engine Browser once per run while sharing guardProxy + CrawlBudget + screenshot cap.
    let crossBrowserPayload: CrossBrowserRunPayload | null = null;
    let crossBrowserSummary: CrossBrowserSummary | null = null;
    let xbSelectedCanonicals: string[] = [];
    let xbIntentionallyExcludedCount = 0;

    if (input.crossBrowser?.enabled && resources.browser) {
      const xbStartMs = Date.now();
      const engines = input.crossBrowser.engines;
      const chromiumVersion = resources.browser.version();
      const availabilityList = await detectBrowserAvailability({ engines, probeLaunch: false });
      const availabilityByEngine = new Map<BrowserEngineId, BrowserEngineAvailability>(
        availabilityList.map((a) => [a.engine, a]),
      );
      const xbScreenshotBudget: ResponsiveScreenshotBudget = {
        remainingBytes: Math.max(0, crawlLimits.maxTotalScreenshotBytes - screenshotBytesStored),
      };
      const xbSelection = selectModuleTargetPages({
        eligiblePages: xbEligibleCandidates,
        coverage: crossBrowserCoverage,
        startCanonicalUrl: normalizedStartUrl,
        scope,
        excludedPaths: input.config.excludedPaths,
      });
      xbSelectedCanonicals = xbSelection.selected;
      xbIntentionallyExcludedCount = xbSelection.intentionallyExcluded.length;

      const xbCells: CrossBrowserPageEngineCell[] = [];
      const xbMetricsList: CrossBrowserEngineMetrics[] = [];
      const xbLimitations: string[] = [];

      progress.executionStage = 'cross_browser';
      progress.activeModule = 'cross_browser';
      progress.activeViewportLabel = null;
      progress.crossBrowserPlanned = xbSelectedCanonicals.length * engines.length;
      progress.crossBrowserCompleted = 0;
      syncProgressStats();

      for (const engine of engines) {
        const avail = availabilityByEngine.get(engine)!;
        const metrics = createEmptyEngineMetrics(
          engine,
          engine === 'chromium' ? chromiumVersion : avail.version,
        );
        progress.activeEngine = engine;

        if (engine === 'chromium') {
          for (const pageUrl of xbSelectedCanonicals) {
            const primary = xbPrimaryResultByCanonical.get(pageUrl);
            if (!primary) {
              xbCells.push(
                makeUnattemptedXbCell(
                  pageUrl,
                  'chromium',
                  chromiumVersion,
                  'Primary Chromium result unavailable for this page.',
                  'skipped',
                ),
              );
              continue;
            }
            const cell = buildReusedChromiumCell({
              runId,
              pageUrl,
              engineVersion: chromiumVersion,
              primaryResult: primary,
              baseline: primary.crossBrowserPrimaryBaseline,
            });
            metrics.topLevelNavigationAttempts += 1;
            metrics.routedRequestAttempts += primary.observedRequestCount;
            metrics.screenshotBytesStored += primary.screenshot?.buffer.byteLength ?? 0;
            metrics.durationMs += primary.totalDurationMs;
            xbCells.push(cell);
            if (cell.executionStatus === 'completed') {
              progress.crossBrowserCompleted += 1;
            }
          }
          xbMetricsList.push(metrics);
          continue;
        }

        if (avail.status !== 'available' && !input.launchCrossBrowser) {
          xbLimitations.push(`${avail.label} unavailable: ${avail.message}`);
          for (const pageUrl of xbSelectedCanonicals) {
            xbCells.push(makeUnavailableXbCell(pageUrl, engine, avail));
          }
          xbMetricsList.push(metrics);
          continue;
        }

        let secondaryBrowser: Browser | null = null;
        try {
          if (
            !input.abortSignal?.aborted &&
            executionStatus !== 'cancelled' &&
            !budget.hasAnyLimitReached() &&
            terminationReason !== 'rate_limited' &&
            xbSelectedCanonicals.length > 0
          ) {
            secondaryBrowser = input.launchCrossBrowser
              ? await input.launchCrossBrowser(engine)
              : await getPlaywrightBrowserType(engine).launch(
                  buildBrowserLaunchOptions(engine, resources.guardProxy),
                );
            metrics.version = secondaryBrowser.version();
          }

          for (const pageUrl of xbSelectedCanonicals) {
            progress.currentPageUrl = redactSensitiveUrl(pageUrl);
            if (input.abortSignal?.aborted || executionStatus === 'cancelled') {
              xbCells.push(
                makeUnattemptedXbCell(
                  pageUrl,
                  engine,
                  metrics.version,
                  'Crawl was cancelled before this browser engine check ran.',
                  'cancelled',
                ),
              );
              continue;
            }

            if (budget.hasAnyLimitReached() || terminationReason === 'rate_limited') {
              const bStats = budget.getStats();
              if (terminationReason === 'queue_exhausted') {
                if (bStats.requestLimitReached) terminationReason = 'request_limit_reached';
                else if (bStats.byteLimitReached) terminationReason = 'byte_limit_reached';
                else if (bStats.timeLimitReached) terminationReason = 'time_limit_reached';
              }
              const reason =
                terminationReason === 'rate_limited'
                  ? 'Stopped after HTTP 429 rate limiting.'
                  : 'Shared crawl budget exhausted before completing cross-browser checks.';
              if (!xbLimitations.includes(reason)) xbLimitations.push(reason);
              xbCells.push(
                makeUnattemptedXbCell(pageUrl, engine, metrics.version, reason, 'unattempted'),
              );
              continue;
            }

            if (!secondaryBrowser) {
              xbCells.push(makeUnavailableXbCell(pageUrl, engine, avail));
              continue;
            }

            syncProgressStats();
            await input.onProgress?.(
              { ...progress },
              `Cross-browser (${avail.label}): ${redactSensitiveUrl(pageUrl)}`,
              getLiveCounts(),
            );
            const out = await runCrossBrowserEnginePage({
              runId,
              engine,
              browser: secondaryBrowser,
              targetUrl: pageUrl,
              urlPolicy: 'strict_public',
              limits: {
                navigationTimeoutMs: crawlLimits.pageNavigationTimeoutMs,
                observationWindowMs:
                  input.crossBrowserObservationMs ??
                  Math.min(1_000, crawlLimits.pageObservationWindowMs),
                runTimeoutMs: crawlLimits.pageRunTimeoutMs,
                maxRedirects: crawlLimits.maxRedirects,
                maxRequests: crawlLimits.maxRequests,
                maxTransferBytes: crawlLimits.maxTransferBytes,
                allowedMethods: crawlLimits.allowedMethods,
                allowedPorts: effectiveAllowedPorts,
              },
              observationWindowMs:
                input.crossBrowserObservationMs ??
                Math.min(1_000, crawlLimits.pageObservationWindowMs),
              captureScreenshots: input.crossBrowser.captureScreenshots,
              screenshotTimeoutMs: 10_000,
              screenshotBudget: xbScreenshotBudget,
              guardProxy: resources.guardProxy,
              budget,
              scopePredicate: (candidate) =>
                isWithinCrawlScope(candidate, scope) &&
                isUserExcludedPath(candidate.pathname, input.config.excludedPaths) === null,
              lookupFn: input.lookupFn,
              allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
              timeoutMs: input.crossBrowserTimeoutMs,
              abortSignal: input.abortSignal,
            });
            xbCells.push(out.cell);
            if (out.cell.executionStatus === 'completed') {
              progress.crossBrowserCompleted += 1;
            }
            if (out.screenshot) {
              screenshotBytesStored += out.screenshot.buffer.byteLength;
              crossBrowserScreenshots.push(out.screenshot);
            }
            metrics.topLevelNavigationAttempts += out.metricsDelta.topLevelNavigationAttempts;
            metrics.routedRequestAttempts += out.metricsDelta.routedRequestAttempts;
            metrics.browserAllowedRequests += out.metricsDelta.browserAllowedRequests;
            metrics.browserBlockedBeforeSend += out.metricsDelta.browserBlockedBeforeSend;
            metrics.observedHttpResponses += out.metricsDelta.observedHttpResponses;
            if (out.metricsDelta.budgetUnitsConsumed !== null) {
              metrics.budgetUnitsConsumed =
                (metrics.budgetUnitsConsumed ?? 0) + out.metricsDelta.budgetUnitsConsumed;
            }
            metrics.screenshotBytesStored += out.metricsDelta.screenshotBytesStored;
            metrics.durationMs += out.metricsDelta.durationMs;

            if (out.cell.httpStatus === 429 && terminationReason === 'queue_exhausted') {
              terminationReason = 'rate_limited';
              addLimitation({
                code: 'RATE_LIMITED_CROSS_BROWSER',
                message: 'Stopped cross-browser checks after origin returned HTTP 429.',
              });
            }
            if (budget.hasAnyLimitReached()) {
              const bStats = budget.getStats();
              if (bStats.requestLimitReached) {
                if (terminationReason === 'queue_exhausted') {
                  terminationReason = 'request_limit_reached';
                }
                upsertBudgetFinding(
                  'request_limit',
                  bStats.maxRequests,
                  bStats.requestsUsed,
                  redactSensitiveUrl(pageUrl),
                  null,
                  `Shared request budget (${bStats.maxRequests}) exhausted during cross-browser analysis.`,
                  'REQUEST_LIMIT_REACHED',
                );
              } else if (bStats.byteLimitReached) {
                if (terminationReason === 'queue_exhausted') {
                  terminationReason = 'byte_limit_reached';
                }
                upsertBudgetFinding(
                  'byte_limit',
                  bStats.maxTransferBytes,
                  bStats.bytesTransferred,
                  redactSensitiveUrl(pageUrl),
                  null,
                  `Shared transfer budget (${bStats.maxTransferBytes} bytes) exhausted during cross-browser analysis.`,
                  'BYTE_LIMIT_REACHED',
                );
              } else if (bStats.timeLimitReached) {
                if (terminationReason === 'queue_exhausted') {
                  terminationReason = 'time_limit_reached';
                }
                upsertBudgetFinding(
                  'time_limit',
                  bStats.maxDurationMs,
                  bStats.elapsedMs,
                  redactSensitiveUrl(pageUrl),
                  null,
                  `Shared duration budget (${Math.round(bStats.maxDurationMs / 1000)}s) exhausted during cross-browser analysis.`,
                  'TIME_LIMIT_REACHED',
                );
              }
            }
          }
        } catch (err: unknown) {
          const msg = sanitizeEvidenceText(err instanceof Error ? err.message : String(err));
          xbLimitations.push(`${avail.label} failed to launch: ${msg.slice(0, 260)}`);
          for (const pageUrl of xbSelectedCanonicals) {
            xbCells.push(
              makeUnavailableXbCell(
                pageUrl,
                engine,
                { ...avail, status: 'launch_failed', message: msg.slice(0, 260) },
                `${avail.label} failed to launch: ${msg.slice(0, 260)}`,
              ),
            );
          }
        } finally {
          if (secondaryBrowser) {
            await secondaryBrowser.close().catch(() => undefined);
          }
        }
        xbMetricsList.push(metrics);
      }

      progress.activeEngine = null;
      crossBrowserPayload = buildCrossBrowserRunPayload({
        runId,
        enginesSelected: engines,
        engineAvailability: availabilityList,
        engineMetrics: xbMetricsList,
        cells: xbCells,
        eligiblePages: xbEligibleCandidates.length,
        selectedPages: xbSelectedCanonicals.length,
        durationMs: Date.now() - xbStartMs,
        cancelled: executionStatus === 'cancelled',
        extraLimitations: xbLimitations,
      });
      crossBrowserSummary = crossBrowserPayload.summary;
      moduleResults.push(
        crossBrowserSummaryToModuleResult(
          crossBrowserSummary,
          input.crossBrowser.captureScreenshots,
        ),
      );
    }

    // Performance stage (lightweight reuses primary page cells; detailed runs guarded Lighthouse).
    let performancePayload: PerformanceRunPayload | null = null;
    let performanceSummary: PerformanceSummary | null = null;
    let perfSelectedCanonicals: string[] = [];
    let perfIntentionallyExcludedCount = 0;

    if (input.performance?.enabled) {
      const perfStartMs = Date.now();
      const perfCfg = input.performance;
      progress.executionStage = 'performance';
      progress.activeModule = 'performance';
      progress.activeViewportLabel = perfCfg.mode === 'detailed' ? 'Lighthouse Lab' : 'Lightweight';
      syncProgressStats();

      const perfTarget = selectModuleTargetPages({
        eligiblePages: perfEligibleCandidates,
        coverage:
          perfCfg.mode === 'lightweight'
            ? {
                mode: 'all_eligible',
                maxSelectedPages: crawlLimits.maxPagesAttempted,
                selectedUrls: [],
              }
            : performanceCoverage,
        startCanonicalUrl: normalizedStartUrl,
        scope,
        excludedPaths: input.config.excludedPaths,
      });
      perfSelectedCanonicals = perfTarget.selected;
      perfIntentionallyExcludedCount = perfTarget.intentionallyExcluded.length;

      const perfCells: PerformancePageProfileCell[] = [];
      const rawOpportunities: RawLighthouseOpportunity[] = [];
      const perfLimitations: string[] = [];
      const perfAvail =
        perfCfg.mode === 'detailed'
          ? await detectPerformanceAvailability()
          : {
              available: false,
              lighthouseVersion: null,
              chromiumVersion: null,
              cdpGuardVerified: false,
              message: '',
              checkedAt: new Date().toISOString(),
            };
      let lhVersion = perfAvail.lighthouseVersion;
      let perfChromiumVersion = resources.browser?.version() ?? null;

      if (perfCfg.mode === 'lightweight') {
        for (const pageUrl of perfSelectedCanonicals) {
          const cell = perfLightweightByCanonical.get(pageUrl);
          if (cell) perfCells.push(cell);
        }
      } else {
        for (const pageUrl of perfSelectedCanonicals) {
          for (const profile of perfCfg.profiles) {
            if (input.abortSignal?.aborted || executionStatus === 'cancelled') {
              executionStatus = 'cancelled';
              terminationReason = 'cancelled';
              perfCells.push({
                pageUrl: redactSensitiveUrl(pageUrl),
                profile,
                mode: 'detailed',
                executionStatus: 'cancelled',
                score: null,
                scoreStatus: 'incomplete',
                scoreNote: 'Crawl cancelled before performance audit ran.',
                scoreRange: null,
                lighthouseVersion: lhVersion,
                chromiumVersion: perfChromiumVersion,
                auditedAt: null,
                profileMeta: {
                  id: profile,
                  label:
                    profile === 'desktop'
                      ? 'Desktop Lab (1280×720)'
                      : 'Mobile Lab (412×823 Emulated)',
                  viewportWidth: profile === 'desktop' ? 1280 : 412,
                  viewportHeight: profile === 'desktop' ? 720 : 823,
                  deviceScaleFactor: profile === 'desktop' ? 1 : 1.75,
                  isMobile: profile === 'mobile',
                  throttlingMethod: 'simulate',
                  rttMs: profile === 'desktop' ? 40 : 150,
                  throughputKbps: profile === 'desktop' ? 10240 : 1638.4,
                  cpuSlowdownMultiplier: profile === 'desktop' ? 1 : 4,
                  cacheBehavior: 'Cold browser state per audit run.',
                  notes: 'Cancelled.',
                },
                durationMs: 0,
                metrics: [],
                resourceBreakdown: {
                  document: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  script: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  stylesheet: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  image: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  font: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  other: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  thirdParty: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  totalRequests: 0,
                  totalTransferBytes: 0,
                  totalEncodedBytes: 0,
                  totalDecodedBytes: 0,
                  unavailableSizeCount: 0,
                },
                resources: [],
                resourcesTruncated: false,
                waterfallTimelineSource: 'none',
                lcpElementSnippet: null,
                layoutShiftWindowMs: null,
                layoutShifts: [],
                filmstrip: [],
                repeats: [],
                completedRepeats: 0,
                plannedRepeats: perfCfg.repeats,
                primaryNavigationReused: false,
                additionalAuditNavigations: 0,
                requestsConsumed: 0,
                evidenceBytesStored: 0,
                policyBlockedCount: 0,
                limitations: ['Cancelled before launch.'],
                provenanceNote: 'Cancelled.',
                errorMessage: null,
              });
              continue;
            }
            if (!perfAvail.available) {
              perfLimitations.push(perfAvail.message);
              perfCells.push({
                pageUrl: redactSensitiveUrl(pageUrl),
                profile,
                mode: 'detailed',
                executionStatus: 'unavailable',
                score: null,
                scoreStatus: 'unavailable',
                scoreNote: perfAvail.message,
                scoreRange: null,
                lighthouseVersion: lhVersion,
                chromiumVersion: perfChromiumVersion,
                auditedAt: null,
                profileMeta: {
                  id: profile,
                  label:
                    profile === 'desktop'
                      ? 'Desktop Lab (1280×720)'
                      : 'Mobile Lab (412×823 Emulated)',
                  viewportWidth: profile === 'desktop' ? 1280 : 412,
                  viewportHeight: profile === 'desktop' ? 720 : 823,
                  deviceScaleFactor: profile === 'desktop' ? 1 : 1.75,
                  isMobile: profile === 'mobile',
                  throttlingMethod: 'simulate',
                  rttMs: profile === 'desktop' ? 40 : 150,
                  throughputKbps: profile === 'desktop' ? 10240 : 1638.4,
                  cpuSlowdownMultiplier: profile === 'desktop' ? 1 : 4,
                  cacheBehavior: 'Cold browser state per audit run.',
                  notes: perfAvail.message,
                },
                durationMs: 0,
                metrics: [],
                resourceBreakdown: {
                  document: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  script: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  stylesheet: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  image: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  font: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  other: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  thirdParty: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  totalRequests: 0,
                  totalTransferBytes: 0,
                  totalEncodedBytes: 0,
                  totalDecodedBytes: 0,
                  unavailableSizeCount: 0,
                },
                resources: [],
                resourcesTruncated: false,
                waterfallTimelineSource: 'none',
                lcpElementSnippet: null,
                layoutShiftWindowMs: null,
                layoutShifts: [],
                filmstrip: [],
                repeats: [],
                completedRepeats: 0,
                plannedRepeats: perfCfg.repeats,
                primaryNavigationReused: false,
                additionalAuditNavigations: 0,
                requestsConsumed: 0,
                evidenceBytesStored: 0,
                policyBlockedCount: 0,
                limitations: [perfAvail.message],
                provenanceNote: perfAvail.message,
                errorMessage: perfAvail.message,
              });
              continue;
            }
            if (budget.hasAnyLimitReached()) {
              const bStats = budget.getStats();
              if (bStats.requestLimitReached) terminationReason = 'request_limit_reached';
              else if (bStats.byteLimitReached) terminationReason = 'byte_limit_reached';
              else if (bStats.timeLimitReached) terminationReason = 'time_limit_reached';
              perfLimitations.push(
                'Shared crawl budget exhausted before completing all detailed performance audits.',
              );
              perfCells.push({
                pageUrl: redactSensitiveUrl(pageUrl),
                profile,
                mode: 'detailed',
                executionStatus: 'unattempted',
                score: null,
                scoreStatus: 'incomplete',
                scoreNote: 'Skipped because shared crawl budget was exhausted.',
                scoreRange: null,
                lighthouseVersion: lhVersion,
                chromiumVersion: perfChromiumVersion,
                auditedAt: null,
                profileMeta: {
                  id: profile,
                  label:
                    profile === 'desktop'
                      ? 'Desktop Lab (1280×720)'
                      : 'Mobile Lab (412×823 Emulated)',
                  viewportWidth: profile === 'desktop' ? 1280 : 412,
                  viewportHeight: profile === 'desktop' ? 720 : 823,
                  deviceScaleFactor: profile === 'desktop' ? 1 : 1.75,
                  isMobile: profile === 'mobile',
                  throttlingMethod: 'simulate',
                  rttMs: profile === 'desktop' ? 40 : 150,
                  throughputKbps: profile === 'desktop' ? 10240 : 1638.4,
                  cpuSlowdownMultiplier: profile === 'desktop' ? 1 : 4,
                  cacheBehavior: 'Cold browser state per audit run.',
                  notes: 'Budget exhausted.',
                },
                durationMs: 0,
                metrics: [],
                resourceBreakdown: {
                  document: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  script: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  stylesheet: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  image: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  font: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  other: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  thirdParty: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
                  totalRequests: 0,
                  totalTransferBytes: 0,
                  totalEncodedBytes: 0,
                  totalDecodedBytes: 0,
                  unavailableSizeCount: 0,
                },
                resources: [],
                resourcesTruncated: false,
                waterfallTimelineSource: 'none',
                lcpElementSnippet: null,
                layoutShiftWindowMs: null,
                layoutShifts: [],
                filmstrip: [],
                repeats: [],
                completedRepeats: 0,
                plannedRepeats: perfCfg.repeats,
                primaryNavigationReused: false,
                additionalAuditNavigations: 0,
                requestsConsumed: 0,
                evidenceBytesStored: 0,
                policyBlockedCount: 0,
                limitations: ['Shared crawl budget exhausted.'],
                provenanceNote: 'Budget exhausted.',
                errorMessage: null,
              });
              continue;
            }

            await input.onProgress?.(
              { ...progress },
              `Running detailed Lighthouse ${profile} audit: ${redactSensitiveUrl(pageUrl)}`,
              getLiveCounts(),
            );
            const out = await runGuardedLighthouseAudit({
              targetUrl: pageUrl,
              profile,
              repeats: perfCfg.repeats,
              captureEvidence: perfCfg.captureEvidence,
              guardProxy: resources.guardProxy,
              isStrictPublic: true,
              budget,
              evidenceBudget: perfEvidenceBudget,
              scopePredicate: (candidate) =>
                isWithinCrawlScope(candidate, scope) &&
                isUserExcludedPath(candidate.pathname, input.config.excludedPaths) === null,
              lookupFn: input.lookupFn,
              allowPrivateNetworkForTest: isStrictPublic ? input.allowPrivateNetworkForTest : true,
              auditTimeoutMs: input.performanceAuditTimeoutMs,
              abortSignal: input.abortSignal,
              allowedMethods: crawlLimits.allowedMethods,
              allowedPorts: effectiveAllowedPorts,
              maxRedirects: crawlLimits.maxRedirects,
              onBudgetExhausted: (kind, url) => {
                const bs = budget.getStats();
                budgetTracker.record({
                  kind,
                  configuredMax:
                    kind === 'byte_limit'
                      ? bs.maxTransferBytes
                      : kind === 'time_limit'
                        ? bs.maxDurationMs
                        : bs.maxRequests,
                  countedUsage:
                    kind === 'byte_limit'
                      ? bs.bytesTransferred
                      : kind === 'time_limit'
                        ? bs.elapsedMs
                        : bs.requestsUsed,
                  affectedPageUrl: redactSensitiveUrl(pageUrl),
                  resourceUrl: url,
                  impactSummary: `Shared ${kind.replace(/_/g, ' ')} reached during performance audit.`,
                });
              },
            });
            perfCells.push(out.cell);
            rawOpportunities.push(...out.rawOpportunities);
            perfEvidenceBytesStored += out.evidenceBytesStored;
            if (out.cell.lighthouseVersion) lhVersion = out.cell.lighthouseVersion;
            if (out.cell.chromiumVersion) perfChromiumVersion = out.cell.chromiumVersion;
            if (out.rateLimited) {
              terminationReason = 'rate_limited';
              perfLimitations.push(
                'HTTP 429 received during performance audit; remaining audits stopped.',
              );
              break;
            }
          }
        }
      }

      performancePayload = buildPerformanceRunPayload({
        runId,
        mode: perfCfg.mode,
        profilesSelected: perfCfg.mode === 'lightweight' ? ['desktop'] : perfCfg.profiles,
        eligiblePages: perfEligibleCandidates.length,
        selectedPages: perfSelectedCanonicals.map((u) => redactSensitiveUrl(u)),
        cells: perfCells,
        rawOpportunities,
        lighthouseAvailable: perfAvail.available,
        lighthouseVersion: lhVersion,
        chromiumVersion: perfChromiumVersion,
        repeatsConfigured: perfCfg.mode === 'lightweight' ? 1 : perfCfg.repeats,
        durationMs: Date.now() - perfStartMs,
        cancelled: executionStatus === 'cancelled',
        extraLimitations: perfLimitations,
      });
      performanceSummary = performancePayload.summary;
      moduleResults.push(performanceSummaryToModuleResult(performanceSummary, perfCfg));
    }

    // Finalize accounting, termination reason, coverage, and outcomes AFTER all modules finish.
    progress.executionStage = 'aggregating';
    progress.activeModule = null;
    progress.activeViewportLabel = null;
    if (queue.length > 0) {
      progress.pagesUnattempted = queue.length;
      progress.pagesPending = 0;
    }
    syncProgressStats(true);

    const classificationCounts = countClassifications(aggregatedFindings);
    const respComplete =
      !responsiveSummary ||
      (responsiveSummary.status === 'completed' && responsiveSummary.unattemptedCombinations === 0);
    const xbComplete =
      !crossBrowserSummary ||
      (crossBrowserSummary.status === 'completed' &&
        crossBrowserSummary.unattemptedCombinations === 0 &&
        crossBrowserSummary.unavailableCombinations === 0);
    const a11yComplete =
      !accessibilitySummary ||
      accessibilitySummary.status === 'completed' ||
      accessibilitySummary.status === 'not_run';
    const perfComplete =
      !performanceSummary ||
      (performanceSummary.status === 'completed' &&
        performanceSummary.unattemptedCombinations === 0 &&
        performanceSummary.failedCombinations === 0);
    const completedAllDiscovered =
      terminationReason === 'queue_exhausted' &&
      progress.pagesUnattempted === 0 &&
      pageSummaries.every((p) => p.inspectionCoverage === 'full') &&
      !budget.hasAnyLimitReached() &&
      respComplete &&
      xbComplete &&
      a11yComplete &&
      perfComplete;

    let inspectionCoverage: InspectionCoverage;
    let coverageSummary: string;
    if (executionStatus === 'cancelled') {
      inspectionCoverage = pageSummaries.length > 0 ? 'partial' : 'unusable';
      coverageSummary = `Crawl was cancelled after inspecting ${progress.pagesInspected} of ${progress.pagesDiscovered} discovered page(s). Partial results were preserved.`;
    } else if (pageSummaries.length === 0) {
      inspectionCoverage = 'unusable';
      coverageSummary = 'No pages could be inspected before the crawl stopped.';
    } else if (completedAllDiscovered) {
      inspectionCoverage = 'full';
      coverageSummary = `Configured checks completed across ${progress.pagesInspected} primary page(s)${input.config.checkBrokenLinks ? `, ${linkSummary.uniqueCheckedDestinations} unique link destination(s)` : ''}${responsiveSummary ? `, ${responsiveSummary.completedCombinations}/${responsiveSummary.plannedCombinations} selected responsive combinations` : ''}${crossBrowserSummary ? `, and ${crossBrowserSummary.completedCombinations}/${crossBrowserSummary.plannedCombinations} selected cross-browser combinations` : ''}. Does not guarantee comprehensive testing of all website functionality.`;
    } else if (
      pageSummaries.every(
        (p) => p.inspectionCoverage === 'blocked' || p.inspectionCoverage === 'unusable',
      )
    ) {
      inspectionCoverage = 'blocked';
      coverageSummary = `All ${pageSummaries.length} attempted page(s) were blocked, restricted, or unusable.`;
    } else {
      inspectionCoverage = 'partial';
      const reasonLabel = terminationReason.replace(/_/g, ' ');
      coverageSummary = `Partial coverage (${reasonLabel}): inspected ${progress.pagesInspected}/${progress.pagesDiscovered} discovered page(s)${responsiveSummary ? `, ${responsiveSummary.completedCombinations}/${responsiveSummary.plannedCombinations} responsive combinations` : ''}${crossBrowserSummary ? `, ${crossBrowserSummary.completedCombinations}/${crossBrowserSummary.plannedCombinations} cross-browser combinations` : ''}. Review module coverage and limitations.`;
    }

    let siteOutcome: SiteOutcome | null;
    if (executionStatus === 'cancelled') {
      siteOutcome = pageSummaries.length > 0 ? 'inconclusive' : null;
    } else if (
      latestGroupCounts.detectedIssueGroups > 0 ||
      linkSummary.uniqueBrokenDestinations > 0
    ) {
      siteOutcome = 'issues_found';
    } else if (latestGroupCounts.potentialIssueGroups > 0 || inspectionCoverage !== 'full') {
      siteOutcome = 'inconclusive';
    } else {
      siteOutcome = 'passed';
    }

    const moduleCoverageSummaries: ModuleCoverageSummary[] = [
      buildModuleCoverageSummary({
        moduleId: 'core',
        enabled: true,
        coverageMode: 'all_eligible',
        discovered: progress.pagesDiscovered,
        eligible: progress.pagesDiscovered,
        selected: Math.min(progress.pagesDiscovered, crawlLimits.maxPagesAttempted),
        analyzed: progress.pagesInspected,
        skipped: progress.pagesSkipped,
        unattempted: progress.pagesUnattempted,
        intentionallyExcluded: 0,
        isPartialFromBudget: progress.pagesUnattempted > 0,
      }),
      buildModuleCoverageSummary({
        moduleId: 'links',
        enabled: input.config.checkBrokenLinks,
        coverageMode: 'all_eligible',
        discovered: linkSummary.uniqueInternalDestinations,
        eligible: linkSummary.uniqueInternalDestinations,
        selected: Math.min(linkSummary.uniqueInternalDestinations, crawlLimits.maxUniqueLinkChecks),
        analyzed: linkSummary.uniqueCheckedDestinations,
        skipped: linkSummary.skippedLinksCount,
        unattempted: Math.max(
          0,
          Math.min(linkSummary.uniqueInternalDestinations, crawlLimits.maxUniqueLinkChecks) -
            linkSummary.uniqueCheckedDestinations,
        ),
        intentionallyExcluded: Math.max(
          0,
          linkSummary.uniqueInternalDestinations - crawlLimits.maxUniqueLinkChecks,
        ),
      }),
      buildModuleCoverageSummary({
        moduleId: 'accessibility',
        enabled: Boolean(input.accessibility?.enabled),
        coverageMode: accessibilityCoverage.mode,
        discovered: progress.pagesDiscovered,
        eligible: progress.pagesInspected,
        selected:
          accessibilityCoverage.mode === 'representative'
            ? Math.min(accessibilityCoverage.maxSelectedPages, progress.pagesInspected)
            : accessibilityCoverage.mode === 'explicit_urls'
              ? a11yExplicitNormalized.size
              : progress.pagesInspected,
        analyzed: accessibilitySummary?.pagesAnalyzed ?? 0,
        skipped: Math.max(
          0,
          (accessibilitySummary?.pagesEligible ?? 0) - (accessibilitySummary?.pagesAnalyzed ?? 0),
        ),
        unattempted: 0,
        intentionallyExcluded: a11yIntentionallyExcludedCount,
        isPartialFromBudget: accessibilitySummary?.status === 'partial',
        customPartialLabel: (() => {
          if (!accessibilitySummary || accessibilitySummary.status !== 'partial') return undefined;
          const restrictedFrames =
            accessibilitySummary.crossOriginFramesSkipped +
            accessibilitySummary.inaccessibleFramesSkipped;
          const sel =
            accessibilityCoverage.mode === 'representative'
              ? Math.min(accessibilityCoverage.maxSelectedPages, progress.pagesInspected)
              : accessibilityCoverage.mode === 'explicit_urls'
                ? a11yExplicitNormalized.size
                : progress.pagesInspected;
          if (accessibilitySummary.pagesAnalyzed >= sel && restrictedFrames > 0) {
            return `${accessibilitySummary.pagesAnalyzed}/${sel} pages analyzed (${restrictedFrames} cross-origin/inaccessible frame(s) skipped)`;
          }
          return undefined;
        })(),
      }),
      buildModuleCoverageSummary({
        moduleId: 'responsive',
        enabled: Boolean(input.responsive?.enabled),
        coverageMode: responsiveCoverage.mode,
        discovered: responsiveEligibleCandidates.length,
        eligible: responsiveEligibleCandidates.length,
        selected: respSelectedCanonicals.length,
        analyzed: responsiveSummary?.fullyAnalyzedPages ?? 0,
        skipped: responsiveSummary?.skippedCombinations ?? 0,
        unattempted: responsiveSummary?.unattemptedCombinations ?? 0,
        intentionallyExcluded: respIntentionallyExcludedCount,
        isPartialFromBudget:
          Boolean(responsiveSummary) &&
          (responsiveSummary!.unattemptedCombinations > 0 ||
            responsiveSummary!.partiallyAnalyzedPages > 0 ||
            responsiveSummary!.status === 'partial'),
      }),
      buildModuleCoverageSummary({
        moduleId: 'cross_browser',
        enabled: Boolean(input.crossBrowser?.enabled),
        coverageMode: crossBrowserCoverage.mode,
        discovered: xbEligibleCandidates.length,
        eligible: xbEligibleCandidates.length,
        selected: xbSelectedCanonicals.length,
        analyzed: crossBrowserSummary?.fullyAnalyzedPages ?? 0,
        skipped: crossBrowserSummary?.skippedCombinations ?? 0,
        unattempted:
          (crossBrowserSummary?.unattemptedCombinations ?? 0) +
          (crossBrowserSummary?.unavailableCombinations ?? 0),
        intentionallyExcluded: xbIntentionallyExcludedCount,
        isPartialFromBudget:
          Boolean(crossBrowserSummary) &&
          (crossBrowserSummary!.unattemptedCombinations > 0 ||
            crossBrowserSummary!.unavailableCombinations > 0 ||
            crossBrowserSummary!.partiallyAnalyzedPages > 0 ||
            crossBrowserSummary!.status === 'partial'),
      }),
      buildModuleCoverageSummary({
        moduleId: 'performance',
        enabled: Boolean(input.performance?.enabled),
        coverageMode:
          input.performance?.mode === 'lightweight' ? 'all_eligible' : performanceCoverage.mode,
        discovered: progress.pagesDiscovered,
        eligible: perfEligibleCandidates.length,
        selected: perfSelectedCanonicals.length,
        analyzed: performanceSummary?.fullyAnalyzedPages ?? 0,
        skipped: performanceSummary?.skippedCombinations ?? 0,
        unattempted:
          (performanceSummary?.unattemptedCombinations ?? 0) +
          (performanceSummary?.failedCombinations ?? 0),
        intentionallyExcluded: perfIntentionallyExcludedCount,
        isPartialFromBudget:
          Boolean(performanceSummary) &&
          (performanceSummary!.unattemptedCombinations > 0 ||
            performanceSummary!.partiallyAnalyzedPages > 0 ||
            performanceSummary!.status === 'partial'),
      }),
    ];

    progress.executionStage = 'completed';
    const completedAtMs = Date.now();
    const moduleOutcomes = computeUnifiedModuleOutcomes({
      executionStatus,
      coreSiteOutcome: siteOutcome,
      coreInspectionCoverage: inspectionCoverage,
      coreDetectedIssues: latestGroupCounts.detectedIssueGroups,
      corePotentialIssues: latestGroupCounts.potentialIssueGroups,
      accessibility: accessibilitySummary,
      responsive: responsiveSummary,
      crossBrowser: crossBrowserSummary,
      performance: performanceSummary,
    });

    return {
      runId,
      executionStatus,
      siteOutcome,
      inspectionCoverage,
      coverageSummary,
      terminationReason,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      crawlConfig: input.config,
      crawlLimits,
      crawlProgress: progress,
      pageSummaries,
      pageRecords,
      linksPayload: {
        runId,
        summary: linkSummary,
        groups: linkGroups,
        skippedLinks: finalSkippedLinks,
        outOfScopeLinks: finalOutOfScopeLinks,
      },
      findings: aggregatedFindings,
      findingGroups: latestGroups,
      findingGroupCounts: latestGroupCounts,
      classificationCounts,
      limitations: Array.from(limitationsMap.values()),
      accessibilityPayload,
      accessibilitySummary,
      elementScreenshots: allElementScreenshots,
      responsivePayload,
      responsiveSummary,
      responsiveScreenshots,
      crossBrowserPayload,
      crossBrowserSummary,
      crossBrowserScreenshots,
      performancePayload,
      performanceSummary,
      overallOutcome: moduleOutcomes.overallOutcome,
      moduleOutcomes,
      moduleResults,
      scanPlanRequested: scanPlan,
      moduleCoverageSummaries,
      resourceAccounting: progress.resourceAccounting,
      engineError,
    };
  } catch (error: unknown) {
    const completedAtMs = Date.now();
    const message = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    executionStatus = input.abortSignal?.aborted ? 'cancelled' : 'engine_error';
    terminationReason = input.abortSignal?.aborted ? 'cancelled' : 'engine_error';
    engineError =
      executionStatus === 'engine_error'
        ? {
            code: 'CRAWLER_ENGINE_ERROR',
            message: message.slice(0, 1000),
            timestamp: new Date(completedAtMs).toISOString(),
          }
        : null;
    syncProgressStats(true);
    if (queue.length > 0) {
      progress.pagesUnattempted = queue.length;
      progress.pagesPending = 0;
    }
    progress.budgetExhaustions = budgetTracker.getAll();

    return {
      runId,
      executionStatus,
      siteOutcome: pageSummaries.length > 0 ? 'inconclusive' : null,
      inspectionCoverage: pageSummaries.length > 0 ? 'partial' : 'unusable',
      coverageSummary:
        executionStatus === 'cancelled'
          ? 'Crawl was cancelled before completion. Available partial results were preserved.'
          : 'Crawler engine stopped due to an internal error. Available partial results were preserved.',
      terminationReason,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      crawlConfig: input.config,
      crawlLimits,
      crawlProgress: progress,
      pageSummaries,
      pageRecords,
      linksPayload: {
        runId,
        summary: emptyLinkCheckSummary(),
        groups: [],
        skippedLinks: Array.from(skippedLinkGroups.values()),
        outOfScopeLinks: Array.from(outOfScopeGroups.values()),
      },
      findings: aggregatedFindings,
      findingGroups: latestGroups,
      findingGroupCounts: latestGroupCounts,
      classificationCounts: countClassifications(aggregatedFindings),
      limitations: Array.from(limitationsMap.values()),
      accessibilityPayload: null,
      accessibilitySummary: null,
      elementScreenshots: allElementScreenshots,
      responsivePayload: null,
      responsiveSummary: null,
      responsiveScreenshots,
      crossBrowserPayload: null,
      crossBrowserSummary: null,
      crossBrowserScreenshots,
      performancePayload: null,
      performanceSummary: null,
      overallOutcome: pageSummaries.length > 0 ? 'inconclusive' : null,
      moduleOutcomes: computeUnifiedModuleOutcomes({
        executionStatus,
        coreSiteOutcome: pageSummaries.length > 0 ? 'inconclusive' : null,
        coreInspectionCoverage: pageSummaries.length > 0 ? 'partial' : 'unusable',
        coreDetectedIssues: 0,
        corePotentialIssues: 0,
        accessibility: null,
        responsive: null,
        crossBrowser: null,
        performance: null,
      }),
      moduleResults: [],
      scanPlanRequested: scanPlan,
      moduleCoverageSummaries: [],
      resourceAccounting: progress.resourceAccounting,
      engineError,
    };
  } finally {
    if (resources.browser) {
      const b = resources.browser;
      await b.close().catch(() => undefined);
    }
    if (resources.guardProxy) {
      const p = resources.guardProxy;
      await p.close().catch(() => undefined);
    }
  }
}
