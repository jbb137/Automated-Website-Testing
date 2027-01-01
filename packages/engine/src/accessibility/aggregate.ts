import {
  ACCESSIBILITY_MAX_ELEMENTS_PER_GROUP,
  MANUAL_REVIEW_CHECKLIST,
  emptyAccessibilitySummary,
  type AccessibilityAnalysisStatus,
  type AccessibilityElementSubgroup,
  type AccessibilityPageReport,
  type AccessibilityProfile,
  type AccessibilityRuleGroup,
  type AccessibilityRunPayload,
  type AccessibilitySummary,
  type TestModuleResult,
} from '@sitelens/shared';
import { normalizeSelectorForSubgroup, type MappedRuleFinding } from './mapper.js';

export interface AccessibilityPageBundle {
  report: AccessibilityPageReport;
  findings: MappedRuleFinding[];
  passedRuleIds: string[];
  inapplicableRuleIds: string[];
}

function severityRank(sev: AccessibilityRuleGroup['mappedSeverity']): number {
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

export function buildAccessibilityRunPayload(
  runId: string,
  profile: AccessibilityProfile,
  moduleVersion: string,
  pageBundles: readonly AccessibilityPageBundle[],
  options: {
    pagesEligible: number;
    overallDurationMs: number;
    cancelled?: boolean;
    extraLimitations?: readonly string[];
  },
): AccessibilityRunPayload {
  const groupMap = new Map<
    string,
    {
      group: AccessibilityRuleGroup;
      subgroupMap: Map<string, AccessibilityElementSubgroup>;
      seenPages: Set<string>;
    }
  >();
  const allPassed = new Set<string>();
  const allInapplicable = new Set<string>();
  const pagesWithViolations = new Set<string>();
  const allLimitations = new Set<string>(options.extraLimitations ?? []);

  let pagesAnalyzed = 0;
  let pagesSkipped = 0;
  let anyPartial = false;
  let anyFailed = false;
  let crossOriginFramesSkipped = 0;
  let inaccessibleFramesSkipped = 0;
  let emptyFramesSkipped = 0;
  let loadingFramesSkipped = 0;
  let elementScreenshotsCaptured = 0;

  for (const bundle of pageBundles) {
    const r = bundle.report;
    crossOriginFramesSkipped += r.crossOriginFramesSkipped;
    inaccessibleFramesSkipped += r.inaccessibleFramesSkipped;
    emptyFramesSkipped += r.emptyFramesSkipped ?? 0;
    loadingFramesSkipped += r.loadingFramesSkipped ?? 0;
    elementScreenshotsCaptured += r.elementScreenshotsCaptured;
    for (const lim of r.limitations) allLimitations.add(lim);

    if (r.status === 'completed' || r.status === 'partial') {
      pagesAnalyzed += 1;
      if (r.status === 'partial') anyPartial = true;
    } else if (r.status === 'failed' || r.status === 'cancelled') {
      anyFailed = true;
    } else if (r.status === 'skipped') {
      pagesSkipped += 1;
    }

    for (const id of bundle.passedRuleIds) allPassed.add(id);
    for (const id of bundle.inapplicableRuleIds) allInapplicable.add(id);

    if (r.violationRuleCount > 0) {
      pagesWithViolations.add(r.pageUrl);
    }

    for (const mapped of bundle.findings) {
      let entry = groupMap.get(mapped.fingerprint);
      if (!entry) {
        entry = {
          group: {
            groupId: `a11y_${mapped.fingerprint}`,
            fingerprint: mapped.fingerprint,
            ruleId: mapped.ruleId,
            bucket: mapped.bucket,
            title: mapped.title,
            description: mapped.description,
            axeImpact: mapped.axeImpact,
            mappedSeverity: mapped.mappedSeverity,
            impactUnrated: mapped.impactUnrated,
            classification: mapped.classification,
            confidence: mapped.confidence,
            tags: mapped.tags,
            wcagCriteria: mapped.wcagCriteria,
            wcagLevel: mapped.wcagLevel,
            helpUrl: mapped.helpUrl,
            whyItMayMatter: mapped.whyItMayMatter,
            remediation: mapped.remediation,
            exampleHtml: mapped.exampleHtml,
            manualVerificationNeeded: mapped.manualVerificationNeeded,
            occurrenceCount: 0,
            affectedPageCount: 0,
            affectedPages: [],
            elementSubgroups: [],
            elements: [],
            elementsTruncated: false,
            moduleVersion,
          },
          subgroupMap: new Map(),
          seenPages: new Set(),
        };
        groupMap.set(mapped.fingerprint, entry);
      }

      for (const el of mapped.elements) {
        entry.group.occurrenceCount += 1;
        if (!entry.seenPages.has(el.pageUrl)) {
          entry.seenPages.add(el.pageUrl);
          entry.group.affectedPages.push(el.pageUrl);
          entry.group.affectedPageCount = entry.seenPages.size;
        }
        if (entry.group.elements.length < ACCESSIBILITY_MAX_ELEMENTS_PER_GROUP) {
          entry.group.elements.push(el);
        } else {
          entry.group.elementsTruncated = true;
        }

        const rawKey =
          el.frameContext === 'iframe_same_origin' && (el.frameSelector || el.frameIndex !== null)
            ? `${el.frameSelector ?? `iframe[${el.frameIndex}]`} -> ${el.selector}`
            : el.selector;
        const normSel = normalizeSelectorForSubgroup(rawKey);
        const existingSub = entry.subgroupMap.get(normSel);
        if (existingSub) {
          existingSub.occurrenceCount += 1;
          if (!existingSub.affectedPages.includes(el.pageUrl)) {
            existingSub.affectedPages.push(el.pageUrl);
          }
          if (!existingSub.sampleArtifactId && el.elementArtifactId) {
            existingSub.sampleArtifactId = el.elementArtifactId;
            existingSub.sampleScreenshotUrl = el.elementScreenshotUrl;
          }
        } else {
          entry.subgroupMap.set(normSel, {
            normalizedSelector: normSel,
            occurrenceCount: 1,
            affectedPages: [el.pageUrl],
            sampleHtmlExcerpt: el.htmlExcerpt,
            sampleArtifactId: el.elementArtifactId,
            sampleScreenshotUrl: el.elementScreenshotUrl,
          });
        }
      }
    }
  }

  const groups = Array.from(groupMap.values()).map(({ group, subgroupMap }) => ({
    ...group,
    elementSubgroups: Array.from(subgroupMap.values())
      .sort((a, b) => b.occurrenceCount - a.occurrenceCount)
      .slice(0, 25),
  }));

  groups.sort((a, b) => {
    const bucketRank = (bucket: AccessibilityRuleGroup['bucket']) =>
      bucket === 'violation' ? 3 : bucket === 'incomplete' ? 2 : 1;
    const diffB = bucketRank(b.bucket) - bucketRank(a.bucket);
    if (diffB !== 0) return diffB;
    const diffS = severityRank(b.mappedSeverity) - severityRank(a.mappedSeverity);
    if (diffS !== 0) return diffS;
    return b.occurrenceCount - a.occurrenceCount;
  });

  let status: AccessibilityAnalysisStatus;
  if (options.cancelled) {
    status = pagesAnalyzed > 0 ? 'partial' : 'cancelled';
  } else if (pagesAnalyzed === 0) {
    status = anyFailed ? 'failed' : 'skipped';
  } else if (
    anyPartial ||
    anyFailed ||
    crossOriginFramesSkipped > 0 ||
    inaccessibleFramesSkipped > 0 ||
    loadingFramesSkipped > 0
  ) {
    status = 'partial';
  } else {
    status = 'completed';
  }

  const summary: AccessibilitySummary = emptyAccessibilitySummary(status, profile);
  summary.engineVersion = moduleVersion;
  summary.durationMs = options.overallDurationMs;
  summary.pagesEligible = options.pagesEligible;
  summary.pagesAnalyzed = pagesAnalyzed;
  summary.pagesSkipped = pagesSkipped;
  summary.pagesWithViolations = pagesWithViolations.size;
  summary.passRuleCount = allPassed.size;
  // Inapplicable rules never count as passed requirements!
  summary.inapplicableRuleCount = allInapplicable.size;
  summary.crossOriginFramesSkipped = crossOriginFramesSkipped;
  summary.inaccessibleFramesSkipped = inaccessibleFramesSkipped;
  summary.emptyFramesSkipped = emptyFramesSkipped;
  summary.loadingFramesSkipped = loadingFramesSkipped;
  summary.elementScreenshotsCaptured = elementScreenshotsCaptured;
  summary.limitations = Array.from(allLimitations);

  for (const g of groups) {
    if (g.bucket === 'violation') {
      summary.uniqueViolationRuleGroups += 1;
      summary.totalViolationOccurrences += g.occurrenceCount;
      summary.violationSeverityCounts[g.mappedSeverity] += 1;
      if (g.impactUnrated) summary.violationSeverityCounts.unrated += 1;
    } else if (g.bucket === 'incomplete') {
      summary.uniqueIncompleteRuleGroups += 1;
      summary.totalIncompleteOccurrences += g.occurrenceCount;
    } else {
      summary.uniqueBestPracticeRuleGroups += 1;
      summary.totalBestPracticeOccurrences += g.occurrenceCount;
    }
  }

  const skippedRestrictedFrames =
    summary.crossOriginFramesSkipped + summary.inaccessibleFramesSkipped;
  summary.coverageLabel =
    status === 'completed'
      ? summary.uniqueViolationRuleGroups === 0
        ? 'No automated accessibility violations detected'
        : 'Automated accessibility violations detected'
      : status === 'partial'
        ? summary.pagesAnalyzed > 0 && summary.pagesSkipped === 0 && skippedRestrictedFrames > 0
          ? `All ${summary.pagesAnalyzed} page(s) analyzed (${skippedRestrictedFrames} cross-origin/inaccessible frame(s) skipped)`
          : 'Accessibility analysis partially completed'
        : status === 'cancelled'
          ? 'Accessibility analysis cancelled'
          : 'Accessibility analysis unavailable';

  if (summary.pagesAnalyzed > 0) {
    allLimitations.add(
      'Automated checks cannot confirm full WCAG compliance. Manual accessibility review is recommended (keyboard navigation, focus order, screen readers, alt-text quality, dynamic states, captions).',
    );
    summary.limitations = Array.from(allLimitations);
  }

  return {
    runId,
    summary,
    groups,
    pages: pageBundles.map((b) => b.report),
    passedRuleIds: Array.from(allPassed).sort(),
    inapplicableRuleIds: Array.from(allInapplicable).sort(),
    manualChecklist: [...MANUAL_REVIEW_CHECKLIST],
  };
}

export function accessibilitySummaryToModuleResult(
  summary: AccessibilitySummary,
  profile: AccessibilityProfile,
  captureElementScreenshots: boolean,
): TestModuleResult {
  const mappedStatus: TestModuleResult['status'] =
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
  const mappedCoverage: TestModuleResult['coverage'] =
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
    moduleId: 'accessibility',
    enabled: summary.status !== 'not_run',
    config: { profile, captureElementScreenshots },
    version: `${summary.engineName}@${summary.engineVersion}`,
    status: mappedStatus,
    durationMs: summary.durationMs,
    coverage: mappedCoverage,
    findingCount: summary.uniqueViolationRuleGroups,
    limitations: summary.limitations,
    summary: summary.coverageLabel,
    failureReason:
      summary.status === 'failed'
        ? (summary.limitations[0] ?? 'Accessibility module failed to complete.')
        : null,
  };
}
