import { createHash } from 'node:crypto';
import {
  emptyFindingGroupCounts,
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  type Finding,
  type FindingGroup,
  type FindingGroupCounts,
  type RelatedEvent,
} from '@sitelens/shared';
import { extractOriginSafe, isStorageOrPermissionMessage } from './rules.js';

const MAX_TIMESTAMPS_PER_GROUP = 25;
const MAX_AFFECTED_PAGES_PER_GROUP = 100;

/**
 * Strips unstable tokens (ISO timestamps, UUIDs, long hex hashes, URL query strings/cache-busters)
 * while preserving meaningful diagnostic words, exception names, and identifiers (e.g. `wp`).
 */
export function normalizeMessageForFingerprint(rawMessage: string): string {
  const sanitized = sanitizeEvidenceText(rawMessage);
  return sanitized
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gi, '<ts>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(
      /https?:\/\/[^\s"'<>)\]]+/gi,
      (match) => normalizeResourceForFingerprint(match) ?? '<url>',
    )
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/\b\d{5,}\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 320);
}

/**
 * Normalizes a resource URL to origin + pathname (dropping volatile query strings / cache-busters / fragments).
 */
export function normalizeResourceForFingerprint(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const redacted = redactSensitiveUrl(rawUrl);
  try {
    const parsed = new URL(redacted);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return redacted.split('?')[0]?.split('#')[0] ?? redacted;
    }
    const defaultPort = parsed.protocol === 'https:' ? '443' : '80';
    const portPart = parsed.port && parsed.port !== defaultPort ? `:${parsed.port}` : '';
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${portPart}${parsed.pathname}`;
  } catch {
    return redacted.split('?')[0]?.split('#')[0] ?? redacted;
  }
}

export function computeFindingFingerprint(finding: Finding): string {
  const exceptionType =
    typeof finding.evidence.errorName === 'string' ? finding.evidence.errorName.toLowerCase() : '';
  const resourceType =
    typeof finding.evidence.resourceType === 'string'
      ? finding.evidence.resourceType.toLowerCase()
      : '';
  const httpStatus =
    typeof finding.evidence.httpStatus === 'number' ? String(finding.evidence.httpStatus) : '';
  const reasonCode =
    typeof finding.evidence.reasonCode === 'string'
      ? finding.evidence.reasonCode.toLowerCase()
      : '';

  // Scan-wide resource/budget exhaustion findings aggregate strictly by category + reasonCode
  // so 50 blocked subresources produce ONE meaningful limitation group rather than 50 groups.
  if (finding.category === 'resource_limit') {
    const budgetKey = [
      finding.category,
      finding.classification,
      reasonCode || String(finding.evidence.kind ?? 'budget'),
    ];
    return createHash('sha256').update(budgetKey.join('||')).digest('hex').slice(0, 16);
  }

  const sourceCandidate = finding.sourceResource ?? finding.affectedUrl;
  const rawNormalizedSource = normalizeResourceForFingerprint(sourceCandidate) ?? '';
  const normalizedPage = normalizeResourceForFingerprint(finding.pageUrl) ?? '';
  const sourceOrigin = finding.sourceOrigin ?? extractOriginSafe(sourceCandidate) ?? '';
  // When inline page scripts emit identical browser storage/permission notices across many pages,
  // group by origin rather than page path so 16 recurring notices form 1 group. Distinct external
  // scripts (e.g. alpha.js vs beta.js) ALWAYS keep their full normalized resource path.
  const isInlineStoragePermission =
    finding.category === 'console_error' &&
    isStorageOrPermissionMessage(finding.description) &&
    (finding.evidence.sourceAttribution === 'page_fallback' ||
      rawNormalizedSource === normalizedPage);
  const normalizedSource = isInlineStoragePermission ? sourceOrigin : rawNormalizedSource;
  const normalizedMessage = normalizeMessageForFingerprint(
    `${finding.title} | ${finding.description}`,
  );

  // Preserve script/origin identity so identically worded errors from different scripts NEVER merge.
  const keyParts = [
    finding.category,
    finding.classification,
    exceptionType,
    reasonCode,
    resourceType,
    httpStatus,
    finding.frameContext,
    sourceOrigin,
    normalizedSource,
    normalizedMessage,
  ];
  const digest = createHash('sha256').update(keyParts.join('||')).digest('hex');
  return digest.slice(0, 16);
}

function severityRank(severity: Finding['severity']): number {
  switch (severity) {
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

function mergeRelatedEvents(target: RelatedEvent[], incoming: RelatedEvent[]): void {
  const seen = new Set(target.map((e) => `${e.eventType}|${e.summary}|${e.affectedUrl}`));
  for (const ev of incoming) {
    const key = `${ev.eventType}|${ev.summary}|${ev.affectedUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    target.push(ev);
  }
}

/**
 * Deterministically groups recurring findings across pages using post-sanitized fingerprints.
 * Never discards individual occurrences (findingIds + affectedPages remain linked).
 */
export function buildFindingGroups(
  findings: readonly Finding[],
  fallbackPageUrl?: string | null,
): { groups: FindingGroup[]; counts: FindingGroupCounts } {
  const map = new Map<string, FindingGroup>();
  const allAffectedPages = new Set<string>();

  for (const finding of findings) {
    const fp = finding.fingerprint ?? computeFindingFingerprint(finding);
    const affectedPageRaw = finding.pageUrl ?? fallbackPageUrl ?? finding.affectedUrl;
    const redactedPage = redactSensitiveUrl(affectedPageRaw);
    allAffectedPages.add(redactedPage);

    const existing = map.get(fp);
    if (!existing) {
      map.set(fp, {
        groupId: `grp_${fp}`,
        fingerprint: fp,
        module: finding.module,
        category: finding.category,
        classification: finding.classification,
        severity: finding.severity,
        severityReason: finding.severityReason,
        confidence: finding.confidence,
        title: sanitizeEvidenceText(finding.title),
        description: sanitizeEvidenceText(finding.description),
        sourceOrigin:
          finding.sourceOrigin ?? extractOriginSafe(finding.sourceResource ?? finding.affectedUrl),
        sourceResource: normalizeResourceForFingerprint(
          finding.sourceResource ?? finding.affectedUrl,
        ),
        isThirdPartyOrigin: finding.isThirdPartySource,
        frameContext: finding.frameContext,
        occurrenceCount: 1,
        affectedPageCount: 1,
        affectedPages: [redactedPage],
        occurrenceTimestamps: [finding.timestamp],
        findingIds: [finding.id],
        representativeEvidence: sanitizeEvidenceRecord(finding.evidence),
        diagnostic: finding.diagnostic,
        relatedEvents: [...(finding.relatedEvents ?? [])],
        groupingReason: finding.groupingReason,
      });
      continue;
    }

    existing.occurrenceCount += 1;
    if (!existing.findingIds.includes(finding.id)) {
      existing.findingIds.push(finding.id);
    }
    if (!existing.affectedPages.includes(redactedPage)) {
      if (existing.affectedPages.length < MAX_AFFECTED_PAGES_PER_GROUP) {
        existing.affectedPages.push(redactedPage);
      }
      existing.affectedPageCount += 1;
    }
    if (existing.occurrenceTimestamps.length < MAX_TIMESTAMPS_PER_GROUP) {
      existing.occurrenceTimestamps.push(finding.timestamp);
    }
    if (severityRank(finding.severity) > severityRank(existing.severity)) {
      existing.severity = finding.severity;
      existing.severityReason = finding.severityReason ?? existing.severityReason;
    }
    mergeRelatedEvents(existing.relatedEvents, finding.relatedEvents ?? []);
    if (!existing.groupingReason) {
      existing.groupingReason = finding.groupingReason;
    }
  }

  const groups = Array.from(map.values()).map((g) => ({
    ...g,
    groupingReason:
      g.occurrenceCount > 1 && !g.groupingReason
        ? `Grouped ${g.occurrenceCount} matching occurrences across ${g.affectedPageCount} page(s) sharing the same normalized category, source origin/path, and error signature.`
        : g.groupingReason,
  }));

  groups.sort((a, b) => {
    const classOrder = (c: FindingGroup['classification']) =>
      c === 'detected_issue'
        ? 5
        : c === 'potential_issue'
          ? 4
          : c === 'scan_limitation'
            ? 3
            : c === 'informational'
              ? 2
              : 1;
    const diffClass = classOrder(b.classification) - classOrder(a.classification);
    if (diffClass !== 0) return diffClass;
    const diffSev = severityRank(b.severity) - severityRank(a.severity);
    if (diffSev !== 0) return diffSev;
    return b.occurrenceCount - a.occurrenceCount;
  });

  const counts = emptyFindingGroupCounts();
  counts.totalGroups = groups.length;
  counts.uniqueAffectedPages = allAffectedPages.size;
  for (const g of groups) {
    if (g.classification === 'detected_issue') {
      counts.detectedIssueGroups += 1;
      counts.detectedIssueOccurrences += g.occurrenceCount;
    } else if (g.classification === 'potential_issue') {
      counts.potentialIssueGroups += 1;
      counts.potentialIssueOccurrences += g.occurrenceCount;
    } else if (g.classification === 'scan_limitation') {
      counts.scanLimitationGroups += 1;
    } else if (g.classification === 'informational') {
      counts.informationalGroups += 1;
    } else {
      counts.legacyGroups += 1;
    }
  }

  return { groups, counts };
}
