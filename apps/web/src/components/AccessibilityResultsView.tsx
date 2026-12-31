import { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  AccessibilityAnalysisStatus,
  AccessibilityRuleGroup,
  AccessibilityRunPayload,
  RunRecord,
} from '@sitelens/shared';
import { fetchAccessibilityReport } from '../lib/api.js';
import { confidenceMeta, formatDuration, severityClasses } from '../lib/format.js';

interface AccessibilityResultsViewProps {
  run: RunRecord;
  isRunning?: boolean;
}

type A11yTab = 'overview' | 'violations' | 'incomplete' | 'best_practice' | 'pages' | 'checklist';

function a11yStatusBadge(status: AccessibilityAnalysisStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'completed':
      return {
        label: 'Checks Completed',
        className: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
      };
    case 'partial':
      return {
        label: 'Partially Completed',
        className: 'bg-amber-50 text-amber-800 ring-amber-200',
      };
    case 'skipped':
      return { label: 'Skipped', className: 'bg-slate-100 text-slate-700 ring-slate-200' };
    case 'cancelled':
      return { label: 'Cancelled', className: 'bg-slate-100 text-slate-700 ring-slate-300' };
    case 'failed':
      return { label: 'Unavailable / Failed', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    default:
      return { label: 'Not Run', className: 'bg-slate-100 text-slate-600 ring-slate-200' };
  }
}

function impactBadgeLabel(group: AccessibilityRuleGroup): string {
  if (group.impactUnrated || group.axeImpact === null) {
    return 'Unrated';
  }
  return group.axeImpact.charAt(0).toUpperCase() + group.axeImpact.slice(1);
}

export function AccessibilityResultsView({
  run,
  isRunning = false,
}: AccessibilityResultsViewProps) {
  const [activeTab, setActiveTab] = useState<A11yTab>('overview');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [ruleFilter, setRuleFilter] = useState<string>('all');
  const [wcagLevelFilter, setWcagLevelFilter] = useState<string>('all');
  const [pageFilter, setPageFilter] = useState<string>('all');
  const [verificationFilter, setVerificationFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [showPassedRules, setShowPassedRules] = useState(false);
  const [showInapplicableRules, setShowInapplicableRules] = useState(false);
  const [checkedManualItems, setCheckedManualItems] = useState<Set<string>>(() => new Set());

  const runIsTerminal =
    !isRunning &&
    (run.executionStatus === 'completed' ||
      run.executionStatus === 'cancelled' ||
      run.executionStatus === 'interrupted' ||
      run.executionStatus === 'engine_error');

  const summary = run.accessibilitySummary ?? null;
  const hasA11y = summary !== null && summary.status !== 'not_run';

  const [reportState, setReportState] = useState<{
    runId: string;
    payload: AccessibilityRunPayload | null;
    error: string | null;
    loaded: boolean;
  }>({ runId: run.id, payload: null, error: null, loaded: false });

  useEffect(() => {
    if (!hasA11y || !runIsTerminal) {
      return;
    }
    let cancelled = false;
    fetchAccessibilityReport(run.id)
      .then((payload) => {
        if (!cancelled) {
          setReportState({ runId: run.id, payload, error: null, loaded: true });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setReportState({
            runId: run.id,
            payload: null,
            error:
              error instanceof Error ? error.message : 'Unable to load accessibility findings.',
            loaded: true,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, hasA11y, runIsTerminal]);

  const payload = reportState.runId === run.id ? reportState.payload : null;
  const loadError = reportState.runId === run.id ? reportState.error : null;
  const loading = hasA11y && runIsTerminal && (reportState.runId !== run.id || !reportState.loaded);

  const effectiveSummary = payload?.summary ?? summary;
  const allGroups = useMemo(() => payload?.groups ?? [], [payload]);
  const ruleIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of allGroups) set.add(g.ruleId);
    return [...set].sort();
  }, [allGroups]);
  const pageUrls = useMemo(() => {
    const set = new Set<string>();
    for (const p of payload?.pages ?? []) set.add(p.pageUrl);
    for (const g of allGroups) {
      for (const u of g.affectedPages) set.add(u);
    }
    return [...set].sort();
  }, [payload, allGroups]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allGroups.filter((g) => {
      if (severityFilter === 'unrated' && !g.impactUnrated) return false;
      if (
        severityFilter !== 'all' &&
        severityFilter !== 'unrated' &&
        g.mappedSeverity !== severityFilter
      ) {
        return false;
      }
      if (ruleFilter !== 'all' && g.ruleId !== ruleFilter) return false;
      if (wcagLevelFilter !== 'all' && g.wcagLevel !== wcagLevelFilter) return false;
      if (pageFilter !== 'all' && !g.affectedPages.includes(pageFilter)) return false;
      if (verificationFilter === 'manual' && !g.manualVerificationNeeded) return false;
      if (verificationFilter === 'confirmed' && g.manualVerificationNeeded) return false;
      if (
        q &&
        !g.ruleId.toLowerCase().includes(q) &&
        !g.title.toLowerCase().includes(q) &&
        !g.description.toLowerCase().includes(q) &&
        !g.remediation.toLowerCase().includes(q) &&
        !g.wcagCriteria.some((c) => c.toLowerCase().includes(q)) &&
        !g.elements.some(
          (el) => el.selector.toLowerCase().includes(q) || el.htmlExcerpt.toLowerCase().includes(q),
        )
      ) {
        return false;
      }
      return true;
    });
  }, [
    allGroups,
    severityFilter,
    ruleFilter,
    wcagLevelFilter,
    pageFilter,
    verificationFilter,
    searchQuery,
  ]);

  const violationGroups = useMemo(
    () => filteredGroups.filter((g) => g.bucket === 'violation'),
    [filteredGroups],
  );
  const incompleteGroups = useMemo(
    () => filteredGroups.filter((g) => g.bucket === 'incomplete'),
    [filteredGroups],
  );
  const bestPracticeGroups = useMemo(
    () => filteredGroups.filter((g) => g.bucket === 'best_practice'),
    [filteredGroups],
  );

  if (!hasA11y || !effectiveSummary) {
    return (
      <section className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <Accessibility className="mx-auto mb-2.5 h-8 w-8 text-slate-400" />
        <h3 className="text-sm font-semibold text-slate-900">
          Accessibility testing not performed
        </h3>
        <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-slate-600">
          This run did not execute automated accessibility checks (accessibility analysis is opt-in
          per scan). Start a new scan with <strong>Include Accessibility Analysis</strong> enabled
          to evaluate WCAG 2.2 Level A/AA automated rules using bundled{' '}
          <code className="text-[11px]">axe-core</code>.
        </p>
      </section>
    );
  }

  const statusMeta = a11yStatusBadge(effectiveSummary.status);
  const sev = effectiveSummary.violationSeverityCounts;
  const hasBestPracticeEnabled = effectiveSummary.profile === 'wcag22aa_best_practice';
  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };
  const toggleManualItem = (id: string) => {
    setCheckedManualItems((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderGroupList = (groups: AccessibilityRuleGroup[], emptyMessage: string) => {
    if (loading) {
      return (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading accessibility rule groups...
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {loadError}
        </div>
      );
    }
    if (groups.length === 0) {
      return (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center text-xs text-slate-600">
          {emptyMessage}
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {groups.map((group) => {
          const expanded = expandedGroups.has(group.groupId);
          const conf = confidenceMeta(group.confidence);
          return (
            <article
              key={group.groupId}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
            >
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => toggleGroup(group.groupId)}
                className="flex w-full items-start gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50"
              >
                {expanded ? (
                  <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                ) : (
                  <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                        group.bucket === 'violation'
                          ? 'bg-rose-50 text-rose-800 ring-rose-200'
                          : group.bucket === 'incomplete'
                            ? 'bg-amber-50 text-amber-800 ring-amber-200'
                            : 'bg-sky-50 text-sky-800 ring-sky-200'
                      }`}
                    >
                      {group.bucket === 'violation'
                        ? 'Violation'
                        : group.bucket === 'incomplete'
                          ? 'Needs Verification'
                          : 'Best Practice'}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${severityClasses(group.mappedSeverity)}`}
                    >
                      Impact: {impactBadgeLabel(group)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${conf.className}`}
                    >
                      {conf.label}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                      {group.ruleId}
                    </span>
                    {group.wcagLevel && (
                      <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 ring-1 ring-teal-200">
                        WCAG {group.wcagLevel}
                        {group.wcagCriteria.length > 0 ? ` (${group.wcagCriteria.join(', ')})` : ''}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-500">
                      {group.occurrenceCount} element{group.occurrenceCount === 1 ? '' : 's'} ·{' '}
                      {group.affectedPageCount} page{group.affectedPageCount === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900">{group.title}</div>
                  <div className="text-xs text-slate-600">{group.description}</div>
                </div>
              </button>

              {expanded && (
                <div className="space-y-4 border-t border-slate-200 bg-slate-50/70 px-4 py-4 text-xs">
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <div className="mb-1 text-[11px] font-semibold text-slate-800">
                        Why It May Matter
                      </div>
                      <p className="leading-relaxed text-slate-700">{group.whyItMayMatter}</p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <div className="mb-1 text-[11px] font-semibold text-slate-800">
                        Remediation Guidance
                      </div>
                      <p className="leading-relaxed text-slate-700">{group.remediation}</p>
                    </div>
                  </div>

                  {group.exampleHtml && (
                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <div className="mb-1 text-[11px] font-semibold text-slate-800">
                        Generic Pattern Example (Untrusted HTML is never executed)
                      </div>
                      <pre className="overflow-x-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                        {group.exampleHtml}
                      </pre>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                    <span>
                      <strong>Tags:</strong>{' '}
                      <span className="font-mono">{group.tags.join(', ') || '—'}</span>
                    </span>
                    <span>
                      <strong>Engine:</strong> axe-core {group.moduleVersion}
                    </span>
                    {group.helpUrl && (
                      <a
                        href={group.helpUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-teal-800 hover:underline"
                      >
                        Rule Reference
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-slate-800">
                      Affected Pages ({group.affectedPages.length})
                    </div>
                    <ul className="space-y-0.5 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-700">
                      {group.affectedPages.map((url) => (
                        <li key={url} className="break-all">
                          {url}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {group.elementSubgroups.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold text-slate-800">
                        Normalized Element Subgroups ({group.elementSubgroups.length})
                      </div>
                      <div className="space-y-2">
                        {group.elementSubgroups.map((sg) => (
                          <div
                            key={`${group.groupId}-${sg.normalizedSelector}`}
                            className="rounded-lg border border-slate-200 bg-white p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="break-all font-mono text-[11px] font-semibold text-slate-900">
                                {sg.normalizedSelector}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                {sg.occurrenceCount} occurrence
                                {sg.occurrenceCount === 1 ? '' : 's'} · {sg.affectedPages.length}{' '}
                                page{sg.affectedPages.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            {sg.sampleHtmlExcerpt && (
                              <pre className="mt-1.5 overflow-x-auto rounded bg-slate-50 p-2 font-mono text-[10px] text-slate-700">
                                {sg.sampleHtmlExcerpt}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-slate-800">
                      Element Occurrences &amp; Evidence ({group.elements.length}
                      {group.elementsTruncated ? ' shown; truncated at cap' : ''})
                    </div>
                    <div className="space-y-2.5">
                      {group.elements.map((el, idx) => (
                        <div
                          key={`${group.groupId}-${el.selector}-${idx}`}
                          className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 lg:grid-cols-12"
                        >
                          <div
                            className={`space-y-1.5 ${el.elementScreenshotUrl ? 'lg:col-span-8' : 'lg:col-span-12'}`}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="break-all font-mono text-[11px] font-semibold text-slate-900">
                                {el.selector}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                {el.frameContext === 'iframe_same_origin'
                                  ? `Same-origin iframe${el.frameSelector ? ` (${el.frameSelector})` : ''}`
                                  : el.frameContext === 'main'
                                    ? 'Main document'
                                    : 'Frame'}
                              </span>
                              {el.frameTitle && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                  Title: {el.frameTitle}
                                </span>
                              )}
                              {el.shadowDom && (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-800">
                                  Shadow DOM
                                </span>
                              )}
                            </div>
                            <div className="break-all font-mono text-[10px] text-slate-600">
                              {el.pageUrl}
                              {el.frameUrl ? ` · Frame: ${el.frameUrl}` : ''}
                            </div>
                            <pre className="overflow-x-auto rounded bg-slate-50 p-2 font-mono text-[10px] text-slate-800">
                              {el.htmlExcerpt}
                            </pre>
                            {el.failureSummary && (
                              <p className="text-[11px] text-slate-700">{el.failureSummary}</p>
                            )}
                            {el.contrastData && (
                              <div className="flex flex-wrap gap-2 rounded border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 font-mono text-[10px] text-amber-950">
                                {el.contrastData.contrastRatio !== null && (
                                  <span>
                                    Measured ratio:{' '}
                                    <strong>{el.contrastData.contrastRatio}:1</strong>
                                  </span>
                                )}
                                {el.contrastData.expectedContrastRatio && (
                                  <span>
                                    Expected:{' '}
                                    <strong>{el.contrastData.expectedContrastRatio}</strong>
                                  </span>
                                )}
                                {el.contrastData.fgColor && (
                                  <span>FG: {el.contrastData.fgColor}</span>
                                )}
                                {el.contrastData.bgColor && (
                                  <span>BG: {el.contrastData.bgColor}</span>
                                )}
                                {el.contrastData.fontSize && (
                                  <span>Size: {el.contrastData.fontSize}</span>
                                )}
                              </div>
                            )}
                          </div>
                          {el.elementScreenshotUrl && (
                            <div className="flex flex-col justify-start lg:col-span-4">
                              <div className="mb-1 text-[10px] font-semibold text-slate-500 uppercase">
                                Element Crop (Read-Only)
                              </div>
                              <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100 p-1">
                                <img
                                  src={el.elementScreenshotUrl}
                                  alt={`Element evidence crop for ${group.ruleId} (${el.selector})`}
                                  className="max-h-40 w-full object-contain"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Honest Banner */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Accessibility className="h-5 w-5 text-teal-700" />
            <h2 className="text-base font-semibold text-slate-900">
              {effectiveSummary.coverageLabel}
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${statusMeta.className}`}
            >
              {statusMeta.label}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
              {effectiveSummary.engineName} {effectiveSummary.engineVersion} ·{' '}
              {effectiveSummary.profile === 'wcag22aa_best_practice'
                ? 'WCAG 2.2 A/AA + Best Practices'
                : 'WCAG 2.2 A/AA'}
            </span>
          </div>
          <span className="text-[11px] text-slate-500">
            Duration: {formatDuration(effectiveSummary.durationMs)}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-slate-600">
          Automated checks detect programmatic accessibility rules only and{' '}
          <strong>do not certify full WCAG compliance</strong> or replace manual
          assistive-technology review.{' '}
          {effectiveSummary.uniqueViolationRuleGroups === 0 &&
          effectiveSummary.pagesAnalyzed > 0 &&
          (effectiveSummary.status === 'completed' || effectiveSummary.status === 'partial')
            ? 'No automated accessibility violations detected — manual accessibility review recommended.'
            : 'Review detected findings, ambiguous items, and the manual review checklist below.'}
        </p>
      </section>

      {/* Summary Cards */}
      <section
        aria-label="Accessibility summary metrics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Pages Analyzed / Eligible</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {effectiveSummary.pagesAnalyzed}
            <span className="text-base font-normal text-slate-600">
              {' '}
              / {effectiveSummary.pagesEligible}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {effectiveSummary.pagesWithViolations} with violations · {effectiveSummary.pagesSkipped}{' '}
            skipped
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">WCAG Rule Violations</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {effectiveSummary.uniqueViolationRuleGroups}
            <span className="ml-1.5 text-sm font-normal text-slate-500">
              ({effectiveSummary.totalViolationOccurrences} occ)
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
            <span className="rounded bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-800">
              {sev.critical} Crit
            </span>
            <span className="rounded bg-orange-50 px-1.5 py-0.5 font-semibold text-orange-800">
              {sev.high} High
            </span>
            <span className="rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800">
              {sev.medium} Med
            </span>
            <span className="rounded bg-sky-50 px-1.5 py-0.5 font-semibold text-sky-800">
              {sev.low} Low
            </span>
            {sev.unrated > 0 && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                {sev.unrated} Unrated
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Needs Manual Verification</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {effectiveSummary.uniqueIncompleteRuleGroups}
            <span className="ml-1.5 text-sm font-normal text-slate-500">
              ({effectiveSummary.totalIncompleteOccurrences} occ)
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Ambiguous checks (not counted as violations)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            {hasBestPracticeEnabled ? 'Best Practices (Separate)' : 'Frames & Evidence'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {hasBestPracticeEnabled
              ? effectiveSummary.uniqueBestPracticeRuleGroups
              : effectiveSummary.elementScreenshotsCaptured}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {hasBestPracticeEnabled
              ? `${effectiveSummary.totalBestPracticeOccurrences} occ · ${effectiveSummary.elementScreenshotsCaptured} element crops`
              : `${effectiveSummary.crossOriginFramesSkipped} cross-origin · ${effectiveSummary.inaccessibleFramesSkipped} inaccessible · ${effectiveSummary.emptyFramesSkipped ?? 0} empty frames skipped`}
          </div>
        </div>
      </section>

      {effectiveSummary.limitations.length > 0 && (
        <section className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-950">
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <Info className="h-3.5 w-3.5 text-sky-700" />
            <span>Accessibility Coverage Notes &amp; Limitations</span>
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-sky-900">
            {effectiveSummary.limitations.map((msg, idx) => (
              <li key={idx}>{msg}</li>
            ))}
          </ul>
        </section>
      )}

      {/* Sub-tabs */}
      <div
        role="tablist"
        aria-label="Accessibility report sections"
        className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
            activeTab === 'overview'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'violations'}
          onClick={() => setActiveTab('violations')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
            activeTab === 'violations'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Violations ({effectiveSummary.uniqueViolationRuleGroups})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'incomplete'}
          onClick={() => setActiveTab('incomplete')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
            activeTab === 'incomplete'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Needs Verification ({effectiveSummary.uniqueIncompleteRuleGroups})
        </button>
        {hasBestPracticeEnabled && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'best_practice'}
            onClick={() => setActiveTab('best_practice')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === 'best_practice'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            Best Practices ({effectiveSummary.uniqueBestPracticeRuleGroups})
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pages'}
          onClick={() => setActiveTab('pages')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === 'pages'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Pages (
          {payload?.pages.length ?? effectiveSummary.pagesAnalyzed + effectiveSummary.pagesSkipped})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'checklist'}
          onClick={() => setActiveTab('checklist')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === 'checklist'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Manual Review Checklist ({payload?.manualChecklist.length ?? 10})
        </button>
      </div>

      {/* Filter Toolbar for finding tabs */}
      {(activeTab === 'violations' ||
        activeTab === 'incomplete' ||
        activeTab === 'best_practice') && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <input
            type="search"
            aria-label="Search accessibility rules"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search rule ID, text, WCAG criterion, selector..."
            className="min-w-[200px] flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
          />
          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="info">Info</option>
            <option value="unrated">Unrated Impact</option>
          </select>
          <select
            aria-label="Filter by rule ID"
            value={ruleFilter}
            onChange={(e) => setRuleFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Rules</option>
            {ruleIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by WCAG level"
            value={wcagLevelFilter}
            onChange={(e) => setWcagLevelFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Levels</option>
            <option value="A">WCAG A</option>
            <option value="AA">WCAG AA</option>
            <option value="AAA">WCAG AAA</option>
          </select>
          {pageUrls.length > 1 && (
            <select
              aria-label="Filter by affected page"
              value={pageFilter}
              onChange={(e) => setPageFilter(e.target.value)}
              className="max-w-[240px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Pages</option>
              {pageUrls.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Filter by verification status"
            value={verificationFilter}
            onChange={(e) => setVerificationFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Verification</option>
            <option value="confirmed">Automated Violation</option>
            <option value="manual">Manual Verification Needed</option>
          </select>
        </div>
      )}

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                <ShieldAlert className="h-4 w-4" />
                Automated Violations
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                <strong>{effectiveSummary.uniqueViolationRuleGroups}</strong> unique WCAG rule
                group(s) across <strong>{effectiveSummary.totalViolationOccurrences}</strong>{' '}
                element occurrence(s).
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('violations')}
                className="mt-3 text-xs font-semibold text-teal-800 hover:underline"
              >
                Inspect Violations →
              </button>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <AlertTriangle className="h-4 w-4" />
                Needs Verification
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                <strong>{effectiveSummary.uniqueIncompleteRuleGroups}</strong> rule group(s) where
                automated analysis could not determine pass/fail (e.g., complex backgrounds).
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('incomplete')}
                className="mt-3 text-xs font-semibold text-teal-800 hover:underline"
              >
                Review Uncertain Checks →
              </button>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4" />
                Passed vs Inapplicable Rules
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                <strong>{effectiveSummary.passRuleCount}</strong> applicable rule(s) passed ·{' '}
                <strong>{effectiveSummary.inapplicableRuleCount}</strong> inapplicable (excluded
                from pass count).
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('checklist')}
                className="mt-3 text-xs font-semibold text-teal-800 hover:underline"
              >
                Open Manual Checklist →
              </button>
            </div>
          </div>

          {hasBestPracticeEnabled && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3 text-xs text-sky-950">
              <div className="flex items-center gap-1.5 font-semibold">
                <Sparkles className="h-4 w-4 text-sky-700" />
                Best-Practice Recommendations ({effectiveSummary.uniqueBestPracticeRuleGroups})
              </div>
              <p className="mt-1 text-sky-900">
                Optional best-practice findings are tracked separately from WCAG violation counts.
              </p>
            </div>
          )}

          {payload && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="text-xs font-semibold text-slate-800">
                Rule Execution Transparency (Passes &amp; Inapplicable)
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowPassedRules((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {showPassedRules ? 'Hide' : 'Show'} Passed Rules ({payload.passedRuleIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowInapplicableRules((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {showInapplicableRules ? 'Hide' : 'Show'} Inapplicable Rules (
                  {payload.inapplicableRuleIds.length})
                </button>
              </div>
              {showPassedRules && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 font-mono text-[11px] text-emerald-900">
                  {payload.passedRuleIds.length > 0
                    ? payload.passedRuleIds.join(', ')
                    : 'No passed rules recorded.'}
                </div>
              )}
              {showInapplicableRules && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-700">
                  <div className="mb-1 font-sans text-[11px] font-medium text-slate-600">
                    Inapplicable rules had no matching elements on analyzed pages and are NOT
                    counted as passed.
                  </div>
                  {payload.inapplicableRuleIds.length > 0
                    ? payload.inapplicableRuleIds.join(', ')
                    : 'None.'}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'violations' &&
        renderGroupList(
          violationGroups,
          allGroups.some((g) => g.bucket === 'violation')
            ? 'No violations match the selected filters.'
            : 'No automated accessibility violations detected. Manual accessibility review recommended.',
        )}

      {activeTab === 'incomplete' &&
        renderGroupList(
          incompleteGroups,
          allGroups.some((g) => g.bucket === 'incomplete')
            ? 'No incomplete checks match the selected filters.'
            : 'No ambiguous checks requiring manual review were flagged by axe-core.',
        )}

      {activeTab === 'best_practice' &&
        renderGroupList(
          bestPracticeGroups,
          allGroups.some((g) => g.bucket === 'best_practice')
            ? 'No best-practice items match the selected filters.'
            : 'No best-practice recommendations were reported.',
        )}

      {activeTab === 'pages' && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5">Page URL</th>
                  <th className="px-2.5 py-2.5">Status</th>
                  <th className="px-2.5 py-2.5">Violations</th>
                  <th className="px-2.5 py-2.5">Verify</th>
                  <th className="px-2.5 py-2.5">Frames (OK / Skipped)</th>
                  <th className="px-2.5 py-2.5">Crops</th>
                  <th className="px-2.5 py-2.5">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(payload?.pages ?? []).map((p) => {
                  const pMeta = a11yStatusBadge(p.status);
                  return (
                    <tr key={p.pageUrl} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <div className="max-w-[360px] break-all font-mono text-[11px] text-slate-900">
                          {p.pageUrl}
                        </div>
                        {p.skipReason && (
                          <div className="text-[11px] text-slate-500">Skipped: {p.skipReason}</div>
                        )}
                        {p.limitations.length > 0 && (
                          <div className="text-[10px] text-amber-800">{p.limitations[0]}</div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${pMeta.className}`}
                        >
                          {pMeta.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-800">
                        {p.violationRuleCount} rule{p.violationRuleCount === 1 ? '' : 's'} (
                        {p.violationElementCount})
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-700">
                        {p.incompleteRuleCount}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-700">
                        {p.sameOriginFramesAnalyzed} /{' '}
                        {p.crossOriginFramesSkipped + p.inaccessibleFramesSkipped}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-700">
                        {p.elementScreenshotsCaptured}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-600">
                        {formatDuration(p.durationMs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === 'checklist' && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Manual Accessibility Review Checklist
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Tracking checklist for conditions automated DOM inspection cannot verify. Checkboxes
              are session-only QA notes and do not modify scan outcomes.
            </p>
          </div>
          <div className="divide-y divide-slate-200">
            {(payload?.manualChecklist ?? []).map((item) => {
              const checked = checkedManualItems.has(item.id);
              return (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-start gap-3 py-3 text-xs hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleManualItem(item.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <div className="space-y-0.5">
                    <div
                      className={`font-semibold ${checked ? 'text-slate-500 line-through' : 'text-slate-900'}`}
                    >
                      {item.area}
                    </div>
                    <div className="text-slate-700">{item.check}</div>
                    <div className="text-[11px] text-slate-500">
                      <em>Why automated checks miss it:</em> {item.whyAutomatedMissesIt}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
