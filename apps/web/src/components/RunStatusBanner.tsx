import { AlertOctagon, AlertTriangle, CheckCircle2, Loader2, Square, XCircle } from 'lucide-react';
import type { RunRecord } from '@sitelens/shared';
import {
  coverageMeta,
  formatTimestamp,
  outcomeBadge,
  terminationReasonLabel,
} from '../lib/format.js';

interface RunStatusBannerProps {
  run: RunRecord;
  onCancel?: () => void;
  isCancelling?: boolean;
}

export function RunStatusBanner({ run, onCancel, isCancelling = false }: RunStatusBannerProps) {
  const badge = outcomeBadge(run);
  const coverage = coverageMeta(run.inspectionCoverage);
  const sourceLabel = run.isControlledFixture
    ? run.scanKind === 'site_crawl'
      ? 'Controlled Multi-Page Fixture'
      : 'Controlled Demo Fixture'
    : run.scanKind === 'site_crawl'
      ? 'External Site Crawl'
      : 'External Website';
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
        <div className="flex items-center gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={isCancelling}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-60"
            >
              <Square className="h-3 w-3 fill-current" />
              {isCancelling ? 'Cancelling...' : 'Cancel Scan'}
            </button>
          )}
          <div className="font-mono text-[11px] text-slate-500">{run.id}</div>
        </div>
      </div>
    );
  }

  if (run.executionStatus === 'cancelled' || run.executionStatus === 'interrupted') {
    return (
      <div role="status" className="rounded-xl border border-slate-300 bg-slate-100/80 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-slate-700" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">{run.targetName}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.className}`}
                >
                  {badge.label}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${coverage.className}`}
                >
                  {coverage.label}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${sourceBadgeClass}`}
                >
                  {sourceLabel}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-700">
                {run.coverageSummary ?? terminationReasonLabel(run.terminationReason)}
              </p>
            </div>
          </div>
          <div className="text-left text-[11px] text-slate-600 sm:text-right">
            <div className="font-mono break-all">{run.targetUrl}</div>
            <div>{formatTimestamp(run.completedAt)}</div>
          </div>
        </div>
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
      ? 'border-sky-200 bg-sky-50/70'
      : 'border-amber-200 bg-amber-50/70';

  const Icon = isPassed ? CheckCircle2 : isInconclusive ? AlertOctagon : AlertTriangle;
  const iconClass = isPassed
    ? 'text-emerald-700'
    : isInconclusive
      ? 'text-sky-700'
      : 'text-amber-700';

  const detectedCount = run.classificationCounts?.detectedIssues ?? run.findingCount;
  const fallbackMessage = isPassed
    ? 'No issues detected in the executed checks, and screenshot evidence was captured.'
    : isInconclusive
      ? 'Execution finished, but restrictions, policy blocks, uncertain errors, or incomplete rendering prevented a conclusive result. Manual verification is recommended.'
      : `${detectedCount} detected website ${detectedCount === 1 ? 'issue was' : 'issues were'} observed during the executed browser checks.`;

  const a11y =
    run.accessibilitySummary && run.accessibilitySummary.status !== 'not_run'
      ? run.accessibilitySummary
      : null;
  const hasA11yViolations = a11y !== null && a11y.uniqueViolationRuleGroups > 0;
  const coreLabel = hasA11yViolations && isPassed ? 'Core: Passed' : badge.label;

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
                {coreLabel}
              </span>
              {a11y && hasA11yViolations && (
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-rose-200">
                  A11y: {a11y.uniqueViolationRuleGroups} rule
                  {a11y.uniqueViolationRuleGroups === 1 ? '' : 's'}
                </span>
              )}
              {a11y && !hasA11yViolations && a11y.status === 'partial' && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                  A11y: Partial
                </span>
              )}
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${coverage.className}`}
              >
                {coverage.label}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${sourceBadgeClass}`}
              >
                {sourceLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-700">
              {run.coverageSummary ?? fallbackMessage}
            </p>
          </div>
        </div>
        <div className="shrink-0 text-left text-[11px] text-slate-600 sm:text-right">
          <div className="font-mono break-all">{run.targetUrl}</div>
          <div className="whitespace-nowrap">Completed {formatTimestamp(run.completedAt)}</div>
        </div>
      </div>
    </div>
  );
}
