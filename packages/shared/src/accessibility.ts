import { z } from 'zod';
import { FindingClassificationSchema, FindingSeveritySchema } from './models-primitives.js';

export const WCAG_22_AA_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22a',
  'wcag22aa',
] as const;

export const WCAG_22_AA_BEST_PRACTICE_TAGS = [...WCAG_22_AA_TAGS, 'best-practice'] as const;

export const ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP = 10;
export const ACCESSIBILITY_ELEMENT_SCREENSHOT_CRAWL_CAP = 25;
export const ACCESSIBILITY_MAX_HTML_EXCERPT_LENGTH = 500;
export const ACCESSIBILITY_MAX_ELEMENTS_PER_GROUP = 50;
export const ACCESSIBILITY_DEFAULT_TIMEOUT_MS = 15_000;

export const AccessibilityProfileSchema = z.enum(['wcag22aa', 'wcag22aa_best_practice']);
export type AccessibilityProfile = z.infer<typeof AccessibilityProfileSchema>;

export const AccessibilityConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    profile: AccessibilityProfileSchema.default('wcag22aa'),
    captureElementScreenshots: z.boolean().default(true),
  })
  .strict();
export type AccessibilityConfig = z.infer<typeof AccessibilityConfigSchema>;

export function defaultAccessibilityConfig(
  overrides: Partial<AccessibilityConfig> = {},
): AccessibilityConfig {
  return {
    enabled: overrides.enabled ?? false,
    profile: overrides.profile ?? 'wcag22aa',
    captureElementScreenshots: overrides.captureElementScreenshots ?? true,
  };
}

export const AxeImpactSchema = z.enum(['critical', 'serious', 'moderate', 'minor']).nullable();
export type AxeImpact = z.infer<typeof AxeImpactSchema>;

export const AccessibilityBucketSchema = z.enum(['violation', 'incomplete', 'best_practice']);
export type AccessibilityBucket = z.infer<typeof AccessibilityBucketSchema>;

export const AccessibilityAnalysisStatusSchema = z.enum([
  'not_run',
  'completed',
  'partial',
  'skipped',
  'failed',
  'cancelled',
]);
export type AccessibilityAnalysisStatus = z.infer<typeof AccessibilityAnalysisStatusSchema>;

export const AccessibilityContrastDataSchema = z.object({
  fgColor: z.string().nullable().default(null),
  bgColor: z.string().nullable().default(null),
  contrastRatio: z.number().nullable().default(null),
  expectedContrastRatio: z.string().nullable().default(null),
  fontSize: z.string().nullable().default(null),
  fontWeight: z.string().nullable().default(null),
});
export type AccessibilityContrastData = z.infer<typeof AccessibilityContrastDataSchema>;

export const AccessibilityBoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type AccessibilityBoundingBox = z.infer<typeof AccessibilityBoundingBoxSchema>;

export const AccessibilityElementOccurrenceSchema = z.object({
  pageUrl: z.string().min(1),
  selector: z.string().min(1),
  targetPath: z.string().min(1),
  htmlExcerpt: z.string(),
  failureSummary: z.string().default(''),
  checkDetails: z.array(z.string()).default([]),
  frameContext: z.enum(['main', 'iframe_same_origin', 'unknown']).default('main'),
  frameUrl: z.string().nullable().default(null),
  frameSelector: z.string().nullable().default(null),
  frameIndex: z.number().int().nonnegative().nullable().default(null),
  frameTitle: z.string().nullable().default(null),
  shadowDom: z.boolean().default(false),
  boundingBox: AccessibilityBoundingBoxSchema.nullable().default(null),
  elementArtifactId: z.string().nullable().default(null),
  elementScreenshotUrl: z.string().nullable().default(null),
  contrastData: AccessibilityContrastDataSchema.nullable().default(null),
});
export type AccessibilityElementOccurrence = z.infer<typeof AccessibilityElementOccurrenceSchema>;

export const AccessibilityElementSubgroupSchema = z.object({
  normalizedSelector: z.string().min(1),
  occurrenceCount: z.number().int().positive(),
  affectedPages: z.array(z.string()).default([]),
  sampleHtmlExcerpt: z.string().default(''),
  sampleArtifactId: z.string().nullable().default(null),
  sampleScreenshotUrl: z.string().nullable().default(null),
});
export type AccessibilityElementSubgroup = z.infer<typeof AccessibilityElementSubgroupSchema>;

export const AccessibilityRuleGroupSchema = z.object({
  groupId: z.string().min(1),
  fingerprint: z.string().min(1),
  ruleId: z.string().min(1),
  bucket: AccessibilityBucketSchema,
  title: z.string().min(1),
  description: z.string().min(1),
  axeImpact: AxeImpactSchema,
  mappedSeverity: FindingSeveritySchema,
  impactUnrated: z.boolean().default(false),
  classification: FindingClassificationSchema,
  confidence: z.enum([
    'directly_observed',
    'supported_by_correlation',
    'suspected_relationship',
    'requires_manual_verification',
    'legacy_unknown',
  ]),
  tags: z.array(z.string()).default([]),
  wcagCriteria: z.array(z.string()).default([]),
  wcagLevel: z.enum(['A', 'AA', 'AAA']).nullable().default(null),
  helpUrl: z.string().nullable().default(null),
  whyItMayMatter: z.string().min(1),
  remediation: z.string().min(1),
  exampleHtml: z.string().nullable().default(null),
  manualVerificationNeeded: z.boolean().default(false),
  occurrenceCount: z.number().int().positive(),
  affectedPageCount: z.number().int().nonnegative(),
  affectedPages: z.array(z.string()).default([]),
  elementSubgroups: z.array(AccessibilityElementSubgroupSchema).default([]),
  elements: z.array(AccessibilityElementOccurrenceSchema).default([]),
  elementsTruncated: z.boolean().default(false),
  moduleVersion: z.string().min(1),
});
export type AccessibilityRuleGroup = z.infer<typeof AccessibilityRuleGroupSchema>;

export const AccessibilityPageReportSchema = z.object({
  pageUrl: z.string().min(1),
  status: AccessibilityAnalysisStatusSchema,
  durationMs: z.number().nonnegative().default(0),
  violationRuleCount: z.number().int().nonnegative().default(0),
  violationElementCount: z.number().int().nonnegative().default(0),
  incompleteRuleCount: z.number().int().nonnegative().default(0),
  incompleteElementCount: z.number().int().nonnegative().default(0),
  bestPracticeRuleCount: z.number().int().nonnegative().default(0),
  bestPracticeElementCount: z.number().int().nonnegative().default(0),
  passRuleCount: z.number().int().nonnegative().default(0),
  inapplicableRuleCount: z.number().int().nonnegative().default(0),
  sameOriginFramesAnalyzed: z.number().int().nonnegative().default(0),
  crossOriginFramesSkipped: z.number().int().nonnegative().default(0),
  inaccessibleFramesSkipped: z.number().int().nonnegative().default(0),
  emptyFramesSkipped: z.number().int().nonnegative().default(0),
  loadingFramesSkipped: z.number().int().nonnegative().default(0),
  elementScreenshotsCaptured: z.number().int().nonnegative().default(0),
  limitations: z.array(z.string()).default([]),
  skipReason: z.string().nullable().default(null),
  partialRenderWarning: z.boolean().default(false),
});
export type AccessibilityPageReport = z.infer<typeof AccessibilityPageReportSchema>;

export const AccessibilitySeverityCountsSchema = z.object({
  critical: z.number().int().nonnegative().default(0),
  high: z.number().int().nonnegative().default(0),
  medium: z.number().int().nonnegative().default(0),
  low: z.number().int().nonnegative().default(0),
  info: z.number().int().nonnegative().default(0),
  unrated: z.number().int().nonnegative().default(0),
});
export type AccessibilitySeverityCounts = z.infer<typeof AccessibilitySeverityCountsSchema>;

export const AccessibilitySummarySchema = z.object({
  status: AccessibilityAnalysisStatusSchema.default('not_run'),
  profile: AccessibilityProfileSchema.default('wcag22aa'),
  engineName: z.string().default('axe-core'),
  engineVersion: z.string().default('4.14.1'),
  durationMs: z.number().nonnegative().default(0),
  pagesEligible: z.number().int().nonnegative().default(0),
  pagesAnalyzed: z.number().int().nonnegative().default(0),
  pagesSkipped: z.number().int().nonnegative().default(0),
  pagesWithViolations: z.number().int().nonnegative().default(0),
  uniqueViolationRuleGroups: z.number().int().nonnegative().default(0),
  totalViolationOccurrences: z.number().int().nonnegative().default(0),
  uniqueIncompleteRuleGroups: z.number().int().nonnegative().default(0),
  totalIncompleteOccurrences: z.number().int().nonnegative().default(0),
  uniqueBestPracticeRuleGroups: z.number().int().nonnegative().default(0),
  totalBestPracticeOccurrences: z.number().int().nonnegative().default(0),
  passRuleCount: z.number().int().nonnegative().default(0),
  inapplicableRuleCount: z.number().int().nonnegative().default(0),
  crossOriginFramesSkipped: z.number().int().nonnegative().default(0),
  inaccessibleFramesSkipped: z.number().int().nonnegative().default(0),
  emptyFramesSkipped: z.number().int().nonnegative().default(0),
  loadingFramesSkipped: z.number().int().nonnegative().default(0),
  elementScreenshotsCaptured: z.number().int().nonnegative().default(0),
  violationSeverityCounts: AccessibilitySeverityCountsSchema.default({
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    unrated: 0,
  }),
  coverageLabel: z.string().default('Accessibility testing not performed'),
  limitations: z.array(z.string()).default([]),
});
export type AccessibilitySummary = z.infer<typeof AccessibilitySummarySchema>;

export function emptyAccessibilitySummary(
  status: AccessibilityAnalysisStatus = 'not_run',
  profile: AccessibilityProfile = 'wcag22aa',
): AccessibilitySummary {
  return {
    status,
    profile,
    engineName: 'axe-core',
    engineVersion: '4.14.1',
    durationMs: 0,
    pagesEligible: 0,
    pagesAnalyzed: 0,
    pagesSkipped: 0,
    pagesWithViolations: 0,
    uniqueViolationRuleGroups: 0,
    totalViolationOccurrences: 0,
    uniqueIncompleteRuleGroups: 0,
    totalIncompleteOccurrences: 0,
    uniqueBestPracticeRuleGroups: 0,
    totalBestPracticeOccurrences: 0,
    passRuleCount: 0,
    inapplicableRuleCount: 0,
    crossOriginFramesSkipped: 0,
    inaccessibleFramesSkipped: 0,
    emptyFramesSkipped: 0,
    loadingFramesSkipped: 0,
    elementScreenshotsCaptured: 0,
    violationSeverityCounts: {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
      unrated: 0,
    },
    coverageLabel:
      status === 'not_run'
        ? 'Accessibility testing not performed'
        : status === 'completed'
          ? 'Automated accessibility checks completed'
          : status === 'partial'
            ? 'Accessibility analysis partially completed'
            : status === 'cancelled'
              ? 'Accessibility analysis cancelled'
              : 'Accessibility analysis unavailable',
    limitations: [],
  };
}

export interface ManualReviewItem {
  id: string;
  area: string;
  check: string;
  whyAutomatedMissesIt: string;
}

export const MANUAL_REVIEW_CHECKLIST: readonly ManualReviewItem[] = [
  {
    id: 'keyboard-navigation',
    area: 'Keyboard Navigation',
    check: 'Navigate the full page using Tab, Shift+Tab, Enter, Space, and Escape only.',
    whyAutomatedMissesIt: 'Automated scans cannot confirm keyboard traps or complete workflows.',
  },
  {
    id: 'focus-order-visibility',
    area: 'Focus Order & Visibility',
    check: 'Verify focus indicators are clearly visible and follow a logical visual order.',
    whyAutomatedMissesIt: 'Visual focus clarity and logical tab progression require human review.',
  },
  {
    id: 'screen-reader-usability',
    area: 'Screen Reader Usability',
    check: 'Test headings, forms, landmarks, and announcements with NVDA/VoiceOver/JAWS.',
    whyAutomatedMissesIt: 'Actual spoken context and phrasing require real assistive technology.',
  },
  {
    id: 'alt-text-meaning',
    area: 'Alternative Text Quality',
    check:
      'Confirm informative images have concise, meaningful alt text and decorative images use alt="".',
    whyAutomatedMissesIt:
      'Rules detect missing attributes, not whether descriptions accurately convey intent.',
  },
  {
    id: 'reading-order',
    area: 'Logical Reading Order',
    check:
      'Check CSS Grid/Flexbox ordering matches meaningful reading sequence with styles disabled.',
    whyAutomatedMissesIt: 'Semantic comprehension of reordered layouts needs human judgment.',
  },
  {
    id: 'dynamic-states',
    area: 'Dynamic States, Modals & Menus',
    check:
      'Open dialogs, dropdowns, tabs, and accordions to inspect focus management and live regions.',
    whyAutomatedMissesIt:
      'Observational scans inspect only the initial loaded page state without clicking controls.',
  },
  {
    id: 'complex-forms',
    area: 'Complex Forms & Error Recovery',
    check:
      'Verify inline validation messages, required cues, and error announcements during submission.',
    whyAutomatedMissesIt: 'Observational scans do not fill out or submit forms.',
  },
  {
    id: 'media-captions',
    area: 'Captions & Audiovisual Content',
    check: 'Confirm videos have accurate captions/transcripts and audio descriptions where needed.',
    whyAutomatedMissesIt: 'Automated DOM checks cannot evaluate caption accuracy or audio content.',
  },
  {
    id: 'contrast-complex-bg',
    area: 'Uncertain Contrast Conditions',
    check:
      'Manually measure contrast over gradients, images, transparency, or overlapping content.',
    whyAutomatedMissesIt:
      'Unresolved background layers are reported as Needs Verification rather than confirmed.',
  },
  {
    id: 'restricted-content',
    area: 'Cross-Origin Frames & Authenticated Areas',
    check:
      'Review third-party iframes, closed shadow DOM widgets, and logged-in user journeys separately.',
    whyAutomatedMissesIt:
      'SiteLens QA never opens extra windows or bypasses authentication/cross-origin boundaries.',
  },
] as const;

export const AccessibilityRunPayloadSchema = z.object({
  runId: z.string().min(1),
  summary: AccessibilitySummarySchema,
  groups: z.array(AccessibilityRuleGroupSchema).default([]),
  pages: z.array(AccessibilityPageReportSchema).default([]),
  passedRuleIds: z.array(z.string()).default([]),
  inapplicableRuleIds: z.array(z.string()).default([]),
  manualChecklist: z
    .array(
      z.object({
        id: z.string(),
        area: z.string(),
        check: z.string(),
        whyAutomatedMissesIt: z.string(),
      }),
    )
    .default([...MANUAL_REVIEW_CHECKLIST]),
});
export type AccessibilityRunPayload = z.infer<typeof AccessibilityRunPayloadSchema>;
