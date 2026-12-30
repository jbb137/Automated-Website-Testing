import { Loader2 } from 'lucide-react';
import type { CrawlLimitsSnapshot, CrawlProgress } from '@sitelens/shared';
import { formatBytes, formatDuration } from '../lib/format.js';

interface CrawlProgressPanelProps {
  progress: CrawlProgress;
  limits: CrawlLimitsSnapshot | null;
  currentStep: string;
}

export function CrawlProgressPanel({ progress, limits, currentStep }: CrawlProgressPanelProps) {
  return (
    <section
      aria-label="Live crawl progress"
      className="rounded-xl border border-teal-200 bg-white p-4 shadow-xs"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
          <span>{currentStep}</span>
        </div>
        <span className="font-mono text-xs text-slate-500">
          Elapsed: {formatDuration(progress.elapsedMs)}
          {limits ? ` / ${Math.round(limits.maxCrawlDurationMs / 1000)} s cap` : ''}
        </span>
      </div>

      {progress.currentPageUrl && (
        <div className="mb-3 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-700">
          Active page: {progress.currentPageUrl}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
        <Metric label="Discovered" value={String(progress.pagesDiscovered)} />
        <Metric
          label="Attempted"
          value={
            limits
              ? `${progress.pagesAttempted} / ${limits.maxPagesAttempted}`
              : String(progress.pagesAttempted)
          }
        />
        <Metric label="Inspected" value={String(progress.pagesInspected)} />
        <Metric
          label={progress.pagesUnattempted > 0 ? 'Unattempted' : 'Pending Queue'}
          value={String(
            progress.pagesUnattempted > 0 ? progress.pagesUnattempted : progress.pagesPending,
          )}
        />
        <Metric
          label="Failed / Skipped"
          value={`${progress.pagesFailed} / ${progress.pagesSkipped}`}
        />
        <Metric
          label="Links Checked"
          value={
            progress.totalUniqueLinks > 0
              ? `${progress.linksChecked} / ${progress.totalUniqueLinks}`
              : String(progress.linksChecked)
          }
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
        <span>
          Detected issue groups so far:{' '}
          <strong className="font-mono">{progress.detectedIssuesSoFar}</strong>
        </span>
        <span>
          Verify / Limits:{' '}
          <strong className="font-mono">
            {progress.potentialIssuesSoFar} / {progress.limitationsSoFar}
          </strong>
        </span>
        <span>
          Unique broken links so far:{' '}
          <strong className="font-mono">{progress.uniqueBrokenLinksSoFar}</strong>
        </span>
        <span>
          Requests:{' '}
          <strong className="font-mono">
            {progress.requestsUsed}
            {limits ? ` / ${limits.maxRequests}` : ''}
          </strong>
        </span>
        <span>
          Transfer: <strong className="font-mono">{formatBytes(progress.bytesTransferred)}</strong>
        </span>
        <span>
          robots.txt: <strong className="font-mono">{progress.robotsStatus}</strong>
        </span>
      </div>
      <p className="mt-1.5 text-[10px] text-slate-400">
        Queue totals grow dynamically as pages are discovered — no estimated completion percentage
        or ETA is fabricated.
      </p>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
      <div className="text-[10px] font-medium tracking-wide text-slate-500 uppercase">{label}</div>
      <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">{value}</div>
    </div>
  );
}
