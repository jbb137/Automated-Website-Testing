import { z } from 'zod';
import { DemoTargetIdSchema, DemoTargetSchema } from './targets.js';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const UuidSchema = z.string().regex(UUID_PATTERN, 'Must be a valid UUID');

export const ExecutionStatusSchema = z.enum(['queued', 'running', 'completed', 'engine_error']);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const SiteOutcomeSchema = z.enum(['passed', 'issues_found', 'inconclusive']);
export type SiteOutcome = z.infer<typeof SiteOutcomeSchema>;

export const FindingModuleSchema = z.enum([
  'page-load',
  'console-errors',
  'page-errors',
  'network-failures',
  'screenshot',
]);
export type FindingModule = z.infer<typeof FindingModuleSchema>;

export const FindingCategorySchema = z.enum([
  'navigation',
  'console_error',
  'uncaught_exception',
  'http_error',
  'network_failure',
  'evidence_error',
]);
export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const FindingSeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;

export const FindingSchema = z.object({
  id: UuidSchema,
  runId: UuidSchema,
  module: FindingModuleSchema,
  category: FindingCategorySchema,
  severity: FindingSeveritySchema,
  title: z.string().min(1),
  description: z.string().min(1),
  affectedUrl: z.string().min(1),
  evidence: z.record(z.string(), z.unknown()),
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

export const PageLoadSummarySchema = z.object({
  requestedUrl: z.string().min(1),
  finalUrl: z.string().nullable(),
  navigationSucceeded: z.boolean(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  pageTitle: z.string().nullable(),
  loadDurationMs: z.number().nonnegative().nullable(),
});
export type PageLoadSummary = z.infer<typeof PageLoadSummarySchema>;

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

export const RunRecordSchema = z.object({
  id: UuidSchema,
  targetId: DemoTargetIdSchema,
  targetName: z.string().min(1),
  targetUrl: z.string().url(),
  isControlledFixture: z.literal(true),
  executionStatus: ExecutionStatusSchema,
  siteOutcome: SiteOutcomeSchema.nullable(),
  currentStep: z.string().min(1),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  totalDurationMs: z.number().nonnegative().nullable(),
  page: PageLoadSummarySchema,
  findings: z.array(FindingSchema),
  findingCount: z.number().int().nonnegative(),
  severityCounts: SeverityCountsSchema,
  artifacts: z.array(ArtifactMetadataSchema),
  engineError: EngineErrorSchema.nullable(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

export const RunSummarySchema = z.object({
  id: UuidSchema,
  targetId: DemoTargetIdSchema,
  targetName: z.string().min(1),
  targetUrl: z.string().url(),
  isControlledFixture: z.literal(true),
  executionStatus: ExecutionStatusSchema,
  siteOutcome: SiteOutcomeSchema.nullable(),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  totalDurationMs: z.number().nonnegative().nullable(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  pageTitle: z.string().nullable(),
  findingCount: z.number().int().nonnegative(),
  severityCounts: SeverityCountsSchema,
  hasScreenshot: z.boolean(),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const CreateRunRequestSchema = z
  .object({
    targetId: DemoTargetIdSchema,
  })
  .strict();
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

export function countSeverities(findings: readonly Pick<Finding, 'severity'>[]): SeverityCounts {
  const counts = emptySeverityCounts();
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
}

export function toRunSummary(run: RunRecord): RunSummary {
  return {
    id: run.id,
    targetId: run.targetId,
    targetName: run.targetName,
    targetUrl: run.targetUrl,
    isControlledFixture: run.isControlledFixture,
    executionStatus: run.executionStatus,
    siteOutcome: run.siteOutcome,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    totalDurationMs: run.totalDurationMs,
    httpStatus: run.page.httpStatus,
    pageTitle: run.page.pageTitle,
    findingCount: run.findingCount,
    severityCounts: run.severityCounts,
    hasScreenshot: run.artifacts.some((artifact) => artifact.kind === 'screenshot'),
  };
}
