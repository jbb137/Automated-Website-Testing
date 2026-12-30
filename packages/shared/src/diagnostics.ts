import { z } from 'zod';

export const FindingConfidenceSchema = z.enum([
  'directly_observed',
  'supported_by_correlation',
  'suspected_relationship',
  'requires_manual_verification',
  'legacy_unknown',
]);
export type FindingConfidence = z.infer<typeof FindingConfidenceSchema>;

export const FrameContextSchema = z.enum([
  'main',
  'iframe_same_origin',
  'iframe_third_party',
  'unknown',
]);
export type FrameContext = z.infer<typeof FrameContextSchema>;

export const DiagnosticDetailsSchema = z.object({
  observed: z.string().min(1),
  where: z.string().min(1),
  whyItMayMatter: z.string().min(1),
  investigation: z.string().min(1),
  manualVerificationNeeded: z.boolean().default(false),
  scannerLimitationsNote: z.string().nullable().default(null),
});
export type DiagnosticDetails = z.infer<typeof DiagnosticDetailsSchema>;

export const RelatedEventSummarySchema = z.object({
  eventType: z.string().min(1),
  summary: z.string().min(1),
  affectedUrl: z.string().min(1),
  timestamp: z.string().datetime(),
  evidence: z.record(z.string(), z.unknown()).default({}),
});

export const FindingGroupSchema = z.object({
  groupId: z.string().min(1),
  fingerprint: z.string().min(1),
  module: z.string().min(1),
  category: z.string().min(1),
  classification: z.enum([
    'detected_issue',
    'potential_issue',
    'scan_limitation',
    'informational',
    'legacy_unclassified',
  ]),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
  severityReason: z.string().nullable().default(null),
  confidence: FindingConfidenceSchema.default('legacy_unknown'),
  title: z.string().min(1),
  description: z.string().min(1),
  sourceOrigin: z.string().nullable().default(null),
  sourceResource: z.string().nullable().default(null),
  isThirdPartyOrigin: z.boolean().default(false),
  frameContext: FrameContextSchema.default('unknown'),
  occurrenceCount: z.number().int().positive(),
  affectedPageCount: z.number().int().nonnegative(),
  affectedPages: z.array(z.string()).default([]),
  occurrenceTimestamps: z.array(z.string().datetime()).default([]),
  findingIds: z.array(z.string()).default([]),
  representativeEvidence: z.record(z.string(), z.unknown()).default({}),
  diagnostic: DiagnosticDetailsSchema.nullable().default(null),
  relatedEvents: z.array(RelatedEventSummarySchema).default([]),
  groupingReason: z.string().nullable().default(null),
});
export type FindingGroup = z.infer<typeof FindingGroupSchema>;

export const FindingGroupCountsSchema = z.object({
  totalGroups: z.number().int().nonnegative().default(0),
  detectedIssueGroups: z.number().int().nonnegative().default(0),
  detectedIssueOccurrences: z.number().int().nonnegative().default(0),
  potentialIssueGroups: z.number().int().nonnegative().default(0),
  potentialIssueOccurrences: z.number().int().nonnegative().default(0),
  scanLimitationGroups: z.number().int().nonnegative().default(0),
  informationalGroups: z.number().int().nonnegative().default(0),
  legacyGroups: z.number().int().nonnegative().default(0),
  uniqueAffectedPages: z.number().int().nonnegative().default(0),
});
export type FindingGroupCounts = z.infer<typeof FindingGroupCountsSchema>;

export function emptyFindingGroupCounts(): FindingGroupCounts {
  return {
    totalGroups: 0,
    detectedIssueGroups: 0,
    detectedIssueOccurrences: 0,
    potentialIssueGroups: 0,
    potentialIssueOccurrences: 0,
    scanLimitationGroups: 0,
    informationalGroups: 0,
    legacyGroups: 0,
    uniqueAffectedPages: 0,
  };
}

export const CrawlGroupsPayloadSchema = z.object({
  runId: z.string().min(1),
  counts: FindingGroupCountsSchema,
  groups: z.array(FindingGroupSchema).default([]),
});
export type CrawlGroupsPayload = z.infer<typeof CrawlGroupsPayloadSchema>;

export const EXCLUDED_PATH_MAX_COUNT = 20;
export const EXCLUDED_PATH_MAX_LENGTH = 120;

export const ExcludedPathSchema = z
  .string()
  .trim()
  .min(1, 'Excluded path cannot be empty.')
  .max(
    EXCLUDED_PATH_MAX_LENGTH,
    `Excluded path must be ${EXCLUDED_PATH_MAX_LENGTH} characters or fewer.`,
  )
  .refine((val) => val.startsWith('/'), 'Excluded path must start with "/".')
  .refine((val) => !val.startsWith('//'), 'Excluded path must be a relative path, not a URL.')
  .refine(
    (val) => !val.includes('..') && !val.includes('\\') && !val.includes('?') && !val.includes('#'),
    'Excluded path cannot contain "..", backslashes, query strings, or fragments.',
  )
  .refine((val) => {
    for (let i = 0; i < val.length; i += 1) {
      const code = val.charCodeAt(i);
      if (code <= 0x20 || code === 0x7f) return false;
    }
    return true;
  }, 'Excluded path cannot contain spaces or control characters.');
export type ExcludedPath = z.infer<typeof ExcludedPathSchema>;
