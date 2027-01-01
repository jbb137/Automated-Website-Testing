import { z } from 'zod';
import { EXCLUDED_PATH_MAX_COUNT, ExcludedPathSchema } from './diagnostics.js';
import { RedirectHopSchema } from './models-primitives.js';
import { DEFAULT_EXTERNAL_ALLOWED_METHODS, DEFAULT_EXTERNAL_ALLOWED_PORTS } from './url-policy.js';
import {
  ExecutionStageSchema,
  ResourceAccountingSchema,
  SERVER_BUDGET_HARD_LIMITS,
  type BudgetOverride,
} from './scan-plan.js';

export const ScanKindSchema = z.enum(['single_page', 'site_crawl']);
export type ScanKind = z.infer<typeof ScanKindSchema>;

export const CrawlPresetSchema = z.enum(['quick', 'standard', 'extended']);
export type CrawlPreset = z.infer<typeof CrawlPresetSchema>;

export const MAX_CRAWL_PAGES_HARD_LIMIT = 50;
export const MAX_CRAWL_DEPTH_HARD_LIMIT = 3;
export const MAX_DISCOVERED_URLS_HARD_LIMIT = 500;
export const MAX_QUEUE_SIZE_HARD_LIMIT = 250;
export const MAX_UNIQUE_LINK_CHECKS_HARD_LIMIT = 150;
export const MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT = 25 * 1024 * 1024;
export const DEFAULT_CRAWL_REQUEST_DELAY_MS = 300;
export const DEFAULT_CRAWL_OBSERVATION_MS = 1_500;
export const DEFAULT_DEMO_CRAWL_OBSERVATION_MS = 100;
export const DEFAULT_MAX_LINKS_PER_PAGE = 500;
export const DEFAULT_ROBOTS_MAX_BYTES = 256 * 1024;
export const DEFAULT_LINK_GET_MAX_BYTES = 64 * 1024;

export interface CrawlPresetDefaults {
  label: string;
  maxPages: number;
  maxRequests: number;
  maxTransferBytes: number;
  maxCrawlDurationMs: number;
}

export const CRAWL_PRESET_LIMITS: Record<CrawlPreset, CrawlPresetDefaults> = {
  quick: {
    label: 'Quick (10 pages)',
    maxPages: 10,
    maxRequests: 400,
    maxTransferBytes: 50 * 1024 * 1024,
    maxCrawlDurationMs: 180_000,
  },
  standard: {
    label: 'Standard (25 pages)',
    maxPages: 25,
    maxRequests: 800,
    maxTransferBytes: 50 * 1024 * 1024,
    maxCrawlDurationMs: 360_000,
  },
  extended: {
    label: 'Extended (50 pages)',
    maxPages: 50,
    maxRequests: 1_500,
    maxTransferBytes: 100 * 1024 * 1024,
    maxCrawlDurationMs: 600_000,
  },
};

export const CrawlConfigSchema = z
  .object({
    preset: CrawlPresetSchema.default('quick'),
    maxPages: z.number().int().min(1).max(MAX_CRAWL_PAGES_HARD_LIMIT).default(10),
    maxDepth: z.number().int().min(1).max(MAX_CRAWL_DEPTH_HARD_LIMIT).default(2),
    checkBrokenLinks: z.boolean().default(true),
    captureScreenshots: z.boolean().default(true),
    excludedPaths: z.array(ExcludedPathSchema).max(EXCLUDED_PATH_MAX_COUNT).default([]),
  })
  .strict();
export type CrawlConfig = z.infer<typeof CrawlConfigSchema>;

export const CrawlLimitsSnapshotSchema = z.object({
  maxPagesAttempted: z.number().int().positive(),
  maxDepth: z.number().int().min(1).max(MAX_CRAWL_DEPTH_HARD_LIMIT),
  maxDiscoveredUrls: z.number().int().positive(),
  maxQueueSize: z.number().int().positive(),
  maxUniqueLinkChecks: z.number().int().nonnegative(),
  maxRequests: z.number().int().positive(),
  maxTransferBytes: z.number().int().positive(),
  maxTotalScreenshotBytes: z.number().int().positive(),
  maxRedirects: z.number().int().nonnegative(),
  pageNavigationTimeoutMs: z.number().int().positive(),
  pageObservationWindowMs: z.number().int().nonnegative(),
  pageRunTimeoutMs: z.number().int().positive(),
  maxCrawlDurationMs: z.number().int().positive(),
  requestDelayMs: z.number().int().nonnegative(),
  maxRetries: z.number().int().nonnegative(),
  allowedMethods: z.array(z.string().min(1)),
  allowedPorts: z.array(z.number().int().positive()),
});
export type CrawlLimitsSnapshot = z.infer<typeof CrawlLimitsSnapshotSchema>;

export function resolveCrawlLimitsSnapshot(
  config: CrawlConfig,
  options: {
    isDemoFixture?: boolean;
    budgetOverride?: BudgetOverride;
    strategyMaxRequests?: number;
    strategyMaxTransferBytes?: number;
    strategyMaxCrawlDurationMs?: number;
    strategyMaxScreenshotBytes?: number;
  } = {},
): CrawlLimitsSnapshot {
  const preset = CRAWL_PRESET_LIMITS[config.preset];
  const maxPagesAttempted = Math.min(config.maxPages, SERVER_BUDGET_HARD_LIMITS.maxPages);
  const baseMaxRequests = options.strategyMaxRequests ?? preset.maxRequests;
  const baseMaxTransfer = options.strategyMaxTransferBytes ?? preset.maxTransferBytes;
  const baseMaxDuration = options.strategyMaxCrawlDurationMs ?? preset.maxCrawlDurationMs;
  const baseMaxShots = options.strategyMaxScreenshotBytes ?? MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT;

  return {
    maxPagesAttempted,
    maxDepth: Math.min(config.maxDepth, SERVER_BUDGET_HARD_LIMITS.maxDepth),
    maxDiscoveredUrls: MAX_DISCOVERED_URLS_HARD_LIMIT,
    maxQueueSize: MAX_QUEUE_SIZE_HARD_LIMIT,
    maxUniqueLinkChecks: config.checkBrokenLinks ? MAX_UNIQUE_LINK_CHECKS_HARD_LIMIT : 0,
    maxRequests: Math.min(
      options.budgetOverride?.maxRequests ?? baseMaxRequests,
      SERVER_BUDGET_HARD_LIMITS.maxRequests,
    ),
    maxTransferBytes: Math.min(
      options.budgetOverride?.maxTransferBytes ?? baseMaxTransfer,
      SERVER_BUDGET_HARD_LIMITS.maxTransferBytes,
    ),
    maxTotalScreenshotBytes: Math.min(
      options.budgetOverride?.maxTotalScreenshotBytes ?? baseMaxShots,
      SERVER_BUDGET_HARD_LIMITS.maxTotalScreenshotBytes,
    ),
    maxRedirects: 5,
    pageNavigationTimeoutMs: 15_000,
    pageObservationWindowMs: options.isDemoFixture
      ? DEFAULT_DEMO_CRAWL_OBSERVATION_MS
      : DEFAULT_CRAWL_OBSERVATION_MS,
    pageRunTimeoutMs: 45_000,
    maxCrawlDurationMs: Math.min(
      options.budgetOverride?.maxCrawlDurationMs ?? baseMaxDuration,
      SERVER_BUDGET_HARD_LIMITS.maxCrawlDurationMs,
    ),
    requestDelayMs: options.isDemoFixture ? 0 : DEFAULT_CRAWL_REQUEST_DELAY_MS,
    maxRetries: 0,
    allowedMethods: [...DEFAULT_EXTERNAL_ALLOWED_METHODS],
    allowedPorts: [...DEFAULT_EXTERNAL_ALLOWED_PORTS],
  };
}

export const TerminationReasonSchema = z.enum([
  'queue_exhausted',
  'page_limit_reached',
  'depth_limit_reached',
  'request_limit_reached',
  'byte_limit_reached',
  'time_limit_reached',
  'rate_limited',
  'cancelled',
  'interrupted',
  'engine_error',
]);
export type TerminationReason = z.infer<typeof TerminationReasonSchema>;

export const RobotsStatusSchema = z.enum([
  'not_checked',
  'allowed',
  'applied',
  'unavailable',
  'restricted',
  'rate_limited',
]);
export type RobotsStatus = z.infer<typeof RobotsStatusSchema>;

export const BudgetExhaustionKindSchema = z.enum([
  'request_limit',
  'byte_limit',
  'time_limit',
  'screenshot_limit',
  'url_inventory_limit',
  'queue_size_limit',
  'link_check_limit',
]);
export type BudgetExhaustionKind = z.infer<typeof BudgetExhaustionKindSchema>;

export const BudgetExhaustionSummarySchema = z.object({
  kind: BudgetExhaustionKindSchema,
  configuredMax: z.number().nonnegative(),
  countedUsage: z.number().nonnegative(),
  blockedAttempts: z.number().int().nonnegative().default(0),
  firstAffectedPage: z.string().nullable().default(null),
  affectedPages: z.array(z.string()).default([]),
  sampleResources: z.array(z.string()).default([]),
  firstTimestamp: z.string().datetime(),
  latestTimestamp: z.string().datetime(),
  impactSummary: z.string().min(1),
});
export type BudgetExhaustionSummary = z.infer<typeof BudgetExhaustionSummarySchema>;

export const CrawlProgressSchema = z.object({
  currentPageUrl: z.string().nullable().default(null),
  pagesDiscovered: z.number().int().nonnegative().default(0),
  pagesAttempted: z.number().int().nonnegative().default(0),
  pagesInspected: z.number().int().nonnegative().default(0),
  pagesPartial: z.number().int().nonnegative().default(0),
  pagesPending: z.number().int().nonnegative().default(0),
  pagesFailed: z.number().int().nonnegative().default(0),
  pagesSkipped: z.number().int().nonnegative().default(0),
  pagesUnattempted: z.number().int().nonnegative().default(0),
  linksChecked: z.number().int().nonnegative().default(0),
  totalUniqueLinks: z.number().int().nonnegative().default(0),
  elapsedMs: z.number().nonnegative().default(0),
  detectedIssuesSoFar: z.number().int().nonnegative().default(0),
  potentialIssuesSoFar: z.number().int().nonnegative().default(0),
  limitationsSoFar: z.number().int().nonnegative().default(0),
  uniqueBrokenLinksSoFar: z.number().int().nonnegative().default(0),
  requestsUsed: z.number().int().nonnegative().default(0),
  bytesTransferred: z.number().int().nonnegative().default(0),
  screenshotBytesStored: z.number().int().nonnegative().default(0),
  robotsStatus: RobotsStatusSchema.default('not_checked'),
  budgetExhaustions: z.array(BudgetExhaustionSummarySchema).default([]),
  executionStage: ExecutionStageSchema.default('planning'),
  activeModule: z.string().nullable().default(null),
  activeViewportLabel: z.string().nullable().default(null),
  a11yAnalyzed: z.number().int().nonnegative().default(0),
  responsivePlanned: z.number().int().nonnegative().default(0),
  responsiveCompleted: z.number().int().nonnegative().default(0),
  crossBrowserPlanned: z.number().int().nonnegative().default(0),
  crossBrowserCompleted: z.number().int().nonnegative().default(0),
  activeEngine: z.string().nullable().default(null),
  remainingRequests: z.number().int().nonnegative().nullable().default(null),
  remainingBytes: z.number().int().nonnegative().nullable().default(null),
  remainingDurationMs: z.number().int().nonnegative().nullable().default(null),
  resourceAccounting: ResourceAccountingSchema.nullable().default(null),
});
export type CrawlProgress = z.infer<typeof CrawlProgressSchema>;

export function emptyCrawlProgress(): CrawlProgress {
  return {
    currentPageUrl: null,
    pagesDiscovered: 0,
    pagesAttempted: 0,
    pagesInspected: 0,
    pagesPartial: 0,
    pagesPending: 0,
    pagesFailed: 0,
    pagesSkipped: 0,
    pagesUnattempted: 0,
    linksChecked: 0,
    totalUniqueLinks: 0,
    elapsedMs: 0,
    detectedIssuesSoFar: 0,
    potentialIssuesSoFar: 0,
    limitationsSoFar: 0,
    uniqueBrokenLinksSoFar: 0,
    requestsUsed: 0,
    bytesTransferred: 0,
    screenshotBytesStored: 0,
    robotsStatus: 'not_checked',
    budgetExhaustions: [],
    executionStage: 'planning',
    activeModule: null,
    activeViewportLabel: null,
    a11yAnalyzed: 0,
    responsivePlanned: 0,
    responsiveCompleted: 0,
    crossBrowserPlanned: 0,
    crossBrowserCompleted: 0,
    activeEngine: null,
    remainingRequests: null,
    remainingBytes: null,
    remainingDurationMs: null,
    resourceAccounting: null,
  };
}

export const LinkStatusSchema = z.enum([
  'reachable',
  'broken',
  'redirected',
  'redirect_error',
  'server_error',
  'access_restricted',
  'rate_limited',
  'network_failure',
  'inconclusive',
  'skipped',
]);
export type LinkStatus = z.infer<typeof LinkStatusSchema>;

export const LinkSkipReasonSchema = z.enum([
  'out_of_scope',
  'unsupported_scheme',
  'download_attribute',
  'non_html_extension',
  'query_string_skipped',
  'excluded_auth_or_action',
  'sensitive_url',
  'robots_disallowed',
  'user_excluded',
  'depth_limit_exceeded',
  'page_limit_exceeded',
  'link_check_limit_exceeded',
  'duplicate_alias',
  'extraction_cap_reached',
]);
export type LinkSkipReason = z.infer<typeof LinkSkipReasonSchema>;

export const LinkSourceRefSchema = z.object({
  sourcePageUrl: z.string().min(1),
  linkText: z.string().max(160).default(''),
});
export type LinkSourceRef = z.infer<typeof LinkSourceRefSchema>;

export const LinkCheckGroupSchema = z.object({
  destinationUrl: z.string().min(1),
  status: LinkStatusSchema,
  skipReason: LinkSkipReasonSchema.nullable().default(null),
  httpStatus: z.number().int().min(100).max(599).nullable().default(null),
  methodUsed: z.enum(['HEAD', 'GET', 'page_inspection', 'none']).default('none'),
  reusedFromPageInspection: z.boolean().default(false),
  redirectChain: z.array(RedirectHopSchema).default([]),
  sourcePages: z.array(LinkSourceRefSchema).default([]),
  occurrenceCount: z.number().int().nonnegative().default(0),
  message: z.string().min(1),
  timestamp: z.string().datetime(),
  diagnostic: z.record(z.string(), z.unknown()).default({}),
});
export type LinkCheckGroup = z.infer<typeof LinkCheckGroupSchema>;

export const LinkCheckSummarySchema = z.object({
  totalDiscoveredLinks: z.number().int().nonnegative().default(0),
  uniqueInternalDestinations: z.number().int().nonnegative().default(0),
  uniqueCheckedDestinations: z.number().int().nonnegative().default(0),
  reusedFromPageInspections: z.number().int().nonnegative().default(0),
  uniqueReachable: z.number().int().nonnegative().default(0),
  uniqueBrokenDestinations: z.number().int().nonnegative().default(0),
  brokenLinkOccurrences: z.number().int().nonnegative().default(0),
  uniqueRedirected: z.number().int().nonnegative().default(0),
  uniqueRedirectErrors: z.number().int().nonnegative().default(0),
  uniqueServerErrors: z.number().int().nonnegative().default(0),
  uniqueRestricted: z.number().int().nonnegative().default(0),
  uniqueRateLimited: z.number().int().nonnegative().default(0),
  uniqueNetworkFailures: z.number().int().nonnegative().default(0),
  uniqueInconclusive: z.number().int().nonnegative().default(0),
  skippedLinksCount: z.number().int().nonnegative().default(0),
  outOfScopeLinksCount: z.number().int().nonnegative().default(0),
});
export type LinkCheckSummary = z.infer<typeof LinkCheckSummarySchema>;

export function emptyLinkCheckSummary(): LinkCheckSummary {
  return {
    totalDiscoveredLinks: 0,
    uniqueInternalDestinations: 0,
    uniqueCheckedDestinations: 0,
    reusedFromPageInspections: 0,
    uniqueReachable: 0,
    uniqueBrokenDestinations: 0,
    brokenLinkOccurrences: 0,
    uniqueRedirected: 0,
    uniqueRedirectErrors: 0,
    uniqueServerErrors: 0,
    uniqueRestricted: 0,
    uniqueRateLimited: 0,
    uniqueNetworkFailures: 0,
    uniqueInconclusive: 0,
    skippedLinksCount: 0,
    outOfScopeLinksCount: 0,
  };
}
