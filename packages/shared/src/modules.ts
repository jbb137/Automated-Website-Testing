import { z } from 'zod';

export const TestModuleStatusSchema = z.enum([
  'disabled',
  'completed',
  'partial',
  'skipped',
  'failed',
  'cancelled',
]);
export type TestModuleStatus = z.infer<typeof TestModuleStatusSchema>;

export const TestModuleCoverageSchema = z.enum([
  'full',
  'partial',
  'blocked',
  'unusable',
  'not_run',
]);
export type TestModuleCoverage = z.infer<typeof TestModuleCoverageSchema>;

/**
 * Lightweight, reusable module outcome envelope shared across Phase 3A accessibility
 * and future QA modules (responsive, cross-browser, performance, visual regression).
 */
export const TestModuleResultSchema = z.object({
  moduleId: z.string().min(1),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()).default({}),
  version: z.string().min(1),
  status: TestModuleStatusSchema,
  durationMs: z.number().nonnegative().default(0),
  coverage: TestModuleCoverageSchema,
  findingCount: z.number().int().nonnegative().default(0),
  limitations: z.array(z.string()).default([]),
  summary: z.string().min(1),
  failureReason: z.string().nullable().default(null),
});
export type TestModuleResult = z.infer<typeof TestModuleResultSchema>;
