import {
  RESPONSIVE_MAX_ELEMENTS_PER_GROUP,
  RESPONSIVE_MODULE_VERSION,
  emptyResponsiveSummary,
  type ResponsiveAnalysisStatus,
  type ResponsiveFindingGroup,
  type ResponsivePageProfileCell,
  type ResponsiveProfileSpec,
  type ResponsiveRunPayload,
  type ResponsiveSummary,
  type TestModuleResult,
} from '@sitelens/shared';
import {
  buildResponsiveFingerprint,
  buildResponsiveOccurrence,
  normalizeResponsiveSelector,
  type RawResponsiveObservation,
} from './checks.js';

export interface ResponsiveCellBundle {
  cell: ResponsivePageProfileCell;
  observations: RawResponsiveObservation[];
}

function severityRank(sev: ResponsiveFindingGroup['severity']): number {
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

export function buildResponsiveRunPayload(
  runId: string,
  profilesSelected: readonly ResponsiveProfileSpec[],
  bundles: readonly ResponsiveCellBundle[],
  options: {
    browserEngine?: string;
    browserVersion?: string;
    uniquePagesDiscovered: number;
    primaryPagesInspected: number;
    plannedCombinations: number;
    durationMs: number;
    cancelled?: boolean;
    extraLimitations?: readonly string[];
  },
): ResponsiveRunPayload {
  const browserEngine = options.browserEngine ?? 'chromium';
  const browserVersion = options.browserVersion ?? 'unknown';

  const groupMap = new Map<
    string,
    {
      group: ResponsiveFindingGroup;
      seenPages: Set<string>;
      seenViewports: Set<string>;
      limitations: Set<string>;
    }
  >();
  const affectedPagesSet = new Set<string>();
  const pagesSet = new Set<string>();
  const allLimitations = new Set<string>(options.extraLimitations ?? []);

  let attemptedCombinations = 0;
  let completedCombinations = 0;
  let partialCombinations = 0;
  let failedCombinations = 0;
  let skippedCombinations = 0;
  let unattemptedCombinations = 0;
  let screenshotsCaptured = 0;
  let primaryContextReusedCount = 0;
  let secondaryNavigationsCount = 0;

  for (const b of bundles) {
    const c = b.cell;
    pagesSet.add(c.pageUrl);
    for (const lim of c.limitations) allLimitations.add(lim);
    if (c.screenshotArtifactId) screenshotsCaptured += 1;

    if (c.status === 'unattempted') {
      unattemptedCombinations += 1;
      continue;
    }
    if (c.status === 'skipped' || c.status === 'blocked') {
      skippedCombinations += 1;
      continue;
    }

    attemptedCombinations += 1;
    if (c.reusedPrimaryContext) primaryContextReusedCount += 1;
    else secondaryNavigationsCount += 1;

    if (c.status === 'passed' || c.status === 'issues_found' || c.status === 'needs_verification') {
      completedCombinations += 1;
    } else if (c.status === 'partial') {
      partialCombinations += 1;
    } else if (c.status === 'failed' || c.status === 'cancelled') {
      failedCombinations += 1;
    }

    for (const obs of b.observations) {
      const fp = buildResponsiveFingerprint(
        obs.checkId,
        obs.classification,
        obs.selector,
        obs.secondarySelector,
      );
      let entry = groupMap.get(fp);
      if (!entry) {
        entry = {
          group: {
            groupId: `resp_${fp}`,
            fingerprint: fp,
            checkId: obs.checkId,
            classification: obs.classification,
            severity: obs.severity,
            confidence: obs.confidence,
            title: obs.title,
            description: obs.description,
            potentialImpact: obs.potentialImpact,
            suggestedInvestigation: obs.suggestedInvestigation,
            manualVerificationNeeded: obs.manualVerificationNeeded,
            selectorSignature: normalizeResponsiveSelector(obs.selector),
            occurrenceCount: 0,
            affectedPageCount: 0,
            affectedPages: [],
            affectedViewports: [],
            occurrences: [],
            occurrencesTruncated: false,
            relatedObservations: [],
            noiseCategory: obs.noiseCategory ?? null,
            limitations: [],
            browserEngine,
            browserVersion,
          },
          seenPages: new Set(),
          seenViewports: new Set(),
          limitations: new Set(c.limitations),
        };
        groupMap.set(fp, entry);
      }

      if (severityRank(obs.severity) > severityRank(entry.group.severity)) {
        entry.group.severity = obs.severity;
      }

      entry.group.occurrenceCount += 1;
      if (!entry.seenPages.has(c.pageUrl)) {
        entry.seenPages.add(c.pageUrl);
        entry.group.affectedPages.push(c.pageUrl);
        entry.group.affectedPageCount = entry.seenPages.size;
      }
      if (!entry.seenViewports.has(c.profile.id)) {
        entry.seenViewports.add(c.profile.id);
        entry.group.affectedViewports.push(c.profile.id);
      }
      if (obs.classification === 'detected_issue') {
        affectedPagesSet.add(c.pageUrl);
      }
      if (obs.relatedObservations.length > 0) {
        for (const rel of obs.relatedObservations) {
          const exists = entry.group.relatedObservations.some(
            (x) => x.checkId === rel.checkId && x.selector === rel.selector,
          );
          if (!exists && entry.group.relatedObservations.length < 20) {
            entry.group.relatedObservations.push(rel);
          }
        }
      }
      if (entry.group.occurrences.length < RESPONSIVE_MAX_ELEMENTS_PER_GROUP) {
        entry.group.occurrences.push(
          buildResponsiveOccurrence(
            obs,
            c.pageUrl,
            c.profile,
            c.screenshotArtifactId,
            c.screenshotUrl,
          ),
        );
      } else {
        entry.group.occurrencesTruncated = true;
      }
    }
  }

  // Account for any planned combinations omitted from bundles array.
  const accounted = bundles.length;
  if (options.plannedCombinations > accounted) {
    unattemptedCombinations += options.plannedCombinations - accounted;
  }

  // Section 19 fix: count fully analyzed, partially analyzed, and unattempted PAGES directly
  // per page instead of dividing completedCombinations by profilesSelected.length.
  const expectedProfilesPerPage = Math.max(1, profilesSelected.length);
  const perPageStats = new Map<string, { completed: number; attempted: number }>();
  for (const b of bundles) {
    const cur = perPageStats.get(b.cell.pageUrl) ?? { completed: 0, attempted: 0 };
    if (b.cell.status !== 'unattempted' && b.cell.status !== 'skipped') {
      cur.attempted += 1;
    }
    if (
      b.cell.status === 'passed' ||
      b.cell.status === 'issues_found' ||
      b.cell.status === 'needs_verification'
    ) {
      cur.completed += 1;
    }
    perPageStats.set(b.cell.pageUrl, cur);
  }
  let fullyAnalyzedPages = 0;
  let partiallyAnalyzedPages = 0;
  let unattemptedPages = 0;
  for (const st of perPageStats.values()) {
    if (st.completed >= expectedProfilesPerPage) fullyAnalyzedPages += 1;
    else if (st.attempted > 0) partiallyAnalyzedPages += 1;
    else unattemptedPages += 1;
  }

  const groups = Array.from(groupMap.values()).map(({ group, limitations }) => ({
    ...group,
    limitations: Array.from(limitations),
  }));

  groups.sort((a, b) => {
    const classRank = (cl: ResponsiveFindingGroup['classification']) =>
      cl === 'detected_issue' ? 3 : cl === 'potential_issue' ? 2 : 1;
    const dc = classRank(b.classification) - classRank(a.classification);
    if (dc !== 0) return dc;
    const ds = severityRank(b.severity) - severityRank(a.severity);
    if (ds !== 0) return ds;
    return b.occurrenceCount - a.occurrenceCount;
  });

  let status: ResponsiveAnalysisStatus;
  if (options.cancelled) {
    status = completedCombinations > 0 || partialCombinations > 0 ? 'partial' : 'cancelled';
  } else if (completedCombinations === 0 && partialCombinations === 0) {
    status = failedCombinations > 0 ? 'failed' : 'skipped';
  } else if (partialCombinations > 0 || failedCombinations > 0 || unattemptedCombinations > 0) {
    status = 'partial';
  } else {
    status = 'completed';
  }

  const summary: ResponsiveSummary = emptyResponsiveSummary(status, profilesSelected);
  summary.browserEngine = browserEngine;
  summary.browserVersion = browserVersion;
  summary.durationMs = options.durationMs;
  summary.uniquePagesDiscovered = options.uniquePagesDiscovered;
  summary.primaryPagesInspected = options.primaryPagesInspected;
  summary.fullyAnalyzedPages = fullyAnalyzedPages;
  summary.partiallyAnalyzedPages = partiallyAnalyzedPages;
  summary.unattemptedPages = unattemptedPages;
  summary.plannedCombinations = options.plannedCombinations;
  summary.attemptedCombinations = attemptedCombinations;
  summary.completedCombinations = completedCombinations;
  summary.partialCombinations = partialCombinations;
  summary.failedCombinations = failedCombinations;
  summary.skippedCombinations = skippedCombinations;
  summary.unattemptedCombinations = unattemptedCombinations;
  summary.screenshotsCaptured = screenshotsCaptured;
  summary.primaryContextReusedCount = primaryContextReusedCount;
  summary.secondaryNavigationsCount = secondaryNavigationsCount;
  summary.affectedPagesCount = affectedPagesSet.size;
  summary.limitations = Array.from(allLimitations);

  for (const g of groups) {
    if (g.classification === 'detected_issue') {
      summary.uniqueDetectedIssueGroups += 1;
      summary.totalDetectedOccurrences += g.occurrenceCount;
    } else if (g.classification === 'potential_issue') {
      summary.uniqueNeedsVerificationGroups += 1;
      summary.totalNeedsVerificationOccurrences += g.occurrenceCount;
    } else if (g.classification === 'informational') {
      summary.uniqueInformationalGroups += 1;
    }
  }

  summary.coverageLabel =
    status === 'completed'
      ? summary.uniqueDetectedIssueGroups === 0
        ? 'No responsive layout issues detected in executed checks'
        : 'Responsive layout issues detected'
      : status === 'partial'
        ? 'Responsive analysis partially completed'
        : status === 'cancelled'
          ? 'Responsive analysis cancelled'
          : 'Responsive analysis unavailable';

  return {
    runId,
    summary,
    groups,
    cells: bundles.map((b) => b.cell),
    pages: Array.from(pagesSet),
  };
}

export function responsiveSummaryToModuleResult(
  summary: ResponsiveSummary,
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
    moduleId: 'responsive',
    enabled: summary.status !== 'not_run',
    config: {
      profiles: summary.profilesSelected.map((p) => `${p.id}:${p.width}x${p.height}`),
      captureScreenshots,
      browserEngine: summary.browserEngine,
    },
    version: RESPONSIVE_MODULE_VERSION,
    status,
    durationMs: summary.durationMs,
    coverage,
    findingCount: summary.uniqueDetectedIssueGroups,
    limitations: summary.limitations,
    summary: summary.coverageLabel,
    failureReason:
      summary.status === 'failed'
        ? (summary.limitations[0] ?? 'Responsive module failed to complete.')
        : null,
  };
}
