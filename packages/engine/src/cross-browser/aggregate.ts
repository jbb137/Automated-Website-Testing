import {
  CROSS_BROWSER_MAX_ELEMENTS_PER_GROUP,
  CROSS_BROWSER_MODULE_VERSION,
  CROSS_BROWSER_VIEWPORT,
  emptyCrossBrowserSummary,
  type BrowserEngineAvailability,
  type BrowserEngineId,
  type CrossBrowserAnalysisStatus,
  type CrossBrowserEngineMetrics,
  type CrossBrowserFindingGroup,
  type CrossBrowserPageEngineCell,
  type CrossBrowserRunPayload,
  type CrossBrowserSummary,
  type TestModuleResult,
} from '@sitelens/shared';
import { buildCrossBrowserFingerprint, compareCrossBrowserPageCells } from './checks.js';

function severityRank(sev: CrossBrowserFindingGroup['severity']): number {
  switch (sev) {
    case 'critical':
      return 5;
    case 'high':
      return 4;
    case 'medium':
      return 3;
    case 'low':
      return 2;
    case 'info':
      return 1;
  }
}

export function buildCrossBrowserRunPayload(input: {
  runId: string;
  enginesSelected: readonly BrowserEngineId[];
  engineAvailability: readonly BrowserEngineAvailability[];
  engineMetrics: readonly CrossBrowserEngineMetrics[];
  cells: readonly CrossBrowserPageEngineCell[];
  eligiblePages: number;
  selectedPages: number;
  durationMs: number;
  cancelled?: boolean;
  extraLimitations?: readonly string[];
}): CrossBrowserRunPayload {
  const pagesSet = new Set<string>();
  const cellsByPage = new Map<string, CrossBrowserPageEngineCell[]>();
  const engineVersions: Record<string, string | null> = {};
  const allLimitations = new Set<string>(input.extraLimitations ?? []);

  let completedCombinations = 0;
  let partialCombinations = 0;
  let unavailableCombinations = 0;
  let skippedCombinations = 0;
  let unattemptedCombinations = 0;
  let reusedChromiumCount = 0;
  let secondaryNavigationsCount = 0;
  let screenshotsCaptured = 0;

  for (const avail of input.engineAvailability) {
    if (avail.version) engineVersions[avail.engine] = avail.version;
    else if (!(avail.engine in engineVersions)) engineVersions[avail.engine] = null;
  }

  for (const cell of input.cells) {
    pagesSet.add(cell.pageUrl);
    if (cell.engineVersion) engineVersions[cell.engine] = cell.engineVersion;
    for (const lim of cell.limitations) allLimitations.add(lim);
    if (cell.screenshotArtifactId) screenshotsCaptured += 1;

    const list = cellsByPage.get(cell.pageUrl) ?? [];
    list.push(cell);
    cellsByPage.set(cell.pageUrl, list);

    switch (cell.executionStatus) {
      case 'completed':
        completedCombinations += 1;
        if (cell.reusedPrimaryChromium) reusedChromiumCount += 1;
        else secondaryNavigationsCount += 1;
        break;
      case 'partial':
        partialCombinations += 1;
        if (!cell.reusedPrimaryChromium) secondaryNavigationsCount += 1;
        break;
      case 'unavailable':
      case 'failed':
        unavailableCombinations += 1;
        break;
      case 'skipped':
      case 'blocked':
      case 'excluded':
        skippedCombinations += 1;
        break;
      case 'unattempted':
      case 'cancelled':
        unattemptedCombinations += 1;
        break;
    }
  }

  // Independent per-page completeness counts (never divide combinations by engines.length!).
  const requiredEnginesCount = Math.max(1, input.enginesSelected.length);
  let fullyAnalyzedPages = 0;
  let partiallyAnalyzedPages = 0;
  let unattemptedPages = 0;
  for (const list of cellsByPage.values()) {
    const done = list.filter((c) => c.executionStatus === 'completed').length;
    const attempted = list.filter(
      (c) =>
        c.executionStatus === 'completed' ||
        c.executionStatus === 'partial' ||
        c.executionStatus === 'blocked' ||
        c.executionStatus === 'failed',
    ).length;
    if (done >= requiredEnginesCount) fullyAnalyzedPages += 1;
    else if (attempted > 0) partiallyAnalyzedPages += 1;
    else unattemptedPages += 1;
  }

  const groupMap = new Map<
    string,
    {
      group: CrossBrowserFindingGroup;
      seenPages: Set<string>;
      seenEngines: Set<BrowserEngineId>;
      seenCompleted: Set<BrowserEngineId>;
      seenUntested: Set<BrowserEngineId>;
      limitations: Set<string>;
    }
  >();
  const affectedPagesSet = new Set<string>();

  for (const [pageUrl, pageCells] of cellsByPage.entries()) {
    const findings = compareCrossBrowserPageCells(pageUrl, pageCells);
    for (const f of findings) {
      const fp = buildCrossBrowserFingerprint(
        f.checkId,
        f.classification,
        f.signature,
        f.affectedEngines,
      );
      let entry = groupMap.get(fp);
      if (!entry) {
        entry = {
          group: {
            groupId: `xb_${fp}`,
            fingerprint: fp,
            checkId: f.checkId,
            classification: f.classification,
            severity: f.severity,
            confidence: f.confidence,
            title: f.title,
            description: f.description,
            whyItMayMatter: f.whyItMayMatter,
            suggestedInvestigation: f.suggestedInvestigation,
            manualVerificationNeeded: f.manualVerificationNeeded,
            affectedEngines: [...f.affectedEngines],
            comparisonEnginesCompleted: [...f.comparisonEnginesCompleted],
            comparisonEnginesUntested: [...f.comparisonEnginesUntested],
            signature: f.signature,
            occurrenceCount: 0,
            affectedPageCount: 0,
            affectedPages: [],
            occurrences: [],
            occurrencesTruncated: false,
            correlatedHint: f.correlatedHint,
            scopeKind: f.scopeKind,
            classificationReason: f.classificationReason,
            comparisonOutcomes: [...f.comparisonOutcomes],
            isDuplicateOfCore: f.isDuplicateOfCore,
            limitations: [],
          },
          seenPages: new Set(),
          seenEngines: new Set(f.affectedEngines),
          seenCompleted: new Set(f.comparisonEnginesCompleted),
          seenUntested: new Set(f.comparisonEnginesUntested),
          limitations: new Set(f.limitations),
        };
        groupMap.set(fp, entry);
      }

      if (severityRank(f.severity) > severityRank(entry.group.severity)) {
        entry.group.severity = f.severity;
      }
      for (const e of f.affectedEngines) entry.seenEngines.add(e);
      for (const e of f.comparisonEnginesCompleted) entry.seenCompleted.add(e);
      for (const e of f.comparisonEnginesUntested) entry.seenUntested.add(e);
      for (const l of f.limitations) entry.limitations.add(l);

      if (!entry.seenPages.has(pageUrl)) {
        entry.seenPages.add(pageUrl);
        entry.group.affectedPages.push(pageUrl);
        entry.group.affectedPageCount = entry.seenPages.size;
      }
      if (f.classification === 'detected_issue' && f.scopeKind !== 'shared_across_engines') {
        affectedPagesSet.add(pageUrl);
      }

      for (const occ of f.occurrences) {
        entry.group.occurrenceCount += 1;
        if (entry.group.occurrences.length < CROSS_BROWSER_MAX_ELEMENTS_PER_GROUP) {
          entry.group.occurrences.push({
            pageUrl,
            engine: occ.engine,
            engineVersion: occ.engineVersion,
            detail: occ.detail,
            affectedUrl: occ.affectedUrl,
            sourceResource: occ.sourceResource,
            rawSnippet: occ.rawSnippet,
            baselineEnginesCompleted: f.comparisonEnginesCompleted,
            baselineEnginesUntested: f.comparisonEnginesUntested,
            screenshotArtifactId: occ.screenshotArtifactId,
            screenshotUrl: occ.screenshotUrl,
          });
        } else {
          entry.group.occurrencesTruncated = true;
        }
      }
    }
  }

  const groups = Array.from(groupMap.values()).map((e) => ({
    ...e.group,
    affectedEngines: Array.from(e.seenEngines).sort(),
    comparisonEnginesCompleted: Array.from(e.seenCompleted).sort(),
    comparisonEnginesUntested: Array.from(e.seenUntested).sort(),
    limitations: Array.from(e.limitations),
  }));

  groups.sort((a, b) => {
    const cr = (cl: CrossBrowserFindingGroup['classification']) =>
      cl === 'detected_issue' ? 4 : cl === 'potential_issue' ? 3 : cl === 'scan_limitation' ? 2 : 1;
    const dc = cr(b.classification) - cr(a.classification);
    if (dc !== 0) return dc;
    const ds = severityRank(b.severity) - severityRank(a.severity);
    if (ds !== 0) return ds;
    return b.occurrenceCount - a.occurrenceCount;
  });

  const plannedCombinations = input.selectedPages * input.enginesSelected.length;
  const accounted = input.cells.length;
  if (plannedCombinations > accounted) {
    unattemptedCombinations += plannedCombinations - accounted;
  }

  let status: CrossBrowserAnalysisStatus;
  if (input.cancelled) {
    status = completedCombinations > 0 || partialCombinations > 0 ? 'partial' : 'cancelled';
  } else if (completedCombinations === 0 && partialCombinations === 0) {
    status = unavailableCombinations > 0 ? 'failed' : 'skipped';
  } else if (
    partialCombinations > 0 ||
    unavailableCombinations > 0 ||
    unattemptedCombinations > 0 ||
    skippedCombinations > 0
  ) {
    status = 'partial';
  } else {
    status = 'completed';
  }

  const summary: CrossBrowserSummary = emptyCrossBrowserSummary(status, input.enginesSelected);
  summary.engineVersions = engineVersions;
  summary.engineAvailability = [...input.engineAvailability];
  summary.engineMetrics = [...input.engineMetrics];
  summary.viewportWidth = CROSS_BROWSER_VIEWPORT.width;
  summary.viewportHeight = CROSS_BROWSER_VIEWPORT.height;
  summary.deviceScaleFactor = CROSS_BROWSER_VIEWPORT.deviceScaleFactor;
  summary.durationMs = input.durationMs;
  summary.eligiblePages = input.eligiblePages;
  summary.selectedPages = input.selectedPages;
  summary.fullyAnalyzedPages = fullyAnalyzedPages;
  summary.partiallyAnalyzedPages = partiallyAnalyzedPages;
  summary.unattemptedPages = unattemptedPages;
  summary.plannedCombinations = plannedCombinations;
  summary.completedCombinations = completedCombinations;
  summary.partialCombinations = partialCombinations;
  summary.unavailableCombinations = unavailableCombinations;
  summary.skippedCombinations = skippedCombinations;
  summary.unattemptedCombinations = unattemptedCombinations;
  summary.reusedChromiumCount = reusedChromiumCount;
  summary.secondaryNavigationsCount = secondaryNavigationsCount;
  summary.screenshotsCaptured = screenshotsCaptured;
  summary.affectedPagesCount = affectedPagesSet.size;
  summary.limitations = Array.from(allLimitations);

  for (const g of groups) {
    if (g.classification === 'detected_issue') {
      if (g.scopeKind === 'shared_across_engines') {
        summary.sharedIssueGroups += 1;
      } else {
        summary.uniqueDetectedIssueGroups += 1;
        summary.browserSpecificIssueGroups += 1;
        summary.totalDetectedOccurrences += g.occurrenceCount;
      }
    } else if (g.classification === 'potential_issue') {
      summary.uniqueNeedsVerificationGroups += 1;
      summary.totalNeedsVerificationOccurrences += g.occurrenceCount;
    } else if (g.classification === 'scan_limitation') {
      summary.uniqueLimitationGroups += 1;
    } else if (g.classification === 'informational') {
      summary.uniqueInformationalGroups += 1;
    }
  }

  summary.coverageLabel =
    status === 'completed'
      ? summary.uniqueDetectedIssueGroups === 0
        ? summary.sharedIssueGroups > 0
          ? `No browser-specific compatibility defects detected (${summary.sharedIssueGroups} shared defect(s) noted across all engines)`
          : 'No compatibility issues detected in completed browser checks'
        : `${summary.uniqueDetectedIssueGroups} browser-specific compatibility issue group(s) detected`
      : status === 'partial'
        ? summary.uniqueDetectedIssueGroups === 0
          ? 'Partial cross-browser checks completed — no browser-specific defects detected in completed checks'
          : 'Cross-browser analysis partially completed with compatibility issues detected'
        : status === 'cancelled'
          ? 'Cross-browser analysis cancelled'
          : 'Cross-browser analysis unavailable';

  return {
    runId: input.runId,
    summary,
    groups,
    cells: [...input.cells],
    pages: Array.from(pagesSet),
    enginesSelected: [...input.enginesSelected],
  };
}

export function crossBrowserSummaryToModuleResult(
  summary: CrossBrowserSummary,
  captureScreenshots: boolean,
): TestModuleResult {
  const status: TestModuleResult['status'] =
    summary.status === 'not_run'
      ? 'disabled'
      : summary.status === 'completed'
        ? 'completed'
        : summary.status === 'partial'
          ? 'partial'
          : summary.status === 'skipped'
            ? 'skipped'
            : summary.status === 'cancelled'
              ? 'cancelled'
              : 'failed';
  const coverage: TestModuleResult['coverage'] =
    summary.status === 'not_run'
      ? 'not_run'
      : summary.status === 'completed'
        ? 'full'
        : summary.status === 'partial'
          ? 'partial'
          : summary.status === 'skipped'
            ? 'blocked'
            : 'unusable';

  return {
    moduleId: 'cross-browser',
    enabled: summary.status !== 'not_run',
    config: {
      engines: summary.enginesSelected,
      viewport: `${summary.viewportWidth}x${summary.viewportHeight}`,
      captureScreenshots,
    },
    version: CROSS_BROWSER_MODULE_VERSION,
    status,
    durationMs: summary.durationMs,
    coverage,
    findingCount: summary.uniqueDetectedIssueGroups,
    limitations: summary.limitations,
    summary: summary.coverageLabel,
    failureReason:
      summary.status === 'failed'
        ? (summary.limitations[0] ?? 'Cross-browser analysis failed to run.')
        : null,
  };
}
