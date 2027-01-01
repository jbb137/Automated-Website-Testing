import { z } from 'zod';
import {
  AccessibilityConfigSchema,
  AccessibilityPageReportSchema,
  AccessibilitySummarySchema,
} from './accessibility.js';
import {
  CrawlConfigSchema,
  CrawlLimitsSnapshotSchema,
  CrawlProgressSchema,
  LinkCheckGroupSchema,
  LinkCheckSummarySchema,
  ScanKindSchema,
  TerminationReasonSchema,
} from './crawl.js';
import {
  DiagnosticDetailsSchema,
  FindingConfidenceSchema,
  FindingGroupCountsSchema,
  FrameContextSchema,
} from './diagnostics.js';
import { TestModuleResultSchema, UnifiedModuleOutcomesSchema } from './modules.js';
import {
  FindingClassificationSchema,
  FindingSeveritySchema,
  RedirectHopSchema,
  SiteOutcomeSchema,
} from './models-primitives.js';
import { CrossBrowserConfigSchema, CrossBrowserSummarySchema } from './cross-browser.js';
import { PerformanceConfigSchema, PerformanceSummarySchema } from './performance.js';
import { ResponsiveConfigSchema, ResponsiveSummarySchema } from './responsive.js';
import {
  ModuleCoverageSummarySchema,
  ResolvedScanPlanSchema,
  ResourceAccountingSchema,
  ScanPlanRequestSchema,
  ScanStrategyIdSchema,
} from './scan-plan.js';
import { DemoTargetIdSchema, DemoTargetSchema, MultiPageFixtureIdSchema } from './targets.js';
import { MAX_EXTERNAL_URL_LENGTH } from './url-policy.js';

export {
  FindingClassificationSchema,
  FindingSeveritySchema,
  RedirectHopSchema,
  SiteOutcomeSchema,
  type FindingClassification,
  type FindingSeverity,
  type RedirectHop,
  type SiteOutcome,
} from './models-primitives.js';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const UuidSchema = z.string().regex(UUID_PATTERN, 'Must be a valid UUID');

export const RunSourceTypeSchema = z.enum(['demo_fixture', 'custom_url']);
export type RunSourceType = z.infer<typeof RunSourceTypeSchema>;

export const ExecutionStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'cancelled',
  'interrupted',
  'engine_error',
]);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const InspectionCoverageSchema = z.enum([
  'full',
  'partial',
  'blocked',
  'unusable',
  'legacy_unknown',
]);
export type InspectionCoverage = z.infer<typeof InspectionCoverageSchema>;

export const ScreenshotAssessmentSchema = z.enum([
  'rendered',
  'minimal_or_blank',
  'unavailable',
  'unknown',
]);
export type ScreenshotAssessment = z.infer<typeof ScreenshotAssessmentSchema>;

export const FindingModuleSchema = z.enum([
  'page-load',
  'console-errors',
  'page-errors',
  'network-failures',
  'screenshot',
  'policy-guard',
  'crawler',
  'soft-404',
]);
export type FindingModule = z.infer<typeof FindingModuleSchema>;

export const FindingCategorySchema = z.enum([
  'navigation',
  'console_error',
  'uncaught_exception',
  'http_error',
  'network_failure',
  'evidence_error',
  'access_restricted',
  'rate_limited',
  'policy_blocked',
  'proxy_error',
  'resource_limit',
  'broken_link',
  'soft_404_suspected',
]);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const RelatedEventSchema = z.object({
  eventType: z.string().min(1),
  summary: z.string().min(1),
  affectedUrl: z.string().min(1),
  timestamp: z.string().datetime(),
  evidence: z.record(z.string(), z.unknown()).default({}),
});
export type RelatedEvent = z.infer<typeof RelatedEventSchema>;

export const FindingSchema = z.object({
  id: UuidSchema,
  runId: UuidSchema,
  module: FindingModuleSchema,
  category: FindingCategorySchema,
  classification: FindingClassificationSchema.default('legacy_unclassified'),
  severity: FindingSeveritySchema,
  severityReason: z.string().nullable().default(null),
  confidence: FindingConfidenceSchema.default('legacy_unknown'),
  fingerprint: z.string().nullable().default(null),
  sourceOrigin: z.string().nullable().default(null),
  sourceResource: z.string().nullable().default(null),
  pageUrl: z.string().nullable().default(null),
  frameContext: FrameContextSchema.default('unknown'),
  isThirdPartySource: z.boolean().default(false),
  diagnostic: DiagnosticDetailsSchema.nullable().default(null),
  title: z.string().min(1),
  description: z.string().min(1),
  affectedUrl: z.string().min(1),
  evidence: z.record(z.string(), z.unknown()),
  groupingReason: z.string().nullable().default(null),
  relatedEvents: z.array(RelatedEventSchema).default([]),
  isConfirmedSiteDefect: z.boolean().default(false),
  timestamp: z.string().datetime(),
  screenshotArtifactId: UuidSchema.nullable(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const ArtifactMetadataSchema = z.object({
  id: UuidSchema,
  runId: UuidSchema,
  kind: z.enum(['screenshot']),
  mimeType: z.enum(['image/png']),
  fileName: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  capturedAt: z.string().datetime(),
  url: z.string().min(1),
});
export type ArtifactMetadata = z.infer<typeof ArtifactMetadataSchema>;

export const ScanLimitationSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  count: z.number().int().positive().optional(),
});
export type ScanLimitation = z.infer<typeof ScanLimitationSchema>;

export const ScanLimitsSnapshotSchema = z.object({
  navigationTimeoutMs: z.number().int().positive(),
  observationWindowMs: z.number().int().nonnegative(),
  runTimeoutMs: z.number().int().positive(),
  maxRedirects: z.number().int().nonnegative(),
  maxRequests: z.number().int().positive(),
  maxTransferBytes: z.number().int().positive(),
  allowedMethods: z.array(z.string().min(1)),
  allowedPorts: z.array(z.number().int().positive()),
});
export type ScanLimitsSnapshot = z.infer<typeof ScanLimitsSnapshotSchema>;

export const PageLoadSummarySchema = z.object({
  requestedUrl: z.string().min(1),
  finalUrl: z.string().nullable(),
  navigationSucceeded: z.boolean(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  pageTitle: z.string().nullable(),
  loadDurationMs: z.number().nonnegative().nullable(),
  observationDurationMs: z.number().nonnegative().default(0),
  redirectCount: z.number().int().nonnegative().default(0),
});
export type PageLoadSummary = z.infer<typeof PageLoadSummarySchema>;

export const RenderSignalsSchema = z.object({
  textLength: z.number().int().nonnegative(),
  visibleElementCount: z.number().int().nonnegative(),
  hasBodyContent: z.boolean(),
  suspectedChallengeSignals: z.array(z.string()).default([]),
  screenshotAssessment: ScreenshotAssessmentSchema.default('unknown'),
});
export type RenderSignals = z.infer<typeof RenderSignalsSchema>;

export const ClassificationCountsSchema = z.object({
  detectedIssues: z.number().int().nonnegative(),
  potentialIssues: z.number().int().nonnegative(),
  scanLimitations: z.number().int().nonnegative(),
  informational: z.number().int().nonnegative(),
});
export type ClassificationCounts = z.infer<typeof ClassificationCountsSchema>;

export const SeverityCountsSchema = z.object({
  critical: z.number().int().nonnegative(),
  high: z.number().int().nonnegative(),
  medium: z.number().int().nonnegative(),
  low: z.number().int().nonnegative(),
  info: z.number().int().nonnegative(),
});
export type SeverityCounts = z.infer<typeof SeverityCountsSchema>;

export const EngineErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  timestamp: z.string().datetime(),
});
export type EngineError = z.infer<typeof EngineErrorSchema>;

export const CrawlPageSummarySchema = z.object({
  pageId: UuidSchema,
  requestedUrl: z.string().min(1),
  finalUrl: z.string().nullable(),
  depth: z.number().int().nonnegative(),
  sourceUrls: z.array(z.string()).default([]),
  pageTitle: z.string().nullable(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  executionStatus: ExecutionStatusSchema,
  siteOutcome: SiteOutcomeSchema.nullable(),
  inspectionCoverage: InspectionCoverageSchema.default('legacy_unknown'),
  detectedIssues: z.number().int().nonnegative().default(0),
  potentialIssues: z.number().int().nonnegative().default(0),
  scanLimitations: z.number().int().nonnegative().default(0),
  informational: z.number().int().nonnegative().default(0),
  brokenLinksOnPage: z.number().int().nonnegative().default(0),
  loadDurationMs: z.number().nonnegative().nullable(),
  totalDurationMs: z.number().nonnegative().nullable(),
  redirectCount: z.number().int().nonnegative().default(0),
  hasScreenshot: z.boolean().default(false),
  screenshotArtifactId: UuidSchema.nullable().default(null),
  errorMessage: z.string().nullable().default(null),
});
export type CrawlPageSummary = z.infer<typeof CrawlPageSummarySchema>;

export const CrawlPageRecordSchema = CrawlPageSummarySchema.extend({
  runId: UuidSchema,
  baseUri: z.string().nullable().default(null),
  discoveredLinkCount: z.number().int().nonnegative().default(0),
  coverageSummary: z.string().nullable().default(null),
  renderSignals: RenderSignalsSchema.nullable().default(null),
  redirectChain: z.array(RedirectHopSchema).default([]),
  limitations: z.array(ScanLimitationSchema).default([]),
  findings: z.array(FindingSchema).default([]),
  classificationCounts: ClassificationCountsSchema.nullable().default(null),
  severityCounts: SeverityCountsSchema,
  artifacts: z.array(ArtifactMetadataSchema).default([]),
  accessibilityReport: AccessibilityPageReportSchema.nullable().default(null),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  engineError: EngineErrorSchema.nullable().default(null),
});
export type CrawlPageRecord = z.infer<typeof CrawlPageRecordSchema>;

export const CrawlLinksPayloadSchema = z.object({
  runId: UuidSchema,
  summary: LinkCheckSummarySchema,
  groups: z.array(LinkCheckGroupSchema).default([]),
  skippedLinks: z.array(LinkCheckGroupSchema).default([]),
  outOfScopeLinks: z.array(LinkCheckGroupSchema).default([]),
});
export type CrawlLinksPayload = z.infer<typeof CrawlLinksPayloadSchema>;

export const RunRecordSchema = z.object({
  id: UuidSchema,
  scanKind: ScanKindSchema.default('single_page'),
  sourceType: RunSourceTypeSchema.default('demo_fixture'),
  targetId: DemoTargetIdSchema.nullable().default(null),
  crawlFixtureId: MultiPageFixtureIdSchema.nullable().default(null),
  targetName: z.string().min(1),
  targetUrl: z.string().url(),
  isControlledFixture: z.boolean().default(true),
  authorizationConfirmed: z.boolean().default(false),
  executionStatus: ExecutionStatusSchema,
  siteOutcome: SiteOutcomeSchema.nullable(),
  inspectionCoverage: InspectionCoverageSchema.default('legacy_unknown'),
  coverageSummary: z.string().nullable().default(null),
  terminationReason: TerminationReasonSchema.nullable().default(null),
  renderSignals: RenderSignalsSchema.nullable().default(null),
  currentStep: z.string().min(1),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  totalDurationMs: z.number().nonnegative().nullable(),
  page: PageLoadSummarySchema,
  redirectChain: z.array(RedirectHopSchema).default([]),
  scanLimits: ScanLimitsSnapshotSchema.nullable().default(null),
  crawlConfig: CrawlConfigSchema.nullable().default(null),
  crawlLimits: CrawlLimitsSnapshotSchema.nullable().default(null),
  crawlProgress: CrawlProgressSchema.nullable().default(null),
  crawlPages: z.array(CrawlPageSummarySchema).default([]),
  linkSummary: LinkCheckSummarySchema.nullable().default(null),
  limitations: z.array(ScanLimitationSchema).default([]),
  findings: z.array(FindingSchema),
  findingCount: z.number().int().nonnegative(),
  classificationCounts: ClassificationCountsSchema.nullable().default(null),
  findingGroupCounts: FindingGroupCountsSchema.nullable().default(null),
  severityCounts: SeverityCountsSchema,
  accessibilityConfig: AccessibilityConfigSchema.nullable().default(null),
  accessibilitySummary: AccessibilitySummarySchema.nullable().default(null),
  responsiveConfig: ResponsiveConfigSchema.nullable().default(null),
  responsiveSummary: ResponsiveSummarySchema.nullable().default(null),
  crossBrowserConfig: CrossBrowserConfigSchema.nullable().default(null),
  crossBrowserSummary: CrossBrowserSummarySchema.nullable().default(null),
  performanceConfig: PerformanceConfigSchema.nullable().default(null),
  performanceSummary: PerformanceSummarySchema.nullable().default(null),
  overallOutcome: SiteOutcomeSchema.nullable().default(null),
  moduleOutcomes: UnifiedModuleOutcomesSchema.nullable().default(null),
  moduleResults: z.array(TestModuleResultSchema).default([]),
  scanPlanRequested: ResolvedScanPlanSchema.nullable().default(null),
  moduleCoverageSummaries: z.array(ModuleCoverageSummarySchema).default([]),
  resourceAccounting: ResourceAccountingSchema.nullable().default(null),
  artifacts: z.array(ArtifactMetadataSchema),
  engineError: EngineErrorSchema.nullable(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

export const RunSummarySchema = z.object({
  id: UuidSchema,
  scanKind: ScanKindSchema.default('single_page'),
  sourceType: RunSourceTypeSchema.default('demo_fixture'),
  targetId: DemoTargetIdSchema.nullable().default(null),
  crawlFixtureId: MultiPageFixtureIdSchema.nullable().default(null),
  targetName: z.string().min(1),
  targetUrl: z.string().url(),
  isControlledFixture: z.boolean().default(true),
  executionStatus: ExecutionStatusSchema,
  siteOutcome: SiteOutcomeSchema.nullable(),
  inspectionCoverage: InspectionCoverageSchema.default('legacy_unknown'),
  terminationReason: TerminationReasonSchema.nullable().default(null),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  totalDurationMs: z.number().nonnegative().nullable(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  pageTitle: z.string().nullable(),
  findingCount: z.number().int().nonnegative(),
  classificationCounts: ClassificationCountsSchema.nullable().default(null),
  findingGroupCounts: FindingGroupCountsSchema.nullable().default(null),
  severityCounts: SeverityCountsSchema,
  limitationCount: z.number().int().nonnegative().default(0),
  pagesInspected: z.number().int().nonnegative().default(0),
  uniqueBrokenLinks: z.number().int().nonnegative().default(0),
  brokenLinkOccurrences: z.number().int().nonnegative().default(0),
  accessibilitySummary: AccessibilitySummarySchema.nullable().default(null),
  responsiveSummary: ResponsiveSummarySchema.nullable().default(null),
  crossBrowserSummary: CrossBrowserSummarySchema.nullable().default(null),
  performanceSummary: PerformanceSummarySchema.nullable().default(null),
  overallOutcome: SiteOutcomeSchema.nullable().default(null),
  moduleOutcomes: UnifiedModuleOutcomesSchema.nullable().default(null),
  scanStrategy: ScanStrategyIdSchema.nullable().default(null),
  requestsUsed: z.number().int().nonnegative().nullable().default(null),
  maxRequests: z.number().int().nonnegative().nullable().default(null),
  resourceAccounting: ResourceAccountingSchema.nullable().default(null),
  moduleCoverageSummaries: z.array(ModuleCoverageSummarySchema).default([]),
  hasScreenshot: z.boolean(),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const DemoRunRequestSchema = z
  .object({
    mode: z.literal('demo'),
    targetId: DemoTargetIdSchema,
    accessibility: AccessibilityConfigSchema.optional(),
    responsive: ResponsiveConfigSchema.optional(),
    crossBrowser: CrossBrowserConfigSchema.optional(),
    performance: PerformanceConfigSchema.optional(),
    scanPlan: ScanPlanRequestSchema.optional(),
  })
  .strict();

export const ExternalUrlRunRequestSchema = z
  .object({
    mode: z.literal('url'),
    url: z.string().min(1).max(MAX_EXTERNAL_URL_LENGTH),
    authorized: z.literal(true),
    accessibility: AccessibilityConfigSchema.optional(),
    responsive: ResponsiveConfigSchema.optional(),
    crossBrowser: CrossBrowserConfigSchema.optional(),
    performance: PerformanceConfigSchema.optional(),
    scanPlan: ScanPlanRequestSchema.optional(),
  })
  .strict();

export const CrawlExternalRunRequestSchema = z
  .object({
    mode: z.literal('crawl'),
    url: z.string().min(1).max(MAX_EXTERNAL_URL_LENGTH),
    authorized: z.literal(true),
    config: CrawlConfigSchema.default({
      preset: 'quick',
      maxPages: 10,
      maxDepth: 2,
      checkBrokenLinks: true,
      captureScreenshots: true,
      excludedPaths: [],
    }),
    accessibility: AccessibilityConfigSchema.optional(),
    responsive: ResponsiveConfigSchema.optional(),
    crossBrowser: CrossBrowserConfigSchema.optional(),
    performance: PerformanceConfigSchema.optional(),
    scanPlan: ScanPlanRequestSchema.optional(),
  })
  .strict();

export const CrawlFixtureRunRequestSchema = z
  .object({
    mode: z.literal('crawl'),
    fixtureId: MultiPageFixtureIdSchema,
    config: CrawlConfigSchema.default({
      preset: 'quick',
      maxPages: 10,
      maxDepth: 2,
      checkBrokenLinks: true,
      captureScreenshots: true,
      excludedPaths: [],
    }),
    accessibility: AccessibilityConfigSchema.optional(),
    responsive: ResponsiveConfigSchema.optional(),
    crossBrowser: CrossBrowserConfigSchema.optional(),
    performance: PerformanceConfigSchema.optional(),
    scanPlan: ScanPlanRequestSchema.optional(),
  })
  .strict();

export const LegacyDemoRunRequestSchema = z
  .object({
    targetId: DemoTargetIdSchema,
  })
  .strict();

export const CreateRunRequestSchema = z.union([
  DemoRunRequestSchema,
  ExternalUrlRunRequestSchema,
  CrawlExternalRunRequestSchema,
  CrawlFixtureRunRequestSchema,
  LegacyDemoRunRequestSchema,
]);
export type CreateRunRequest = z.infer<typeof CreateRunRequestSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string().min(1),
  version: z.string().min(1),
  timestamp: z.string().datetime(),
  demoSiteOrigin: z.string().url(),
  demoSiteAvailable: z.boolean(),
  externalScanEnabled: z.boolean().default(true),
  siteCrawlEnabled: z.boolean().default(true),
  externalScanLimits: ScanLimitsSnapshotSchema.optional(),
  activeRunId: UuidSchema.nullable(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const TargetsResponseSchema = z.object({
  targets: z.array(DemoTargetSchema),
});
export type TargetsResponse = z.infer<typeof TargetsResponseSchema>;

export const RunListResponseSchema = z.object({
  runs: z.array(RunSummarySchema),
});
export type RunListResponse = z.infer<typeof RunListResponseSchema>;

export function emptySeverityCounts(): SeverityCounts {
  return {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
}

export function emptyClassificationCounts(): ClassificationCounts {
  return {
    detectedIssues: 0,
    potentialIssues: 0,
    scanLimitations: 0,
    informational: 0,
  };
}

export function countSeverities(findings: readonly Pick<Finding, 'severity'>[]): SeverityCounts {
  const counts = emptySeverityCounts();
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
}

export function countClassifications(
  findings: readonly Pick<Finding, 'classification'>[],
): ClassificationCounts {
  const counts = emptyClassificationCounts();
  for (const finding of findings) {
    if (finding.classification === 'detected_issue') counts.detectedIssues += 1;
    else if (finding.classification === 'potential_issue') counts.potentialIssues += 1;
    else if (finding.classification === 'scan_limitation') counts.scanLimitations += 1;
    else if (finding.classification === 'informational') counts.informational += 1;
  }
  return counts;
}

export function toRunSummary(run: RunRecord): RunSummary {
  return {
    id: run.id,
    scanKind: run.scanKind,
    sourceType: run.sourceType,
    targetId: run.targetId,
    crawlFixtureId: run.crawlFixtureId,
    targetName: run.targetName,
    targetUrl: run.targetUrl,
    isControlledFixture: run.isControlledFixture,
    executionStatus: run.executionStatus,
    siteOutcome: run.siteOutcome,
    inspectionCoverage: run.inspectionCoverage,
    terminationReason: run.terminationReason,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    totalDurationMs: run.totalDurationMs,
    httpStatus: run.page.httpStatus,
    pageTitle: run.page.pageTitle,
    findingCount: run.findingCount,
    classificationCounts: run.classificationCounts,
    findingGroupCounts: run.findingGroupCounts,
    severityCounts: run.severityCounts,
    limitationCount: run.limitations.length,
    pagesInspected:
      run.scanKind === 'site_crawl'
        ? (run.crawlProgress?.pagesInspected ?? run.crawlPages.length)
        : 1,
    uniqueBrokenLinks: run.linkSummary?.uniqueBrokenDestinations ?? 0,
    brokenLinkOccurrences: run.linkSummary?.brokenLinkOccurrences ?? 0,
    accessibilitySummary: run.accessibilitySummary ?? null,
    responsiveSummary: run.responsiveSummary ?? null,
    crossBrowserSummary: run.crossBrowserSummary ?? null,
    performanceSummary: run.performanceSummary ?? null,
    overallOutcome: run.overallOutcome ?? run.siteOutcome,
    moduleOutcomes: run.moduleOutcomes ?? null,
    scanStrategy: run.scanPlanRequested?.strategy ?? null,
    requestsUsed:
      run.resourceAccounting?.budgetUnitsConsumed ?? run.crawlProgress?.requestsUsed ?? null,
    maxRequests:
      run.resourceAccounting?.maxBudgetUnits ??
      run.crawlLimits?.maxRequests ??
      run.scanLimits?.maxRequests ??
      null,
    resourceAccounting: run.resourceAccounting ?? null,
    moduleCoverageSummaries: run.moduleCoverageSummaries ?? [],
    hasScreenshot:
      run.artifacts.some((artifact) => artifact.kind === 'screenshot') ||
      run.crawlPages.some((p) => p.hasScreenshot),
  };
}
