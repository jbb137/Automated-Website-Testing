import { createHash } from 'node:crypto';
import {
  sanitizeEvidenceText,
  type BrowserEngineId,
  type ComparisonEngineOutcome,
  type CrossBrowserCheckId,
  type CrossBrowserEngineObservation,
  type CrossBrowserFindingScope,
  type CrossBrowserPageEngineCell,
  type CrossBrowserRequestRecord,
  type Finding,
  type FindingClassification,
  type FindingSeverity,
  type RequestOutcomeKind,
} from '@sitelens/shared';
import type { RawResponsiveObservation } from '../responsive/checks.js';

export interface CrossBrowserComparisonFinding {
  checkId: CrossBrowserCheckId;
  classification: FindingClassification;
  severity: FindingSeverity;
  confidence:
    | 'directly_observed'
    | 'supported_by_correlation'
    | 'suspected_relationship'
    | 'requires_manual_verification';
  title: string;
  description: string;
  whyItMayMatter: string;
  suggestedInvestigation: string;
  manualVerificationNeeded: boolean;
  signature: string;
  affectedEngines: BrowserEngineId[];
  comparisonEnginesCompleted: BrowserEngineId[];
  comparisonEnginesUntested: BrowserEngineId[];
  pageUrl: string;
  correlatedHint: string | null;
  scopeKind: CrossBrowserFindingScope;
  classificationReason: string;
  comparisonOutcomes: ComparisonEngineOutcome[];
  isDuplicateOfCore: boolean;
  occurrences: Array<{
    engine: BrowserEngineId;
    engineVersion: string | null;
    detail: string;
    affectedUrl: string;
    sourceResource: string | null;
    rawSnippet: string;
    screenshotArtifactId: string | null;
    screenshotUrl: string | null;
  }>;
  limitations: string[];
}

export function normalizeXbErrorSignature(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/[^\s"'<>]+/g, (u) => {
      try {
        return new URL(u).pathname;
      } catch {
        return '<url>';
      }
    })
    .replace(/\b[0-9a-f]{8,}\b/g, '<hex>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function normalizeUrlPathKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin.toLowerCase()}${parsed.pathname}`;
  } catch {
    return rawUrl.split('?')[0] ?? rawUrl;
  }
}

export function buildCrossBrowserFingerprint(
  checkId: CrossBrowserCheckId,
  classification: FindingClassification,
  signature: string,
  affectedEngines: readonly BrowserEngineId[],
): string {
  const key = [
    'xb',
    checkId,
    classification,
    signature,
    [...affectedEngines].sort().join(','),
  ].join('||');
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function isPolicyOrLifecycleOutcome(outcome: RequestOutcomeKind | undefined): boolean {
  return (
    outcome === 'blocked_method_policy' ||
    outcome === 'blocked_security_policy' ||
    outcome === 'blocked_budget' ||
    outcome === 'aborted_cancelled' ||
    outcome === 'aborted_timeout' ||
    outcome === 'aborted_teardown' ||
    outcome === 'blocked_environment'
  );
}

function describeOutcome(
  outcome: RequestOutcomeKind,
  httpStatus: number | null,
  code?: string | null,
): string {
  switch (outcome) {
    case 'completed':
      return `HTTP ${httpStatus ?? 200} OK`;
    case 'http_error':
      return `HTTP ${httpStatus ?? '4xx/5xx'} error`;
    case 'blocked_method_policy':
      return `Blocked by observational HTTP method policy${code ? ` (${code})` : ''}`;
    case 'blocked_security_policy':
      return `Blocked by security/scope policy${code ? ` (${code})` : ''}`;
    case 'blocked_budget':
      return `Blocked by shared resource budget${code ? ` (${code})` : ''}`;
    case 'aborted_cancelled':
      return 'Aborted due to scan cancellation';
    case 'aborted_timeout':
      return 'Aborted due to scan timeout';
    case 'aborted_teardown':
      return 'Aborted during browser teardown';
    case 'blocked_environment':
      return 'Blocked by browser privacy or environment restriction';
    case 'transport_failure':
      return 'Allowed request failed at transport layer';
    case 'not_observed':
      return 'Equivalent request not observed';
    default:
      return 'Request outcome unknown / insufficient evidence';
  }
}

/**
 * Extracts normalized, engine-independent observations from an engine's finalized findings,
 * policy events, and desktop layout geometry — keeping exact original error text and attribution.
 */
export function extractEngineObservations(
  findings: readonly Finding[],
  responsiveObs: readonly RawResponsiveObservation[],
  pageMeta: {
    httpStatus: number | null;
    navigationSucceeded: boolean;
    finalUrl: string | null;
    requestedUrl: string;
    textLength: number | null;
    visibleElementCount: number | null;
    documentWidth: number | null;
    documentHeight: number | null;
  },
): CrossBrowserEngineObservation[] {
  const out: CrossBrowserEngineObservation[] = [];

  if (
    !pageMeta.navigationSucceeded ||
    (pageMeta.httpStatus !== null && pageMeta.httpStatus >= 400)
  ) {
    const navFinding = findings.find(
      (f) => f.category === 'navigation' || f.category === 'proxy_error',
    );
    const isPolicyOrProxy =
      navFinding?.category === 'proxy_error' ||
      navFinding?.category === 'policy_blocked' ||
      navFinding?.category === 'resource_limit' ||
      navFinding?.classification === 'scan_limitation';
    const rawCode =
      typeof navFinding?.evidence.reasonCode === 'string' ? navFinding.evidence.reasonCode : null;
    out.push({
      checkId: 'navigation_failure',
      signature: `nav:${pageMeta.httpStatus ?? navFinding?.category ?? 'failed'}`,
      title: navFinding?.title ?? `Navigation failed (HTTP ${pageMeta.httpStatus ?? 'none'})`,
      detail:
        navFinding?.description ?? `Document returned HTTP ${pageMeta.httpStatus ?? 'unknown'}.`,
      affectedUrl: pageMeta.finalUrl ?? pageMeta.requestedUrl,
      sourceResource: pageMeta.requestedUrl,
      isPolicyOrBudgetInduced: isPolicyOrProxy,
      isConfirmedFailure: !isPolicyOrProxy,
      rawSnippet: sanitizeEvidenceText(navFinding?.title ?? '').slice(0, 300),
      method: 'GET',
      resourceType: 'document',
      httpStatus: pageMeta.httpStatus,
      requestOutcome: isPolicyOrProxy
        ? 'blocked_security_policy'
        : pageMeta.httpStatus !== null && pageMeta.httpStatus >= 400
          ? 'http_error'
          : 'transport_failure',
      policyReasonCode: rawCode,
      originalError: navFinding?.description ?? null,
      frameContext: 'main',
    });
  }

  for (const f of findings) {
    if (f.category === 'uncaught_exception') {
      const sig = normalizeXbErrorSignature(f.description || f.title);
      out.push({
        checkId: 'js_exception',
        signature: `js:${sig}`,
        title: f.title,
        detail: f.description,
        affectedUrl: f.affectedUrl,
        sourceResource: f.sourceResource,
        isPolicyOrBudgetInduced:
          f.classification === 'scan_limitation' || f.classification === 'potential_issue',
        isConfirmedFailure: f.classification === 'detected_issue',
        rawSnippet: sanitizeEvidenceText(f.description).slice(0, 300),
        method: null,
        resourceType: 'script',
        httpStatus: null,
        requestOutcome: 'unknown',
        policyReasonCode: null,
        originalError: f.description,
        frameContext: f.frameContext ?? 'main',
        classificationHint:
          f.classification === 'legacy_unclassified' ? 'potential_issue' : f.classification,
      });
    } else if (f.category === 'policy_blocked') {
      const reasonCode =
        typeof f.evidence.reasonCode === 'string' ? f.evidence.reasonCode : 'POLICY_BLOCKED';
      const method = typeof f.evidence.method === 'string' ? f.evidence.method : null;
      const resourceType =
        typeof f.evidence.resourceType === 'string' ? f.evidence.resourceType : null;
      const outcome: RequestOutcomeKind =
        reasonCode === 'METHOD_DISALLOWED'
          ? 'blocked_method_policy'
          : reasonCode === 'REQUEST_LIMIT_EXCEEDED' || reasonCode === 'TRANSFER_LIMIT_EXCEEDED'
            ? 'blocked_budget'
            : 'blocked_security_policy';
      const pathSig = normalizeXbErrorSignature(f.affectedUrl);
      out.push({
        checkId: 'resource_failure',
        signature: `policy:${reasonCode}:${method ?? 'any'}:${pathSig}`,
        title: `Request blocked by inspection policy (${reasonCode})`,
        detail: f.description,
        affectedUrl: f.affectedUrl,
        sourceResource: f.sourceResource ?? f.affectedUrl,
        isPolicyOrBudgetInduced: true,
        isConfirmedFailure: false,
        rawSnippet: sanitizeEvidenceText(`${f.title}: ${f.affectedUrl}`).slice(0, 300),
        method,
        resourceType,
        httpStatus: null,
        requestOutcome: outcome,
        policyReasonCode: reasonCode,
        originalError: null,
        frameContext: f.frameContext ?? 'unknown',
        classificationHint: 'scan_limitation',
      });
    } else if (f.category === 'http_error' || f.category === 'network_failure') {
      const status = typeof f.evidence.httpStatus === 'number' ? f.evidence.httpStatus : null;
      const method = typeof f.evidence.method === 'string' ? f.evidence.method : null;
      const resourceType =
        typeof f.evidence.resourceType === 'string' ? f.evidence.resourceType : null;
      const policyReasonCode =
        typeof f.evidence.policyReasonCode === 'string' ? f.evidence.policyReasonCode : null;
      const originalError =
        typeof f.evidence.originalError === 'string'
          ? f.evidence.originalError
          : typeof f.evidence.errorText === 'string'
            ? f.evidence.errorText
            : null;
      const rawOutcome = f.evidence.requestOutcome as RequestOutcomeKind | undefined;
      const requestOutcome: RequestOutcomeKind =
        rawOutcome ??
        (f.category === 'http_error'
          ? 'http_error'
          : f.classification === 'scan_limitation'
            ? 'blocked_security_policy'
            : 'transport_failure');
      const isPolicy =
        isPolicyOrLifecycleOutcome(requestOutcome) ||
        f.classification === 'scan_limitation' ||
        f.classification === 'informational';
      const ambiguousTransport =
        f.evidence.ambiguousTransport === true ||
        (f.category === 'network_failure' && !isPolicy && status === null);
      const pathSig = normalizeXbErrorSignature(f.affectedUrl);

      out.push({
        checkId: 'resource_failure',
        signature: isPolicy
          ? `policy:${policyReasonCode ?? requestOutcome}:${method ?? 'any'}:${pathSig}`
          : `res:${status ?? 'net'}:${pathSig}`,
        title: isPolicy ? `Request blocked by inspection policy (${requestOutcome})` : f.title,
        detail: f.description,
        affectedUrl: f.affectedUrl,
        sourceResource: f.sourceResource ?? f.affectedUrl,
        isPolicyOrBudgetInduced: isPolicy,
        isConfirmedFailure:
          f.category === 'http_error' && f.classification === 'detected_issue' && !isPolicy,
        rawSnippet: sanitizeEvidenceText(`${f.title}: ${f.affectedUrl}`).slice(0, 300),
        method,
        resourceType,
        httpStatus: status,
        requestOutcome,
        policyReasonCode,
        originalError,
        frameContext: f.frameContext ?? 'unknown',
        classificationHint: isPolicy
          ? 'scan_limitation'
          : f.category === 'http_error' && f.classification === 'detected_issue'
            ? 'detected_issue'
            : ambiguousTransport
              ? 'potential_issue'
              : 'detected_issue',
      });
    }
  }

  for (const r of responsiveObs) {
    if (r.checkId === 'viewport_meta') continue;
    if (r.classification === 'detected_issue' || r.classification === 'potential_issue') {
      out.push({
        checkId: 'layout_issue',
        signature: `layout:${r.checkId}:${normalizeXbErrorSignature(r.selector)}`,
        title: r.title,
        detail: r.observation,
        affectedUrl: pageMeta.finalUrl ?? pageMeta.requestedUrl,
        sourceResource: r.selector,
        isPolicyOrBudgetInduced: false,
        isConfirmedFailure: r.classification === 'detected_issue',
        rawSnippet: sanitizeEvidenceText(r.observation).slice(0, 300),
        frameContext: 'main',
      });
    }
  }

  return out;
}

function findMatchingRequestRecord(
  cell: CrossBrowserPageEngineCell,
  targetUrl: string,
  method?: string | null,
): CrossBrowserRequestRecord | null {
  const records = cell.requestRecords ?? [];
  if (records.length === 0) return null;
  const targetKey = normalizeUrlPathKey(targetUrl);
  const upperMethod = method?.toUpperCase();

  // Exact URL + method match first.
  const exact = records.find(
    (r) => r.url === targetUrl && (!upperMethod || r.method.toUpperCase() === upperMethod),
  );
  if (exact) return exact;

  // Normalized origin+path + method match (handles cache-bust/query variants without dropping origin).
  const byPath = records.find(
    (r) =>
      normalizeUrlPathKey(r.url) === targetKey &&
      (!upperMethod || r.method.toUpperCase() === upperMethod),
  );
  if (byPath) return byPath;

  return null;
}

/**
 * Deterministically compares completed cells for one page across the selected browser engines
 * using attributed request outcomes (never treating missing observations as HTTP 200 or
 * mislabeling scanner-policy blocks with different engine error strings as website defects).
 */
export function compareCrossBrowserPageCells(
  pageUrl: string,
  cells: readonly CrossBrowserPageEngineCell[],
): CrossBrowserComparisonFinding[] {
  const results: CrossBrowserComparisonFinding[] = [];
  const completedCells = cells.filter(
    (c) => c.executionStatus === 'completed' || c.executionStatus === 'partial',
  );
  const completedEngines = completedCells.map((c) => c.engine);
  const untestedEngines = cells
    .filter((c) => c.executionStatus !== 'completed' && c.executionStatus !== 'partial')
    .map((c) => c.engine);

  if (completedCells.length === 0) return results;

  // Partition observations into real/uncertain findings vs scanner/policy limitations.
  const sigMap = new Map<
    string,
    {
      checkId: CrossBrowserCheckId;
      isPolicyGroup: boolean;
      cells: CrossBrowserPageEngineCell[];
      obsByEngine: Map<BrowserEngineId, CrossBrowserEngineObservation>;
    }
  >();

  for (const cell of completedCells) {
    for (const obs of cell.observations) {
      const isPolicy =
        obs.isPolicyOrBudgetInduced || isPolicyOrLifecycleOutcome(obs.requestOutcome);
      const groupKey = isPolicy ? `pol:${obs.signature}` : `obs:${obs.signature}`;
      let entry = sigMap.get(groupKey);
      if (!entry) {
        entry = {
          checkId: obs.checkId,
          isPolicyGroup: isPolicy,
          cells: [],
          obsByEngine: new Map(),
        };
        sigMap.set(groupKey, entry);
      }
      if (!entry.obsByEngine.has(cell.engine)) {
        entry.obsByEngine.set(cell.engine, obs);
        entry.cells.push(cell);
      }
    }
  }

  for (const [, entry] of sigMap.entries()) {
    const affectedEngines = Array.from(entry.obsByEngine.keys()).sort();
    const otherCompleted = completedEngines.filter((e) => !entry.obsByEngine.has(e));
    const sampleObs = entry.obsByEngine.get(affectedEngines[0]!)!;
    const allObs = Array.from(entry.obsByEngine.values());

    // Build exact per-engine comparison outcomes using recorded request lifecycles (never assuming absent = 200!).
    const comparisonOutcomes: ComparisonEngineOutcome[] = cells.map((cell) => {
      const directObs = entry.obsByEngine.get(cell.engine);
      if (directObs) {
        return {
          engine: cell.engine,
          outcome:
            directObs.requestOutcome ??
            (entry.isPolicyGroup
              ? 'blocked_method_policy'
              : directObs.httpStatus
                ? 'http_error'
                : 'unknown'),
          httpStatus: directObs.httpStatus ?? null,
          method: directObs.method ?? null,
          resourceType: directObs.resourceType ?? null,
          originalError: directObs.originalError ?? null,
          policyReasonCode: directObs.policyReasonCode ?? null,
        };
      }
      if (cell.executionStatus !== 'completed' && cell.executionStatus !== 'partial') {
        return {
          engine: cell.engine,
          outcome: 'unknown',
          httpStatus: null,
          method: null,
          resourceType: null,
          originalError: cell.errorMessage ?? 'Engine did not complete inspection.',
          policyReasonCode: null,
        };
      }
      if (entry.checkId === 'resource_failure' || entry.isPolicyGroup) {
        const matchedRec = findMatchingRequestRecord(cell, sampleObs.affectedUrl, sampleObs.method);
        if (matchedRec) {
          return {
            engine: cell.engine,
            outcome: matchedRec.outcome,
            httpStatus: matchedRec.httpStatus,
            method: matchedRec.method,
            resourceType: matchedRec.resourceType,
            originalError: matchedRec.originalError,
            policyReasonCode: matchedRec.policyReasonCode,
          };
        }
        return {
          engine: cell.engine,
          outcome: (cell.requestRecords?.length ?? 0) > 0 ? 'not_observed' : 'unknown',
          httpStatus: null,
          method: null,
          resourceType: null,
          originalError: null,
          policyReasonCode: null,
        };
      }
      return {
        engine: cell.engine,
        outcome: 'completed',
        httpStatus: cell.httpStatus,
        method: null,
        resourceType: null,
        originalError: null,
        policyReasonCode: null,
      };
    });

    // 1. Scanner/policy/budget/teardown limitation group — NEVER a confirmed website defect!
    if (entry.isPolicyGroup) {
      const outcomeKind = sampleObs.requestOutcome ?? 'blocked_method_policy';
      const outcomeDesc = describeOutcome(outcomeKind, null, sampleObs.policyReasonCode);
      const isMethod = outcomeKind === 'blocked_method_policy';
      results.push({
        checkId: entry.checkId,
        classification: 'scan_limitation',
        severity: 'info',
        confidence: 'directly_observed',
        title: isMethod
          ? `Blocked by observational HTTP method policy (${affectedEngines.join(', ')})`
          : `Inspection policy limitation (${affectedEngines.join(', ')})`,
        description: `${outcomeDesc} for ${sampleObs.affectedUrl}. Engine-specific error strings are normalized as one scanner-side limitation.`,
        whyItMayMatter:
          'SiteLens QA intentionally blocks non-observational HTTP methods (e.g., POST) and unsafe destinations. Different browser engines emit different error strings for the same block.',
        suggestedInvestigation:
          'No website fix is implied by this scanner restriction. Confirm normal behavior manually in a regular browser session if this endpoint affects critical functionality.',
        manualVerificationNeeded: false,
        signature: sampleObs.signature,
        affectedEngines,
        comparisonEnginesCompleted: completedEngines,
        comparisonEnginesUntested: untestedEngines,
        pageUrl,
        correlatedHint: null,
        scopeKind: 'policy_or_scanner_limitation',
        classificationReason: `${outcomeDesc}. Attributed via exact browser-guard request tracking rather than browser error message strings.`,
        comparisonOutcomes,
        isDuplicateOfCore: false,
        occurrences: entry.cells.map((c) => {
          const obs = entry.obsByEngine.get(c.engine)!;
          return {
            engine: c.engine,
            engineVersion: c.engineVersion,
            detail: `${describeOutcome(obs.requestOutcome ?? outcomeKind, null, obs.policyReasonCode)}${obs.originalError ? ` (browser reported: "${obs.originalError}")` : ''}.`,
            affectedUrl: obs.affectedUrl,
            sourceResource: obs.sourceResource,
            rawSnippet: obs.rawSnippet,
            screenshotArtifactId: c.screenshotArtifactId,
            screenshotUrl: c.screenshotUrl,
          };
        }),
        limitations: [],
      });
      continue;
    }

    const allCompletedAffected =
      completedEngines.length >= 2 && affectedEngines.length >= completedEngines.length;
    const isPartialSubset =
      affectedEngines.length < completedEngines.length && otherCompleted.length > 0;
    const otherCompletedLoaded = comparisonOutcomes.some(
      (o) => otherCompleted.includes(o.engine) && o.outcome === 'completed',
    );
    const otherCompletedNotObserved = otherCompleted.filter((e) =>
      comparisonOutcomes.some((o) => o.engine === e && o.outcome === 'not_observed'),
    );
    const otherCompletedUnknown = otherCompleted.filter((e) =>
      comparisonOutcomes.some((o) => o.engine === e && o.outcome === 'unknown'),
    );

    const hasConfirmedHttpError = allObs.some((o) => o.requestOutcome === 'http_error');
    const isAmbiguousTransport = entry.checkId === 'resource_failure' && !hasConfirmedHttpError;
    const isConfirmed = allObs.some((o) => o.isConfirmedFailure);

    let classification: FindingClassification;
    let severity: FindingSeverity;
    let confidence: CrossBrowserComparisonFinding['confidence'];
    let scopeKind: CrossBrowserFindingScope;
    let title: string;
    let description: string;
    let classificationReason: string;
    let manualVerificationNeeded: boolean;
    let isDuplicateOfCore: boolean;

    if (entry.checkId === 'navigation_failure') {
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isPartialSubset ? 'high' : 'medium';
      confidence =
        isPartialSubset && otherCompletedLoaded ? 'supported_by_correlation' : 'directly_observed';
      scopeKind = allCompletedAffected
        ? 'shared_across_engines'
        : isPartialSubset
          ? 'browser_specific'
          : 'single_engine_unconfirmed';
      isDuplicateOfCore = allCompletedAffected && affectedEngines.includes('chromium');
      title =
        scopeKind === 'shared_across_engines'
          ? `Shared navigation failure across ${affectedEngines.join(', ')}`
          : scopeKind === 'browser_specific'
            ? `Browser-specific navigation failure (${affectedEngines.join(', ')})`
            : `Navigation failure observed in ${affectedEngines.join(', ')}`;
      description =
        scopeKind === 'browser_specific'
          ? `${sampleObs.detail} Comparable engine(s) succeeded: ${otherCompleted.join(', ')}.`
          : sampleObs.detail;
      classificationReason =
        scopeKind === 'shared_across_engines'
          ? 'Observed identically across all completed engines (shared defect, not browser-specific).'
          : 'Main-document navigation failed on a subset of completed engines.';
      manualVerificationNeeded = !isConfirmed;
    } else if (entry.checkId === 'js_exception') {
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isPartialSubset ? 'medium' : 'low';
      confidence = isPartialSubset ? 'supported_by_correlation' : 'directly_observed';
      scopeKind = allCompletedAffected
        ? 'shared_across_engines'
        : isPartialSubset
          ? 'browser_specific'
          : 'single_engine_unconfirmed';
      isDuplicateOfCore = allCompletedAffected && affectedEngines.includes('chromium');
      title =
        scopeKind === 'shared_across_engines'
          ? `Shared JavaScript exception across ${affectedEngines.join(', ')}`
          : scopeKind === 'browser_specific'
            ? `Browser-specific JavaScript exception (${affectedEngines.join(', ')})`
            : `JavaScript exception observed in ${affectedEngines.join(', ')}`;
      description =
        scopeKind === 'browser_specific'
          ? `Observed in ${affectedEngines.join(', ')} while ${otherCompleted.join(', ')} completed without this exception: ${sampleObs.detail}`
          : sampleObs.detail;
      classificationReason =
        scopeKind === 'shared_across_engines'
          ? 'Same runtime exception reproduced across all completed engines.'
          : scopeKind === 'browser_specific'
            ? 'Uncaught runtime exception occurred in a subset of completed engines while other engine(s) completed cleanly.'
            : 'Only one engine completed inspection; browser-specificity cannot be concluded.';
      manualVerificationNeeded = !isConfirmed;
    } else if (entry.checkId === 'resource_failure') {
      if (isAmbiguousTransport) {
        // Generic allowed transport error (e.g. net::ERR_FAILED, NS_ERROR_FAILURE) without policy attribution.
        classification = 'potential_issue';
        severity = 'low';
        confidence = 'requires_manual_verification';
        manualVerificationNeeded = true;
        scopeKind = allCompletedAffected ? 'shared_across_engines' : 'single_engine_unconfirmed';
        isDuplicateOfCore = allCompletedAffected && affectedEngines.includes('chromium');
        title = allCompletedAffected
          ? `Shared transport failure requiring verification (${affectedEngines.join(', ')})`
          : `Unconfirmed resource transport failure (${affectedEngines.join(', ')})`;
        description = `${sampleObs.detail}${
          otherCompletedNotObserved.length > 0
            ? ` Equivalent request was not observed in ${otherCompletedNotObserved.join(', ')}.`
            : otherCompletedLoaded
              ? ` Equivalent request completed in ${comparisonOutcomes
                  .filter((o) => otherCompleted.includes(o.engine) && o.outcome === 'completed')
                  .map((o) => o.engine)
                  .join(', ')}.`
              : otherCompletedUnknown.length > 0
                ? ` Outcome in ${otherCompletedUnknown.join(', ')} could not be established.`
                : ''
        }`;
        classificationReason =
          'Allowed request failed at the transport layer with an ambiguous error message and no policy block; classified conservatively as Needs Verification rather than a confirmed compatibility defect.';
      } else {
        // Confirmed server-returned HTTP error (e.g., HTTP 404 / 410 / 500)!
        classification = 'detected_issue';
        severity = isPartialSubset ? 'medium' : 'low';
        scopeKind = allCompletedAffected
          ? 'shared_across_engines'
          : isPartialSubset
            ? 'browser_specific'
            : 'single_engine_unconfirmed';
        isDuplicateOfCore = allCompletedAffected && affectedEngines.includes('chromium');
        confidence = otherCompletedLoaded ? 'supported_by_correlation' : 'directly_observed';
        const statusLabel = sampleObs.httpStatus ? `HTTP ${sampleObs.httpStatus}` : 'HTTP error';
        title =
          scopeKind === 'shared_across_engines'
            ? `Shared ${statusLabel} resource failure across ${affectedEngines.join(', ')}`
            : scopeKind === 'browser_specific'
              ? otherCompletedLoaded
                ? `Browser-specific ${statusLabel} resource failure (${affectedEngines.join(', ')})`
                : `${statusLabel} resource failure observed in ${affectedEngines.join(', ')}`
              : `${statusLabel} resource failure observed in ${affectedEngines.join(', ')}`;
        description = otherCompletedLoaded
          ? `${sampleObs.detail} Equivalent request succeeded in ${comparisonOutcomes
              .filter((o) => otherCompleted.includes(o.engine) && o.outcome === 'completed')
              .map((o) => `${o.engine} (HTTP ${o.httpStatus ?? 200})`)
              .join(', ')}.`
          : otherCompletedNotObserved.length > 0
            ? `${sampleObs.detail} Equivalent request was not observed in ${otherCompletedNotObserved.join(', ')} (not assumed successful).`
            : sampleObs.detail;
        classificationReason =
          scopeKind === 'shared_across_engines'
            ? `Server returned ${statusLabel} across all completed engines (shared website defect, not browser-specific).`
            : otherCompletedLoaded
              ? `Strong comparative evidence: server returned ${statusLabel} in ${affectedEngines.join(', ')} while returning HTTP 2xx/3xx in comparison engine(s).`
              : `Directly observed ${statusLabel} in ${affectedEngines.join(', ')}; comparison engine(s) did not request or confirm this resource.`;
        manualVerificationNeeded = false;
      }
    } else {
      // Desktop layout observations
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isConfirmed ? 'medium' : 'low';
      scopeKind = allCompletedAffected
        ? 'shared_across_engines'
        : isPartialSubset
          ? 'browser_specific'
          : 'single_engine_unconfirmed';
      isDuplicateOfCore = allCompletedAffected && affectedEngines.includes('chromium');
      confidence = isPartialSubset ? 'requires_manual_verification' : 'directly_observed';
      title =
        scopeKind === 'shared_across_engines'
          ? `Shared desktop layout observation across ${affectedEngines.join(', ')}`
          : scopeKind === 'browser_specific'
            ? `Browser-specific desktop layout observation (${affectedEngines.join(', ')})`
            : `Desktop layout observation in ${affectedEngines.join(', ')}`;
      description =
        scopeKind === 'browser_specific'
          ? `${sampleObs.detail} Not observed in ${otherCompleted.join(', ')}.`
          : sampleObs.detail;
      classificationReason =
        scopeKind === 'shared_across_engines'
          ? 'Identical layout measurement observed across all completed engines (not a browser-specific discrepancy).'
          : 'Observed in a subset of completed desktop engines; verify visually in side-by-side screenshots.';
      manualVerificationNeeded = !isConfirmed || entry.checkId === 'layout_issue';
    }

    const correlatedHint = isDuplicateOfCore
      ? 'Shared across all completed engines including Chromium — inspect Core Diagnostics / Responsive findings to avoid double-counting.'
      : affectedEngines.includes('chromium') && entry.checkId !== 'document_difference'
        ? 'Also observed in Chromium baseline — inspect Core/Responsive findings.'
        : null;

    results.push({
      checkId: entry.checkId,
      classification,
      severity,
      confidence,
      title,
      description,
      whyItMayMatter:
        scopeKind === 'shared_across_engines'
          ? 'Observed identically across all completed desktop engines — likely a site-wide finding rather than a browser-specific compatibility difference.'
          : scopeKind === 'browser_specific' && classification === 'detected_issue'
            ? 'Engine-specific errors can prevent visitors on that browser family from seeing or using the page correctly.'
            : 'Uncertain or single-engine observation — verify in normal browser sessions before prioritizing remediation.',
      suggestedInvestigation:
        entry.checkId === 'js_exception'
          ? 'Reproduce in the affected browser engine DevTools console and verify feature-detection, polyfills, or UA-dependent scripts.'
          : entry.checkId === 'resource_failure'
            ? 'Inspect server response status, CORS headers, MIME/format support, and whether comparison engines actually requested the resource.'
            : entry.checkId === 'navigation_failure'
              ? 'Verify TLS/redirect behavior, headers, and engine-specific blocking rules.'
              : 'Inspect CSS layout rules (flexbox, grid, overflow, sizing) in the affected engine at 1280×720.',
      manualVerificationNeeded,
      signature: sampleObs.signature,
      affectedEngines,
      comparisonEnginesCompleted: completedEngines,
      comparisonEnginesUntested: untestedEngines,
      pageUrl,
      correlatedHint,
      scopeKind,
      classificationReason,
      comparisonOutcomes,
      isDuplicateOfCore,
      occurrences: entry.cells.map((c) => {
        const obs = entry.obsByEngine.get(c.engine)!;
        return {
          engine: c.engine,
          engineVersion: c.engineVersion,
          detail: obs.detail,
          affectedUrl: obs.affectedUrl,
          sourceResource: obs.sourceResource,
          rawSnippet: obs.rawSnippet,
          screenshotArtifactId: c.screenshotArtifactId,
          screenshotUrl: c.screenshotUrl,
        };
      }),
      limitations:
        untestedEngines.length > 0
          ? [`Incomplete comparison: untested engine(s): ${untestedEngines.join(', ')}.`]
          : [],
    });
  }

  // Blank / incomplete rendering discrepancy (only when >= 2 engines completed and one has substantive text).
  if (completedCells.length >= 2) {
    const rich = completedCells.filter((c) => (c.textLength ?? 0) >= 80 && c.httpStatus === 200);
    const empty = completedCells.filter(
      (c) => c.httpStatus === 200 && (c.textLength ?? 0) < 20 && (c.visibleElementCount ?? 0) < 5,
    );
    if (rich.length > 0 && empty.length > 0) {
      const affected = empty.map((c) => c.engine).sort();
      results.push({
        checkId: 'blank_or_incomplete',
        classification: 'potential_issue',
        severity: 'medium',
        confidence: 'requires_manual_verification',
        title: `Substantively sparse render in ${affected.join(', ')}`,
        description: `${affected.join(', ')} rendered minimal text/content compared to ${rich.map((c) => c.engine).join(', ')} at 1280×720.`,
        whyItMayMatter:
          'A blank or stalled render in one browser engine may indicate a JS error, CSS visibility bug, or browser-specific block.',
        suggestedInvestigation:
          'Compare screenshots side-by-side and inspect console/network evidence for the sparse engine.',
        manualVerificationNeeded: true,
        signature: `blank:${pageUrl}`,
        affectedEngines: affected,
        comparisonEnginesCompleted: completedEngines,
        comparisonEnginesUntested: untestedEngines,
        pageUrl,
        correlatedHint: null,
        scopeKind: 'single_engine_unconfirmed',
        classificationReason:
          'Sparse rendering does not automatically prove a defect without manual visual confirmation.',
        comparisonOutcomes: completedCells.map((c) => ({
          engine: c.engine,
          outcome: 'completed' as const,
          httpStatus: c.httpStatus,
          method: 'GET',
          resourceType: 'document',
          originalError: null,
          policyReasonCode: null,
        })),
        isDuplicateOfCore: false,
        occurrences: empty.map((c) => ({
          engine: c.engine,
          engineVersion: c.engineVersion,
          detail: `textLength=${c.textLength ?? 0}, visibleElements=${c.visibleElementCount ?? 0}`,
          affectedUrl: c.finalUrl ?? c.requestedUrl,
          sourceResource: null,
          rawSnippet: '',
          screenshotArtifactId: c.screenshotArtifactId,
          screenshotUrl: c.screenshotUrl,
        })),
        limitations: [
          'Sparse rendering does not automatically prove a defect (may reflect loading delays or consent/challenge screens).',
        ],
      });
    }

    // Informational document title difference (never treated as defect).
    const titles = new Set(completedCells.map((c) => (c.pageTitle ?? '').trim()).filter(Boolean));
    if (titles.size > 1) {
      results.push({
        checkId: 'document_difference',
        classification: 'informational',
        severity: 'info',
        confidence: 'directly_observed',
        title: 'Document title differs between browser engines',
        description: `Observed differing titles: ${completedCells.map((c) => `${c.engine}="${c.pageTitle ?? ''}"`).join(', ')}.`,
        whyItMayMatter:
          'Different titles are often intentional (A/B tests, dynamic state) but can occasionally indicate unexpected redirects or fallback pages.',
        suggestedInvestigation:
          'Confirm side-by-side screenshots show equivalent intended content.',
        manualVerificationNeeded: false,
        signature: `title-diff:${normalizeXbErrorSignature(pageUrl)}`,
        affectedEngines: completedEngines,
        comparisonEnginesCompleted: completedEngines,
        comparisonEnginesUntested: untestedEngines,
        pageUrl,
        correlatedHint: null,
        scopeKind: 'browser_specific',
        classificationReason: 'Informational difference in document title string only.',
        comparisonOutcomes: completedCells.map((c) => ({
          engine: c.engine,
          outcome: 'completed' as const,
          httpStatus: c.httpStatus,
          method: 'GET',
          resourceType: 'document',
          originalError: null,
          policyReasonCode: null,
        })),
        isDuplicateOfCore: false,
        occurrences: completedCells.map((c) => ({
          engine: c.engine,
          engineVersion: c.engineVersion,
          detail: `Title: "${c.pageTitle ?? ''}" (HTTP ${c.httpStatus ?? 'unknown'})`,
          affectedUrl: c.finalUrl ?? c.requestedUrl,
          sourceResource: null,
          rawSnippet: '',
          screenshotArtifactId: c.screenshotArtifactId,
          screenshotUrl: c.screenshotUrl,
        })),
        limitations: [],
      });
    }
  }

  return results;
}
