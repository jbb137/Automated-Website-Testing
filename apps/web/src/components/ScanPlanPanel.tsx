import { CheckCircle2, Gauge, Layers, ShieldAlert } from 'lucide-react';
import type { RunRecord } from '@sitelens/shared';
import { formatBytes } from '../lib/format.js';

interface ScanPlanPanelProps {
  run: RunRecord;
}

const MODULE_LABELS: Record<string, string> = {
  core: 'Core Diagnostics',
  links: 'Broken Links',
  accessibility: 'Accessibility (axe-core)',
  responsive: 'Responsive Viewports',
  cross_browser: 'Cross-Browser Engines',
};

export function ScanPlanPanel({ run }: ScanPlanPanelProps) {
  const plan = run.scanPlanRequested;
  const covs = run.moduleCoverageSummaries ?? [];
  const acc = run.resourceAccounting ?? run.crawlProgress?.resourceAccounting ?? null;

  if (!plan && covs.length === 0 && !acc) {
    return null;
  }

  return (
    <section
      aria-label="Inspection plan and resource accounting"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-teal-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Inspection Plan &amp; Resource Accounting
          </h3>
          {plan && (
            <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200">
              {plan.strategyLabel}
            </span>
          )}
        </div>
        {plan && (
          <div className="text-[11px] text-slate-600">
            Global cap: <strong className="font-mono">{plan.maxRequests.toLocaleString()}</strong>{' '}
            req · <strong className="font-mono">{formatBytes(plan.maxTransferBytes)}</strong> ·{' '}
            <strong className="font-mono">{Math.round(plan.maxCrawlDurationMs / 1000)}s</strong>
          </div>
        )}
      </div>

      {covs.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {covs.map((cov) => {
            const tone = !cov.enabled
              ? 'border-slate-200 bg-slate-50/70'
              : cov.unattempted > 0
                ? 'border-amber-200 bg-amber-50/60'
                : cov.isSampled
                  ? 'border-sky-200 bg-sky-50/60'
                  : 'border-emerald-200 bg-emerald-50/60';
            const badgeText = !cov.enabled
              ? 'Disabled'
              : cov.unattempted > 0
                ? 'Partial'
                : cov.isSampled
                  ? 'Sampled Plan Done'
                  : cov.completedPlan
                    ? 'Plan Completed'
                    : 'Incomplete';
            const badgeClass = !cov.enabled
              ? 'bg-slate-100 text-slate-600 ring-slate-200'
              : cov.unattempted > 0
                ? 'bg-amber-100 text-amber-900 ring-amber-300'
                : cov.isSampled
                  ? 'bg-sky-100 text-sky-900 ring-sky-300'
                  : 'bg-emerald-100 text-emerald-900 ring-emerald-300';
            return (
              <div key={cov.moduleId} className={`rounded-lg border p-3 text-xs ${tone}`}>
                <div className="mb-1 flex items-center justify-between gap-1.5">
                  <span className="font-semibold text-slate-900">
                    {MODULE_LABELS[cov.moduleId] ?? cov.moduleId}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${badgeClass}`}
                  >
                    {badgeText}
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-slate-700">{cov.statusLabel}</p>
                {cov.enabled && (
                  <div className="mt-2 grid grid-cols-3 gap-1 border-t border-slate-200/70 pt-1.5 font-mono text-[10px] text-slate-600">
                    <span>Disc: {cov.discovered}</span>
                    <span>Sel: {cov.selected}</span>
                    <span>Done: {cov.analyzed}</span>
                    <span>Skip: {cov.skipped}</span>
                    <span>Excl: {cov.intentionallyExcluded}</span>
                    <span>Unatt: {cov.unattempted}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {plan && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-teal-700" />
          <span>
            <strong>Budget reservations:</strong> Primary{' '}
            <span className="font-mono">{plan.budgetReservations.primaryDiscoveryAllowance}</span> ·
            Links <span className="font-mono">{plan.budgetReservations.linkCheckingReserve}</span> ·
            Responsive{' '}
            <span className="font-mono">{plan.budgetReservations.responsiveReserve}</span> ·
            Cross-Browser{' '}
            <span className="font-mono">{plan.budgetReservations.crossBrowserReserve ?? 0}</span>{' '}
            <span className="text-slate-600">({plan.budgetReservations.redistributionPolicy})</span>
          </span>
        </div>
      )}

      {acc && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Gauge className="h-3.5 w-3.5 text-teal-700" />
            <span>Measured Resource Accounting</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <AccCell
              label="Budget Units"
              value={`${acc.budgetUnitsConsumed.toLocaleString()} / ${acc.maxBudgetUnits.toLocaleString()}`}
            />
            <AccCell
              label="Top-Level Navs"
              value={acc.topLevelNavigationAttempts.toLocaleString()}
            />
            <AccCell
              label="Browser Routed / Allowed"
              value={`${acc.routedRequestAttempts} / ${acc.browserAllowedRequests}`}
            />
            <AccCell
              label="Blocked Before Send"
              value={acc.browserBlockedBeforeSend.toLocaleString()}
            />
            <AccCell
              label="HTTP Responses Obs."
              value={acc.observedHttpResponses.toLocaleString()}
            />
            <AccCell
              label="Transfer / Screenshots"
              value={`${formatBytes(acc.bytesTransferred)} / ${formatBytes(acc.screenshotBytesStored)}`}
            />
          </div>
          <div className="flex items-start gap-1.5 text-[11px] text-slate-600">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span>
              Proxy connections:{' '}
              <strong className="font-mono">{acc.proxyConnectionsAccepted}</strong> accepted /{' '}
              <strong className="font-mono">{acc.proxyConnectionsBlocked}</strong> blocked · Guarded
              fetch: <strong className="font-mono">{acc.guardedFetchAttempts}</strong> · Redirect
              hops: <strong className="font-mono">{acc.redirectHopsFollowed}</strong> · Retries:{' '}
              <strong className="font-mono">{acc.retryAttempts}</strong>. {acc.proxyVisibilityNote}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

function AccCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2">
      <div className="text-[10px] font-medium tracking-wide text-slate-600 uppercase">{label}</div>
      <div className="mt-0.5 font-mono text-xs font-bold text-slate-900">{value}</div>
    </div>
  );
}
