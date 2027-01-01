import {
  ALL_BROWSER_ENGINES,
  SCAN_STRATEGY_DEFAULTS,
  buildBudgetReservations,
  resolveCrawlLimitsSnapshot,
  resolveResponsiveProfiles,
  type CrawlConfig,
  type CrawlLimitsSnapshot,
  type CrossBrowserConfig,
  type ModuleCoverageConfig,
  type ModuleCoverageSummary,
  type PerformanceConfig,
  type ResolvedScanPlan,
  type ResponsiveConfig,
  type ScanPlanRequest,
  type ScanStrategyId,
} from '@sitelens/shared';
import { isWithinCrawlScope, normalizeDiscoveredUrl, type CrawlScope } from './url-normalizer.js';
import { isUserExcludedPath } from './exclusions.js';

export interface CandidatePageMeta {
  canonicalUrl: string;
  depth: number;
  pageTitle: string | null;
  hasForm?: boolean;
  hasTable?: boolean;
  hasNav?: boolean;
}

export interface PlanResolutionResult {
  strategy: ScanStrategyId;
  scanPlan: ResolvedScanPlan;
  crawlLimits: CrawlLimitsSnapshot;
  accessibilityCoverage: ModuleCoverageConfig;
  responsiveCoverage: ModuleCoverageConfig;
  crossBrowserCoverage: ModuleCoverageConfig;
  performanceCoverage: ModuleCoverageConfig;
}

/**
 * Resolves user-requested strategy, module coverage configs, and bounded budget overrides
 * into an authoritative ResolvedScanPlan and CrawlLimitsSnapshot (never multiplying limits).
 */
export function resolveScanPlan(input: {
  startUrl: string;
  config: CrawlConfig;
  accessibilityEnabled: boolean;
  responsive?: ResponsiveConfig;
  crossBrowser?: CrossBrowserConfig;
  performance?: PerformanceConfig;
  scanPlanRequest?: ScanPlanRequest;
  isDemoFixture?: boolean;
  limitsOverride?: Partial<CrawlLimitsSnapshot>;
}): PlanResolutionResult {
  const hasExplicitStrategy = input.scanPlanRequest?.strategy !== undefined;
  const strategy: ScanStrategyId = input.scanPlanRequest?.strategy ?? 'custom';
  const defaults = SCAN_STRATEGY_DEFAULTS[strategy];

  // When no explicit ScanPlanRequest was supplied (legacy callers), preserve exact CrawlPreset limits.
  const crawlLimitsBase = resolveCrawlLimitsSnapshot(input.config, {
    isDemoFixture: input.isDemoFixture,
    budgetOverride: input.scanPlanRequest?.budgetOverride,
    strategyMaxRequests: hasExplicitStrategy ? defaults.maxRequests : undefined,
    strategyMaxTransferBytes: hasExplicitStrategy ? defaults.maxTransferBytes : undefined,
    strategyMaxCrawlDurationMs: hasExplicitStrategy ? defaults.maxCrawlDurationMs : undefined,
    strategyMaxScreenshotBytes: hasExplicitStrategy ? defaults.maxTotalScreenshotBytes : undefined,
  });

  const crawlLimits: CrawlLimitsSnapshot = {
    ...crawlLimitsBase,
    ...input.limitsOverride,
    allowedMethods: input.limitsOverride?.allowedMethods ?? crawlLimitsBase.allowedMethods,
    allowedPorts: input.limitsOverride?.allowedPorts ?? crawlLimitsBase.allowedPorts,
  };

  const a11yCoverage: ModuleCoverageConfig = input.scanPlanRequest?.accessibilityCoverage
    ? { ...input.scanPlanRequest.accessibilityCoverage }
    : hasExplicitStrategy
      ? { ...defaults.accessibilityCoverage }
      : { mode: 'all_eligible', maxSelectedPages: crawlLimits.maxPagesAttempted, selectedUrls: [] };

  const respCoverage: ModuleCoverageConfig = input.scanPlanRequest?.responsiveCoverage
    ? { ...input.scanPlanRequest.responsiveCoverage }
    : hasExplicitStrategy
      ? { ...defaults.responsiveCoverage }
      : { mode: 'all_eligible', maxSelectedPages: crawlLimits.maxPagesAttempted, selectedUrls: [] };

  const xbCoverage: ModuleCoverageConfig = input.scanPlanRequest?.crossBrowserCoverage
    ? { ...input.scanPlanRequest.crossBrowserCoverage }
    : hasExplicitStrategy
      ? { ...defaults.crossBrowserCoverage }
      : { mode: 'all_eligible', maxSelectedPages: crawlLimits.maxPagesAttempted, selectedUrls: [] };

  const perfCoverage: ModuleCoverageConfig = input.scanPlanRequest?.performanceCoverage
    ? { ...input.scanPlanRequest.performanceCoverage }
    : hasExplicitStrategy
      ? { ...defaults.performanceCoverage }
      : { mode: 'all_eligible', maxSelectedPages: crawlLimits.maxPagesAttempted, selectedUrls: [] };

  const respEnabled = Boolean(input.responsive?.enabled);
  const profiles =
    respEnabled && input.responsive ? resolveResponsiveProfiles(input.responsive) : [];

  const xbEnabled = Boolean(input.crossBrowser?.enabled);
  const xbEngines =
    xbEnabled && input.crossBrowser ? [...input.crossBrowser.engines] : [...ALL_BROWSER_ENGINES];

  const perfEnabled = Boolean(input.performance?.enabled);
  const perfMode = input.performance?.mode ?? 'lightweight';
  const perfProfiles =
    perfEnabled && input.performance
      ? [...input.performance.profiles]
      : [...defaults.performanceDefaultProfiles];
  const perfRepeats = perfEnabled && input.performance ? input.performance.repeats : 1;

  const prioritizeSecondaryBudget =
    input.scanPlanRequest?.prioritizeSecondaryBudget ?? hasExplicitStrategy;

  const budgetReservations = buildBudgetReservations({
    strategy,
    globalMaxRequests: crawlLimits.maxRequests,
    checkBrokenLinks: input.config.checkBrokenLinks,
    responsiveEnabled: respEnabled,
    crossBrowserEnabled: xbEnabled,
    performanceEnabled: perfEnabled && perfMode === 'detailed',
    prioritizeSecondaryBudget,
  });

  const executionOrder: ResolvedScanPlan['executionOrder'] = ['planning', 'primary_discovery'];
  if (input.accessibilityEnabled) executionOrder.push('accessibility');
  if (input.config.checkBrokenLinks) executionOrder.push('link_checking');
  if (respEnabled) executionOrder.push('responsive');
  if (xbEnabled) executionOrder.push('cross_browser');
  if (perfEnabled) executionOrder.push('performance');
  executionOrder.push('aggregating');

  const scanPlan: ResolvedScanPlan = {
    strategy,
    strategyLabel: hasExplicitStrategy ? defaults.label : `Legacy (${input.config.preset})`,
    startUrl: input.startUrl,
    maxPrimaryPages: crawlLimits.maxPagesAttempted,
    maxDepth: crawlLimits.maxDepth,
    checkBrokenLinks: input.config.checkBrokenLinks,
    captureScreenshots: input.config.captureScreenshots,
    accessibilityEnabled: input.accessibilityEnabled,
    accessibilityCoverage: a11yCoverage,
    responsiveEnabled: respEnabled,
    responsiveCoverage: respCoverage,
    responsiveProfileIds: profiles.map((p) => p.id),
    responsiveProfileCount: profiles.length,
    responsiveCaptureScreenshots: Boolean(input.responsive?.captureScreenshots),
    crossBrowserEnabled: xbEnabled,
    crossBrowserCoverage: xbCoverage,
    crossBrowserEngines: xbEngines,
    crossBrowserCaptureScreenshots: Boolean(input.crossBrowser?.captureScreenshots ?? true),
    performanceEnabled: perfEnabled,
    performanceMode: perfMode,
    performanceCoverage: perfCoverage,
    performanceProfiles: perfProfiles,
    performanceRepeats: perfRepeats,
    maxRequests: crawlLimits.maxRequests,
    maxTransferBytes: crawlLimits.maxTransferBytes,
    maxCrawlDurationMs: crawlLimits.maxCrawlDurationMs,
    maxTotalScreenshotBytes: crawlLimits.maxTotalScreenshotBytes,
    budgetReservations,
    executionOrder,
    prioritizeSecondaryBudget,
  };

  return {
    strategy,
    scanPlan,
    crawlLimits,
    accessibilityCoverage: a11yCoverage,
    responsiveCoverage: respCoverage,
    crossBrowserCoverage: xbCoverage,
    performanceCoverage: perfCoverage,
  };
}

function representativePriorityScore(meta: CandidatePageMeta, startCanonical: string): number {
  let score = 0;
  if (meta.canonicalUrl === startCanonical) score += 100;
  if (meta.depth === 1) score += 40;
  else if (meta.depth === 2) score += 15;
  const p = meta.canonicalUrl.toLowerCase();
  if (/\/(services|products|pricing|plans)\b/.test(p)) score += 25;
  if (/\/(about|contact|faq)\b/.test(p)) score += 20;
  if (/\/(docs|guide|help|blog)\b/.test(p)) score += 15;
  if (meta.hasForm) score += 10;
  if (meta.hasTable) score += 10;
  if (meta.hasNav) score += 5;
  return score;
}

/**
 * Deterministic page selector for module-specific coverage modes (all_eligible, representative,
 * or explicit_urls strictly constrained to authorized crawl scope).
 * Zero AI scoring; never expands scope or adds state-changing/auth routes.
 */
export function selectModuleTargetPages(input: {
  eligiblePages: readonly CandidatePageMeta[];
  coverage: ModuleCoverageConfig;
  startCanonicalUrl: string;
  scope: CrawlScope;
  excludedPaths: readonly string[];
}): {
  selected: string[];
  intentionallyExcluded: string[];
} {
  const { eligiblePages, coverage, startCanonicalUrl, scope, excludedPaths } = input;
  if (eligiblePages.length === 0) {
    return { selected: [], intentionallyExcluded: [] };
  }

  if (coverage.mode === 'all_eligible') {
    return {
      selected: eligiblePages.map((p) => p.canonicalUrl),
      intentionallyExcluded: [],
    };
  }

  if (coverage.mode === 'explicit_urls') {
    const allowedNormalized = new Set<string>();
    for (const raw of coverage.selectedUrls) {
      try {
        const norm = normalizeDiscoveredUrl(raw, startCanonicalUrl);
        if (!norm.ok) continue;
        const parsed = new URL(norm.normalizedUrl);
        if (!isWithinCrawlScope(parsed, scope)) continue;
        if (isUserExcludedPath(parsed.pathname, excludedPaths)) continue;
        allowedNormalized.add(norm.normalizedUrl);
      } catch {
        continue;
      }
    }
    const selected: string[] = [];
    const excluded: string[] = [];
    for (const p of eligiblePages) {
      if (allowedNormalized.has(p.canonicalUrl)) selected.push(p.canonicalUrl);
      else excluded.push(p.canonicalUrl);
    }
    return { selected, intentionallyExcluded: excluded };
  }

  // Representative deterministic selection: start/homepage + diverse top-level sections + layout tags.
  const limit = Math.max(1, Math.min(coverage.maxSelectedPages, eligiblePages.length));
  const ranked = [...eligiblePages].sort((a, b) => {
    const diff =
      representativePriorityScore(b, startCanonicalUrl) -
      representativePriorityScore(a, startCanonicalUrl);
    if (diff !== 0) return diff;
    return a.canonicalUrl.localeCompare(b.canonicalUrl);
  });

  // Deduplicate path-prefix buckets on first pass so distinct site sections get represented early.
  const picked = new Set<string>();
  const seenBuckets = new Set<string>();
  for (const item of ranked) {
    if (picked.size >= limit) break;
    let bucket: string;
    try {
      const segs = new URL(item.canonicalUrl).pathname.split('/').filter(Boolean);
      bucket = segs[0] ?? '/';
    } catch {
      bucket = '/';
    }
    if (!seenBuckets.has(bucket) || item.canonicalUrl === startCanonicalUrl) {
      picked.add(item.canonicalUrl);
      seenBuckets.add(bucket);
    }
  }
  for (const item of ranked) {
    if (picked.size >= limit) break;
    picked.add(item.canonicalUrl);
  }

  const selected: string[] = [];
  const intentionallyExcluded: string[] = [];
  for (const p of eligiblePages) {
    if (picked.has(p.canonicalUrl)) selected.push(p.canonicalUrl);
    else intentionallyExcluded.push(p.canonicalUrl);
  }
  return { selected, intentionallyExcluded };
}

export function buildModuleCoverageSummary(input: {
  moduleId: ModuleCoverageSummary['moduleId'];
  enabled: boolean;
  coverageMode: ModuleCoverageConfig['mode'];
  discovered: number;
  eligible: number;
  selected: number;
  analyzed: number;
  skipped: number;
  unattempted: number;
  intentionallyExcluded: number;
  isPartialFromBudget?: boolean;
  customPartialLabel?: string;
}): ModuleCoverageSummary {
  if (!input.enabled) {
    return {
      moduleId: input.moduleId,
      enabled: false,
      coverageMode: input.coverageMode,
      discovered: input.discovered,
      eligible: 0,
      selected: 0,
      analyzed: 0,
      skipped: 0,
      unattempted: 0,
      intentionallyExcluded: input.discovered,
      completedPlan: false,
      isSampled: false,
      statusLabel: 'Not enabled',
    };
  }

  const isSampled = input.coverageMode !== 'all_eligible' || input.intentionallyExcluded > 0;
  const completedPlan =
    !input.isPartialFromBudget && input.unattempted === 0 && input.selected > 0
      ? input.analyzed + input.skipped >= input.selected
      : !input.isPartialFromBudget && input.unattempted === 0 && input.selected === 0;

  let statusLabel: string;
  if (input.unattempted > 0 || input.isPartialFromBudget) {
    statusLabel =
      input.customPartialLabel ??
      `Partial (${input.analyzed}/${input.selected} selected completed; ${input.unattempted} unattempted)`;
  } else if (isSampled) {
    statusLabel = `${input.analyzed} of ${input.selected} selected completed (${input.intentionallyExcluded} excluded by scope)`;
  } else if (input.selected === 0) {
    statusLabel = 'No eligible pages';
  } else {
    statusLabel = `All ${input.analyzed} eligible analyzed`;
  }

  return {
    moduleId: input.moduleId,
    enabled: true,
    coverageMode: input.coverageMode,
    discovered: input.discovered,
    eligible: input.eligible,
    selected: input.selected,
    analyzed: input.analyzed,
    skipped: input.skipped,
    unattempted: input.unattempted,
    intentionallyExcluded: input.intentionallyExcluded,
    completedPlan,
    isSampled,
    statusLabel,
  };
}
