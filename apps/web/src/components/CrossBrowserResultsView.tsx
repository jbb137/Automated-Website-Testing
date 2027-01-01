import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Loader2,
  Maximize2,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  CROSS_BROWSER_ENGINE_META,
  type BrowserEngineId,
  type CrossBrowserFindingGroup,
  type CrossBrowserPageEngineCell,
  type CrossBrowserRunPayload,
  type RunRecord,
} from '@sitelens/shared';
import { fetchCrossBrowserReport } from '../lib/api.js';
import { formatBytes, formatDuration } from '../lib/format.js';

interface CrossBrowserResultsViewProps {
  run: RunRecord;
  isRunning: boolean;
}

type XbTab = 'findings' | 'compare' | 'matrix' | 'metrics';

function engineLabel(engine: BrowserEngineId): string {
  return CROSS_BROWSER_ENGINE_META[engine]?.label ?? engine;
}

function cellBadge(cell: CrossBrowserPageEngineCell): { label: string; className: string } {
  if (cell.executionStatus === 'unavailable' || cell.executionStatus === 'failed') {
    return {
      label: cell.executionStatus === 'unavailable' ? 'Unavailable' : 'Failed',
      className: 'bg-rose-50 text-rose-800 ring-rose-200',
    };
  }
  if (cell.executionStatus === 'cancelled') {
    return { label: 'Cancelled', className: 'bg-slate-100 text-slate-700 ring-slate-300' };
  }
  if (
    cell.executionStatus === 'unattempted' ||
    cell.executionStatus === 'skipped' ||
    cell.executionStatus === 'excluded'
  ) {
    return {
      label:
        cell.executionStatus === 'skipped'
          ? 'Skipped'
          : cell.executionStatus === 'excluded'
            ? 'Excluded'
            : 'Unattempted',
      className: 'bg-slate-100 text-slate-700 ring-slate-300',
    };
  }
  if (cell.executionStatus === 'blocked') {
    return { label: 'Blocked', className: 'bg-amber-50 text-amber-900 ring-amber-200' };
  }
  if (cell.outcome === 'issues_found') {
    return {
      label: `${cell.detectedIssueCount} issue${cell.detectedIssueCount === 1 ? '' : 's'}`,
      className: 'bg-rose-50 text-rose-800 ring-rose-200',
    };
  }
  if (cell.outcome === 'needs_verification' || cell.executionStatus === 'partial') {
    return { label: 'Verify', className: 'bg-amber-50 text-amber-900 ring-amber-200' };
  }
  return { label: 'Clean', className: 'bg-emerald-50 text-emerald-800 ring-emerald-200' };
}

function classBadge(classification: CrossBrowserFindingGroup['classification']): {
  label: string;
  className: string;
} {
  switch (classification) {
    case 'detected_issue':
      return { label: 'Detected Issue', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    case 'potential_issue':
      return {
        label: 'Needs Verification',
        className: 'bg-amber-50 text-amber-900 ring-amber-200',
      };
    case 'scan_limitation':
      return { label: 'Scan Limitation', className: 'bg-sky-50 text-sky-900 ring-sky-200' };
    default:
      return { label: 'Informational', className: 'bg-slate-100 text-slate-700 ring-slate-300' };
  }
}

export function CrossBrowserResultsView({ run, isRunning }: CrossBrowserResultsViewProps) {
  const [reportState, setReportState] = useState<{
    runId: string;
    payload: CrossBrowserRunPayload | null;
    error: string | null;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<XbTab>('findings');
  const [selectedPage, setSelectedPage] = useState<string>('');
  const [engineFilter, setEngineFilter] = useState<string>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [checkFilter, setCheckFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [lightbox, setLightbox] = useState<{ url: string; title: string } | null>(null);

  const summary = run.crossBrowserSummary;
  const runIsTerminal =
    run.executionStatus === 'completed' ||
    run.executionStatus === 'cancelled' ||
    run.executionStatus === 'interrupted' ||
    run.executionStatus === 'engine_error';

  const payload = reportState && reportState.runId === run.id ? reportState.payload : null;
  const error = reportState && reportState.runId === run.id ? reportState.error : null;
  const loading = Boolean(
    summary &&
    summary.status !== 'not_run' &&
    runIsTerminal &&
    (!reportState || reportState.runId !== run.id),
  );

  useEffect(() => {
    if (!summary || summary.status === 'not_run' || !runIsTerminal) {
      return;
    }
    let cancelled = false;
    fetchCrossBrowserReport(run.id)
      .then((res) => {
        if (!cancelled) {
          setReportState({ runId: run.id, payload: res, error: null });
          setSelectedPage((prev) => prev || res.pages[0] || '');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setReportState({
            runId: run.id,
            payload: null,
            error: err instanceof Error ? err.message : 'Unable to load cross-browser report.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, summary, runIsTerminal]);

  const filteredGroups = useMemo(() => {
    if (!payload) return [];
    const q = query.trim().toLowerCase();
    return payload.groups.filter((g) => {
      if (engineFilter !== 'all' && !g.affectedEngines.includes(engineFilter as BrowserEngineId)) {
        return false;
      }
      if (classFilter !== 'all' && g.classification !== classFilter) return false;
      if (severityFilter !== 'all' && g.severity !== severityFilter) return false;
      if (checkFilter !== 'all' && g.checkId !== checkFilter) return false;
      if (
        q &&
        !`${g.title} ${g.description} ${g.signature} ${g.affectedPages.join(' ')}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [payload, engineFilter, classFilter, severityFilter, checkFilter, query]);

  if (!summary || summary.status === 'not_run') {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-xs text-slate-600">
        Cross-browser compatibility analysis was not enabled for this scan.
      </div>
    );
  }

  const toggleGroup = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const pageList = payload?.pages ?? [];
  const activeComparePage =
    selectedPage && pageList.includes(selectedPage) ? selectedPage : (pageList[0] ?? '');
  const compareCells = (payload?.cells ?? []).filter((c) => c.pageUrl === activeComparePage);

  return (
    <div className="space-y-4">
      {/* Honest Scope Disclaimer */}
      <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-950">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
        <div>
          <span className="font-semibold">Desktop Browser-Engine Scope:</span> {summary.disclaimer}{' '}
          Viewport:{' '}
          <span className="font-mono">
            {summary.viewportWidth}×{summary.viewportHeight} @{summary.deviceScaleFactor}x
          </span>
          .
        </div>
      </div>

      {/* KPI Row */}
      <section
        aria-label="Cross-browser summary metrics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Engines Selected</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.enginesSelected.length}
          </div>
          <div className="mt-1 space-y-0.5 text-[11px] text-slate-600">
            {summary.enginesSelected.map((eng) => {
              const avail = summary.engineAvailability.find((a) => a.engine === eng);
              const ver = summary.engineVersions[eng];
              const fallback = avail?.status === 'available' ? 'not run' : 'unavailable';
              return (
                <div key={eng} className="truncate">
                  {engineLabel(eng)}{' '}
                  <span className="font-mono text-slate-700">{ver ?? fallback}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Combinations Done / Planned</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.completedCombinations}
            <span className="text-sm font-normal text-slate-600">
              {' '}
              / {summary.plannedCombinations}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.reusedChromiumCount} Chromium reused · {summary.secondaryNavigationsCount}{' '}
            secondary navs
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Pages Analyzed</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.fullyAnalyzedPages}
            <span className="text-sm font-normal text-slate-600"> / {summary.selectedPages}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.partiallyAnalyzedPages} partial · {summary.unattemptedPages} unattempted
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Browser Compatibility Groups</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.browserSpecificIssueGroups ?? summary.uniqueDetectedIssueGroups}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {(summary.sharedIssueGroups ?? 0) > 0 ? `${summary.sharedIssueGroups} shared · ` : ''}
            {summary.uniqueNeedsVerificationGroups} verify · {summary.uniqueLimitationGroups} limit
            {summary.uniqueLimitationGroups === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Duration &amp; Screenshots</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {formatDuration(summary.durationMs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.screenshotsCaptured} shot{summary.screenshotsCaptured === 1 ? '' : 's'} ·
            Status: <span className="capitalize">{summary.status}</span>
          </div>
        </div>
      </section>

      {summary.limitations.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950">
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
            <span>Coverage Notes &amp; Limitations</span>
          </div>
          <ul className="list-disc space-y-0.5 pl-5">
            {summary.limitations.map((lim, idx) => (
              <li key={idx}>{lim}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div
        role="tablist"
        aria-label="Cross-browser analysis views"
        className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2"
      >
        {(
          [
            [
              'findings',
              `Findings (${payload?.groups.length ?? summary.uniqueDetectedIssueGroups + summary.uniqueNeedsVerificationGroups + summary.uniqueInformationalGroups})`,
            ],
            ['compare', `Side-by-Side Comparison (${pageList.length})`],
            ['matrix', `Page × Browser Matrix (${payload?.cells.length ?? 0})`],
            ['metrics', 'Engine Availability & Metrics'],
          ] as Array<[XbTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === id
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {isRunning || !runIsTerminal ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
          Cross-browser checks finalize when all selected browser engines complete.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
          Loading cross-browser report...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      ) : !payload ? null : (
        <>
          {/* FINDINGS TAB */}
          {activeTab === 'findings' && (
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter findings by browser engine"
                  value={engineFilter}
                  onChange={(e) => setEngineFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All engines</option>
                  {summary.enginesSelected.map((eng) => (
                    <option key={eng} value={eng}>
                      {engineLabel(eng)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter findings by classification"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All classifications</option>
                  <option value="detected_issue">Detected Issues</option>
                  <option value="potential_issue">Needs Verification</option>
                  <option value="scan_limitation">Scan Limitations</option>
                  <option value="informational">Informational</option>
                </select>
                <select
                  aria-label="Filter findings by severity"
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All severities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                  <option value="info">Info</option>
                </select>
                <select
                  aria-label="Filter findings by check"
                  value={checkFilter}
                  onChange={(e) => setCheckFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All checks</option>
                  <option value="navigation_failure">Navigation failure</option>
                  <option value="js_exception">JS exception</option>
                  <option value="resource_failure">Resource failure</option>
                  <option value="blank_or_incomplete">Blank/sparse render</option>
                  <option value="layout_issue">Desktop layout</option>
                  <option value="document_difference">Document difference</option>
                </select>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search findings..."
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-teal-600 focus:outline-none"
                />
              </div>

              {filteredGroups.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-slate-600">
                  <CheckCircle2 className="mb-2 h-6 w-6 text-emerald-600" />
                  <p className="font-semibold text-slate-900">
                    {payload.groups.length === 0
                      ? 'No compatibility discrepancies detected in completed checks'
                      : 'No findings match the current filters'}
                  </p>
                  <p className="mt-1">{summary.coverageLabel}</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredGroups.map((g) => {
                    const isOpen = expanded.has(g.groupId);
                    const cls = classBadge(g.classification);
                    return (
                      <article
                        key={g.groupId}
                        className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                      >
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggleGroup(g.groupId)}
                          className="flex w-full items-start gap-2.5 px-3.5 py-3 text-left text-xs hover:bg-slate-50"
                        >
                          {isOpen ? (
                            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                          ) : (
                            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${cls.className}`}
                              >
                                {cls.label}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
                                {g.severity}
                              </span>
                              {g.scopeKind === 'shared_across_engines' && (
                                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 ring-1 ring-indigo-200">
                                  Shared Defect
                                </span>
                              )}
                              {g.scopeKind === 'browser_specific' &&
                                g.classification === 'detected_issue' && (
                                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800 ring-1 ring-rose-200">
                                    Browser-Specific
                                  </span>
                                )}
                              {g.affectedEngines.map((eng) => (
                                <span
                                  key={eng}
                                  className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 ring-1 ring-teal-200"
                                >
                                  {engineLabel(eng)}
                                </span>
                              ))}
                              <span className="text-[10px] text-slate-600">
                                {g.occurrenceCount} occ · {g.affectedPageCount} page
                                {g.affectedPageCount === 1 ? '' : 's'}
                              </span>
                            </div>
                            <div className="text-sm font-semibold text-slate-900">{g.title}</div>
                            <p className="text-xs text-slate-700">{g.description}</p>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                            <div className="grid gap-3 md:grid-cols-2">
                              <div>
                                <div className="font-semibold text-slate-900">
                                  Why it may matter
                                </div>
                                <p className="mt-0.5">{g.whyItMayMatter}</p>
                              </div>
                              <div>
                                <div className="font-semibold text-slate-900">
                                  Suggested investigation
                                </div>
                                <p className="mt-0.5">{g.suggestedInvestigation}</p>
                              </div>
                            </div>
                            {g.classificationReason && (
                              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-800">
                                <span className="font-semibold">Classification reason:</span>{' '}
                                {g.classificationReason}
                              </div>
                            )}
                            {g.comparisonOutcomes && g.comparisonOutcomes.length > 0 && (
                              <div>
                                <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-600 uppercase">
                                  Per-Engine Request Outcome Attribution
                                </div>
                                <div
                                  tabIndex={0}
                                  className="overflow-x-auto rounded border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                                >
                                  <table className="min-w-full divide-y divide-slate-200 text-left text-[11px]">
                                    <thead className="bg-slate-50 font-semibold text-slate-600">
                                      <tr>
                                        <th className="px-2.5 py-1.5">Engine</th>
                                        <th className="px-2.5 py-1.5">Attributed Outcome</th>
                                        <th className="px-2.5 py-1.5">Method / Type</th>
                                        <th className="px-2.5 py-1.5">HTTP</th>
                                        <th className="px-2.5 py-1.5">Policy / Browser Error</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {g.comparisonOutcomes.map((co) => (
                                        <tr key={co.engine}>
                                          <td className="px-2.5 py-1.5 font-semibold text-slate-900">
                                            {engineLabel(co.engine)}
                                          </td>
                                          <td className="px-2.5 py-1.5 font-mono text-[10px] text-slate-800">
                                            {co.outcome === 'not_observed'
                                              ? 'Not observed (not assumed 200)'
                                              : g.checkId === 'js_exception' &&
                                                  co.outcome === 'unknown'
                                                ? 'exception thrown'
                                                : co.outcome.replace(/_/g, ' ')}
                                          </td>
                                          <td className="px-2.5 py-1.5 font-mono text-[10px] text-slate-700">
                                            {co.method ?? '—'} / {co.resourceType ?? '—'}
                                          </td>
                                          <td className="px-2.5 py-1.5 font-mono text-[10px] text-slate-800">
                                            {co.httpStatus ?? '—'}
                                          </td>
                                          <td className="px-2.5 py-1.5 text-[10px] text-slate-700">
                                            {co.policyReasonCode ? (
                                              <span className="mr-1 rounded bg-sky-50 px-1 py-0.5 font-mono text-sky-900 ring-1 ring-sky-200">
                                                {co.policyReasonCode}
                                              </span>
                                            ) : null}
                                            {co.originalError ?? '—'}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}
                            <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                              <span>
                                Baselines completed:{' '}
                                <strong className="font-mono text-slate-800">
                                  {g.comparisonEnginesCompleted.join(', ') || 'none'}
                                </strong>
                              </span>
                              {g.comparisonEnginesUntested.length > 0 && (
                                <span className="text-amber-800">
                                  Untested engines:{' '}
                                  <strong className="font-mono">
                                    {g.comparisonEnginesUntested.join(', ')}
                                  </strong>
                                </span>
                              )}
                              <span>
                                Group ID: <code className="text-[10px]">{g.groupId}</code>
                              </span>
                            </div>
                            {g.correlatedHint && (
                              <div className="flex items-start gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-950">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" />
                                <span>{g.correlatedHint}</span>
                              </div>
                            )}
                            <div>
                              <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-600 uppercase">
                                Affected Occurrences ({g.occurrences.length}
                                {g.occurrencesTruncated ? '+' : ''})
                              </div>
                              <div className="space-y-1.5">
                                {g.occurrences.map((occ, idx) => (
                                  <div
                                    key={`${occ.pageUrl}-${occ.engine}-${idx}`}
                                    className="rounded border border-slate-200 bg-white px-3 py-2"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-mono text-[11px] font-semibold text-slate-900">
                                        {engineLabel(occ.engine)} {occ.engineVersion ?? ''} ·{' '}
                                        {occ.pageUrl}
                                      </span>
                                      {occ.screenshotUrl && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setLightbox({
                                              url: occ.screenshotUrl!,
                                              title: `${engineLabel(occ.engine)} — ${occ.pageUrl}`,
                                            })
                                          }
                                          className="text-[11px] font-semibold text-teal-800 hover:underline"
                                        >
                                          View Screenshot
                                        </button>
                                      )}
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-slate-700">
                                      {occ.detail}
                                    </div>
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
              )}
            </section>
          )}

          {/* SIDE-BY-SIDE COMPARISON TAB */}
          {activeTab === 'compare' && (
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-800">Inspect page:</span>
                  <select
                    value={activeComparePage}
                    onChange={(e) => setSelectedPage(e.target.value)}
                    className="max-w-lg rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
                  >
                    {pageList.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-[11px] text-slate-600">
                  All desktop captures at 1280×720 @1x (en-US, America/New_York, light scheme)
                </span>
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                {compareCells.map((cell) => {
                  const badge = cellBadge(cell);
                  return (
                    <article
                      key={`${cell.pageUrl}-${cell.engine}`}
                      className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-slate-50/60"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            {engineLabel(cell.engine)}{' '}
                            <span className="font-mono font-normal text-slate-600">
                              {cell.engineVersion ?? ''}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-600">
                            HTTP {cell.httpStatus ?? '—'} · {formatDuration(cell.durationMs)}
                            {cell.reusedPrimaryChromium ? ' · Reused baseline' : ''}
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      {cell.screenshotUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightbox({
                              url: cell.screenshotUrl!,
                              title: `${engineLabel(cell.engine)} ${cell.engineVersion ?? ''} — ${cell.pageUrl}`,
                            })
                          }
                          className="group relative block bg-slate-100"
                          aria-label={`Expand ${engineLabel(cell.engine)} screenshot`}
                        >
                          <img
                            src={cell.screenshotUrl}
                            alt={`${engineLabel(cell.engine)} desktop screenshot of ${cell.pageUrl}`}
                            className="aspect-video w-full object-cover object-top"
                          />
                          <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-white opacity-90 group-hover:opacity-100">
                            <Maximize2 className="h-3 w-3" />
                            Expand
                          </span>
                        </button>
                      ) : (
                        <div className="flex aspect-video items-center justify-center bg-slate-100 px-4 text-center text-xs text-slate-600">
                          {cell.errorMessage ?? 'No screenshot captured for this engine.'}
                        </div>
                      )}

                      <div className="space-y-1 px-3 py-2 text-[11px] text-slate-700">
                        <div className="truncate font-medium text-slate-900">
                          {cell.pageTitle ?? '(no title)'}
                        </div>
                        <div className="font-mono text-[10px] text-slate-600">
                          Doc: {cell.documentWidth ?? '—'}×{cell.documentHeight ?? '—'}px · JS err:{' '}
                          {cell.uncaughtExceptionCount} · Res fail: {cell.resourceFailureCount}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* PAGE × BROWSER MATRIX TAB */}
          {activeTab === 'matrix' && (
            <section
              tabIndex={0}
              className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 font-semibold tracking-wide text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Page URL</th>
                    {summary.enginesSelected.map((eng) => (
                      <th key={eng} className="px-3 py-2.5">
                        {engineLabel(eng)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {pageList.map((u) => (
                    <tr key={u} className="hover:bg-slate-50">
                      <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[11px] text-slate-900">
                        {u}
                      </td>
                      {summary.enginesSelected.map((eng) => {
                        const cell = payload.cells.find((c) => c.pageUrl === u && c.engine === eng);
                        if (!cell) {
                          return (
                            <td key={eng} className="px-3 py-2.5 text-slate-600">
                              —
                            </td>
                          );
                        }
                        const badge = cellBadge(cell);
                        return (
                          <td key={eng} className="px-3 py-2.5">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-600">
                              HTTP {cell.httpStatus ?? '—'} · {formatDuration(cell.durationMs)}
                              {cell.reusedPrimaryChromium ? ' · Reused' : ''}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* ENGINE AVAILABILITY & METRICS TAB */}
          {activeTab === 'metrics' && (
            <section className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                {summary.engineAvailability.map((avail) => (
                  <div
                    key={avail.engine}
                    className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{avail.label}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                          avail.status === 'available'
                            ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                            : 'bg-rose-50 text-rose-800 ring-rose-200'
                        }`}
                      >
                        {avail.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700">{avail.message}</p>
                    <p className="mt-1.5 text-[11px] text-slate-600">{avail.scopeNote}</p>
                    {avail.status !== 'available' && (
                      <code className="mt-2 block rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] text-slate-800">
                        {avail.installCommand}
                      </code>
                    )}
                  </div>
                ))}
              </div>

              <div
                tabIndex={0}
                className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 font-semibold tracking-wide text-slate-600 uppercase">
                    <tr>
                      <th className="px-4 py-2.5">Engine</th>
                      <th className="px-3 py-2.5">Version</th>
                      <th className="px-3 py-2.5">Navs</th>
                      <th className="px-3 py-2.5">Routed / Allowed</th>
                      <th className="px-3 py-2.5">Blocked</th>
                      <th className="px-3 py-2.5">HTTP Obs.</th>
                      <th className="px-3 py-2.5">Budget Units</th>
                      <th className="px-3 py-2.5">Transfer</th>
                      <th className="px-3 py-2.5">Screenshots</th>
                      <th className="px-3 py-2.5">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px] text-slate-800">
                    {summary.engineMetrics.map((m) => (
                      <tr key={m.engine}>
                        <td className="px-4 py-2.5 font-sans font-semibold text-slate-900">
                          {engineLabel(m.engine)}
                        </td>
                        <td className="px-3 py-2.5">{m.version ?? '—'}</td>
                        <td className="px-3 py-2.5">{m.topLevelNavigationAttempts}</td>
                        <td className="px-3 py-2.5">
                          {m.engine === 'chromium' &&
                          m.browserAllowedRequests === 0 &&
                          m.budgetUnitsConsumed === null
                            ? `${m.routedRequestAttempts} / Shared`
                            : `${m.routedRequestAttempts} / ${m.browserAllowedRequests}`}
                        </td>
                        <td className="px-3 py-2.5">{m.browserBlockedBeforeSend}</td>
                        <td className="px-3 py-2.5">
                          {m.engine === 'chromium' &&
                          m.observedHttpResponses === 0 &&
                          m.budgetUnitsConsumed === null
                            ? 'Shared'
                            : m.observedHttpResponses}
                        </td>
                        <td className="px-3 py-2.5">{m.budgetUnitsConsumed ?? 'Shared'}</td>
                        <td className="px-3 py-2.5">
                          {m.bytesTransferred !== null
                            ? formatBytes(m.bytesTransferred)
                            : 'Shared proxy'}
                        </td>
                        <td className="px-3 py-2.5">{formatBytes(m.screenshotBytesStored)}</td>
                        <td className="px-3 py-2.5">{formatDuration(m.durationMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-600">
                Transfer bytes are tracked at the shared outbound guard proxy tunnel level;
                individual per-engine byte attribution is shown as &ldquo;Shared proxy&rdquo; rather
                than estimated or fabricated.
              </p>
            </section>
          )}
        </>
      )}

      {/* Lightbox Modal */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cross-browser screenshot preview"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          onClick={() => setLightbox(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-auto rounded-xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="truncate font-mono text-xs font-semibold text-slate-900">
                {lightbox.title}
              </div>
              <button
                type="button"
                aria-label="Close screenshot preview"
                onClick={() => setLightbox(null)}
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-slate-100 p-3">
              <img
                src={lightbox.url}
                alt={lightbox.title}
                className="mx-auto max-h-[80vh] w-auto rounded border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
