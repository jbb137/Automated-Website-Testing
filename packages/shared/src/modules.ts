import { z } from 'zod';
import { SiteOutcomeSchema, type SiteOutcome } from './models-primitives.js';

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
 * Lightweight, reusable module outcome envelope shared across Phase 3A accessibility,
 * Phase 3B.1 responsive testing, and future QA modules.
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

export const ModuleOutcomeStatusSchema = z.enum([
  'not_run',
  'passed',
  'issues_found',
  'opportunity',
  'needs_verification',
  'partial',
  'unavailable',
]);
export type ModuleOutcomeStatus = z.infer<typeof ModuleOutcomeStatusSchema>;

export const UnifiedModuleOutcomesSchema = z.object({
  coreDiagnostics: ModuleOutcomeStatusSchema.default('not_run'),
  accessibility: ModuleOutcomeStatusSchema.default('not_run'),
  responsive: ModuleOutcomeStatusSchema.default('not_run'),
  crossBrowser: ModuleOutcomeStatusSchema.default('not_run'),
  performance: ModuleOutcomeStatusSchema.default('not_run'),
  overallOutcome: SiteOutcomeSchema.nullable().default(null),
  overallSummary: z.string().default(''),
});
export type UnifiedModuleOutcomes = z.infer<typeof UnifiedModuleOutcomesSchema>;

/**
 * Computes an honest unified scan outcome across Core Diagnostics, Accessibility,
 * and Responsive modules without summing counts into a fake deduplicated defect total.
 */
export function computeUnifiedModuleOutcomes(input: {
  executionStatus:
    'queued' | 'running' | 'completed' | 'cancelled' | 'interrupted' | 'engine_error';
  coreSiteOutcome: SiteOutcome | null;
  coreInspectionCoverage: 'full' | 'partial' | 'blocked' | 'unusable' | 'legacy_unknown';
  coreDetectedIssues: number;
  corePotentialIssues: number;
  accessibility: {
    status: 'not_run' | 'completed' | 'partial' | 'skipped' | 'failed' | 'cancelled';
    uniqueViolationRuleGroups: number;
    uniqueIncompleteRuleGroups: number;
  } | null;
  responsive: {
    status: 'not_run' | 'completed' | 'partial' | 'skipped' | 'failed' | 'cancelled';
    uniqueDetectedIssueGroups: number;
    uniqueNeedsVerificationGroups: number;
    unattemptedCombinations: number;
  } | null;
  crossBrowser?: {
    status: 'not_run' | 'completed' | 'partial' | 'skipped' | 'failed' | 'cancelled';
    uniqueDetectedIssueGroups: number;
    uniqueNeedsVerificationGroups: number;
    unattemptedCombinations: number;
    unavailableCombinations?: number;
  } | null;
  performance?: {
    status: 'not_run' | 'completed' | 'partial' | 'skipped' | 'failed' | 'cancelled';
    opportunityGroupCount: number;
    needsVerificationCount: number;
    unattemptedCombinations: number;
    failedCombinations?: number;
  } | null;
}): UnifiedModuleOutcomes {
  const coreDiagnostics: ModuleOutcomeStatus =
    input.executionStatus === 'queued' || input.executionStatus === 'running'
      ? 'not_run'
      : input.executionStatus !== 'completed' || input.coreInspectionCoverage === 'unusable'
        ? 'unavailable'
        : input.coreDetectedIssues > 0 || input.coreSiteOutcome === 'issues_found'
          ? 'issues_found'
          : input.corePotentialIssues > 0
            ? 'needs_verification'
            : input.coreInspectionCoverage === 'partial' ||
                input.coreInspectionCoverage === 'blocked'
              ? 'partial'
              : input.coreSiteOutcome === 'passed'
                ? 'passed'
                : 'unavailable';

  const a = input.accessibility;
  const accessibility: ModuleOutcomeStatus =
    !a || a.status === 'not_run'
      ? 'not_run'
      : a.status === 'failed' || a.status === 'cancelled' || a.status === 'skipped'
        ? 'unavailable'
        : a.uniqueViolationRuleGroups > 0
          ? 'issues_found'
          : a.status === 'partial'
            ? 'partial'
            : a.uniqueIncompleteRuleGroups > 0
              ? 'needs_verification'
              : 'passed';

  const r = input.responsive;
  const responsive: ModuleOutcomeStatus =
    !r || r.status === 'not_run'
      ? 'not_run'
      : r.status === 'failed' || r.status === 'cancelled' || r.status === 'skipped'
        ? 'unavailable'
        : r.uniqueDetectedIssueGroups > 0
          ? 'issues_found'
          : r.status === 'partial' || r.unattemptedCombinations > 0
            ? 'partial'
            : r.uniqueNeedsVerificationGroups > 0
              ? 'needs_verification'
              : 'passed';

  const xb = input.crossBrowser ?? null;
  const crossBrowser: ModuleOutcomeStatus =
    !xb || xb.status === 'not_run'
      ? 'not_run'
      : xb.status === 'failed' || xb.status === 'cancelled' || xb.status === 'skipped'
        ? 'unavailable'
        : xb.uniqueDetectedIssueGroups > 0
          ? 'issues_found'
          : xb.status === 'partial' ||
              xb.unattemptedCombinations > 0 ||
              (xb.unavailableCombinations ?? 0) > 0
            ? 'partial'
            : xb.uniqueNeedsVerificationGroups > 0
              ? 'needs_verification'
              : 'passed';

  const pf = input.performance ?? null;
  const performance: ModuleOutcomeStatus =
    !pf || pf.status === 'not_run'
      ? 'not_run'
      : pf.status === 'failed' || pf.status === 'cancelled' || pf.status === 'skipped'
        ? 'unavailable'
        : pf.status === 'partial' ||
            pf.unattemptedCombinations > 0 ||
            (pf.failedCombinations ?? 0) > 0
          ? 'partial'
          : pf.opportunityGroupCount > 0
            ? 'opportunity'
            : pf.needsVerificationCount > 0
              ? 'needs_verification'
              : 'passed';

  if (
    input.executionStatus === 'queued' ||
    input.executionStatus === 'running' ||
    input.executionStatus === 'engine_error' ||
    input.executionStatus === 'interrupted'
  ) {
    return {
      coreDiagnostics,
      accessibility,
      responsive,
      crossBrowser,
      performance,
      overallOutcome: null,
      overallSummary:
        input.executionStatus === 'queued'
          ? 'Scan queued.'
          : input.executionStatus === 'running'
            ? 'Scan in progress.'
            : input.executionStatus === 'interrupted'
              ? 'Scan was interrupted before completing.'
              : 'Testing engine error prevented a valid website outcome.',
    };
  }

  const statuses: ModuleOutcomeStatus[] = [coreDiagnostics];
  if (accessibility !== 'not_run') statuses.push(accessibility);
  if (responsive !== 'not_run') statuses.push(responsive);
  if (crossBrowser !== 'not_run') statuses.push(crossBrowser);

  let overallOutcome: SiteOutcome;
  if (input.executionStatus === 'cancelled') {
    overallOutcome = 'inconclusive';
  } else if (statuses.includes('issues_found')) {
    overallOutcome = 'issues_found';
  } else if (
    statuses.some((s) => s === 'needs_verification' || s === 'partial' || s === 'unavailable') ||
    input.coreInspectionCoverage !== 'full'
  ) {
    overallOutcome = 'inconclusive';
  } else {
    overallOutcome = 'passed';
  }

  const parts: string[] = [];
  parts.push(
    coreDiagnostics === 'passed'
      ? 'Core diagnostics: no issues detected'
      : coreDiagnostics === 'issues_found'
        ? `Core diagnostics: ${input.coreDetectedIssues} issue(s)`
        : coreDiagnostics === 'needs_verification'
          ? 'Core diagnostics: needs verification'
          : coreDiagnostics === 'partial'
            ? 'Core diagnostics: partial'
            : 'Core diagnostics: unavailable',
  );
  if (accessibility !== 'not_run') {
    parts.push(
      accessibility === 'passed'
        ? 'Accessibility: no automated violations'
        : accessibility === 'issues_found'
          ? `Accessibility: ${a!.uniqueViolationRuleGroups} violated rule(s)`
          : accessibility === 'partial'
            ? 'Accessibility: partial'
            : accessibility === 'needs_verification'
              ? `Accessibility: ${a!.uniqueIncompleteRuleGroups} needs verification`
              : 'Accessibility: unavailable',
    );
  }
  if (responsive !== 'not_run') {
    parts.push(
      responsive === 'passed'
        ? 'Responsive: no issues detected'
        : responsive === 'issues_found'
          ? `Responsive: ${r!.uniqueDetectedIssueGroups} issue group(s)`
          : responsive === 'partial'
            ? 'Responsive: partial'
            : responsive === 'needs_verification'
              ? `Responsive: ${r!.uniqueNeedsVerificationGroups} needs verification`
              : 'Responsive: unavailable',
    );
  }

  if (crossBrowser !== 'not_run') {
    parts.push(
      crossBrowser === 'passed'
        ? 'Cross-browser: no issues detected in completed checks'
        : crossBrowser === 'issues_found'
          ? `Cross-browser: ${xb!.uniqueDetectedIssueGroups} issue group(s)`
          : crossBrowser === 'partial'
            ? 'Cross-browser: partial'
            : crossBrowser === 'needs_verification'
              ? `Cross-browser: ${xb!.uniqueNeedsVerificationGroups} needs verification`
              : 'Cross-browser: unavailable',
    );
  }

  if (performance !== 'not_run') {
    parts.push(
      performance === 'passed'
        ? 'Performance: lab checks completed'
        : performance === 'opportunity'
          ? `Performance: ${pf!.opportunityGroupCount} optimization opportunit${pf!.opportunityGroupCount === 1 ? 'y' : 'ies'}`
          : performance === 'partial'
            ? 'Performance: partial'
            : performance === 'needs_verification'
              ? `Performance: ${pf!.needsVerificationCount} needs verification`
              : 'Performance: unavailable',
    );
  }

  return {
    coreDiagnostics,
    accessibility,
    responsive,
    crossBrowser,
    performance,
    overallOutcome,
    overallSummary: parts.join(' · '),
  };
}
