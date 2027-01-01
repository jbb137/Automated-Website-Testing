import { z } from 'zod';
import { FindingClassificationSchema, FindingSeveritySchema } from './models-primitives.js';

export const CROSS_BROWSER_MODULE_VERSION = '1.1.0';
export const CROSS_BROWSER_DEFAULT_TIMEOUT_MS = 20_000;
export const CROSS_BROWSER_VIEWPORT = {
  width: 1280,
  height: 720,
  deviceScaleFactor: 1,
} as const;
export const CROSS_BROWSER_LOCALE = 'en-US';
export const CROSS_BROWSER_TIMEZONE = 'America/New_York';
export const CROSS_BROWSER_COLOR_SCHEME = 'light' as const;
export const CROSS_BROWSER_MAX_ELEMENTS_PER_GROUP = 50;

export const BrowserEngineIdSchema = z.enum(['chromium', 'firefox', 'webkit']);
export type BrowserEngineId = z.infer<typeof BrowserEngineIdSchema>;

export const ALL_BROWSER_ENGINES: readonly BrowserEngineId[] = [
  'chromium',
  'firefox',
  'webkit',
] as const;

export interface BrowserEngineMeta {
  id: BrowserEngineId;
  label: string;
  scopeNote: string;
  installCommand: string;
}

export const CROSS_BROWSER_ENGINE_META: Readonly<Record<BrowserEngineId, BrowserEngineMeta>> = {
  chromium: {
    id: 'chromium',
    label: 'Chromium',
    scopeNote:
      'Chromium engine behavior (relevant to Chrome and Edge; does not certify every branded release).',
    installCommand: 'npx playwright install chromium',
  },
  firefox: {
    id: 'firefox',
    label: 'Firefox',
    scopeNote:
      'Playwright-managed Firefox engine (does not validate every release or custom profile).',
    installCommand: 'npx playwright install firefox',
  },
  webkit: {
    id: 'webkit',
    label: 'WebKit',
    scopeNote:
      'Playwright-managed WebKit engine (relevant to Safari investigation; not identical to installed Safari).',
    installCommand: 'npx playwright install webkit',
  },
};

export const BrowserAvailabilityStatusSchema = z.enum([
  'available',
  'not_installed',
  'launch_failed',
  'unsupported_host',
  'policy_unavailable',
  'unavailable',
]);
export type BrowserAvailabilityStatus = z.infer<typeof BrowserAvailabilityStatusSchema>;

export const BrowserEngineAvailabilitySchema = z.object({
  engine: BrowserEngineIdSchema,
  label: z.string().min(1),
  status: BrowserAvailabilityStatusSchema,
  version: z.string().nullable().default(null),
  executableExists: z.boolean().default(false),
  message: z.string().min(1),
  installCommand: z.string().min(1),
  scopeNote: z.string().min(1),
});
export type BrowserEngineAvailability = z.infer<typeof BrowserEngineAvailabilitySchema>;

export const BrowsersResponseSchema = z.object({
  browsers: z.array(BrowserEngineAvailabilitySchema),
  checkedAt: z.string().datetime(),
});
export type BrowsersResponse = z.infer<typeof BrowsersResponseSchema>;

export const CrossBrowserConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    engines: z
      .array(BrowserEngineIdSchema)
      .max(3)
      .default([...ALL_BROWSER_ENGINES]),
    captureScreenshots: z.boolean().default(true),
  })
  .strict()
  .superRefine((val, ctx) => {
    const unique = new Set(val.engines);
    if (unique.size !== val.engines.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Selected browser engine list must not contain duplicates.',
      });
    }
    if (val.enabled && val.engines.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select at least one browser engine when cross-browser analysis is enabled.',
      });
    }
  });
export type CrossBrowserConfig = z.infer<typeof CrossBrowserConfigSchema>;

export function defaultCrossBrowserConfig(
  overrides: Partial<CrossBrowserConfig> = {},
): CrossBrowserConfig {
  return {
    enabled: overrides.enabled ?? false,
    engines: overrides.engines ? [...overrides.engines] : [...ALL_BROWSER_ENGINES],
    captureScreenshots: overrides.captureScreenshots ?? true,
  };
}

export const CrossBrowserAnalysisStatusSchema = z.enum([
  'not_run',
  'completed',
  'partial',
  'skipped',
  'failed',
  'cancelled',
]);
export type CrossBrowserAnalysisStatus = z.infer<typeof CrossBrowserAnalysisStatusSchema>;

export const CrossBrowserCellExecutionStatusSchema = z.enum([
  'completed',
  'partial',
  'blocked',
  'unavailable',
  'unattempted',
  'skipped',
  'excluded',
  'cancelled',
  'failed',
]);
export type CrossBrowserCellExecutionStatus = z.infer<typeof CrossBrowserCellExecutionStatusSchema>;

export const CrossBrowserCellOutcomeSchema = z.enum([
  'passed',
  'issues_found',
  'needs_verification',
  'none',
]);
export type CrossBrowserCellOutcome = z.infer<typeof CrossBrowserCellOutcomeSchema>;

export const CrossBrowserCheckIdSchema = z.enum([
  'navigation_failure',
  'js_exception',
  'resource_failure',
  'blank_or_incomplete',
  'layout_issue',
  'document_difference',
]);
export type CrossBrowserCheckId = z.infer<typeof CrossBrowserCheckIdSchema>;

export const CrossBrowserEngineMetricsSchema = z.object({
  engine: BrowserEngineIdSchema,
  version: z.string().nullable().default(null),
  topLevelNavigationAttempts: z.number().int().nonnegative().default(0),
  routedRequestAttempts: z.number().int().nonnegative().default(0),
  browserAllowedRequests: z.number().int().nonnegative().default(0),
  browserBlockedBeforeSend: z.number().int().nonnegative().default(0),
  observedHttpResponses: z.number().int().nonnegative().default(0),
  budgetUnitsConsumed: z.number().int().nonnegative().nullable().default(null),
  bytesTransferred: z.number().int().nonnegative().nullable().default(null),
  screenshotBytesStored: z.number().int().nonnegative().default(0),
  durationMs: z.number().nonnegative().default(0),
  attributionNote: z
    .string()
    .default(
      'Shared global budget; transfer bytes are reported at the shared proxy layer unless directly measurable per engine.',
    ),
});
export type CrossBrowserEngineMetrics = z.infer<typeof CrossBrowserEngineMetricsSchema>;

export const RequestOutcomeKindSchema = z.enum([
  'completed',
  'http_error',
  'transport_failure',
  'blocked_method_policy',
  'blocked_security_policy',
  'blocked_budget',
  'aborted_cancelled',
  'aborted_timeout',
  'aborted_teardown',
  'blocked_environment',
  'unknown',
  'not_observed',
]);
export type RequestOutcomeKind = z.infer<typeof RequestOutcomeKindSchema>;

export const CrossBrowserFindingScopeSchema = z.enum([
  'browser_specific',
  'shared_across_engines',
  'single_engine_unconfirmed',
  'policy_or_scanner_limitation',
]);
export type CrossBrowserFindingScope = z.infer<typeof CrossBrowserFindingScopeSchema>;

export const CrossBrowserRequestRecordSchema = z.object({
  url: z.string().min(1),
  method: z.string().min(1),
  resourceType: z.string().min(1),
  isMainFrame: z.boolean().default(true),
  outcome: RequestOutcomeKindSchema,
  httpStatus: z.number().int().min(100).max(599).nullable().default(null),
  policyReasonCode: z.string().nullable().default(null),
  originalError: z.string().nullable().default(null),
});
export type CrossBrowserRequestRecord = z.infer<typeof CrossBrowserRequestRecordSchema>;

export const ComparisonEngineOutcomeSchema = z.object({
  engine: BrowserEngineIdSchema,
  outcome: RequestOutcomeKindSchema,
  httpStatus: z.number().int().min(100).max(599).nullable().default(null),
  method: z.string().nullable().default(null),
  resourceType: z.string().nullable().default(null),
  originalError: z.string().nullable().default(null),
  policyReasonCode: z.string().nullable().default(null),
});
export type ComparisonEngineOutcome = z.infer<typeof ComparisonEngineOutcomeSchema>;

export const CrossBrowserEngineObservationSchema = z.object({
  checkId: CrossBrowserCheckIdSchema,
  signature: z.string().min(1),
  title: z.string().min(1),
  detail: z.string().min(1),
  affectedUrl: z.string().min(1),
  sourceResource: z.string().nullable().default(null),
  isPolicyOrBudgetInduced: z.boolean().default(false),
  isConfirmedFailure: z.boolean().default(false),
  rawSnippet: z.string().default(''),
  method: z.string().nullable().optional(),
  resourceType: z.string().nullable().optional(),
  httpStatus: z.number().int().min(100).max(599).nullable().optional(),
  requestOutcome: RequestOutcomeKindSchema.optional(),
  policyReasonCode: z.string().nullable().optional(),
  originalError: z.string().nullable().optional(),
  frameContext: z.string().nullable().optional(),
  classificationHint: FindingClassificationSchema.optional(),
  reasonForClassification: z.string().nullable().optional(),
});
export type CrossBrowserEngineObservation = z.infer<typeof CrossBrowserEngineObservationSchema>;

export const CrossBrowserPageEngineCellSchema = z.object({
  pageUrl: z.string().min(1),
  engine: BrowserEngineIdSchema,
  engineVersion: z.string().nullable().default(null),
  executionStatus: CrossBrowserCellExecutionStatusSchema,
  outcome: CrossBrowserCellOutcomeSchema.default('none'),
  reusedPrimaryChromium: z.boolean().default(false),
  durationMs: z.number().nonnegative().default(0),
  viewportWidth: z.number().int().positive().default(1280),
  viewportHeight: z.number().int().positive().default(720),
  deviceScaleFactor: z.number().positive().default(1),
  requestedUrl: z.string().min(1),
  finalUrl: z.string().nullable().default(null),
  httpStatus: z.number().int().min(100).max(599).nullable().default(null),
  pageTitle: z.string().nullable().default(null),
  documentWidth: z.number().nonnegative().nullable().default(null),
  documentHeight: z.number().nonnegative().nullable().default(null),
  textLength: z.number().int().nonnegative().nullable().default(null),
  visibleElementCount: z.number().int().nonnegative().nullable().default(null),
  detectedIssueCount: z.number().int().nonnegative().default(0),
  needsVerificationCount: z.number().int().nonnegative().default(0),
  consoleErrorCount: z.number().int().nonnegative().default(0),
  uncaughtExceptionCount: z.number().int().nonnegative().default(0),
  resourceFailureCount: z.number().int().nonnegative().default(0),
  layoutIssueCount: z.number().int().nonnegative().default(0),
  screenshotArtifactId: z.string().nullable().default(null),
  screenshotUrl: z.string().nullable().default(null),
  screenshotWidth: z.number().int().nonnegative().nullable().default(null),
  screenshotHeight: z.number().int().nonnegative().nullable().default(null),
  screenshotSizeBytes: z.number().int().nonnegative().nullable().default(null),
  capturedAt: z.string().datetime().nullable().default(null),
  observations: z.array(CrossBrowserEngineObservationSchema).default([]),
  requestRecords: z.array(CrossBrowserRequestRecordSchema).default([]),
  limitations: z.array(z.string()).default([]),
  errorMessage: z.string().nullable().default(null),
});
export type CrossBrowserPageEngineCell = z.infer<typeof CrossBrowserPageEngineCellSchema>;

export const CrossBrowserOccurrenceSchema = z.object({
  pageUrl: z.string().min(1),
  engine: BrowserEngineIdSchema,
  engineVersion: z.string().nullable().default(null),
  detail: z.string().min(1),
  affectedUrl: z.string().min(1),
  sourceResource: z.string().nullable().default(null),
  rawSnippet: z.string().default(''),
  baselineEnginesCompleted: z.array(BrowserEngineIdSchema).default([]),
  baselineEnginesUntested: z.array(BrowserEngineIdSchema).default([]),
  screenshotArtifactId: z.string().nullable().default(null),
  screenshotUrl: z.string().nullable().default(null),
});
export type CrossBrowserOccurrence = z.infer<typeof CrossBrowserOccurrenceSchema>;

export const CrossBrowserFindingGroupSchema = z.object({
  groupId: z.string().min(1),
  fingerprint: z.string().min(1),
  checkId: CrossBrowserCheckIdSchema,
  classification: FindingClassificationSchema,
  severity: FindingSeveritySchema,
  confidence: z.enum([
    'directly_observed',
    'supported_by_correlation',
    'suspected_relationship',
    'requires_manual_verification',
    'legacy_unknown',
  ]),
  title: z.string().min(1),
  description: z.string().min(1),
  whyItMayMatter: z.string().min(1),
  suggestedInvestigation: z.string().min(1),
  manualVerificationNeeded: z.boolean().default(false),
  affectedEngines: z.array(BrowserEngineIdSchema).default([]),
  comparisonEnginesCompleted: z.array(BrowserEngineIdSchema).default([]),
  comparisonEnginesUntested: z.array(BrowserEngineIdSchema).default([]),
  signature: z.string().min(1),
  occurrenceCount: z.number().int().positive(),
  affectedPageCount: z.number().int().nonnegative(),
  affectedPages: z.array(z.string()).default([]),
  occurrences: z.array(CrossBrowserOccurrenceSchema).default([]),
  occurrencesTruncated: z.boolean().default(false),
  correlatedHint: z.string().nullable().default(null),
  scopeKind: CrossBrowserFindingScopeSchema.optional(),
  classificationReason: z.string().nullable().optional(),
  comparisonOutcomes: z.array(ComparisonEngineOutcomeSchema).default([]),
  isDuplicateOfCore: z.boolean().default(false),
  limitations: z.array(z.string()).default([]),
});
export type CrossBrowserFindingGroup = z.infer<typeof CrossBrowserFindingGroupSchema>;

export const CrossBrowserSummarySchema = z.object({
  status: CrossBrowserAnalysisStatusSchema.default('not_run'),
  enginesSelected: z.array(BrowserEngineIdSchema).default([]),
  engineVersions: z.record(z.string(), z.string().nullable()).default({}),
  engineAvailability: z.array(BrowserEngineAvailabilitySchema).default([]),
  engineMetrics: z.array(CrossBrowserEngineMetricsSchema).default([]),
  viewportWidth: z.number().int().positive().default(1280),
  viewportHeight: z.number().int().positive().default(720),
  deviceScaleFactor: z.number().positive().default(1),
  durationMs: z.number().nonnegative().default(0),
  eligiblePages: z.number().int().nonnegative().default(0),
  selectedPages: z.number().int().nonnegative().default(0),
  fullyAnalyzedPages: z.number().int().nonnegative().default(0),
  partiallyAnalyzedPages: z.number().int().nonnegative().default(0),
  unattemptedPages: z.number().int().nonnegative().default(0),
  plannedCombinations: z.number().int().nonnegative().default(0),
  completedCombinations: z.number().int().nonnegative().default(0),
  partialCombinations: z.number().int().nonnegative().default(0),
  unavailableCombinations: z.number().int().nonnegative().default(0),
  skippedCombinations: z.number().int().nonnegative().default(0),
  unattemptedCombinations: z.number().int().nonnegative().default(0),
  reusedChromiumCount: z.number().int().nonnegative().default(0),
  secondaryNavigationsCount: z.number().int().nonnegative().default(0),
  screenshotsCaptured: z.number().int().nonnegative().default(0),
  uniqueDetectedIssueGroups: z.number().int().nonnegative().default(0),
  totalDetectedOccurrences: z.number().int().nonnegative().default(0),
  browserSpecificIssueGroups: z.number().int().nonnegative().default(0),
  sharedIssueGroups: z.number().int().nonnegative().default(0),
  uniqueNeedsVerificationGroups: z.number().int().nonnegative().default(0),
  totalNeedsVerificationOccurrences: z.number().int().nonnegative().default(0),
  uniqueLimitationGroups: z.number().int().nonnegative().default(0),
  uniqueInformationalGroups: z.number().int().nonnegative().default(0),
  affectedPagesCount: z.number().int().nonnegative().default(0),
  coverageLabel: z.string().default('Cross-browser analysis not performed'),
  disclaimer: z
    .string()
    .default(
      'Playwright-managed desktop browser engines only (1280×720 @1x). Does not establish compatibility with physical devices, installed Safari, or all branded browser releases.',
    ),
  limitations: z.array(z.string()).default([]),
});
export type CrossBrowserSummary = z.infer<typeof CrossBrowserSummarySchema>;

export function emptyCrossBrowserSummary(
  status: CrossBrowserAnalysisStatus = 'not_run',
  enginesSelected: readonly BrowserEngineId[] = [],
): CrossBrowserSummary {
  return {
    status,
    enginesSelected: [...enginesSelected],
    engineVersions: {},
    engineAvailability: [],
    engineMetrics: [],
    viewportWidth: CROSS_BROWSER_VIEWPORT.width,
    viewportHeight: CROSS_BROWSER_VIEWPORT.height,
    deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
    durationMs: 0,
    eligiblePages: 0,
    selectedPages: 0,
    fullyAnalyzedPages: 0,
    partiallyAnalyzedPages: 0,
    unattemptedPages: 0,
    plannedCombinations: 0,
    completedCombinations: 0,
    partialCombinations: 0,
    unavailableCombinations: 0,
    skippedCombinations: 0,
    unattemptedCombinations: 0,
    reusedChromiumCount: 0,
    secondaryNavigationsCount: 0,
    screenshotsCaptured: 0,
    uniqueDetectedIssueGroups: 0,
    totalDetectedOccurrences: 0,
    browserSpecificIssueGroups: 0,
    sharedIssueGroups: 0,
    uniqueNeedsVerificationGroups: 0,
    totalNeedsVerificationOccurrences: 0,
    uniqueLimitationGroups: 0,
    uniqueInformationalGroups: 0,
    affectedPagesCount: 0,
    coverageLabel:
      status === 'not_run'
        ? 'Cross-browser analysis not performed'
        : status === 'completed'
          ? 'Cross-browser checks completed across selected engines'
          : status === 'partial'
            ? 'Cross-browser analysis partially completed'
            : status === 'cancelled'
              ? 'Cross-browser analysis cancelled'
              : 'Cross-browser analysis unavailable',
    disclaimer:
      'Playwright-managed desktop browser engines only (1280×720 @1x). Does not establish compatibility with physical devices, installed Safari, or all branded browser releases.',
    limitations: [],
  };
}

export const CrossBrowserRunPayloadSchema = z.object({
  runId: z.string().min(1),
  summary: CrossBrowserSummarySchema,
  groups: z.array(CrossBrowserFindingGroupSchema).default([]),
  cells: z.array(CrossBrowserPageEngineCellSchema).default([]),
  pages: z.array(z.string()).default([]),
  enginesSelected: z.array(BrowserEngineIdSchema).default([]),
});
export type CrossBrowserRunPayload = z.infer<typeof CrossBrowserRunPayloadSchema>;
