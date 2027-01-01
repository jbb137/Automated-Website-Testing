import { z } from 'zod';
import { FindingClassificationSchema, FindingSeveritySchema } from './models-primitives.js';

export const PERFORMANCE_MODULE_VERSION = '1.0.0';
export const PERFORMANCE_MAX_REPEATS = 3;
export const PERFORMANCE_MAX_RESOURCES_PER_PAGE = 250;
export const PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN = 5 * 1024 * 1024;
export const PERFORMANCE_MAX_FILMSTRIP_FRAMES = 8;
export const PERFORMANCE_DEFAULT_AUDIT_TIMEOUT_MS = 45_000;

export const PERFORMANCE_LAB_DISCLAIMER =
  'These are controlled laboratory observations. Real-world performance may vary with device capabilities, network conditions, user behavior, and website content.';

export const PERFORMANCE_INP_NOTE =
  'INP (Interaction to Next Paint) is not measured during observational page-load audits. TBT is a laboratory responsiveness metric and is not equivalent to INP.';

export const PerformanceModeSchema = z.enum(['lightweight', 'detailed']);
export type PerformanceMode = z.infer<typeof PerformanceModeSchema>;

export const PerformanceProfileIdSchema = z.enum(['desktop', 'mobile']);
export type PerformanceProfileId = z.infer<typeof PerformanceProfileIdSchema>;

export const ALL_PERFORMANCE_PROFILES: readonly PerformanceProfileId[] = [
  'desktop',
  'mobile',
] as const;

export const PerformanceProvenanceSchema = z.enum([
  'guarded_browser_observed',
  'observed_resource_timing',
  'simulated_lighthouse_metric',
  'applied_throttling_lab',
  'policy_influenced',
]);
export type PerformanceProvenance = z.infer<typeof PerformanceProvenanceSchema>;

export const PerformanceRatingSchema = z.enum([
  'within_reference',
  'needs_improvement',
  'poor',
  'opportunity',
  'needs_verification',
  'scan_limitation',
  'unavailable',
]);
export type PerformanceRating = z.infer<typeof PerformanceRatingSchema>;

export const PerformanceScoreStatusSchema = z.enum([
  'valid',
  'qualified',
  'withheld',
  'incomplete',
  'unavailable',
  'failed',
]);
export type PerformanceScoreStatus = z.infer<typeof PerformanceScoreStatusSchema>;

export const PerformanceAnalysisStatusSchema = z.enum([
  'not_run',
  'completed',
  'partial',
  'skipped',
  'failed',
  'cancelled',
]);
export type PerformanceAnalysisStatus = z.infer<typeof PerformanceAnalysisStatusSchema>;

export const PerformanceCellExecutionStatusSchema = z.enum([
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
export type PerformanceCellExecutionStatus = z.infer<typeof PerformanceCellExecutionStatusSchema>;

export const PerformanceConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    mode: PerformanceModeSchema.default('lightweight'),
    profiles: z.array(PerformanceProfileIdSchema).max(2).default(['desktop', 'mobile']),
    repeats: z.number().int().min(1).max(PERFORMANCE_MAX_REPEATS).default(1),
    captureEvidence: z.boolean().default(true),
  })
  .strict()
  .superRefine((val, ctx) => {
    const unique = new Set(val.profiles);
    if (unique.size !== val.profiles.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Selected performance profile list must not contain duplicates.',
      });
    }
    if (val.enabled && val.mode === 'detailed' && val.profiles.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select at least one performance profile when detailed auditing is enabled.',
      });
    }
  });
export type PerformanceConfig = z.infer<typeof PerformanceConfigSchema>;

export function defaultPerformanceConfig(
  overrides: Partial<PerformanceConfig> = {},
): PerformanceConfig {
  return {
    enabled: overrides.enabled ?? false,
    mode: overrides.mode ?? 'lightweight',
    profiles: overrides.profiles ? [...overrides.profiles] : ['desktop', 'mobile'],
    repeats: overrides.repeats ?? 1,
    captureEvidence: overrides.captureEvidence ?? true,
  };
}

export const PerformanceProfileMetaSchema = z.object({
  id: PerformanceProfileIdSchema,
  label: z.string().min(1),
  viewportWidth: z.number().int().positive(),
  viewportHeight: z.number().int().positive(),
  deviceScaleFactor: z.number().positive(),
  isMobile: z.boolean(),
  throttlingMethod: z.enum(['none', 'simulate', 'devtools', 'provided']),
  rttMs: z.number().nonnegative().nullable().default(null),
  throughputKbps: z.number().nonnegative().nullable().default(null),
  cpuSlowdownMultiplier: z.number().positive().nullable().default(null),
  cacheBehavior: z.string().min(1),
  notes: z.string().min(1),
});
export type PerformanceProfileMeta = z.infer<typeof PerformanceProfileMetaSchema>;

export const PERFORMANCE_PROFILE_PRESETS: Readonly<
  Record<PerformanceProfileId, PerformanceProfileMeta>
> = {
  desktop: {
    id: 'desktop',
    label: 'Desktop Lab (1280×720)',
    viewportWidth: 1280,
    viewportHeight: 720,
    deviceScaleFactor: 1,
    isMobile: false,
    throttlingMethod: 'simulate',
    rttMs: 40,
    throughputKbps: 10240,
    cpuSlowdownMultiplier: 1,
    cacheBehavior:
      'Cold browser state per audit run (cache cleared by Lighthouse navigation mode).',
    notes:
      'Chromium desktop lab emulation (1280×720 @1x) using Lighthouse 13 simulated desktopDense4G throttling (40ms RTT, 10,240 Kbps, 1× CPU). Guarded proxy forwarding can influence raw observed timings.',
  },
  mobile: {
    id: 'mobile',
    label: 'Mobile Lab (412×823 Emulated)',
    viewportWidth: 412,
    viewportHeight: 823,
    deviceScaleFactor: 1.75,
    isMobile: true,
    throttlingMethod: 'simulate',
    rttMs: 150,
    throughputKbps: 1638.4,
    cpuSlowdownMultiplier: 4,
    cacheBehavior:
      'Cold browser state per audit run (cache cleared by Lighthouse navigation mode).',
    notes:
      'Chromium mobile emulation (412×823 @1.75x) using Lighthouse 13 simulated mobileSlow4G throttling (150ms RTT, 1,638.4 Kbps, 4× CPU). Not a physical phone test.',
  },
};

export const LIGHTWEIGHT_PROFILE_META: PerformanceProfileMeta = {
  id: 'desktop',
  label: 'Primary Guarded Chromium (Unthrottled)',
  viewportWidth: 1280,
  viewportHeight: 720,
  deviceScaleFactor: 1,
  isMobile: false,
  throttlingMethod: 'none',
  rttMs: null,
  throughputKbps: null,
  cpuSlowdownMultiplier: null,
  cacheBehavior: 'Fresh isolated BrowserContext per inspected page (cold cache).',
  notes:
    'Unthrottled primary guarded Chromium navigation timing (zero extra HTTP requests). Measurements reflect guarded proxy conditions rather than mobile/throttled lab or field metrics.',
};

export const PerformanceAvailabilitySchema = z.object({
  available: z.boolean(),
  lighthouseVersion: z.string().nullable().default(null),
  chromiumVersion: z.string().nullable().default(null),
  cdpGuardVerified: z.boolean().default(false),
  message: z.string().min(1),
  checkedAt: z.string().datetime(),
});
export type PerformanceAvailability = z.infer<typeof PerformanceAvailabilitySchema>;

export const PerformanceMetricIdSchema = z.enum([
  'ttfb',
  'fcp',
  'lcp',
  'dom_content_loaded',
  'load',
  'document_response',
  'speed_index',
  'tbt',
  'cls',
  'long_task_count',
  'long_task_duration',
  'inp',
]);
export type PerformanceMetricId = z.infer<typeof PerformanceMetricIdSchema>;

export const PerformanceMetricValueSchema = z.object({
  id: PerformanceMetricIdSchema,
  label: z.string().min(1),
  value: z.number().nullable(),
  unit: z.enum(['ms', 'score', 'count']),
  rating: PerformanceRatingSchema,
  provenance: PerformanceProvenanceSchema,
  source: z.string().min(1),
  ratingBasis: z.string().nullable().default(null),
  note: z.string().nullable().default(null),
});
export type PerformanceMetricValue = z.infer<typeof PerformanceMetricValueSchema>;

export const PerformanceResourceCategorySchema = z.enum([
  'document',
  'script',
  'stylesheet',
  'image',
  'font',
  'other',
]);
export type PerformanceResourceCategory = z.infer<typeof PerformanceResourceCategorySchema>;

export const PerformanceResourceOutcomeSchema = z.enum([
  'loaded',
  'http_error',
  'failed',
  'blocked',
  'incomplete',
]);
export type PerformanceResourceOutcome = z.infer<typeof PerformanceResourceOutcomeSchema>;

export const PerformanceResourceEntrySchema = z.object({
  url: z.string().min(1),
  resourceType: PerformanceResourceCategorySchema,
  initiatorType: z.string().default('other'),
  isFirstParty: z.boolean().default(true),
  outcome: PerformanceResourceOutcomeSchema,
  httpStatus: z.number().int().min(100).max(599).nullable().default(null),
  startTimeMs: z.number().nonnegative().nullable().default(null),
  endTimeMs: z.number().nonnegative().nullable().default(null),
  durationMs: z.number().nonnegative().nullable().default(null),
  transferSizeBytes: z.number().int().nonnegative().nullable().default(null),
  encodedBodySizeBytes: z.number().int().nonnegative().nullable().default(null),
  decodedBodySizeBytes: z.number().int().nonnegative().nullable().default(null),
  sizeUnavailable: z.boolean().default(false),
  policyReasonCode: z.string().nullable().default(null),
  limitationNote: z.string().nullable().default(null),
  provenance: PerformanceProvenanceSchema.default('observed_resource_timing'),
});
export type PerformanceResourceEntry = z.infer<typeof PerformanceResourceEntrySchema>;

export const ResourceBucketStatsSchema = z.object({
  requests: z.number().int().nonnegative().default(0),
  transferBytes: z.number().int().nonnegative().default(0),
  encodedBytes: z.number().int().nonnegative().default(0),
  decodedBytes: z.number().int().nonnegative().default(0),
});
export type ResourceBucketStats = z.infer<typeof ResourceBucketStatsSchema>;

export const PerformanceResourceBreakdownSchema = z.object({
  document: ResourceBucketStatsSchema,
  script: ResourceBucketStatsSchema,
  stylesheet: ResourceBucketStatsSchema,
  image: ResourceBucketStatsSchema,
  font: ResourceBucketStatsSchema,
  other: ResourceBucketStatsSchema,
  thirdParty: ResourceBucketStatsSchema,
  totalRequests: z.number().int().nonnegative().default(0),
  totalTransferBytes: z.number().int().nonnegative().default(0),
  totalEncodedBytes: z.number().int().nonnegative().default(0),
  totalDecodedBytes: z.number().int().nonnegative().default(0),
  unavailableSizeCount: z.number().int().nonnegative().default(0),
});
export type PerformanceResourceBreakdown = z.infer<typeof PerformanceResourceBreakdownSchema>;

export function emptyResourceBreakdown(): PerformanceResourceBreakdown {
  const b = () => ({ requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 });
  return {
    document: b(),
    script: b(),
    stylesheet: b(),
    image: b(),
    font: b(),
    other: b(),
    thirdParty: b(),
    totalRequests: 0,
    totalTransferBytes: 0,
    totalEncodedBytes: 0,
    totalDecodedBytes: 0,
    unavailableSizeCount: 0,
  };
}

export const PerformanceFilmstripFrameSchema = z.object({
  timingMs: z.number().nonnegative(),
  dataUri: z.string().min(1),
  bytes: z.number().int().nonnegative(),
});
export type PerformanceFilmstripFrame = z.infer<typeof PerformanceFilmstripFrameSchema>;

export const PerformanceShiftObservationSchema = z.object({
  value: z.number().nonnegative(),
  startTimeMs: z.number().nonnegative(),
  targetSelector: z.string().nullable().default(null),
  htmlExcerpt: z.string().nullable().default(null),
});
export type PerformanceShiftObservation = z.infer<typeof PerformanceShiftObservationSchema>;

export const PerformanceRepeatResultSchema = z.object({
  repeatIndex: z.number().int().min(1).max(PERFORMANCE_MAX_REPEATS),
  status: z.enum(['completed', 'partial', 'failed', 'cancelled']),
  score: z.number().int().min(0).max(100).nullable().default(null),
  scoreStatus: PerformanceScoreStatusSchema,
  scoreNote: z.string().nullable().default(null),
  durationMs: z.number().nonnegative(),
  metrics: z.array(PerformanceMetricValueSchema).default([]),
  errorMessage: z.string().nullable().default(null),
});
export type PerformanceRepeatResult = z.infer<typeof PerformanceRepeatResultSchema>;

export const PerformancePageProfileCellSchema = z.object({
  pageUrl: z.string().min(1),
  profile: PerformanceProfileIdSchema,
  mode: PerformanceModeSchema,
  executionStatus: PerformanceCellExecutionStatusSchema,
  score: z.number().int().min(0).max(100).nullable().default(null),
  scoreStatus: PerformanceScoreStatusSchema,
  scoreNote: z.string().nullable().default(null),
  scoreRange: z
    .tuple([z.number().int().min(0).max(100), z.number().int().min(0).max(100)])
    .nullable()
    .default(null),
  lighthouseVersion: z.string().nullable().default(null),
  chromiumVersion: z.string().nullable().default(null),
  auditedAt: z.string().datetime().nullable().default(null),
  profileMeta: PerformanceProfileMetaSchema,
  durationMs: z.number().nonnegative().default(0),
  metrics: z.array(PerformanceMetricValueSchema).default([]),
  resourceBreakdown: PerformanceResourceBreakdownSchema.default(() => emptyResourceBreakdown()),
  resources: z.array(PerformanceResourceEntrySchema).default([]),
  resourcesTruncated: z.boolean().default(false),
  waterfallTimelineSource: z
    .enum(['observed_resource_timing', 'lighthouse_network_requests', 'none'])
    .default('none'),
  lcpElementSnippet: z.string().nullable().default(null),
  layoutShiftWindowMs: z.number().nonnegative().nullable().default(null),
  layoutShifts: z.array(PerformanceShiftObservationSchema).default([]),
  filmstrip: z.array(PerformanceFilmstripFrameSchema).default([]),
  repeats: z.array(PerformanceRepeatResultSchema).default([]),
  completedRepeats: z.number().int().nonnegative().default(0),
  plannedRepeats: z.number().int().min(1).max(PERFORMANCE_MAX_REPEATS).default(1),
  primaryNavigationReused: z.boolean().default(false),
  additionalAuditNavigations: z.number().int().nonnegative().default(0),
  requestsConsumed: z.number().int().nonnegative().nullable().default(null),
  evidenceBytesStored: z.number().int().nonnegative().default(0),
  policyBlockedCount: z.number().int().nonnegative().default(0),
  limitations: z.array(z.string()).default([]),
  provenanceNote: z.string().default(PERFORMANCE_LAB_DISCLAIMER),
  errorMessage: z.string().nullable().default(null),
});
export type PerformancePageProfileCell = z.infer<typeof PerformancePageProfileCellSchema>;

export const PerformanceOpportunityCategorySchema = z.enum([
  'images',
  'javascript',
  'css',
  'fonts',
  'delivery_caching',
  'third_party',
  'layout_stability',
  'loading',
  'policy_limitation',
  'other',
]);
export type PerformanceOpportunityCategory = z.infer<typeof PerformanceOpportunityCategorySchema>;

export const PerformanceOpportunityOccurrenceSchema = z.object({
  pageUrl: z.string().min(1),
  profile: PerformanceProfileIdSchema,
  mode: PerformanceModeSchema,
  displayValue: z.string().nullable().default(null),
  estimatedSavingsBytes: z.number().nonnegative().nullable().default(null),
  estimatedSavingsMs: z.number().nonnegative().nullable().default(null),
  evidenceItems: z.array(z.string()).default([]),
});
export type PerformanceOpportunityOccurrence = z.infer<
  typeof PerformanceOpportunityOccurrenceSchema
>;

export const PerformanceOpportunityGroupSchema = z.object({
  groupId: z.string().min(1),
  auditId: z.string().min(1),
  category: PerformanceOpportunityCategorySchema,
  classification: FindingClassificationSchema,
  severity: FindingSeveritySchema,
  rating: PerformanceRatingSchema,
  title: z.string().min(1),
  description: z.string().min(1),
  whyItMayMatter: z.string().min(1),
  suggestedInvestigation: z.string().min(1),
  affectedPages: z.array(z.string()).default([]),
  affectedProfiles: z.array(PerformanceProfileIdSchema).default([]),
  occurrenceCount: z.number().int().positive(),
  maxEstimatedSavingsBytes: z.number().nonnegative().nullable().default(null),
  maxEstimatedSavingsMs: z.number().nonnegative().nullable().default(null),
  sampleResources: z.array(z.string()).default([]),
  correlatedCoreHint: z.string().nullable().default(null),
  manualVerificationNeeded: z.boolean().default(false),
  limitations: z.array(z.string()).default([]),
  occurrences: z.array(PerformanceOpportunityOccurrenceSchema).default([]),
});
export type PerformanceOpportunityGroup = z.infer<typeof PerformanceOpportunityGroupSchema>;

export const PerformanceSummarySchema = z.object({
  status: PerformanceAnalysisStatusSchema.default('not_run'),
  mode: PerformanceModeSchema.default('lightweight'),
  profilesSelected: z.array(PerformanceProfileIdSchema).default([]),
  lighthouseAvailable: z.boolean().default(false),
  lighthouseVersion: z.string().nullable().default(null),
  chromiumVersion: z.string().nullable().default(null),
  durationMs: z.number().nonnegative().default(0),
  eligiblePages: z.number().int().nonnegative().default(0),
  selectedPages: z.number().int().nonnegative().default(0),
  fullyAnalyzedPages: z.number().int().nonnegative().default(0),
  partiallyAnalyzedPages: z.number().int().nonnegative().default(0),
  unattemptedPages: z.number().int().nonnegative().default(0),
  plannedCombinations: z.number().int().nonnegative().default(0),
  completedCombinations: z.number().int().nonnegative().default(0),
  partialCombinations: z.number().int().nonnegative().default(0),
  skippedCombinations: z.number().int().nonnegative().default(0),
  failedCombinations: z.number().int().nonnegative().default(0),
  unattemptedCombinations: z.number().int().nonnegative().default(0),
  repeatsConfigured: z.number().int().min(1).max(PERFORMANCE_MAX_REPEATS).default(1),
  primaryNavigationsReused: z.number().int().nonnegative().default(0),
  additionalAuditNavigations: z.number().int().nonnegative().default(0),
  evidenceBytesStored: z.number().int().nonnegative().default(0),
  maxEvidenceBytes: z.number().int().nonnegative().default(PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN),
  opportunityGroupCount: z.number().int().nonnegative().default(0),
  needsVerificationCount: z.number().int().nonnegative().default(0),
  limitationCount: z.number().int().nonnegative().default(0),
  /** Only populated for single-page detailed runs (never a fake average across pages). */
  singlePageScore: z.number().int().min(0).max(100).nullable().default(null),
  singlePageScoreStatus: PerformanceScoreStatusSchema.default('unavailable'),
  coverageLabel: z.string().default('Performance analysis not performed'),
  disclaimer: z.string().default(PERFORMANCE_LAB_DISCLAIMER),
  limitations: z.array(z.string()).default([]),
});
export type PerformanceSummary = z.infer<typeof PerformanceSummarySchema>;

export function emptyPerformanceSummary(
  status: PerformanceAnalysisStatus = 'not_run',
  mode: PerformanceMode = 'lightweight',
  profilesSelected: readonly PerformanceProfileId[] = [],
): PerformanceSummary {
  return {
    status,
    mode,
    profilesSelected: [...profilesSelected],
    lighthouseAvailable: false,
    lighthouseVersion: null,
    chromiumVersion: null,
    durationMs: 0,
    eligiblePages: 0,
    selectedPages: 0,
    fullyAnalyzedPages: 0,
    partiallyAnalyzedPages: 0,
    unattemptedPages: 0,
    plannedCombinations: 0,
    completedCombinations: 0,
    partialCombinations: 0,
    skippedCombinations: 0,
    failedCombinations: 0,
    unattemptedCombinations: 0,
    repeatsConfigured: 1,
    primaryNavigationsReused: 0,
    additionalAuditNavigations: 0,
    evidenceBytesStored: 0,
    maxEvidenceBytes: PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
    opportunityGroupCount: 0,
    needsVerificationCount: 0,
    limitationCount: 0,
    singlePageScore: null,
    singlePageScoreStatus: 'unavailable',
    coverageLabel:
      status === 'not_run'
        ? 'Performance analysis not performed'
        : status === 'completed'
          ? 'Performance checks completed'
          : status === 'partial'
            ? 'Performance analysis partially completed'
            : status === 'cancelled'
              ? 'Performance analysis cancelled'
              : 'Performance analysis unavailable',
    disclaimer: PERFORMANCE_LAB_DISCLAIMER,
    limitations: [],
  };
}

export const PerformanceRunPayloadSchema = z.object({
  runId: z.string().min(1),
  summary: PerformanceSummarySchema,
  groups: z.array(PerformanceOpportunityGroupSchema).default([]),
  cells: z.array(PerformancePageProfileCellSchema).default([]),
  pages: z.array(z.string()).default([]),
  profilesSelected: z.array(PerformanceProfileIdSchema).default([]),
});
export type PerformanceRunPayload = z.infer<typeof PerformanceRunPayloadSchema>;

/**
 * Rates a laboratory measurement against documented web.dev / Lighthouse reference ranges.
 * Never certifies real-world field Core Web Vitals compliance.
 */
export function rateLabMetric(
  id: PerformanceMetricId,
  value: number | null,
): { rating: PerformanceRating; basis: string | null } {
  if (value === null || !Number.isFinite(value)) {
    return { rating: 'unavailable', basis: null };
  }
  switch (id) {
    case 'lcp':
      return {
        rating: value <= 2500 ? 'within_reference' : value <= 4000 ? 'needs_improvement' : 'poor',
        basis: 'web.dev lab reference: ≤2,500ms good, ≤4,000ms needs improvement, >4,000ms poor',
      };
    case 'fcp':
      return {
        rating: value <= 1800 ? 'within_reference' : value <= 3000 ? 'needs_improvement' : 'poor',
        basis: 'web.dev lab reference: ≤1,800ms good, ≤3,000ms needs improvement, >3,000ms poor',
      };
    case 'cls':
      return {
        rating: value <= 0.1 ? 'within_reference' : value <= 0.25 ? 'needs_improvement' : 'poor',
        basis: 'web.dev lab reference: ≤0.10 good, ≤0.25 needs improvement, >0.25 poor',
      };
    case 'tbt':
      return {
        rating: value <= 200 ? 'within_reference' : value <= 600 ? 'needs_improvement' : 'poor',
        basis: 'Lighthouse lab reference: ≤200ms good, ≤600ms needs improvement, >600ms poor',
      };
    case 'ttfb':
      return {
        rating: value <= 800 ? 'within_reference' : value <= 1800 ? 'needs_improvement' : 'poor',
        basis: 'web.dev lab reference: ≤800ms good, ≤1,800ms needs improvement, >1,800ms poor',
      };
    case 'speed_index':
      return {
        rating: value <= 3400 ? 'within_reference' : value <= 5800 ? 'needs_improvement' : 'poor',
        basis: 'Lighthouse lab reference: ≤3,400ms good, ≤5,800ms needs improvement, >5,800ms poor',
      };
    default:
      return { rating: 'within_reference', basis: null };
  }
}
