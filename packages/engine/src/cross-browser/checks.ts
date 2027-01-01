import { createHash } from 'node:crypto';
import {
  sanitizeEvidenceText,
  type BrowserEngineId,
  type CrossBrowserCheckId,
  type CrossBrowserEngineObservation,
  type CrossBrowserPageEngineCell,
  type Finding,
  type FindingClassification,
  type FindingSeverity,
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

/**
 * Extracts normalized engine observations from an engine's finalized findings and desktop geometry.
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
      });
    } else if (f.category === 'http_error' || f.category === 'network_failure') {
      const status = typeof f.evidence.httpStatus === 'number' ? f.evidence.httpStatus : null;
      const isPolicy =
        f.classification === 'scan_limitation' || f.classification === 'informational';
      const pathSig = normalizeXbErrorSignature(f.affectedUrl);
      out.push({
        checkId: 'resource_failure',
        signature: `res:${status ?? 'net'}:${pathSig}`,
        title: f.title,
        detail: f.description,
        affectedUrl: f.affectedUrl,
        sourceResource: f.sourceResource ?? f.affectedUrl,
        isPolicyOrBudgetInduced: isPolicy,
        isConfirmedFailure: f.classification === 'detected_issue' && !isPolicy,
        rawSnippet: sanitizeEvidenceText(`${f.title}: ${f.affectedUrl}`).slice(0, 300),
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
      });
    }
  }

  return out;
}

/**
 * Deterministically compares completed cells for one page across the selected browser engines.
 * Never claims browser-specificity unless >= 2 comparable engines actually completed checks.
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

  // Group non-policy observations by normalized signature.
  const sigMap = new Map<
    string,
    {
      checkId: CrossBrowserCheckId;
      cells: CrossBrowserPageEngineCell[];
      obsByEngine: Map<BrowserEngineId, CrossBrowserEngineObservation>;
    }
  >();

  for (const cell of completedCells) {
    for (const obs of cell.observations) {
      if (obs.isPolicyOrBudgetInduced) continue;
      let entry = sigMap.get(obs.signature);
      if (!entry) {
        entry = { checkId: obs.checkId, cells: [], obsByEngine: new Map() };
        sigMap.set(obs.signature, entry);
      }
      if (!entry.obsByEngine.has(cell.engine)) {
        entry.obsByEngine.set(cell.engine, obs);
        entry.cells.push(cell);
      }
    }
  }

  for (const [sig, entry] of sigMap.entries()) {
    const affectedEngines = Array.from(entry.obsByEngine.keys()).sort();
    const otherCompleted = completedEngines.filter((e) => !entry.obsByEngine.has(e));
    const isConfirmed = Array.from(entry.obsByEngine.values()).some((o) => o.isConfirmedFailure);
    const isEngineSpecific =
      affectedEngines.length < completedEngines.length && otherCompleted.length > 0;
    const sampleObs = entry.obsByEngine.get(affectedEngines[0]!)!;

    let classification: FindingClassification;
    let severity: FindingSeverity;
    let confidence: CrossBrowserComparisonFinding['confidence'];
    let title: string;
    let description: string;

    if (entry.checkId === 'navigation_failure') {
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isEngineSpecific ? 'high' : 'medium';
      confidence = isEngineSpecific ? 'supported_by_correlation' : 'directly_observed';
      title = isEngineSpecific
        ? `Browser-specific navigation failure (${affectedEngines.join(', ')})`
        : `Navigation failure across inspected engines (${affectedEngines.join(', ')})`;
      description = isEngineSpecific
        ? `${sampleObs.detail} Comparable engine(s) succeeded: ${otherCompleted.join(', ')}.`
        : sampleObs.detail;
    } else if (entry.checkId === 'js_exception') {
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isEngineSpecific ? 'medium' : 'low';
      confidence = isEngineSpecific ? 'supported_by_correlation' : 'directly_observed';
      title = isEngineSpecific
        ? `Browser-specific JavaScript exception (${affectedEngines.join(', ')})`
        : `JavaScript exception observed in ${affectedEngines.join(', ')}`;
      description = isEngineSpecific
        ? `Observed in ${affectedEngines.join(', ')} while ${otherCompleted.join(', ')} completed without this exception: ${sampleObs.detail}`
        : sampleObs.detail;
    } else if (entry.checkId === 'resource_failure') {
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isEngineSpecific ? 'medium' : 'low';
      confidence = isEngineSpecific ? 'supported_by_correlation' : 'directly_observed';
      title = isEngineSpecific
        ? `Browser-specific resource failure (${affectedEngines.join(', ')})`
        : `Resource failure observed in ${affectedEngines.join(', ')}`;
      description = isEngineSpecific
        ? `${sampleObs.detail} Other completed engine(s) did not report this failure: ${otherCompleted.join(', ')}.`
        : sampleObs.detail;
    } else {
      classification = isConfirmed ? 'detected_issue' : 'potential_issue';
      severity = isConfirmed ? 'medium' : 'low';
      confidence = isEngineSpecific ? 'requires_manual_verification' : 'directly_observed';
      title = isEngineSpecific
        ? `Browser-specific desktop layout observation (${affectedEngines.join(', ')})`
        : `Desktop layout observation across ${affectedEngines.join(', ')}`;
      description = isEngineSpecific
        ? `${sampleObs.detail} Not observed in ${otherCompleted.join(', ')}.`
        : sampleObs.detail;
    }

    const correlatedHint =
      affectedEngines.includes('chromium') && entry.checkId !== 'document_difference'
        ? 'Also observed in Chromium baseline — inspect Core/Responsive findings to avoid double-counting.'
        : null;

    results.push({
      checkId: entry.checkId,
      classification,
      severity,
      confidence,
      title,
      description,
      whyItMayMatter: isEngineSpecific
        ? 'Engine-specific errors can prevent visitors on that browser family from seeing or using the page correctly.'
        : 'Observed across all completed desktop engines; check Core Diagnostics or Responsive views for primary remediation.',
      suggestedInvestigation:
        entry.checkId === 'js_exception'
          ? 'Reproduce in the affected browser engine DevTools console and verify feature-detection, polyfills, or UA-dependent scripts.'
          : entry.checkId === 'resource_failure'
            ? 'Check server headers, MIME/format support, and conditional resource loading for the affected engine.'
            : entry.checkId === 'navigation_failure'
              ? 'Verify TLS/redirect behavior, headers, and engine-specific blocking rules.'
              : 'Inspect CSS layout rules (flexbox, grid, overflow, sizing) in the affected engine at 1280×720.',
      manualVerificationNeeded: !isConfirmed || entry.checkId === 'layout_issue',
      signature: sig,
      affectedEngines,
      comparisonEnginesCompleted: completedEngines,
      comparisonEnginesUntested: untestedEngines,
      pageUrl,
      correlatedHint,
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

    // Informational document title / HTTP status difference (never treated as defect).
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
