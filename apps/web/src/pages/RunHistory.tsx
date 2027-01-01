import { Clock, ExternalLink, RefreshCw } from 'lucide-react';
import type { RunSummary } from '@sitelens/shared';
import { formatDuration, formatTimestamp, outcomeBadge } from '../lib/format.js';

interface RunHistoryProps {
  runs: RunSummary[];
  loading: boolean;
  onRefresh: () => void;
  onSelectRun: (runId: string) => void;
}

export function RunHistory({ runs, loading, onRefresh, onSelectRun }: RunHistoryProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Run History</h1>
          <p className="mt-1 text-sm text-slate-600">
            Persisted local scan records loaded from <code className="text-xs">data/runs/</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh History
        </button>
      </div>

      {runs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <Clock className="mb-2 h-7 w-7 text-slate-400" />
          <div className="text-sm font-semibold text-slate-900">No scans recorded yet</div>
          <p className="mt-1 text-xs text-slate-600">
            Start a demonstration or authorized website scan to populate history.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-3 py-3">Outcome</th>
                  <th className="px-3 py-3">HTTP</th>
                  <th className="px-3 py-3">Core Issues</th>
                  <th className="px-3 py-3">Duration</th>
                  <th className="px-3 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {runs.map((run) => {
                  const badge = outcomeBadge(run);
                  const counts = run.classificationCounts;
                  const secondaryCount = counts
                    ? counts.potentialIssues + counts.scanLimitations + counts.informational
                    : 0;

                  return (
                    <tr key={run.id} className="transition hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{run.targetName}</span>
                          <span
                            className={`inline-flex whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ${
                              run.scanKind === 'site_crawl'
                                ? 'bg-teal-50 text-teal-800 ring-teal-200'
                                : run.isControlledFixture
                                  ? 'bg-slate-100 text-slate-600 ring-slate-200'
                                  : 'bg-sky-50 text-sky-800 ring-sky-200'
                            }`}
                          >
                            {run.scanKind === 'site_crawl'
                              ? run.isControlledFixture
                                ? 'Site Crawl · Demo'
                                : 'Site Crawl'
                              : run.isControlledFixture
                                ? 'Demo'
                                : 'Single-Page'}
                          </span>
                          {counts === null && (
                            <span className="inline-flex whitespace-nowrap rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-300">
                              Legacy
                            </span>
                          )}
                          {run.accessibilitySummary &&
                          run.accessibilitySummary.status !== 'not_run' ? (
                            <span
                              title={`axe-core ${run.accessibilitySummary.engineVersion}: ${run.accessibilitySummary.coverageLabel}`}
                              className={`inline-flex whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${
                                run.accessibilitySummary.uniqueViolationRuleGroups > 0
                                  ? 'bg-rose-50 text-rose-800 ring-rose-200'
                                  : run.accessibilitySummary.status === 'failed' ||
                                      run.accessibilitySummary.status === 'cancelled'
                                    ? 'bg-amber-50 text-amber-800 ring-amber-200'
                                    : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                              }`}
                            >
                              A11y:{' '}
                              {run.accessibilitySummary.status === 'failed'
                                ? 'Unavailable'
                                : run.accessibilitySummary.status === 'cancelled'
                                  ? 'Cancelled'
                                  : run.accessibilitySummary.status === 'skipped'
                                    ? 'Skipped'
                                    : `${run.accessibilitySummary.uniqueViolationRuleGroups} rule${run.accessibilitySummary.uniqueViolationRuleGroups === 1 ? '' : 's'}`}
                            </span>
                          ) : (
                            <span
                              title="Accessibility testing was not performed on this run"
                              className="inline-flex whitespace-nowrap rounded-full bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200"
                            >
                              No A11y
                            </span>
                          )}
                          {run.responsiveSummary && run.responsiveSummary.status !== 'not_run' ? (
                            <span
                              title={`Chromium responsive: ${run.responsiveSummary.coverageLabel}`}
                              className={`inline-flex whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${
                                run.responsiveSummary.uniqueDetectedIssueGroups > 0
                                  ? 'bg-rose-50 text-rose-800 ring-rose-200'
                                  : run.responsiveSummary.status === 'partial' ||
                                      run.responsiveSummary.status === 'failed' ||
                                      run.responsiveSummary.uniqueNeedsVerificationGroups > 0
                                    ? 'bg-amber-50 text-amber-800 ring-amber-200'
                                    : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                              }`}
                            >
                              Resp:{' '}
                              {run.responsiveSummary.status === 'failed'
                                ? 'Unavailable'
                                : run.responsiveSummary.status === 'cancelled'
                                  ? 'Cancelled'
                                  : run.responsiveSummary.status === 'partial'
                                    ? 'Partial'
                                    : `${run.responsiveSummary.uniqueDetectedIssueGroups} issue${run.responsiveSummary.uniqueDetectedIssueGroups === 1 ? '' : 's'}`}
                            </span>
                          ) : (
                            <span
                              title="Responsive testing was not performed on this run"
                              className="inline-flex whitespace-nowrap rounded-full bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200"
                            >
                              No Resp
                            </span>
                          )}
                          {run.crossBrowserSummary &&
                          run.crossBrowserSummary.status !== 'not_run' ? (
                            <span
                              title={`Cross-browser (${run.crossBrowserSummary.enginesSelected.join(', ')}): ${run.crossBrowserSummary.coverageLabel}`}
                              className={`inline-flex whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${
                                run.crossBrowserSummary.uniqueDetectedIssueGroups > 0
                                  ? 'bg-rose-50 text-rose-800 ring-rose-200'
                                  : run.crossBrowserSummary.status === 'partial' ||
                                      run.crossBrowserSummary.status === 'failed' ||
                                      run.crossBrowserSummary.uniqueNeedsVerificationGroups > 0
                                    ? 'bg-amber-50 text-amber-800 ring-amber-200'
                                    : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                              }`}
                            >
                              XB:{' '}
                              {run.crossBrowserSummary.status === 'failed'
                                ? 'Unavailable'
                                : run.crossBrowserSummary.status === 'cancelled'
                                  ? 'Cancelled'
                                  : run.crossBrowserSummary.status === 'partial'
                                    ? 'Partial'
                                    : `${run.crossBrowserSummary.uniqueDetectedIssueGroups} issue${run.crossBrowserSummary.uniqueDetectedIssueGroups === 1 ? '' : 's'}`}
                            </span>
                          ) : (
                            <span
                              title="Cross-browser testing was not performed on this run"
                              className="inline-flex whitespace-nowrap rounded-full bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200"
                            >
                              No XB
                            </span>
                          )}
                          {run.performanceSummary && run.performanceSummary.status !== 'not_run' ? (
                            <span
                              title={`Performance (${run.performanceSummary.mode}): ${run.performanceSummary.coverageLabel}`}
                              className={`inline-flex whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${
                                run.performanceSummary.status === 'partial' ||
                                run.performanceSummary.status === 'failed'
                                  ? 'bg-amber-50 text-amber-800 ring-amber-200'
                                  : run.performanceSummary.opportunityGroupCount > 0
                                    ? 'bg-sky-50 text-sky-900 ring-sky-200'
                                    : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                              }`}
                            >
                              Perf:{' '}
                              {run.performanceSummary.status === 'failed'
                                ? 'Unavailable'
                                : run.performanceSummary.status === 'cancelled'
                                  ? 'Cancelled'
                                  : run.performanceSummary.status === 'partial'
                                    ? 'Partial'
                                    : run.performanceSummary.singlePageScore !== null
                                      ? `${run.performanceSummary.singlePageScore}`
                                      : `${run.performanceSummary.mode === 'detailed' ? 'Lab' : 'LW'}`}
                            </span>
                          ) : (
                            <span
                              title="Performance analysis was not performed on this run"
                              className="inline-flex whitespace-nowrap rounded-full bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200"
                            >
                              No Perf
                            </span>
                          )}
                          {run.scanStrategy && (
                            <span className="inline-flex whitespace-nowrap rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-200 capitalize">
                              {run.scanStrategy}
                            </span>
                          )}
                        </div>
                        <div className="max-w-[300px] truncate font-mono text-[11px] text-slate-500">
                          {run.targetUrl}
                        </div>
                        {run.scanKind === 'site_crawl' && (
                          <div className="text-[11px] text-slate-600">
                            {run.pagesInspected} page{run.pagesInspected === 1 ? '' : 's'} inspected
                            {' · '}
                            {run.uniqueBrokenLinks} unique broken link
                            {run.uniqueBrokenLinks === 1 ? '' : 's'}
                            {run.findingGroupCounts
                              ? ` · ${run.findingGroupCounts.detectedIssueGroups} issue group${run.findingGroupCounts.detectedIssueGroups === 1 ? '' : 's'}`
                              : ''}
                            {run.requestsUsed !== null && run.maxRequests !== null
                              ? ` · ${run.requestsUsed.toLocaleString()}/${run.maxRequests.toLocaleString()} req`
                              : ''}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${
                            (run.overallOutcome ?? run.siteOutcome) === 'issues_found' &&
                            run.siteOutcome === 'passed'
                              ? 'bg-amber-50 text-amber-900 ring-amber-200'
                              : badge.className
                          }`}
                        >
                          {run.siteOutcome === 'passed' &&
                          ((run.accessibilitySummary &&
                            run.accessibilitySummary.uniqueViolationRuleGroups > 0) ||
                            (run.responsiveSummary &&
                              run.responsiveSummary.uniqueDetectedIssueGroups > 0) ||
                            (run.crossBrowserSummary &&
                              run.crossBrowserSummary.uniqueDetectedIssueGroups > 0))
                            ? 'Issues Found'
                            : badge.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-700">
                        {run.httpStatus ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-700">
                        {counts === null ? (
                          <span>{run.findingCount}</span>
                        ) : run.scanKind === 'site_crawl' && run.findingGroupCounts ? (
                          <span>
                            <span>{run.findingGroupCounts.detectedIssueGroups}</span>
                            {run.findingGroupCounts.detectedIssueOccurrences >
                              run.findingGroupCounts.detectedIssueGroups && (
                              <span className="ml-1 text-[10px] text-slate-500">
                                ({run.findingGroupCounts.detectedIssueOccurrences} occ)
                              </span>
                            )}
                          </span>
                        ) : (
                          <span>
                            <span>{counts.detectedIssues}</span>
                            {secondaryCount > 0 && (
                              <span className="ml-1 text-[10px] text-slate-500">
                                (+{secondaryCount})
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-slate-700">
                        {formatDuration(run.totalDurationMs)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">
                        {formatTimestamp(run.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectRun(run.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50"
                        >
                          Inspect
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
