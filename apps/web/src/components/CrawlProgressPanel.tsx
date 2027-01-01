import { Loader2 } from 'lucide-react';
import type { CrawlLimitsSnapshot, CrawlProgress, ExecutionStage } from '@sitelens/shared';
import { formatBytes, formatDuration } from '../lib/format.js';

interface CrawlProgressPanelProps {
  progress: CrawlProgress;
  limits: CrawlLimitsSnapshot | null;
  currentStep: string;
}

const STAGES: Array<{ id: ExecutionStage; label: string }> = [
  { id: 'planning', label: 'Plan' },
  { id: 'primary_discovery', label: 'Discovery & A11y' },
  { id: 'link_checking', label: 'Link Check' },
  { id: 'responsive', label: 'Responsive' },
  { id: 'cross_browser', label: 'Cross-Browser' },
  { id: 'performance', label: 'Performance' },
  { id: 'aggregating', label: 'Aggregate' },
];

export function CrawlProgressPanel({ progress, limits, currentStep }: CrawlProgressPanelProps) {
  const stageIdx = Math.max(
    0,
    STAGES.findIndex((s) => s.id === progress.executionStage),
  );
  const reqPct =
    limits && limits.maxRequests > 0
      ? Math.min(100, Math.round((progress.requestsUsed / limits.maxRequests) * 100))
      : 0;

  return (
    <section
      aria-label="Live crawl progress"
      className="space-y-3 rounded-xl border border-teal-200 bg-white p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
          <span>{currentStep}</span>
        </div>
        <span className="font-mono text-xs text-slate-600">
          Elapsed: {formatDuration(progress.elapsedMs)}
          {limits ? ` / ${Math.round(limits.maxCrawlDurationMs / 1000)} s cap` : ''}
        </span>
      </div>

      {/* Deterministic Execution Stage Stepper */}
      <ol className="flex flex-wrap items-center gap-1.5 text-[11px]" aria-label="Execution stages">
        {STAGES.map((stage, idx) => {
          const active = idx === stageIdx;
          const done = idx < stageIdx || progress.executionStage === 'completed';
          return (
            <li
              key={stage.id}
              className={`rounded-full px-2.5 py-0.5 font-semibold ring-1 ${
                active
                  ? 'bg-teal-700 text-white ring-teal-700'
                  : done
                    ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                    : 'bg-slate-50 text-slate-600 ring-slate-200'
              }`}
            >
              {idx + 1}. {stage.label}
            </li>
          );
        })}
        {progress.activeViewportLabel && (
          <li className="rounded-full bg-sky-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-900 ring-1 ring-sky-200">
            {progress.activeViewportLabel}
          </li>
        )}
        {progress.activeEngine && (
          <li className="rounded-full bg-teal-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-teal-900 ring-1 ring-teal-200 capitalize">
            Engine: {progress.activeEngine}
          </li>
        )}
      </ol>

      {progress.currentPageUrl && (
        <div className="truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-700">
          Active page: {progress.currentPageUrl}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Metric label="Discovered" value={String(progress.pagesDiscovered)} />
        <Metric
          label="Primary Inspected"
          value={
            limits
              ? `${progress.pagesInspected} / ${limits.maxPagesAttempted}`
              : String(progress.pagesInspected)
          }
        />
        <Metric label="A11y Analyzed" value={String(progress.a11yAnalyzed)} />
        <Metric
          label="Responsive Combos"
          value={
            progress.responsivePlanned > 0
              ? `${progress.responsiveCompleted} / ${progress.responsivePlanned}`
              : '0'
          }
        />
        {(progress.crossBrowserPlanned ?? 0) > 0 && (
          <Metric
            label="Cross-Browser"
            value={`${progress.crossBrowserCompleted ?? 0} / ${progress.crossBrowserPlanned}`}
          />
        )}
        <Metric
          label="Links Checked"
          value={
            progress.totalUniqueLinks > 0
              ? `${progress.linksChecked} / ${progress.totalUniqueLinks}`
              : String(progress.linksChecked)
          }
        />
        <Metric
          label="Requests Used"
          value={
            limits
              ? `${progress.requestsUsed} / ${limits.maxRequests}`
              : String(progress.requestsUsed)
          }
        />
      </div>

      {limits && (
        <div className="space-y-1">
          <div className="flex justify-between text-[10px] text-slate-600">
            <span>Shared request budget consumption ({reqPct}% of cap)</span>
            <span className="font-mono">
              Remaining:{' '}
              {progress.remainingRequests ??
                Math.max(0, limits.maxRequests - progress.requestsUsed)}{' '}
              req ·{' '}
              {formatBytes(
                progress.remainingBytes ??
                  Math.max(0, limits.maxTransferBytes - progress.bytesTransferred),
              )}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full transition-all ${reqPct >= 90 ? 'bg-rose-600' : reqPct >= 70 ? 'bg-amber-500' : 'bg-teal-600'}`}
              style={{ width: `${reqPct}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
        <span>
          Core issue groups: <strong className="font-mono">{progress.detectedIssuesSoFar}</strong>
        </span>
        <span>
          Verify / Limits:{' '}
          <strong className="font-mono">
            {progress.potentialIssuesSoFar} / {progress.limitationsSoFar}
          </strong>
        </span>
        <span>
          Broken links: <strong className="font-mono">{progress.uniqueBrokenLinksSoFar}</strong>
        </span>
        <span>
          Transfer: <strong className="font-mono">{formatBytes(progress.bytesTransferred)}</strong>
        </span>
        <span>
          Screenshots:{' '}
          <strong className="font-mono">{formatBytes(progress.screenshotBytesStored)}</strong>
        </span>
        <span>
          robots.txt: <strong className="font-mono">{progress.robotsStatus}</strong>
        </span>
      </div>
      <p className="text-[10px] text-slate-600">
        Queue totals grow dynamically as pages are discovered — budget meter reflects configured cap
        usage, not an invented ETA or overall completion percentage.
      </p>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
      <div className="text-[10px] font-medium tracking-wide text-slate-600 uppercase">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">{value}</div>
    </div>
  );
}
