import { AlertOctagon, AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import type { RunRecord } from '@sitelens/shared';
import { formatTimestamp, outcomeBadge } from '../lib/format.js';

interface RunStatusBannerProps {
  run: RunRecord;
}

export function RunStatusBanner({ run }: RunStatusBannerProps) {
  const badge = outcomeBadge(run);
  const sourceLabel = run.isControlledFixture ? 'Controlled Demo Fixture' : 'External Website';
  const sourceBadgeClass = run.isControlledFixture
    ? 'bg-white/80 text-slate-600 ring-slate-200'
    : 'bg-sky-50 text-sky-800 ring-sky-200';

  if (run.executionStatus === 'queued' || run.executionStatus === 'running') {
    return (
      <div
        role="status"
        className="flex flex-col gap-3 rounded-xl border border-teal-200 bg-teal-50/70 p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-teal-700" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">{run.targetName}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.className}`}
              >
                {badge.label}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${sourceBadgeClass}`}
              >
                {sourceLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-700">{run.currentStep}</p>
          </div>
        </div>
        <div className="font-mono text-[11px] text-slate-500">{run.id}</div>
      </div>
    );
  }

  if (run.executionStatus === 'engine_error') {
    return (
      <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-rose-950">
                  Testing Engine Error — {run.targetName}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.className}`}
                >
                  {badge.label}
                </span>
              </div>
              <p className="mt-1 text-xs text-rose-900">
                The testing engine itself failed before completing a valid inspection. This result
                is <strong>not</strong> a website pass or fail outcome.
              </p>
              {run.engineError && (
                <div className="mt-2 rounded-lg border border-rose-200 bg-white/80 px-3 py-2 font-mono text-xs text-rose-900">
                  <span className="font-semibold">{run.engineError.code}:</span>{' '}
                  {run.engineError.message}
                </div>
              )}
            </div>
          </div>
          <div className="text-right font-mono text-[11px] text-rose-700">
            {formatTimestamp(run.completedAt)}
          </div>
        </div>
      </div>
    );
  }

  const isPassed = run.siteOutcome === 'passed';
  const isInconclusive = run.siteOutcome === 'inconclusive';

  const containerClass = isPassed
    ? 'border-emerald-200 bg-emerald-50/70'
    : isInconclusive
      ? 'border-rose-200 bg-rose-50/70'
      : 'border-amber-200 bg-amber-50/70';

  const Icon = isPassed ? CheckCircle2 : isInconclusive ? AlertOctagon : AlertTriangle;
  const iconClass = isPassed
    ? 'text-emerald-700'
    : isInconclusive
      ? 'text-rose-700'
      : 'text-amber-700';

  const summaryMessage = isPassed
    ? 'No issues detected in the executed checks, and screenshot evidence was captured.'
    : isInconclusive
      ? 'Execution finished, but access restrictions, policy blocks, limits, or missing navigation/screenshot evidence prevented a conclusive pass.'
      : `${run.findingCount} ${run.findingCount === 1 ? 'finding was' : 'findings were'} recorded during the executed browser checks.`;

  return (
    <div role="status" className={`rounded-xl border p-4 ${containerClass}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconClass}`} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">{run.targetName}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.className}`}
              >
                {badge.label}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${sourceBadgeClass}`}
              >
                {sourceLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-700">{summaryMessage}</p>
          </div>
        </div>
        <div className="text-left text-[11px] text-slate-600 sm:text-right">
          <div className="font-mono break-all">{run.targetUrl}</div>
          <div>Completed {formatTimestamp(run.completedAt)}</div>
        </div>
      </div>
    </div>
  );
}
