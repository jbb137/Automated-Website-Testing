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
  const resp =
    run.responsiveSummary && run.responsiveSummary.status !== 'not_run'
      ? run.responsiveSummary
      : null;
  const xb =
    run.crossBrowserSummary && run.crossBrowserSummary.status !== 'not_run'
      ? run.crossBrowserSummary
      : null;
  const perf =
    run.performanceSummary && run.performanceSummary.status !== 'not_run'
      ? run.performanceSummary
      : null;
  const hasA11yViolations = a11y !== null && a11y.uniqueViolationRuleGroups > 0;
  const hasRespIssues = resp !== null && resp.uniqueDetectedIssueGroups > 0;
  const hasRespVerify = resp !== null && resp.uniqueNeedsVerificationGroups > 0;
  const hasXbIssues = xb !== null && xb.uniqueDetectedIssueGroups > 0;
  const hasXbVerify = xb !== null && xb.uniqueNeedsVerificationGroups > 0;
  const unified = run.overallOutcome ?? run.siteOutcome;
  const hasOtherModuleEnabled = a11y !== null || resp !== null || xb !== null || perf !== null;
  const unifiedIsIssues =
    unified === 'issues_found' || hasA11yViolations || hasRespIssues || hasXbIssues;
  const unifiedIsInconclusive =
    !unifiedIsIssues &&
    (unified === 'inconclusive' ||
      a11y?.status === 'partial' ||
      a11y?.status === 'failed' ||
      resp?.status === 'partial' ||
      resp?.status === 'failed' ||
      xb?.status === 'partial' ||
      xb?.status === 'failed' ||
      perf?.status === 'partial' ||
      perf?.status === 'failed' ||
      hasRespVerify ||
      hasXbVerify);

  const bannerContainerClass = unifiedIsIssues
    ? 'border-amber-200 bg-amber-50/70'
    : unifiedIsInconclusive
      ? 'border-sky-200 bg-sky-50/70'
      : containerClass;
  const BannerIcon = unifiedIsIssues ? AlertTriangle : unifiedIsInconclusive ? AlertOctagon : Icon;
  const bannerIconClass = unifiedIsIssues
    ? 'text-amber-700'
    : unifiedIsInconclusive
      ? 'text-sky-700'
      : iconClass;

  const overallBadgeClass = unifiedIsIssues
    ? 'bg-amber-50 text-amber-900 ring-amber-200'
    : unifiedIsInconclusive
      ? 'bg-sky-50 text-sky-900 ring-sky-200'
      : 'bg-emerald-50 text-emerald-800 ring-emerald-200';
  const overallLabel = unifiedIsIssues
    ? hasOtherModuleEnabled
      ? 'Overall: Issues Found'
      : 'Issues Found'
    : unifiedIsInconclusive
      ? hasOtherModuleEnabled
        ? 'Overall: Inconclusive'
        : 'Inconclusive'
      : hasOtherModuleEnabled
        ? 'Overall: Passed'
        : badge.label;

  return (
    <div role="status" className={`rounded-xl border p-4 ${bannerContainerClass}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <BannerIcon className={`mt-0.5 h-5 w-5 shrink-0 ${bannerIconClass}`} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">{run.targetName}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${overallBadgeClass}`}
              >
                {overallLabel}
              </span>
              {hasOtherModuleEnabled && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.className}`}
                >
                  Core: {badge.label}
                </span>
              )}
              {a11y && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                    hasA11yViolations
                      ? 'bg-rose-50 text-rose-800 ring-rose-200'
                      : a11y.status === 'partial' || a11y.status === 'failed'
                        ? 'bg-amber-50 text-amber-800 ring-amber-200'
                        : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  }`}
                >
                  {hasA11yViolations
                    ? `A11y: ${a11y.uniqueViolationRuleGroups} rule${a11y.uniqueViolationRuleGroups === 1 ? '' : 's'}`
                    : a11y.status === 'partial'
                      ? 'A11y: Partial'
                      : a11y.status === 'failed'
                        ? 'A11y: Unavailable'
                        : 'A11y: 0 rules'}
                </span>
              )}
              {resp && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                    hasRespIssues
                      ? 'bg-rose-50 text-rose-800 ring-rose-200'
                      : resp.status === 'partial' || resp.status === 'failed' || hasRespVerify
                        ? 'bg-amber-50 text-amber-800 ring-amber-200'
                        : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  }`}
                >
                  {hasRespIssues
                    ? `Resp: ${resp.uniqueDetectedIssueGroups} issue${resp.uniqueDetectedIssueGroups === 1 ? '' : 's'}`
                    : resp.status === 'partial'
                      ? 'Resp: Partial'
                      : resp.status === 'failed'
                        ? 'Resp: Unavailable'
                        : hasRespVerify
                          ? `Resp: ${resp.uniqueNeedsVerificationGroups} verify`
                          : 'Resp: 0 issues'}
                </span>
              )}
              {xb && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                    hasXbIssues
                      ? 'bg-rose-50 text-rose-800 ring-rose-200'
                      : xb.status === 'partial' || xb.status === 'failed' || hasXbVerify
                        ? 'bg-amber-50 text-amber-800 ring-amber-200'
                        : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  }`}
                >
                  {hasXbIssues
                    ? `XB: ${xb.uniqueDetectedIssueGroups} issue${xb.uniqueDetectedIssueGroups === 1 ? '' : 's'}`
                    : xb.status === 'partial'
                      ? 'XB: Partial'
                      : xb.status === 'failed'
                        ? 'XB: Unavailable'
                        : hasXbVerify
                          ? `XB: ${xb.uniqueNeedsVerificationGroups} verify`
                          : 'XB: 0 issues'}
                </span>
              )}
              {perf && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                    perf.status === 'partial' || perf.status === 'failed'
                      ? 'bg-amber-50 text-amber-800 ring-amber-200'
                      : perf.opportunityGroupCount > 0
                        ? 'bg-sky-50 text-sky-900 ring-sky-200'
                        : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  }`}
                >
                  {perf.status === 'partial'
                    ? 'Perf: Partial'
                    : perf.status === 'failed'
                      ? 'Perf: Unavailable'
                      : perf.singlePageScore !== null
                        ? `Perf: ${perf.singlePageScore}`
                        : perf.opportunityGroupCount > 0
                          ? `Perf: ${perf.opportunityGroupCount} opp`
                          : 'Perf: Done'}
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
              {run.moduleOutcomes?.overallSummary
                ? run.moduleOutcomes.overallSummary
                : (run.coverageSummary ?? fallbackMessage)}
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
