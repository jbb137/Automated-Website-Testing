import { z } from 'zod';
import {
  ALL_BROWSER_ENGINES,
  BrowserEngineIdSchema,
  type CrossBrowserConfig,
} from './cross-browser.js';
import {
  ALL_PERFORMANCE_PROFILES,
  PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
  PerformanceProfileIdSchema,
  type PerformanceConfig,
} from './performance.js';
import {
  DEFAULT_RESPONSIVE_PROFILE_IDS,
  RESPONSIVE_MAX_PROFILES,
  ResponsivePresetIdSchema,
  type ResponsiveConfig,
  type ResponsivePresetId,
} from './responsive.js';

export const SERVER_MAX_PAGES_HARD_LIMIT = 50;
export const SERVER_MAX_DEPTH_HARD_LIMIT = 3;
export const SERVER_MAX_REQUESTS_HARD_LIMIT = 4_000;
export const SERVER_MAX_TRANSFER_BYTES_HARD_LIMIT = 200 * 1024 * 1024;
export const SERVER_MAX_DURATION_MS_HARD_LIMIT = 900_000; // 15 minutes
export const SERVER_MAX_SCREENSHOT_BYTES_HARD_LIMIT = 75 * 1024 * 1024;

export const SERVER_BUDGET_HARD_LIMITS = {
  maxPages: SERVER_MAX_PAGES_HARD_LIMIT,
  maxDepth: SERVER_MAX_DEPTH_HARD_LIMIT,
  maxRequests: SERVER_MAX_REQUESTS_HARD_LIMIT,
  maxTransferBytes: SERVER_MAX_TRANSFER_BYTES_HARD_LIMIT,
  maxCrawlDurationMs: SERVER_MAX_DURATION_MS_HARD_LIMIT,
  maxTotalScreenshotBytes: SERVER_MAX_SCREENSHOT_BYTES_HARD_LIMIT,
} as const;

export const ScanStrategyIdSchema = z.enum(['quick', 'balanced', 'comprehensive', 'custom']);
export type ScanStrategyId = z.infer<typeof ScanStrategyIdSchema>;

export const ExecutionStageSchema = z.enum([
  'planning',
  'primary_discovery',
  'accessibility',
  'link_checking',
  'responsive',
  'cross_browser',
  'performance',
  'aggregating',
  'completed',
]);
export type ExecutionStage = z.infer<typeof ExecutionStageSchema>;

export const ModuleCoverageModeSchema = z.enum(['all_eligible', 'representative', 'explicit_urls']);
export type ModuleCoverageMode = z.infer<typeof ModuleCoverageModeSchema>;

export const ModuleCoverageConfigSchema = z
  .object({
    mode: ModuleCoverageModeSchema.default('all_eligible'),
    maxSelectedPages: z.number().int().min(1).max(SERVER_MAX_PAGES_HARD_LIMIT).default(5),
    selectedUrls: z.array(z.string().min(1).max(2048)).max(SERVER_MAX_PAGES_HARD_LIMIT).default([]),
  })
  .strict();
export type ModuleCoverageConfig = z.infer<typeof ModuleCoverageConfigSchema>;

export const BudgetOverrideSchema = z
  .object({
    maxRequests: z.number().int().min(1).max(SERVER_MAX_REQUESTS_HARD_LIMIT).optional(),
    maxTransferBytes: z
      .number()
      .int()
      .min(100)
      .max(SERVER_MAX_TRANSFER_BYTES_HARD_LIMIT)
      .optional(),
    maxCrawlDurationMs: z
      .number()
      .int()
      .min(1_000)
      .max(SERVER_MAX_DURATION_MS_HARD_LIMIT)
      .optional(),
    maxTotalScreenshotBytes: z
      .number()
      .int()
      .min(1024)
      .max(SERVER_MAX_SCREENSHOT_BYTES_HARD_LIMIT)
      .optional(),
  })
  .strict();
export type BudgetOverride = z.infer<typeof BudgetOverrideSchema>;

export const ScanPlanRequestSchema = z
  .object({
    strategy: ScanStrategyIdSchema.default('balanced'),
    accessibilityCoverage: ModuleCoverageConfigSchema.optional(),
    responsiveCoverage: ModuleCoverageConfigSchema.optional(),
    crossBrowserCoverage: ModuleCoverageConfigSchema.optional(),
    performanceCoverage: ModuleCoverageConfigSchema.optional(),
    budgetOverride: BudgetOverrideSchema.optional(),
    prioritizeSecondaryBudget: z.boolean().default(true),
  })
  .strict();
export type ScanPlanRequest = z.infer<typeof ScanPlanRequestSchema>;

export interface ScanStrategyDefaults {
  id: ScanStrategyId;
  label: string;
  summary: string;
  maxPages: number;
  maxDepth: number;
  maxRequests: number;
  maxTransferBytes: number;
  maxCrawlDurationMs: number;
  maxTotalScreenshotBytes: number;
  checkBrokenLinks: boolean;
  captureScreenshots: boolean;
  accessibilityDefaultEnabled: boolean;
  accessibilityCoverage: ModuleCoverageConfig;
  responsiveDefaultEnabled: boolean;
  responsiveProfiles: ResponsivePresetId[];
  responsiveCoverage: ModuleCoverageConfig;
  crossBrowserDefaultEnabled: boolean;
  crossBrowserCoverage: ModuleCoverageConfig;
  performanceDefaultEnabled: boolean;
  performanceCoverage: ModuleCoverageConfig;
  performanceDefaultProfiles: Array<'desktop' | 'mobile'>;
  /** Fraction of global request budget reserved (when enabled) as planning allowance. */
  linkReserveFraction: number;
  responsiveReserveFraction: number;
  crossBrowserReserveFraction: number;
  performanceReserveFraction: number;
}

export const SCAN_STRATEGY_DEFAULTS: Readonly<Record<ScanStrategyId, ScanStrategyDefaults>> = {
  quick: {
    id: 'quick',
    label: 'Quick Inspection',
    summary:
      'Rapid preliminary check across up to 10 pages with representative secondary sampling.',
    maxPages: 10,
    maxDepth: 2,
    maxRequests: 400,
    maxTransferBytes: 50 * 1024 * 1024,
    maxCrawlDurationMs: 180_000,
    maxTotalScreenshotBytes: 25 * 1024 * 1024,
    checkBrokenLinks: true,
    captureScreenshots: true,
    accessibilityDefaultEnabled: false,
    accessibilityCoverage: { mode: 'representative', maxSelectedPages: 5, selectedUrls: [] },
    responsiveDefaultEnabled: false,
    responsiveProfiles: ['desktop', 'mobile'],
    responsiveCoverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
    crossBrowserDefaultEnabled: false,
    crossBrowserCoverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
    performanceDefaultEnabled: false,
    performanceCoverage: { mode: 'representative', maxSelectedPages: 1, selectedUrls: [] },
    performanceDefaultProfiles: ['mobile'],
    linkReserveFraction: 0.1,
    responsiveReserveFraction: 0.25,
    crossBrowserReserveFraction: 0.25,
    performanceReserveFraction: 0.2,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced Inspection',
    summary:
      'General-purpose QA across up to 25 pages, all-page accessibility when enabled, and representative responsive testing.',
    maxPages: 25,
    maxDepth: 2,
    maxRequests: 1_200,
    maxTransferBytes: 75 * 1024 * 1024,
    maxCrawlDurationMs: 360_000,
    maxTotalScreenshotBytes: 35 * 1024 * 1024,
    checkBrokenLinks: true,
    captureScreenshots: true,
    accessibilityDefaultEnabled: true,
    accessibilityCoverage: { mode: 'all_eligible', maxSelectedPages: 25, selectedUrls: [] },
    responsiveDefaultEnabled: true,
    responsiveProfiles: [...DEFAULT_RESPONSIVE_PROFILE_IDS],
    responsiveCoverage: { mode: 'representative', maxSelectedPages: 5, selectedUrls: [] },
    crossBrowserDefaultEnabled: false,
    crossBrowserCoverage: { mode: 'representative', maxSelectedPages: 5, selectedUrls: [] },
    performanceDefaultEnabled: false,
    performanceCoverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
    performanceDefaultProfiles: ['mobile'],
    linkReserveFraction: 0.1,
    responsiveReserveFraction: 0.28,
    crossBrowserReserveFraction: 0.28,
    performanceReserveFraction: 0.25,
  },
  comprehensive: {
    id: 'comprehensive',
    label: 'Comprehensive Inspection',
    summary:
      'Deep authorized QA targeting all eligible pages across every enabled module inside a higher bounded budget. Never secretly samples.',
    maxPages: 50,
    maxDepth: 3,
    maxRequests: 3_000,
    maxTransferBytes: 150 * 1024 * 1024,
    maxCrawlDurationMs: 600_000,
    maxTotalScreenshotBytes: 50 * 1024 * 1024,
    checkBrokenLinks: true,
    captureScreenshots: true,
    accessibilityDefaultEnabled: true,
    accessibilityCoverage: { mode: 'all_eligible', maxSelectedPages: 50, selectedUrls: [] },
    responsiveDefaultEnabled: true,
    responsiveProfiles: [...DEFAULT_RESPONSIVE_PROFILE_IDS],
    responsiveCoverage: { mode: 'all_eligible', maxSelectedPages: 50, selectedUrls: [] },
    crossBrowserDefaultEnabled: false,
    crossBrowserCoverage: { mode: 'all_eligible', maxSelectedPages: 50, selectedUrls: [] },
    performanceDefaultEnabled: false,
    performanceCoverage: { mode: 'all_eligible', maxSelectedPages: 50, selectedUrls: [] },
    performanceDefaultProfiles: ['desktop', 'mobile'],
    linkReserveFraction: 0.08,
    responsiveReserveFraction: 0.45,
    crossBrowserReserveFraction: 0.4,
    performanceReserveFraction: 0.35,
  },
  custom: {
    id: 'custom',
    label: 'Custom Inspection',
    summary: 'Explicitly configure modules, per-module page scope, viewports, and bounded budgets.',
    maxPages: 25,
    maxDepth: 2,
    maxRequests: 1_200,
    maxTransferBytes: 75 * 1024 * 1024,
    maxCrawlDurationMs: 360_000,
    maxTotalScreenshotBytes: 35 * 1024 * 1024,
    checkBrokenLinks: true,
    captureScreenshots: true,
    accessibilityDefaultEnabled: false,
    accessibilityCoverage: { mode: 'all_eligible', maxSelectedPages: 25, selectedUrls: [] },
    responsiveDefaultEnabled: false,
    responsiveProfiles: [...DEFAULT_RESPONSIVE_PROFILE_IDS],
    responsiveCoverage: { mode: 'representative', maxSelectedPages: 5, selectedUrls: [] },
    crossBrowserDefaultEnabled: false,
    crossBrowserCoverage: { mode: 'representative', maxSelectedPages: 5, selectedUrls: [] },
    performanceDefaultEnabled: false,
    performanceCoverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
    performanceDefaultProfiles: ['mobile'],
    linkReserveFraction: 0.1,
    responsiveReserveFraction: 0.25,
    crossBrowserReserveFraction: 0.25,
    performanceReserveFraction: 0.25,
  },
};

export const ResourceAccountingSchema = z.object({
  topLevelNavigationAttempts: z.number().int().nonnegative().default(0),
  routedRequestAttempts: z.number().int().nonnegative().default(0),
  browserAllowedRequests: z.number().int().nonnegative().default(0),
  browserBlockedBeforeSend: z.number().int().nonnegative().default(0),
  guardedFetchAttempts: z.number().int().nonnegative().default(0),
  observedHttpResponses: z.number().int().nonnegative().default(0),
  redirectHopsFollowed: z.number().int().nonnegative().default(0),
  retryAttempts: z.number().int().nonnegative().default(0),
  budgetUnitsConsumed: z.number().int().nonnegative().default(0),
  maxBudgetUnits: z.number().int().nonnegative().default(0),
  proxyConnectionsAccepted: z.number().int().nonnegative().default(0),
  proxyConnectionsBlocked: z.number().int().nonnegative().default(0),
  proxyVisibilityNote: z
    .string()
    .default(
      'Proxy connection counts include encrypted HTTPS CONNECT tunnels; inner HTTPS HTTP requests are counted at the browser routing layer.',
    ),
  bytesTransferred: z.number().int().nonnegative().default(0),
  bytesForwarded: z.number().int().nonnegative().default(0),
  maxTransferBytes: z.number().int().nonnegative().default(0),
  screenshotBytesStored: z.number().int().nonnegative().default(0),
  maxScreenshotBytes: z.number().int().nonnegative().default(0),
  performanceEvidenceBytes: z.number().int().nonnegative().default(0),
  maxPerformanceEvidenceBytes: z
    .number()
    .int()
    .nonnegative()
    .default(PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN),
});
export type ResourceAccounting = z.infer<typeof ResourceAccountingSchema>;

export function emptyResourceAccounting(
  maxBudgetUnits = 0,
  maxTransferBytes = 0,
  maxScreenshotBytes = 0,
): ResourceAccounting {
  return {
    topLevelNavigationAttempts: 0,
    routedRequestAttempts: 0,
    browserAllowedRequests: 0,
    browserBlockedBeforeSend: 0,
    guardedFetchAttempts: 0,
    observedHttpResponses: 0,
    redirectHopsFollowed: 0,
    retryAttempts: 0,
    budgetUnitsConsumed: 0,
    maxBudgetUnits,
    proxyConnectionsAccepted: 0,
    proxyConnectionsBlocked: 0,
    proxyVisibilityNote:
      'Proxy connection counts include encrypted HTTPS CONNECT tunnels; inner HTTPS HTTP requests are counted at the browser routing layer.',
    bytesTransferred: 0,
    bytesForwarded: 0,
    maxTransferBytes,
    screenshotBytesStored: 0,
    maxScreenshotBytes,
    performanceEvidenceBytes: 0,
    maxPerformanceEvidenceBytes: PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
  };
}

export const BudgetReservationSchema = z.object({
  globalMaxRequests: z.number().int().positive(),
  primaryDiscoveryAllowance: z.number().int().nonnegative(),
  linkCheckingReserve: z.number().int().nonnegative(),
  responsiveReserve: z.number().int().nonnegative(),
  crossBrowserReserve: z.number().int().nonnegative().default(0),
  performanceReserve: z.number().int().nonnegative().default(0),
  redistributionPolicy: z
    .string()
    .default(
      'Unused planning allowances automatically redistribute to subsequent stages inside the authoritative global budget.',
    ),
});
export type BudgetReservation = z.infer<typeof BudgetReservationSchema>;

export const ModuleCoverageSummarySchema = z.object({
  moduleId: z.enum([
    'core',
    'accessibility',
    'links',
    'responsive',
    'cross_browser',
    'performance',
  ]),
  enabled: z.boolean(),
  coverageMode: ModuleCoverageModeSchema.default('all_eligible'),
  discovered: z.number().int().nonnegative().default(0),
  eligible: z.number().int().nonnegative().default(0),
  selected: z.number().int().nonnegative().default(0),
  analyzed: z.number().int().nonnegative().default(0),
  skipped: z.number().int().nonnegative().default(0),
  unattempted: z.number().int().nonnegative().default(0),
  intentionallyExcluded: z.number().int().nonnegative().default(0),
  completedPlan: z.boolean().default(false),
  isSampled: z.boolean().default(false),
  statusLabel: z.string().min(1),
});
export type ModuleCoverageSummary = z.infer<typeof ModuleCoverageSummarySchema>;

export const ResolvedScanPlanSchema = z.object({
  strategy: ScanStrategyIdSchema,
  strategyLabel: z.string().min(1),
  startUrl: z.string().min(1),
  maxPrimaryPages: z.number().int().positive(),
  maxDepth: z.number().int().min(1).max(SERVER_MAX_DEPTH_HARD_LIMIT),
  checkBrokenLinks: z.boolean(),
  captureScreenshots: z.boolean(),
  accessibilityEnabled: z.boolean(),
  accessibilityCoverage: ModuleCoverageConfigSchema,
  responsiveEnabled: z.boolean(),
  responsiveCoverage: ModuleCoverageConfigSchema,
  responsiveProfileIds: z.array(ResponsivePresetIdSchema.or(z.literal('custom'))).default([]),
  responsiveProfileCount: z.number().int().min(0).max(RESPONSIVE_MAX_PROFILES).default(0),
  responsiveCaptureScreenshots: z.boolean().default(true),
  crossBrowserEnabled: z.boolean().default(false),
  crossBrowserCoverage: ModuleCoverageConfigSchema.default({
    mode: 'representative',
    maxSelectedPages: 5,
    selectedUrls: [],
  }),
  crossBrowserEngines: z.array(BrowserEngineIdSchema).default([...ALL_BROWSER_ENGINES]),
  crossBrowserCaptureScreenshots: z.boolean().default(true),
  performanceEnabled: z.boolean().default(false),
  performanceMode: z.enum(['lightweight', 'detailed']).default('lightweight'),
  performanceCoverage: ModuleCoverageConfigSchema.default({
    mode: 'representative',
    maxSelectedPages: 3,
    selectedUrls: [],
  }),
  performanceProfiles: z.array(PerformanceProfileIdSchema).default([...ALL_PERFORMANCE_PROFILES]),
  performanceRepeats: z.number().int().min(1).max(3).default(1),
  maxRequests: z.number().int().positive(),
  maxTransferBytes: z.number().int().positive(),
  maxCrawlDurationMs: z.number().int().positive(),
  maxTotalScreenshotBytes: z.number().int().positive(),
  budgetReservations: BudgetReservationSchema,
  executionOrder: z
    .array(ExecutionStageSchema)
    .default([
      'planning',
      'primary_discovery',
      'accessibility',
      'link_checking',
      'responsive',
      'aggregating',
    ]),
  prioritizeSecondaryBudget: z.boolean().default(true),
});
export type ResolvedScanPlan = z.infer<typeof ResolvedScanPlanSchema>;

export const WorkloadWarningSchema = z.object({
  code: z.string().min(1),
  severity: z.enum(['info', 'warning']),
  message: z.string().min(1),
  suggestion: z.string().min(1),
  recommendedAction: z
    .enum([
      'reduce_viewports',
      'sample_responsive',
      'switch_balanced',
      'switch_comprehensive',
      'increase_budget',
      'use_lightweight_perf',
      'reduce_perf_profiles',
      'none',
    ])
    .default('none'),
});
export type WorkloadWarning = z.infer<typeof WorkloadWarningSchema>;

export const WorkloadEstimateSchema = z.object({
  maxPrimaryPages: z.number().int().positive(),
  plannedAccessibilityPagesMax: z.number().int().nonnegative(),
  plannedResponsivePagesMax: z.number().int().nonnegative(),
  responsiveProfileCount: z.number().int().nonnegative(),
  maxResponsiveCombinations: z.number().int().nonnegative(),
  estimatedPrimaryDesktopReused: z.number().int().nonnegative(),
  estimatedSecondaryNavigations: z.number().int().nonnegative(),
  plannedCrossBrowserPagesMax: z.number().int().nonnegative().default(0),
  crossBrowserEngineCount: z.number().int().nonnegative().default(0),
  maxCrossBrowserCombinations: z.number().int().nonnegative().default(0),
  estimatedCrossBrowserReusedChromium: z.number().int().nonnegative().default(0),
  estimatedCrossBrowserSecondaryNavs: z.number().int().nonnegative().default(0),
  plannedPerformanceLightweightPagesMax: z.number().int().nonnegative().default(0),
  plannedPerformanceDetailedPagesMax: z.number().int().nonnegative().default(0),
  performanceProfileCount: z.number().int().nonnegative().default(0),
  performanceRepeats: z.number().int().nonnegative().default(1),
  maxPerformanceAuditCombinations: z.number().int().nonnegative().default(0),
  estimatedPerformanceAdditionalNavs: z.number().int().nonnegative().default(0),
  estimatedTotalScreenshotsMax: z.number().int().nonnegative(),
  configuredMaxRequests: z.number().int().positive(),
  configuredMaxTransferBytes: z.number().int().positive(),
  configuredMaxDurationMs: z.number().int().positive(),
  configuredMaxScreenshotBytes: z.number().int().positive(),
  /** Request range estimates based on observed or bounded page weights (never invented exact totals). */
  lightSiteRequestsRange: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
  moderateSiteRequestsRange: z.tuple([
    z.number().int().nonnegative(),
    z.number().int().nonnegative(),
  ]),
  heavySiteRequestsRange: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
  observedRequestsPerRender: z.number().nonnegative().nullable().default(null),
  observedProjectedTotalRequests: z.number().int().nonnegative().nullable().default(null),
  unlikelyToFitModerate: z.boolean().default(false),
  unlikelyToFitHeavy: z.boolean().default(false),
  disclaimer: z
    .string()
    .default(
      'Bounded configuration estimates only — actual request consumption depends on page asset count, redirects, and third-party resources.',
    ),
  warnings: z.array(WorkloadWarningSchema).default([]),
});
export type WorkloadEstimate = z.infer<typeof WorkloadEstimateSchema>;

export function estimateScanWorkload(input: {
  strategy: ScanStrategyId;
  maxPrimaryPages: number;
  checkBrokenLinks: boolean;
  captureScreenshots: boolean;
  accessibilityEnabled: boolean;
  accessibilityCoverage?: Partial<ModuleCoverageConfig>;
  responsive?: Pick<
    ResponsiveConfig,
    'enabled' | 'profiles' | 'customViewport' | 'captureScreenshots'
  >;
  responsiveCoverage?: Partial<ModuleCoverageConfig>;
  crossBrowser?: Pick<CrossBrowserConfig, 'enabled' | 'engines' | 'captureScreenshots'>;
  crossBrowserCoverage?: Partial<ModuleCoverageConfig>;
  performance?: Pick<PerformanceConfig, 'enabled' | 'mode' | 'profiles' | 'repeats'>;
  performanceCoverage?: Partial<ModuleCoverageConfig>;
  maxRequests: number;
  maxTransferBytes: number;
  maxCrawlDurationMs: number;
  maxTotalScreenshotBytes: number;
  observedRequestsPerRender?: number | null;
}): WorkloadEstimate {
  const maxPages = Math.max(1, input.maxPrimaryPages);
  const a11yMode = input.accessibilityCoverage?.mode ?? 'all_eligible';
  const a11yPagesMax = !input.accessibilityEnabled
    ? 0
    : a11yMode === 'all_eligible'
      ? maxPages
      : a11yMode === 'representative'
        ? Math.min(maxPages, input.accessibilityCoverage?.maxSelectedPages ?? 5)
        : Math.min(maxPages, Math.max(1, input.accessibilityCoverage?.selectedUrls?.length ?? 1));

  const respEnabled = Boolean(input.responsive?.enabled);
  const profileIds = input.responsive?.profiles ?? [];
  const profileCount = respEnabled
    ? Math.min(
        RESPONSIVE_MAX_PROFILES,
        profileIds.length + (input.responsive?.customViewport ? 1 : 0),
      )
    : 0;
  const respMode = input.responsiveCoverage?.mode ?? 'all_eligible';
  const respPagesMax = !respEnabled
    ? 0
    : respMode === 'all_eligible'
      ? maxPages
      : respMode === 'representative'
        ? Math.min(maxPages, input.responsiveCoverage?.maxSelectedPages ?? 5)
        : Math.min(maxPages, Math.max(1, input.responsiveCoverage?.selectedUrls?.length ?? 1));

  const hasExactDesktop = respEnabled && profileIds.includes('desktop');
  const maxRespCombos = respPagesMax * profileCount;
  const reusedPrimary = hasExactDesktop ? respPagesMax : 0;
  const secondaryNavs = Math.max(0, maxRespCombos - reusedPrimary);

  const xbEnabled = Boolean(input.crossBrowser?.enabled);
  const xbEngines = xbEnabled ? (input.crossBrowser?.engines ?? []) : [];
  const xbMode = input.crossBrowserCoverage?.mode ?? 'representative';
  const xbPagesMax = !xbEnabled
    ? 0
    : xbMode === 'all_eligible'
      ? maxPages
      : xbMode === 'representative'
        ? Math.min(maxPages, input.crossBrowserCoverage?.maxSelectedPages ?? 5)
        : Math.min(maxPages, Math.max(1, input.crossBrowserCoverage?.selectedUrls?.length ?? 1));
  const maxXbCombos = xbPagesMax * xbEngines.length;
  const xbReusedChromium = xbEnabled && xbEngines.includes('chromium') ? xbPagesMax : 0;
  const xbSecondaryNavs = Math.max(0, maxXbCombos - xbReusedChromium);

  const perfEnabled = Boolean(input.performance?.enabled);
  const perfDetailed = perfEnabled && input.performance?.mode === 'detailed';
  const perfProfileCount = perfDetailed ? (input.performance?.profiles?.length ?? 0) : 0;
  const perfRepeats = perfDetailed ? Math.min(3, Math.max(1, input.performance?.repeats ?? 1)) : 1;
  const perfMode = input.performanceCoverage?.mode ?? 'representative';
  const perfLightweightPagesMax = perfEnabled ? maxPages : 0;
  const perfDetailedPagesMax = !perfDetailed
    ? 0
    : perfMode === 'all_eligible'
      ? maxPages
      : perfMode === 'representative'
        ? Math.min(maxPages, input.performanceCoverage?.maxSelectedPages ?? 3)
        : Math.min(maxPages, Math.max(1, input.performanceCoverage?.selectedUrls?.length ?? 1));
  const maxPerfCombos = perfDetailedPagesMax * perfProfileCount * perfRepeats;
  // Detailed Lighthouse audits always run in cold isolated browser state (additional navigations).
  const perfAdditionalNavs = maxPerfCombos;

  const totalRendersMax = maxPages + secondaryNavs + xbSecondaryNavs + perfAdditionalNavs;
  const linkOverhead = input.checkBrokenLinks ? maxPages * 2 : 0;
  const totalShotsMax =
    (input.captureScreenshots ? maxPages : 0) +
    (respEnabled && input.responsive?.captureScreenshots ? secondaryNavs : 0) +
    (xbEnabled && input.crossBrowser?.captureScreenshots ? xbSecondaryNavs : 0);

  const rangeFor = (lowPer: number, highPer: number): [number, number] => [
    Math.round(totalRendersMax * lowPer + linkOverhead * 0.5),
    Math.round(totalRendersMax * highPer + linkOverhead),
  ];
  const lightRange = rangeFor(10, 25);
  const moderateRange = rangeFor(25, 55);
  const heavyRange = rangeFor(55, 95);

  const obs =
    input.observedRequestsPerRender && input.observedRequestsPerRender > 0
      ? Math.round(input.observedRequestsPerRender * 10) / 10
      : null;
  const observedProjected = obs ? Math.round(totalRendersMax * obs + linkOverhead) : null;

  const warnings: WorkloadWarning[] = [];
  const unlikelyMod = moderateRange[1] > input.maxRequests;
  const unlikelyHeavy = heavyRange[1] > input.maxRequests;

  if (
    respEnabled &&
    profileCount >= 3 &&
    respMode === 'all_eligible' &&
    maxPages >= 15 &&
    input.maxRequests <= 1_200
  ) {
    warnings.push({
      code: 'HIGH_COMBO_BUDGET_RISK',
      severity: 'warning',
      message: `Up to ${maxRespCombos} responsive combinations (${secondaryNavs} secondary navigations) may exhaust ${input.maxRequests.toLocaleString()} request units before completion.`,
      suggestion:
        'Switch responsive coverage to Representative Pages, reduce viewport profiles, or choose Comprehensive Inspection.',
      recommendedAction: 'sample_responsive',
    });
  } else if (unlikelyHeavy && input.strategy !== 'comprehensive') {
    warnings.push({
      code: 'HEAVY_SITE_BUDGET_WARNING',
      severity: 'info',
      message: `On asset-heavy sites (55–95 req/render), up to ${heavyRange[1].toLocaleString()} units could be needed vs. ${input.maxRequests.toLocaleString()} configured.`,
      suggestion:
        input.maxRequests < SCAN_STRATEGY_DEFAULTS.comprehensive.maxRequests
          ? 'Consider Comprehensive Inspection (3,000 units) or fewer responsive pages if inspecting an asset-heavy site.'
          : 'Reduce page limit or responsive profiles if the site stops early.',
      recommendedAction:
        input.maxRequests < SCAN_STRATEGY_DEFAULTS.comprehensive.maxRequests
          ? 'switch_comprehensive'
          : 'reduce_viewports',
    });
  }

  if (unlikelyMod && warnings.length === 0) {
    warnings.push({
      code: 'MODERATE_SITE_BUDGET_WARNING',
      severity: 'warning',
      message: `Even moderate sites (25–55 req/render) may reach ${moderateRange[1].toLocaleString()} units against a ${input.maxRequests.toLocaleString()} limit.`,
      suggestion:
        'Reduce viewport profiles, narrow responsive scope, or raise the bounded custom budget.',
      recommendedAction: 'increase_budget',
    });
  }

  if (
    input.strategy === 'comprehensive' &&
    maxPages > 30 &&
    respEnabled &&
    respMode === 'all_eligible'
  ) {
    warnings.push({
      code: 'COMPREHENSIVE_LARGE_SCOPE_NOTE',
      severity: 'info',
      message: `Comprehensive mode never silently samples: up to ${maxRespCombos} page-profile combinations will be attempted inside the ${input.maxRequests.toLocaleString()} unit cap.`,
      suggestion:
        'If budget runs low, unattempted combinations will be marked partial rather than hidden.',
      recommendedAction: 'none',
    });
  }

  if (perfDetailed && maxPerfCombos >= 6 && input.maxRequests <= 1_200) {
    warnings.push({
      code: 'PERF_DETAILED_BUDGET_RISK',
      severity: 'warning',
      message: `${perfDetailedPagesMax} page(s) × ${perfProfileCount} profile(s) × ${perfRepeats} repeat(s) = ${maxPerfCombos} additional cold Lighthouse navigations inside a ${input.maxRequests.toLocaleString()} request cap.`,
      suggestion:
        'Use lightweight mode only, reduce detailed pages, pick one profile (e.g., mobile), lower repeat count, or choose Comprehensive Inspection.',
      recommendedAction: 'use_lightweight_perf',
    });
  }

  return {
    maxPrimaryPages: maxPages,
    plannedAccessibilityPagesMax: a11yPagesMax,
    plannedResponsivePagesMax: respPagesMax,
    responsiveProfileCount: profileCount,
    maxResponsiveCombinations: maxRespCombos,
    estimatedPrimaryDesktopReused: reusedPrimary,
    estimatedSecondaryNavigations: secondaryNavs,
    plannedCrossBrowserPagesMax: xbPagesMax,
    crossBrowserEngineCount: xbEngines.length,
    maxCrossBrowserCombinations: maxXbCombos,
    estimatedCrossBrowserReusedChromium: xbReusedChromium,
    estimatedCrossBrowserSecondaryNavs: xbSecondaryNavs,
    plannedPerformanceLightweightPagesMax: perfLightweightPagesMax,
    plannedPerformanceDetailedPagesMax: perfDetailedPagesMax,
    performanceProfileCount: perfProfileCount,
    performanceRepeats: perfRepeats,
    maxPerformanceAuditCombinations: maxPerfCombos,
    estimatedPerformanceAdditionalNavs: perfAdditionalNavs,
    estimatedTotalScreenshotsMax: totalShotsMax,
    configuredMaxRequests: input.maxRequests,
    configuredMaxTransferBytes: input.maxTransferBytes,
    configuredMaxDurationMs: input.maxCrawlDurationMs,
    configuredMaxScreenshotBytes: input.maxTotalScreenshotBytes,
    lightSiteRequestsRange: lightRange,
    moderateSiteRequestsRange: moderateRange,
    heavySiteRequestsRange: heavyRange,
    observedRequestsPerRender: obs,
    observedProjectedTotalRequests: observedProjected,
    unlikelyToFitModerate: unlikelyMod,
    unlikelyToFitHeavy: unlikelyHeavy,
    disclaimer:
      'Bounded configuration estimates only — actual request consumption depends on page asset count, redirects, and third-party resources.',
    warnings,
  };
}

export function buildBudgetReservations(input: {
  strategy: ScanStrategyId;
  globalMaxRequests: number;
  checkBrokenLinks: boolean;
  responsiveEnabled: boolean;
  crossBrowserEnabled?: boolean;
  performanceEnabled?: boolean;
  prioritizeSecondaryBudget: boolean;
}): BudgetReservation {
  const g = input.globalMaxRequests;
  if (
    !input.prioritizeSecondaryBudget ||
    (!input.checkBrokenLinks &&
      !input.responsiveEnabled &&
      !input.crossBrowserEnabled &&
      !input.performanceEnabled)
  ) {
    return {
      globalMaxRequests: g,
      primaryDiscoveryAllowance: g,
      linkCheckingReserve: 0,
      responsiveReserve: 0,
      crossBrowserReserve: 0,
      performanceReserve: 0,
      redistributionPolicy:
        'Sequential global pool without reserved allowances (authoritative global cap enforced).',
    };
  }
  const defaults = SCAN_STRATEGY_DEFAULTS[input.strategy];
  const rawLink = input.checkBrokenLinks ? defaults.linkReserveFraction : 0;
  const rawResp = input.responsiveEnabled ? defaults.responsiveReserveFraction : 0;
  const rawXb = input.crossBrowserEnabled ? defaults.crossBrowserReserveFraction : 0;
  const rawPerf = input.performanceEnabled ? defaults.performanceReserveFraction : 0;
  // Cap combined secondary reservations at 65% so primary discovery always retains meaningful headroom.
  const totalRaw = rawLink + rawResp + rawXb + rawPerf;
  const scale = totalRaw > 0.65 ? 0.65 / totalRaw : 1;
  const linkReserve = Math.floor(g * rawLink * scale);
  const respReserve = Math.floor(g * rawResp * scale);
  const xbReserve = Math.floor(g * rawXb * scale);
  const perfReserve = Math.floor(g * rawPerf * scale);
  const primaryAllowance = Math.max(
    Math.min(g, 10),
    g - linkReserve - respReserve - xbReserve - perfReserve,
  );
  return {
    globalMaxRequests: g,
    primaryDiscoveryAllowance: primaryAllowance,
    linkCheckingReserve: linkReserve,
    responsiveReserve: respReserve,
    crossBrowserReserve: xbReserve,
    performanceReserve: perfReserve,
    redistributionPolicy:
      'Unused planning allowances automatically redistribute to subsequent stages inside the authoritative global budget.',
  };
}
