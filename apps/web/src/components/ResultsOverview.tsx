import { ArrowRight, Info } from 'lucide-react';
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
        : run.page.httpStatus === 202
          ? 'text-amber-700'
          : 'text-emerald-700';

  const counts = run.classificationCounts;
  const isLegacy = counts === null;

  return (
    <div className="space-y-3">
      <section
        aria-label="Run overview metrics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">HTTP Status</div>
          <div className={`mt-1.5 font-mono text-2xl font-bold tracking-tight ${httpClass}`}>
            {httpStatusText}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {run.page.navigationSucceeded
              ? run.page.httpStatus === 202
                ? 'Non-final response (202 Accepted)'
                : `Document responded${run.page.redirectCount > 0 ? ` (${run.page.redirectCount} redirect${run.page.redirectCount === 1 ? '' : 's'})` : ''}`
              : 'No successful document load'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            {isLegacy ? 'Recorded Findings (Legacy)' : 'Detected Website Issues'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
            {isLegacy ? run.findingCount : counts.detectedIssues}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {isLegacy ? (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                Pre-2A.1 legacy record
              </span>
            ) : (
              <>
                {counts.potentialIssues > 0 && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                    {counts.potentialIssues} Verify
                  </span>
                )}
                {counts.scanLimitations > 0 && (
                  <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                    {counts.scanLimitations} Limit{counts.scanLimitations === 1 ? '' : 's'}
                  </span>
                )}
                {counts.informational > 0 && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    {counts.informational} Info
                  </span>
                )}
                {counts.detectedIssues === 0 &&
                  counts.potentialIssues === 0 &&
                  counts.scanLimitations === 0 &&
                  counts.informational === 0 && (
                    <span className="text-[11px] text-slate-500">
                      {run.executionStatus === 'completed'
                        ? 'No issues in executed checks'
                        : 'Pending completion'}
                    </span>
                  )}
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Scan Timing</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
            {formatDuration(run.totalDurationMs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Nav: {formatDuration(run.page.loadDurationMs)} · Obs:{' '}
            {formatDuration(run.page.observationDurationMs)}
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

      {run.redirectChain.length > 0 && (
        <section
          aria-label="Redirect chain"
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-xs"
        >
          <div className="mb-1.5 font-semibold text-slate-800">
            Redirect Chain ({run.redirectChain.length})
          </div>
          <ul className="space-y-1 font-mono text-[11px] text-slate-600">
            {run.redirectChain.map((hop, index) => (
              <li
                key={`${hop.fromUrl}-${hop.toUrl}-${index}`}
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                  {hop.statusCode}
                </span>
                <span className="break-all">{hop.fromUrl}</span>
                <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                <span className="break-all text-slate-800">{hop.toUrl}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {run.limitations.length > 0 && (
        <section
          aria-label="Scan coverage limitations"
          className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-950"
        >
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <Info className="h-3.5 w-3.5 text-sky-700" />
            <span>Coverage Notes &amp; Applied Limits (not a full performance audit)</span>
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-sky-900">
            {run.limitations.map((item) => (
              <li key={item.code}>
                {item.message}
                {item.count !== undefined ? ` (count: ${item.count})` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
