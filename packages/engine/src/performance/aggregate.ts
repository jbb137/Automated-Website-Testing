import {
  PERFORMANCE_LAB_DISCLAIMER,
  PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
  PERFORMANCE_MODULE_VERSION,
  type PerformanceAnalysisStatus,
  type PerformanceConfig,
  type PerformanceMode,
  type PerformancePageProfileCell,
  type PerformanceProfileId,
  type PerformanceRunPayload,
  type PerformanceSummary,
  type TestModuleResult,
} from '@sitelens/shared';
import { extractLightweightObservations, groupPerformanceOpportunities } from './checks.js';
import type { RawLighthouseOpportunity } from './lighthouse-runner.js';

export function buildPerformanceRunPayload(input: {
  runId: string;
  mode: PerformanceMode;
  profilesSelected: readonly PerformanceProfileId[];
  eligiblePages: number;
  selectedPages: readonly string[];
  cells: readonly PerformancePageProfileCell[];
  rawOpportunities: readonly RawLighthouseOpportunity[];
  lighthouseAvailable: boolean;
  lighthouseVersion: string | null;
  chromiumVersion: string | null;
  repeatsConfigured: number;
  durationMs: number;
  maxEvidenceBytes?: number;
  cancelled?: boolean;
  extraLimitations?: readonly string[];
}): PerformanceRunPayload {
  const allRaw: RawLighthouseOpportunity[] = [...input.rawOpportunities];
  for (const cell of input.cells) {
    if (cell.mode === 'lightweight') {
      allRaw.push(...extractLightweightObservations(cell));
    }
  }
  const groups = groupPerformanceOpportunities(allRaw, input.cells);

  const uniquePages = [...new Set(input.selectedPages)];
  const plannedCombinations = input.cells.length;
  const completedCombinations = input.cells.filter((c) => c.executionStatus === 'completed').length;
  const partialCombinations = input.cells.filter((c) => c.executionStatus === 'partial').length;
  const skippedCombinations = input.cells.filter(
    (c) => c.executionStatus === 'skipped' || c.executionStatus === 'excluded',
  ).length;
  const failedCombinations = input.cells.filter(
    (c) => c.executionStatus === 'failed' || c.executionStatus === 'unavailable',
  ).length;
  const unattemptedCombinations = input.cells.filter(
    (c) => c.executionStatus === 'unattempted' || c.executionStatus === 'cancelled',
  ).length;

  // Honest per-page coverage counting (never dividing completedCombinations / profiles.length!).
  let fullyAnalyzedPages = 0;
  let partiallyAnalyzedPages = 0;
  let unattemptedPages = 0;
  for (const pageUrl of uniquePages) {
    const pCells = input.cells.filter((c) => c.pageUrl === pageUrl);
    if (pCells.length === 0) {
      unattemptedPages += 1;
      continue;
    }
    const done = pCells.filter((c) => c.executionStatus === 'completed').length;
    if (done === pCells.length) {
      fullyAnalyzedPages += 1;
    } else if (done > 0 || pCells.some((c) => c.executionStatus === 'partial')) {
      partiallyAnalyzedPages += 1;
    } else {
      unattemptedPages += 1;
    }
  }

  const primaryNavigationsReused = input.cells.filter((c) => c.primaryNavigationReused).length;
  const additionalAuditNavigations = input.cells.reduce(
    (sum, c) => sum + c.additionalAuditNavigations,
    0,
  );
  const evidenceBytesStored = input.cells.reduce((sum, c) => sum + c.evidenceBytesStored, 0);

  const opportunityGroupCount = groups.filter(
    (g) => g.classification !== 'scan_limitation' && !g.manualVerificationNeeded,
  ).length;
  const needsVerificationCount = groups.filter((g) => g.manualVerificationNeeded).length;
  const limitationCount = groups.filter((g) => g.classification === 'scan_limitation').length;

  let status: PerformanceAnalysisStatus;
  if (input.cancelled) {
    status = 'cancelled';
  } else if (plannedCombinations === 0) {
    status = 'skipped';
  } else if (completedCombinations === plannedCombinations) {
    status = 'completed';
  } else if (completedCombinations > 0 || partialCombinations > 0) {
    status = 'partial';
  } else if (failedCombinations === plannedCombinations) {
    status = 'failed';
  } else {
    status = 'partial';
  }

  const singlePageDetailed =
    input.mode === 'detailed' && uniquePages.length === 1 && input.cells.length > 0;
  const singleCell = singlePageDetailed
    ? (input.cells.find((c) => c.executionStatus === 'completed' && c.score !== null) ??
      input.cells[0]!)
    : null;

  const coverageLabel =
    status === 'completed'
      ? `Completed ${completedCombinations}/${plannedCombinations} performance check(s)`
      : status === 'cancelled'
        ? `Cancelled (${completedCombinations}/${plannedCombinations} completed)`
        : status === 'failed'
          ? 'Performance analysis failed'
          : status === 'skipped'
            ? 'Performance analysis skipped'
            : `Partial (${completedCombinations}/${plannedCombinations} completed; ${unattemptedCombinations + partialCombinations} incomplete/unattempted)`;

  const limitations = new Set<string>(input.extraLimitations ?? []);
  if (unattemptedCombinations > 0) {
    limitations.add(
      `${unattemptedCombinations} planned performance combination(s) were not attempted.`,
    );
  }
  if (failedCombinations > 0) {
    limitations.add(`${failedCombinations} performance combination(s) failed or were unavailable.`);
  }
  if (input.mode === 'detailed' && !input.lighthouseAvailable) {
    limitations.add(
      'Detailed Lighthouse auditing was unavailable; no performance score was invented.',
    );
  }

  const summary: PerformanceSummary = {
    status,
    mode: input.mode,
    profilesSelected: [...input.profilesSelected],
    lighthouseAvailable: input.lighthouseAvailable,
    lighthouseVersion: input.lighthouseVersion,
    chromiumVersion: input.chromiumVersion,
    durationMs: input.durationMs,
    eligiblePages: input.eligiblePages,
    selectedPages: uniquePages.length,
    fullyAnalyzedPages,
    partiallyAnalyzedPages,
    unattemptedPages,
    plannedCombinations,
    completedCombinations,
    partialCombinations,
    skippedCombinations,
    failedCombinations,
    unattemptedCombinations,
    repeatsConfigured: input.repeatsConfigured,
    primaryNavigationsReused,
    additionalAuditNavigations,
    evidenceBytesStored,
    maxEvidenceBytes: input.maxEvidenceBytes ?? PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
    opportunityGroupCount,
    needsVerificationCount,
    limitationCount,
    singlePageScore: singleCell?.score ?? null,
    singlePageScoreStatus: singleCell?.scoreStatus ?? 'unavailable',
    coverageLabel,
    disclaimer: PERFORMANCE_LAB_DISCLAIMER,
    limitations: [...limitations],
  };

  return {
    runId: input.runId,
    summary,
    groups,
    cells: [...input.cells],
    pages: uniquePages,
    profilesSelected: [...input.profilesSelected],
  };
}

export function performanceSummaryToModuleResult(
  summary: PerformanceSummary,
  config: PerformanceConfig,
): TestModuleResult {
  return {
    moduleId: 'performance',
    enabled: config.enabled,
    config: {
      mode: config.mode,
      profiles: [...config.profiles],
      repeats: config.repeats,
      captureEvidence: config.captureEvidence,
    },
    version: PERFORMANCE_MODULE_VERSION,
    status:
      summary.status === 'not_run'
        ? 'disabled'
        : summary.status === 'completed'
          ? 'completed'
          : summary.status === 'partial'
            ? 'partial'
            : summary.status === 'cancelled'
              ? 'cancelled'
              : summary.status === 'failed'
                ? 'failed'
                : 'skipped',
    durationMs: summary.durationMs,
    coverage:
      summary.status === 'completed'
        ? 'full'
        : summary.status === 'partial'
          ? 'partial'
          : summary.status === 'not_run'
            ? 'not_run'
            : 'unusable',
    findingCount: summary.opportunityGroupCount + summary.needsVerificationCount,
    limitations: [...summary.limitations],
    summary: summary.coverageLabel,
    failureReason: summary.status === 'failed' ? summary.coverageLabel : null,
  };
}
