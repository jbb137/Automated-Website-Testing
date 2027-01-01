import { z } from 'zod';
import { FindingClassificationSchema, FindingSeveritySchema } from './models-primitives.js';

export const RESPONSIVE_MODULE_VERSION = '1.0.0';
export const RESPONSIVE_MAX_PROFILES = 4;
export const RESPONSIVE_OVERFLOW_TOLERANCE_PX = 2;
export const RESPONSIVE_DEFAULT_TIMEOUT_MS = 15_000;
export const RESPONSIVE_MAX_INSPECTED_NODES = 1_500;
export const RESPONSIVE_MAX_OVERLAP_PAIRS = 250;
export const RESPONSIVE_MAX_ELEMENTS_PER_GROUP = 50;
export const RESPONSIVE_MAX_HTML_EXCERPT_LENGTH = 500;
export const RESPONSIVE_SETTLE_DELAY_MS = 200;

export const ResponsiveProfileIdSchema = z.enum([
  'desktop',
  'tablet',
  'mobile',
  'small_mobile',
  'custom',
]);
export type ResponsiveProfileId = z.infer<typeof ResponsiveProfileIdSchema>;

export const ResponsivePresetIdSchema = z.enum(['desktop', 'tablet', 'mobile', 'small_mobile']);
export type ResponsivePresetId = z.infer<typeof ResponsivePresetIdSchema>;

export const ResponsiveEmulationTypeSchema = z.enum(['viewport_only', 'mobile_context_emulation']);
export type ResponsiveEmulationType = z.infer<typeof ResponsiveEmulationTypeSchema>;

export const ResponsiveOrientationSchema = z.enum(['landscape', 'portrait']);
export type ResponsiveOrientation = z.infer<typeof ResponsiveOrientationSchema>;

export const ResponsiveProfileSpecSchema = z.object({
  id: ResponsiveProfileIdSchema,
  label: z.string().min(1),
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(320).max(2560),
  deviceScaleFactor: z.number().min(1).max(3).default(1),
  isMobile: z.boolean().default(false),
  hasTouch: z.boolean().default(false),
  orientation: ResponsiveOrientationSchema,
  emulationType: ResponsiveEmulationTypeSchema,
  userAgentProfile: z.enum(['chromium_desktop', 'chromium_mobile']).default('chromium_desktop'),
});
export type ResponsiveProfileSpec = z.infer<typeof ResponsiveProfileSpecSchema>;

export const RESPONSIVE_PRESETS: Readonly<Record<ResponsivePresetId, ResponsiveProfileSpec>> = {
  desktop: {
    id: 'desktop',
    label: 'Desktop (Emulated)',
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    orientation: 'landscape',
    emulationType: 'viewport_only',
    userAgentProfile: 'chromium_desktop',
  },
  tablet: {
    id: 'tablet',
    label: 'Tablet Portrait (Emulated)',
    width: 768,
    height: 1024,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    orientation: 'portrait',
    emulationType: 'mobile_context_emulation',
    userAgentProfile: 'chromium_mobile',
  },
  mobile: {
    id: 'mobile',
    label: 'Mobile Portrait (Emulated)',
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    orientation: 'portrait',
    emulationType: 'mobile_context_emulation',
    userAgentProfile: 'chromium_mobile',
  },
  small_mobile: {
    id: 'small_mobile',
    label: 'Small Mobile (Emulated)',
    width: 320,
    height: 568,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    orientation: 'portrait',
    emulationType: 'mobile_context_emulation',
    userAgentProfile: 'chromium_mobile',
  },
};

export const DEFAULT_RESPONSIVE_PROFILE_IDS: readonly ResponsivePresetId[] = [
  'desktop',
  'tablet',
  'mobile',
] as const;

export const CustomViewportSchema = z
  .object({
    width: z.number().int().min(320).max(2560),
    height: z.number().int().min(320).max(2560),
    deviceScaleFactor: z.number().min(1).max(3).default(1),
    isMobile: z.boolean().default(false),
    hasTouch: z.boolean().default(false),
  })
  .strict();
export type CustomViewport = z.infer<typeof CustomViewportSchema>;

export const ResponsiveConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    profiles: z
      .array(ResponsivePresetIdSchema)
      .max(RESPONSIVE_MAX_PROFILES)
      .default([...DEFAULT_RESPONSIVE_PROFILE_IDS]),
    customViewport: CustomViewportSchema.nullable().default(null),
    captureScreenshots: z.boolean().default(true),
  })
  .strict()
  .superRefine((val, ctx) => {
    const unique = new Set(val.profiles);
    if (unique.size !== val.profiles.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Viewport profile list must not contain duplicate presets.',
      });
    }
    const total = val.profiles.length + (val.customViewport ? 1 : 0);
    if (val.enabled && total === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select at least one viewport profile or provide custom dimensions.',
      });
    }
    if (total > RESPONSIVE_MAX_PROFILES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `At most ${RESPONSIVE_MAX_PROFILES} viewport profiles may be tested per scan.`,
      });
    }
  });
export type ResponsiveConfig = z.infer<typeof ResponsiveConfigSchema>;

export function defaultResponsiveConfig(
  overrides: Partial<ResponsiveConfig> = {},
): ResponsiveConfig {
  return {
    enabled: overrides.enabled ?? false,
    profiles: overrides.profiles ? [...overrides.profiles] : [...DEFAULT_RESPONSIVE_PROFILE_IDS],
    customViewport: overrides.customViewport ?? null,
    captureScreenshots: overrides.captureScreenshots ?? true,
  };
}

export function resolveResponsiveProfiles(config: ResponsiveConfig): ResponsiveProfileSpec[] {
  const result: ResponsiveProfileSpec[] = [];
  for (const id of config.profiles) {
    result.push({ ...RESPONSIVE_PRESETS[id] });
  }
  if (config.customViewport) {
    const cv = config.customViewport;
    const isPortrait = cv.height >= cv.width;
    result.push({
      id: 'custom',
      label: `Custom ${cv.width}×${cv.height} (Emulated)`,
      width: cv.width,
      height: cv.height,
      deviceScaleFactor: cv.deviceScaleFactor,
      isMobile: cv.isMobile,
      hasTouch: cv.hasTouch,
      orientation: isPortrait ? 'portrait' : 'landscape',
      emulationType: cv.isMobile ? 'mobile_context_emulation' : 'viewport_only',
      userAgentProfile: cv.isMobile ? 'chromium_mobile' : 'chromium_desktop',
    });
  }
  return result.slice(0, RESPONSIVE_MAX_PROFILES);
}

export const ResponsiveCheckIdSchema = z.enum([
  'horizontal_overflow',
  'oversized_element',
  'clipped_content',
  'potential_overlap',
  'viewport_meta',
  'fixed_control_overflow',
  'unbroken_text_overflow',
]);
export type ResponsiveCheckId = z.infer<typeof ResponsiveCheckIdSchema>;

export const ResponsiveAnalysisStatusSchema = z.enum([
  'not_run',
  'completed',
  'partial',
  'skipped',
  'failed',
  'cancelled',
]);
export type ResponsiveAnalysisStatus = z.infer<typeof ResponsiveAnalysisStatusSchema>;

export const ResponsiveCellStatusSchema = z.enum([
  'passed',
  'issues_found',
  'needs_verification',
  'partial',
  'failed',
  'blocked',
  'skipped',
  'unattempted',
  'cancelled',
]);
export type ResponsiveCellStatus = z.infer<typeof ResponsiveCellStatusSchema>;

export const ResponsiveBoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type ResponsiveBoundingBox = z.infer<typeof ResponsiveBoundingBoxSchema>;

export const ResponsiveGeometrySnapshotSchema = z.object({
  viewportWidth: z.number().nonnegative(),
  viewportHeight: z.number().nonnegative(),
  visualViewportWidth: z.number().nonnegative().nullable().default(null),
  documentScrollWidth: z.number().nonnegative(),
  documentScrollHeight: z.number().nonnegative(),
  bodyScrollWidth: z.number().nonnegative(),
  overflowXpx: z.number().nonnegative(),
  direction: z.enum(['ltr', 'rtl']).default('ltr'),
  metaViewportContent: z.string().nullable().default(null),
  metaViewportStatus: z
    .enum(['present_responsive', 'missing', 'fixed_width', 'disables_zoom', 'other'])
    .default('missing'),
});
export type ResponsiveGeometrySnapshot = z.infer<typeof ResponsiveGeometrySnapshotSchema>;

export const ResponsiveOverlayBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
  kind: z.enum(['overflow', 'clipped', 'overlap', 'fixed_control']),
  label: z.string().min(1),
  selector: z.string().min(1),
  checkId: ResponsiveCheckIdSchema,
});
export type ResponsiveOverlayBox = z.infer<typeof ResponsiveOverlayBoxSchema>;

export const ResponsiveOccurrenceSchema = z.object({
  pageUrl: z.string().min(1),
  profileId: ResponsiveProfileIdSchema,
  viewportLabel: z.string().min(1),
  viewportWidth: z.number().int().positive(),
  viewportHeight: z.number().int().positive(),
  deviceScaleFactor: z.number().positive().default(1),
  selector: z.string().min(1),
  secondarySelector: z.string().nullable().default(null),
  htmlExcerpt: z.string().default(''),
  boundingBox: ResponsiveBoundingBoxSchema.nullable().default(null),
  containerBox: ResponsiveBoundingBoxSchema.nullable().default(null),
  measuredOverflowPx: z.number().nonnegative().nullable().default(null),
  cssProperties: z.record(z.string(), z.string()).default({}),
  screenshotArtifactId: z.string().nullable().default(null),
  screenshotUrl: z.string().nullable().default(null),
  observation: z.string().min(1),
});
export type ResponsiveOccurrence = z.infer<typeof ResponsiveOccurrenceSchema>;

export const RelatedResponsiveObservationSchema = z.object({
  checkId: ResponsiveCheckIdSchema,
  selector: z.string().min(1),
  boundingBox: ResponsiveBoundingBoxSchema.nullable().default(null),
  measuredOverflowPx: z.number().nonnegative().nullable().default(null),
  cssProperties: z.record(z.string(), z.string()).default({}),
  observation: z.string().min(1),
  reason: z.string().min(1),
});
export type RelatedResponsiveObservation = z.infer<typeof RelatedResponsiveObservationSchema>;

export const ResponsiveFindingGroupSchema = z.object({
  groupId: z.string().min(1),
  fingerprint: z.string().min(1),
  checkId: ResponsiveCheckIdSchema,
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
  potentialImpact: z.string().min(1),
  suggestedInvestigation: z.string().min(1),
  manualVerificationNeeded: z.boolean().default(false),
  selectorSignature: z.string().min(1),
  occurrenceCount: z.number().int().positive(),
  affectedPageCount: z.number().int().nonnegative(),
  affectedPages: z.array(z.string()).default([]),
  affectedViewports: z.array(ResponsiveProfileIdSchema).default([]),
  occurrences: z.array(ResponsiveOccurrenceSchema).default([]),
  occurrencesTruncated: z.boolean().default(false),
  relatedObservations: z.array(RelatedResponsiveObservationSchema).default([]),
  noiseCategory: z.string().nullable().default(null),
  limitations: z.array(z.string()).default([]),
  browserEngine: z.string().default('chromium'),
  browserVersion: z.string().default('unknown'),
});
export type ResponsiveFindingGroup = z.infer<typeof ResponsiveFindingGroupSchema>;

export const ResponsivePageProfileCellSchema = z.object({
  pageUrl: z.string().min(1),
  profile: ResponsiveProfileSpecSchema,
  status: ResponsiveCellStatusSchema,
  reusedPrimaryContext: z.boolean().default(false),
  durationMs: z.number().nonnegative().default(0),
  browserEngine: z.string().default('chromium'),
  browserVersion: z.string().default('unknown'),
  geometry: ResponsiveGeometrySnapshotSchema.nullable().default(null),
  detectedIssueCount: z.number().int().nonnegative().default(0),
  needsVerificationCount: z.number().int().nonnegative().default(0),
  informationalCount: z.number().int().nonnegative().default(0),
  inspectedNodeCount: z.number().int().nonnegative().default(0),
  nodeCapReached: z.boolean().default(false),
  overlapPairCapReached: z.boolean().default(false),
  screenshotArtifactId: z.string().nullable().default(null),
  screenshotUrl: z.string().nullable().default(null),
  screenshotWidth: z.number().int().nonnegative().nullable().default(null),
  screenshotHeight: z.number().int().nonnegative().nullable().default(null),
  overlayBoxes: z.array(ResponsiveOverlayBoxSchema).default([]),
  limitations: z.array(z.string()).default([]),
  errorMessage: z.string().nullable().default(null),
});
export type ResponsivePageProfileCell = z.infer<typeof ResponsivePageProfileCellSchema>;

export const ResponsiveSummarySchema = z.object({
  status: ResponsiveAnalysisStatusSchema.default('not_run'),
  browserEngine: z.string().default('chromium'),
  browserVersion: z.string().default('unknown'),
  profilesSelected: z.array(ResponsiveProfileSpecSchema).default([]),
  durationMs: z.number().nonnegative().default(0),
  uniquePagesDiscovered: z.number().int().nonnegative().default(0),
  primaryPagesInspected: z.number().int().nonnegative().default(0),
  fullyAnalyzedPages: z.number().int().nonnegative().default(0),
  partiallyAnalyzedPages: z.number().int().nonnegative().default(0),
  unattemptedPages: z.number().int().nonnegative().default(0),
  plannedCombinations: z.number().int().nonnegative().default(0),
  attemptedCombinations: z.number().int().nonnegative().default(0),
  completedCombinations: z.number().int().nonnegative().default(0),
  partialCombinations: z.number().int().nonnegative().default(0),
  failedCombinations: z.number().int().nonnegative().default(0),
  skippedCombinations: z.number().int().nonnegative().default(0),
  unattemptedCombinations: z.number().int().nonnegative().default(0),
  uniqueDetectedIssueGroups: z.number().int().nonnegative().default(0),
  totalDetectedOccurrences: z.number().int().nonnegative().default(0),
  uniqueNeedsVerificationGroups: z.number().int().nonnegative().default(0),
  totalNeedsVerificationOccurrences: z.number().int().nonnegative().default(0),
  uniqueInformationalGroups: z.number().int().nonnegative().default(0),
  affectedPagesCount: z.number().int().nonnegative().default(0),
  screenshotsCaptured: z.number().int().nonnegative().default(0),
  primaryContextReusedCount: z.number().int().nonnegative().default(0),
  secondaryNavigationsCount: z.number().int().nonnegative().default(0),
  coverageLabel: z.string().default('Responsive testing not performed'),
  emulationDisclaimer: z
    .string()
    .default(
      'Emulated Chromium viewport/mobile contexts only — does not establish compatibility with physical iPhones, Android devices, Safari, or real touchscreens.',
    ),
  limitations: z.array(z.string()).default([]),
});
export type ResponsiveSummary = z.infer<typeof ResponsiveSummarySchema>;

export function emptyResponsiveSummary(
  status: ResponsiveAnalysisStatus = 'not_run',
  profilesSelected: readonly ResponsiveProfileSpec[] = [],
): ResponsiveSummary {
  return {
    status,
    browserEngine: 'chromium',
    browserVersion: 'unknown',
    profilesSelected: profilesSelected.map((p) => ({ ...p })),
    durationMs: 0,
    uniquePagesDiscovered: 0,
    primaryPagesInspected: 0,
    fullyAnalyzedPages: 0,
    partiallyAnalyzedPages: 0,
    unattemptedPages: 0,
    plannedCombinations: 0,
    attemptedCombinations: 0,
    completedCombinations: 0,
    partialCombinations: 0,
    failedCombinations: 0,
    skippedCombinations: 0,
    unattemptedCombinations: 0,
    uniqueDetectedIssueGroups: 0,
    totalDetectedOccurrences: 0,
    uniqueNeedsVerificationGroups: 0,
    totalNeedsVerificationOccurrences: 0,
    uniqueInformationalGroups: 0,
    affectedPagesCount: 0,
    screenshotsCaptured: 0,
    primaryContextReusedCount: 0,
    secondaryNavigationsCount: 0,
    coverageLabel:
      status === 'not_run'
        ? 'Responsive testing not performed'
        : status === 'completed'
          ? 'Responsive checks completed across selected profiles'
          : status === 'partial'
            ? 'Responsive analysis partially completed'
            : status === 'cancelled'
              ? 'Responsive analysis cancelled'
              : 'Responsive analysis unavailable',
    emulationDisclaimer:
      'Emulated Chromium viewport/mobile contexts only — does not establish compatibility with physical iPhones, Android devices, Safari, or real touchscreens.',
    limitations: [],
  };
}

export const ResponsiveRunPayloadSchema = z.object({
  runId: z.string().min(1),
  summary: ResponsiveSummarySchema,
  groups: z.array(ResponsiveFindingGroupSchema).default([]),
  cells: z.array(ResponsivePageProfileCellSchema).default([]),
  pages: z.array(z.string()).default([]),
});
export type ResponsiveRunPayload = z.infer<typeof ResponsiveRunPayloadSchema>;
