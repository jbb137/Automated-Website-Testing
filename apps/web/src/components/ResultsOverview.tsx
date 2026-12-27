import type { RunRecord } from '@sitelens/shared';
import { formatDuration } from '../lib/format.js';

interface ResultsOverviewProps {
  run: RunRecord;
}

export function ResultsOverview({ run }: ResultsOverviewProps) {
  const httpStatusText = run.page.httpStatus !== null ? String(run.page.httpStatus) : '—';
  const httpClass =
    run.page.httpStatus === null
      ? 'text-slate-900'
      : run.page.httpStatus >= 400
        ? 'text-rose-700'
        : 'text-emerald-700';

  const severityBadges = [
    {
      label: 'Critical',
      count: run.severityCounts.critical,
      className: 'text-rose-700 bg-rose-50',
    },
    { label: 'High', count: run.severityCounts.high, className: 'text-orange-700 bg-orange-50' },
    { label: 'Medium', count: run.severityCounts.medium, className: 'text-amber-700 bg-amber-50' },
  ].filter((item) => item.count > 0);

  return (
    <section aria-label="Run overview metrics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="text-xs font-medium text-slate-500">HTTP Status</div>
        <div className={`mt-1.5 font-mono text-2xl font-bold tracking-tight ${httpClass}`}>
          {httpStatusText}
        </div>
        <div className="mt-1 text-[11px] text-slate-500">
          {run.page.navigationSucceeded ? 'Main document loaded' : 'No successful document load'}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="text-xs font-medium text-slate-500">Findings Detected</div>
        <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
          {run.findingCount}
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {severityBadges.length === 0 ? (
            <span className="text-[11px] text-slate-500">
              {run.executionStatus === 'completed' ? 'Zero defects reported' : 'Pending completion'}
            </span>
          ) : (
            severityBadges.map((item) => (
              <span
                key={item.label}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${item.className}`}
              >
                {item.count} {item.label}
              </span>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="text-xs font-medium text-slate-500">Total Duration</div>
        <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
          {formatDuration(run.totalDurationMs)}
        </div>
        <div className="mt-1 text-[11px] text-slate-500">
          Page load: {formatDuration(run.page.loadDurationMs)}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="text-xs font-medium text-slate-500">Page Title</div>
        <div
          className="mt-1.5 truncate text-sm font-semibold text-slate-900"
          title={run.page.pageTitle ?? undefined}
        >
          {run.page.pageTitle ?? '—'}
        </div>
        <div className="mt-2 truncate font-mono text-[11px] text-slate-500">
          {run.page.finalUrl ?? run.page.requestedUrl}
        </div>
      </div>
    </section>
  );
}
