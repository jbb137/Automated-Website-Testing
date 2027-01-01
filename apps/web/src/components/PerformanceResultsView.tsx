import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Gauge,
  Info,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import {
  PERFORMANCE_INP_NOTE,
  PERFORMANCE_LAB_DISCLAIMER,
  type PerformanceOpportunityCategory,
  type PerformancePageProfileCell,
  type PerformanceProfileId,
  type PerformanceRating,
  type PerformanceRunPayload,
  type RunRecord,
} from '@sitelens/shared';
import { fetchPerformanceReport } from '../lib/api.js';
import { formatDuration } from '../lib/format.js';

interface PerformanceResultsViewProps {
  run: RunRecord;
  isRunning: boolean;
}

type PerfTab = 'overview' | 'pages' | 'opportunities' | 'resources' | 'waterfall' | 'methodology';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMetricVal(val: number | null, unit: 'ms' | 'score' | 'count'): string {
  if (val === null || !Number.isFinite(val)) return '—';
  if (unit === 'ms') return `${Math.round(val).toLocaleString()} ms`;
  if (unit === 'score') return val.toFixed(3);
  return String(Math.round(val));
}

function ratingBadgeClasses(rating: PerformanceRating): string {
  switch (rating) {
    case 'within_reference':
      return 'bg-emerald-50 text-emerald-800 ring-emerald-200';
    case 'needs_improvement':
      return 'bg-amber-50 text-amber-800 ring-amber-200';
    case 'poor':
      return 'bg-rose-50 text-rose-800 ring-rose-200';
    case 'opportunity':
      return 'bg-sky-50 text-sky-900 ring-sky-200';
    case 'needs_verification':
      return 'bg-amber-50 text-amber-900 ring-amber-200';
    case 'scan_limitation':
      return 'bg-slate-100 text-slate-700 ring-slate-300';
    default:
      return 'bg-slate-50 text-slate-600 ring-slate-200';
  }
}

function ratingLabel(rating: PerformanceRating): string {
  switch (rating) {
    case 'within_reference':
      return 'Within Ref';
    case 'needs_improvement':
      return 'Needs Impr.';
    case 'poor':
      return 'Poor Lab';
    case 'opportunity':
      return 'Opportunity';
    case 'needs_verification':
      return 'Needs Verify';
    case 'scan_limitation':
      return 'Limitation';
    default:
      return 'Unavailable';
  }
}

function categoryLabel(cat: PerformanceOpportunityCategory): string {
  switch (cat) {
    case 'images':
      return 'Images';
    case 'javascript':
      return 'JavaScript';
    case 'css':
      return 'CSS';
    case 'fonts':
      return 'Fonts';
    case 'delivery_caching':
      return 'Delivery & Cache';
    case 'third_party':
      return 'Third-Party';
    case 'layout_stability':
      return 'Layout Stability';
    case 'loading':
      return 'Loading';
    case 'policy_limitation':
      return 'Policy Limitation';
    default:
      return 'Other';
  }
}

function profileLabel(id: PerformanceProfileId, mode: 'lightweight' | 'detailed'): string {
  if (mode === 'lightweight') return 'Primary (Unthrottled)';
  return id === 'desktop' ? 'Desktop Lab' : 'Mobile Lab';
}

export function PerformanceResultsView({ run, isRunning }: PerformanceResultsViewProps) {
  const summary = run.performanceSummary;
  const [reportState, setReportState] = useState<{
    runId: string;
    payload: PerformanceRunPayload | null;
    error: string | null;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<PerfTab>('overview');

  const [selectedCellIdx, setSelectedCellIdx] = useState(0);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);

  // Opportunity filters
  const [oppCategory, setOppCategory] = useState('all');
  const [oppClass, setOppClass] = useState('all');
  const [oppProfile, setOppProfile] = useState('all');
  const [oppSeverity, setOppSeverity] = useState('all');
  const [oppPage, setOppPage] = useState('all');
  const [oppQuery, setOppQuery] = useState('');

  // Resource / waterfall filters
  const [resTypeFilter, setResTypeFilter] = useState('all');
  const [resPartyFilter, setResPartyFilter] = useState('all');
  const [resSort, setResSort] = useState<'start' | 'duration' | 'size'>('duration');

  const runIsTerminal =
    run.executionStatus === 'completed' ||
    run.executionStatus === 'cancelled' ||
    run.executionStatus === 'interrupted' ||
    run.executionStatus === 'engine_error';

  const payload = reportState?.runId === run.id ? reportState.payload : null;
  const error = reportState?.runId === run.id ? reportState.error : null;
  const loading = Boolean(
    summary && summary.status !== 'not_run' && runIsTerminal && reportState?.runId !== run.id,
  );

  useEffect(() => {
    if (!summary || summary.status === 'not_run' || !runIsTerminal) {
      return;
    }
    let cancelled = false;
    fetchPerformanceReport(run.id)
      .then((res) => {
        if (!cancelled) {
          setReportState({ runId: run.id, payload: res, error: null });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setReportState({
            runId: run.id,
            payload: null,
            error: err instanceof Error ? err.message : 'Unable to load performance report.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, summary, runIsTerminal]);

  const cells: PerformancePageProfileCell[] = useMemo(() => payload?.cells ?? [], [payload]);
  const activeCell = cells[selectedCellIdx] ?? cells[0] ?? null;

  const filteredGroups = useMemo(() => {
    const all = payload?.groups ?? [];
    const q = oppQuery.trim().toLowerCase();
    return all.filter((g) => {
      if (oppCategory !== 'all' && g.category !== oppCategory) return false;
      if (oppClass !== 'all' && g.classification !== oppClass) return false;
      if (oppProfile !== 'all' && !g.affectedProfiles.includes(oppProfile as PerformanceProfileId))
        return false;
      if (oppSeverity !== 'all' && g.severity !== oppSeverity) return false;
      if (oppPage !== 'all' && !g.affectedPages.includes(oppPage)) return false;
      if (
        q &&
        !`${g.auditId} ${g.title} ${g.description} ${g.sampleResources.join(' ')}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [payload, oppCategory, oppClass, oppProfile, oppSeverity, oppPage, oppQuery]);

  const filteredResources = useMemo(() => {
    const list = activeCell?.resources ?? [];
    const filtered = list.filter((r) => {
      if (resTypeFilter !== 'all' && r.resourceType !== resTypeFilter) return false;
      if (resPartyFilter === 'first' && !r.isFirstParty) return false;
      if (resPartyFilter === 'third' && r.isFirstParty) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (resSort === 'size') return (b.transferSizeBytes ?? -1) - (a.transferSizeBytes ?? -1);
      if (resSort === 'duration') return (b.durationMs ?? -1) - (a.durationMs ?? -1);
      return (
        (a.startTimeMs ?? Number.MAX_SAFE_INTEGER) - (b.startTimeMs ?? Number.MAX_SAFE_INTEGER)
      );
    });
  }, [activeCell, resTypeFilter, resPartyFilter, resSort]);

  const waterfallMaxMs = useMemo(() => {
    const list = activeCell?.resources ?? [];
    let max = 0;
    for (const r of list) {
      if (r.endTimeMs !== null && r.endTimeMs > max) max = r.endTimeMs;
      else if (
        r.startTimeMs !== null &&
        r.durationMs !== null &&
        r.startTimeMs + r.durationMs > max
      ) {
        max = r.startTimeMs + r.durationMs;
      }
    }
    return Math.max(max, 100);
  }, [activeCell]);

  if (!summary || summary.status === 'not_run') {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <Gauge className="mb-2 h-7 w-7 text-slate-400" />
        <h3 className="text-sm font-semibold text-slate-900">Performance analysis not performed</h3>
        <p className="mt-1 max-w-md text-xs text-slate-600">
          Enable <strong>Include Performance Analysis</strong> when launching a scan to collect
          lightweight zero-extra-request timings or guarded Lighthouse 13 lab audits.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Lab vs Field Disclaimer */}
      <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-xs text-sky-950">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" />
        <div>
          <strong>Controlled Laboratory Measurements:</strong> {PERFORMANCE_LAB_DISCLAIMER}{' '}
          <span className="text-sky-900">
            Mode: <strong className="capitalize">{summary.mode}</strong> · Profiles:{' '}
            <strong>{summary.profilesSelected.join(', ') || 'desktop'}</strong>
            {summary.lighthouseVersion ? ` · Lighthouse ${summary.lighthouseVersion}` : ''}
            {summary.chromiumVersion ? ` · Chromium ${summary.chromiumVersion}` : ''}.
          </span>
        </div>
      </div>

      {/* KPI Row */}
      <section
        aria-label="Performance summary metrics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Performance Score</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.singlePageScore !== null ? (
              <span>
                {summary.singlePageScore}
                <span className="text-sm font-normal text-slate-500"> / 100</span>
              </span>
            ) : (
              <span className="text-base text-slate-600">
                {summary.mode === 'lightweight'
                  ? 'N/A (Lightweight)'
                  : summary.selectedPages > 1
                    ? 'Per-page only'
                    : summary.singlePageScoreStatus}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.mode === 'detailed'
              ? `Status: ${summary.singlePageScoreStatus} (never 0 on fail)`
              : 'Zero invented scores'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Audits Done / Planned</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.completedCombinations}
            <span className="text-sm font-normal text-slate-500">
              {' '}
              / {summary.plannedCombinations}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.primaryNavigationsReused} reused · {summary.additionalAuditNavigations} extra
            navs
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Pages Analyzed</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.fullyAnalyzedPages}
            <span className="text-sm font-normal text-slate-500"> / {summary.selectedPages}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.partiallyAnalyzedPages} partial · {summary.unattemptedPages} unattempted
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Opportunities</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {summary.opportunityGroupCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {summary.needsVerificationCount} verify · {summary.limitationCount} limit
            {summary.limitationCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Duration &amp; Evidence</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900">
            {formatDuration(summary.durationMs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {formatBytes(summary.evidenceBytesStored)} / {formatBytes(summary.maxEvidenceBytes)}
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

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Performance analysis views"
        className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2"
      >
        {(
          [
            ['overview', 'Overview'],
            ['pages', `Pages & Profiles (${cells.length})`],
            ['opportunities', `Opportunities (${payload?.groups.length ?? 0})`],
            ['resources', `Resources (${activeCell?.resources.length ?? 0})`],
            ['waterfall', 'Network Waterfall'],
            ['methodology', 'Methodology'],
          ] as Array<[PerfTab, string]>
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
          Performance results finalize once all selected audit checks complete.
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
          Loading performance report...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      ) : !payload ? null : (
        <>
          {/* Selector bar when multiple cells exist */}
          {(activeTab === 'overview' || activeTab === 'resources' || activeTab === 'waterfall') &&
            cells.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs">
                <label htmlFor="perf-cell-select" className="font-semibold text-slate-700">
                  Inspect page / profile:
                </label>
                <select
                  id="perf-cell-select"
                  value={selectedCellIdx}
                  onChange={(e) => setSelectedCellIdx(Number(e.target.value))}
                  className="max-w-lg rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  {cells.map((c, idx) => (
                    <option key={`${c.pageUrl}-${c.profile}-${idx}`} value={idx}>
                      {profileLabel(c.profile, c.mode)} — {c.pageUrl}
                      {c.score !== null ? ` (Score: ${c.score})` : ` (${c.executionStatus})`}
                    </option>
                  ))}
                </select>
              </div>
            )}

          {/* OVERVIEW TAB */}
          {activeTab === 'overview' && activeCell && (
            <section className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {profileLabel(activeCell.profile, activeCell.mode)} —{' '}
                      <span className="font-mono text-xs text-slate-700">{activeCell.pageUrl}</span>
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">{activeCell.provenanceNote}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {activeCell.score !== null ? (
                      <span className="rounded-full bg-teal-50 px-3 py-1 font-mono text-sm font-bold text-teal-900 ring-1 ring-teal-200">
                        Score: {activeCell.score}
                        {activeCell.scoreRange
                          ? ` (${activeCell.scoreRange[0]}–${activeCell.scoreRange[1]})`
                          : ''}
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700 ring-1 ring-slate-200">
                        {activeCell.mode === 'lightweight'
                          ? 'N/A (Lightweight)'
                          : `Score: ${activeCell.scoreStatus}`}
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 capitalize">
                      {activeCell.executionStatus}
                    </span>
                  </div>
                </div>
                {activeCell.scoreNote && (
                  <p className="mt-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                    {activeCell.scoreNote}
                  </p>
                )}

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {activeCell.metrics.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700">{m.label}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${ratingBadgeClasses(m.rating)}`}
                        >
                          {ratingLabel(m.rating)}
                        </span>
                      </div>
                      <div className="mt-1.5 font-mono text-lg font-bold text-slate-900">
                        {formatMetricVal(m.value, m.unit)}
                      </div>
                      <div className="mt-1 text-[10px] text-slate-600">
                        {m.provenance.replace(/_/g, ' ')}
                      </div>
                      {m.note && <div className="mt-1 text-[10px] text-slate-600">{m.note}</div>}
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[11px] text-slate-600">{PERFORMANCE_INP_NOTE}</p>
              </div>

              {(activeCell.lcpElementSnippet || activeCell.layoutShifts.length > 0) && (
                <div className="grid gap-4 lg:grid-cols-2">
                  {activeCell.lcpElementSnippet && (
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Largest Contentful Paint Element (Sanitized)
                      </h4>
                      <pre
                        tabIndex={0}
                        role="region"
                        aria-label="Sanitized LCP element HTML excerpt"
                        className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-800 focus:ring-2 focus:ring-teal-600 focus:outline-none"
                      >
                        {activeCell.lcpElementSnippet}
                      </pre>
                    </div>
                  )}
                  {activeCell.layoutShifts.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Observed Layout Shift Entries ({activeCell.layoutShifts.length})
                      </h4>
                      <ul className="mt-2 space-y-1.5 text-[11px] text-slate-700">
                        {activeCell.layoutShifts.slice(0, 6).map((s, idx) => (
                          <li
                            key={idx}
                            className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5"
                          >
                            <span className="font-mono font-semibold">+{s.value.toFixed(4)}</span>
                            {s.targetSelector ? ` · ${s.targetSelector}` : ''}
                            {s.startTimeMs > 0 ? ` @ ${Math.round(s.startTimeMs)} ms` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {activeCell.filmstrip.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <h4 className="text-xs font-semibold text-slate-900">
                    Lighthouse Loading Filmstrip ({activeCell.filmstrip.length} bounded frames)
                  </h4>
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Lighthouse loading filmstrip frames"
                    className="mt-3 flex gap-2 overflow-x-auto pb-1 focus:ring-2 focus:ring-teal-600 focus:outline-none"
                  >
                    {activeCell.filmstrip.map((f, idx) => (
                      <div
                        key={idx}
                        className="shrink-0 rounded border border-slate-200 bg-slate-50 p-1 text-center"
                      >
                        <img
                          src={f.dataUri}
                          alt={`Loading frame at ${Math.round(f.timingMs)} milliseconds`}
                          className="h-24 w-auto rounded object-contain"
                        />
                        <div className="mt-1 font-mono text-[10px] text-slate-600">
                          {Math.round(f.timingMs)} ms
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* PAGES & PROFILES TAB */}
          {activeTab === 'pages' && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div
                tabIndex={0}
                className="overflow-x-auto focus:ring-2 focus:ring-teal-600 focus:outline-none"
              >
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Page</th>
                      <th className="px-3 py-2">Profile</th>
                      <th className="px-3 py-2">Score</th>
                      <th className="px-3 py-2">LCP</th>
                      <th className="px-3 py-2">TBT</th>
                      <th className="px-3 py-2">CLS</th>
                      <th className="px-3 py-2">Transfer</th>
                      <th className="px-3 py-2">Reqs</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cells.map((c, idx) => {
                      const mv = (id: string) => c.metrics.find((m) => m.id === id);
                      return (
                        <tr key={`${c.pageUrl}-${c.profile}-${idx}`} className="hover:bg-slate-50">
                          <td className="max-w-xs truncate px-3 py-2 font-mono text-[11px] text-slate-900">
                            {c.pageUrl}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                            {profileLabel(c.profile, c.mode)}
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                            {c.score !== null ? c.score : c.scoreStatus}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-800">
                            {formatMetricVal(mv('lcp')?.value ?? null, 'ms')}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-800">
                            {formatMetricVal(mv('tbt')?.value ?? null, 'ms')}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-800">
                            {formatMetricVal(mv('cls')?.value ?? null, 'score')}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-700">
                            {formatBytes(c.resourceBreakdown.totalTransferBytes)}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-700">
                            {c.resourceBreakdown.totalRequests}
                          </td>
                          <td className="px-3 py-2 capitalize text-slate-700">
                            {c.executionStatus}
                          </td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCellIdx(idx);
                                setActiveTab('overview');
                              }}
                              className="font-semibold text-teal-800 hover:underline"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* OPPORTUNITIES TAB */}
          {activeTab === 'opportunities' && (
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter opportunities by category"
                  value={oppCategory}
                  onChange={(e) => setOppCategory(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All categories</option>
                  {(
                    [
                      'images',
                      'javascript',
                      'css',
                      'fonts',
                      'delivery_caching',
                      'third_party',
                      'layout_stability',
                      'loading',
                      'policy_limitation',
                    ] as PerformanceOpportunityCategory[]
                  ).map((cat) => (
                    <option key={cat} value={cat}>
                      {categoryLabel(cat)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter opportunities by classification"
                  value={oppClass}
                  onChange={(e) => setOppClass(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All classifications</option>
                  <option value="informational">Opportunities</option>
                  <option value="potential_issue">Needs Verification</option>
                  <option value="scan_limitation">Scan Limitations</option>
                </select>
                <select
                  aria-label="Filter opportunities by profile"
                  value={oppProfile}
                  onChange={(e) => setOppProfile(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All profiles</option>
                  <option value="desktop">Desktop</option>
                  <option value="mobile">Mobile</option>
                </select>
                <select
                  aria-label="Filter opportunities by severity"
                  value={oppSeverity}
                  onChange={(e) => setOppSeverity(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="all">All severities</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                  <option value="info">Info</option>
                </select>
                {payload.pages.length > 1 && (
                  <select
                    aria-label="Filter opportunities by page"
                    value={oppPage}
                    onChange={(e) => setOppPage(e.target.value)}
                    className="max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="all">All pages</option>
                    {payload.pages.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="search"
                  aria-label="Search opportunities"
                  value={oppQuery}
                  onChange={(e) => setOppQuery(e.target.value)}
                  placeholder="Search opportunities..."
                  className="min-w-48 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>

              {filteredGroups.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 py-10 text-center text-xs text-slate-600">
                  No optimization opportunities or performance limitations match the current
                  filters.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredGroups.map((g) => {
                    const expanded = expandedGroupId === g.groupId;
                    return (
                      <article
                        key={g.groupId}
                        className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedGroupId(expanded ? null : g.groupId)}
                          aria-expanded={expanded}
                          className="flex w-full items-start gap-2.5 px-4 py-3 text-left hover:bg-slate-50"
                        >
                          {expanded ? (
                            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                          ) : (
                            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span
                                className={`rounded-full px-2 py-0.5 font-semibold ring-1 ${ratingBadgeClasses(g.rating)}`}
                              >
                                {ratingLabel(g.rating)}
                              </span>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                                {categoryLabel(g.category)}
                              </span>
                              <span className="font-mono text-[10px] text-slate-600">
                                {g.severity.toUpperCase()}
                              </span>
                              <span className="text-slate-600">
                                {g.occurrenceCount} occ · {g.affectedPages.length} page
                                {g.affectedPages.length === 1 ? '' : 's'}
                              </span>
                              {g.maxEstimatedSavingsBytes ? (
                                <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] text-teal-900">
                                  est. up to {formatBytes(g.maxEstimatedSavingsBytes)}
                                </span>
                              ) : null}
                              {g.maxEstimatedSavingsMs ? (
                                <span className="rounded bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] text-teal-900">
                                  est. up to {Math.round(g.maxEstimatedSavingsMs)} ms
                                </span>
                              ) : null}
                            </div>
                            <div className="text-sm font-semibold text-slate-900">{g.title}</div>
                            <div className="text-xs text-slate-600">{g.description}</div>
                          </div>
                        </button>
                        {expanded && (
                          <div className="space-y-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs">
                            <div className="grid gap-3 md:grid-cols-2">
                              <div>
                                <div className="font-semibold text-slate-800">
                                  Why it may matter
                                </div>
                                <p className="mt-0.5 text-slate-700">{g.whyItMayMatter}</p>
                              </div>
                              <div>
                                <div className="font-semibold text-slate-800">
                                  Suggested investigation
                                </div>
                                <p className="mt-0.5 text-slate-700">{g.suggestedInvestigation}</p>
                              </div>
                            </div>
                            {g.correlatedCoreHint && (
                              <div className="flex items-start gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-950">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" />
                                <span>{g.correlatedCoreHint}</span>
                              </div>
                            )}
                            {g.limitations.length > 0 && (
                              <div className="text-[11px] text-amber-900">
                                Limitations: {g.limitations.join(' ')}
                              </div>
                            )}
                            <div className="space-y-1.5">
                              {g.occurrences.map((occ, idx) => (
                                <div
                                  key={idx}
                                  className="rounded border border-slate-200 bg-white px-3 py-2 text-[11px]"
                                >
                                  <div className="font-mono font-semibold text-slate-900">
                                    {occ.profile} ({occ.mode}) · {occ.pageUrl}
                                    {occ.displayValue ? ` — ${occ.displayValue}` : ''}
                                  </div>
                                  {occ.evidenceItems.length > 0 && (
                                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-700">
                                      {occ.evidenceItems.map((it, i) => (
                                        <li key={i} className="break-all font-mono text-[10px]">
                                          {it}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              ))}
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

          {/* RESOURCES TAB */}
          {activeTab === 'resources' && activeCell && (
            <section className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-7">
                {(
                  [
                    ['document', 'Document'],
                    ['script', 'JavaScript'],
                    ['stylesheet', 'CSS'],
                    ['image', 'Images'],
                    ['font', 'Fonts'],
                    ['other', 'Other'],
                    ['thirdParty', '3rd-Party'],
                  ] as const
                ).map(([key, label]) => {
                  const b = activeCell.resourceBreakdown[key];
                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xs"
                    >
                      <div className="font-semibold text-slate-600">{label}</div>
                      <div className="mt-1 font-mono text-sm font-bold text-slate-900">
                        {formatBytes(b.transferBytes)}
                      </div>
                      <div className="text-[10px] text-slate-600">
                        {b.requests} req{b.requests === 1 ? '' : 's'}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter resources by type"
                      value={resTypeFilter}
                      onChange={(e) => setResTypeFilter(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      <option value="all">All types</option>
                      <option value="document">Document</option>
                      <option value="script">JavaScript</option>
                      <option value="stylesheet">CSS</option>
                      <option value="image">Image</option>
                      <option value="font">Font</option>
                      <option value="other">Other</option>
                    </select>
                    <select
                      aria-label="Filter resources by party"
                      value={resPartyFilter}
                      onChange={(e) => setResPartyFilter(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      <option value="all">1st + 3rd party</option>
                      <option value="first">First-party only</option>
                      <option value="third">Third-party only</option>
                    </select>
                    <select
                      aria-label="Sort resources"
                      value={resSort}
                      onChange={(e) => setResSort(e.target.value as 'start' | 'duration' | 'size')}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      <option value="size">Sort by transfer size</option>
                      <option value="duration">Sort by duration</option>
                      <option value="start">Sort by start time</option>
                    </select>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Total: <strong>{activeCell.resourceBreakdown.totalRequests}</strong> req ·{' '}
                    <strong>{formatBytes(activeCell.resourceBreakdown.totalTransferBytes)}</strong>{' '}
                    transfer ·{' '}
                    <strong>{formatBytes(activeCell.resourceBreakdown.totalDecodedBytes)}</strong>{' '}
                    decoded
                    {activeCell.resourceBreakdown.unavailableSizeCount > 0
                      ? ` · ${activeCell.resourceBreakdown.unavailableSizeCount} size unavailable`
                      : ''}
                  </div>
                </div>
                {activeCell.resourcesTruncated && (
                  <p className="text-[11px] text-amber-800">
                    Summarized inventory capped at 250 entries; additional requests omitted.
                  </p>
                )}
                <div
                  tabIndex={0}
                  className="overflow-x-auto focus:ring-2 focus:ring-teal-600 focus:outline-none"
                >
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50 font-semibold text-slate-600">
                      <tr>
                        <th className="px-2.5 py-2">Resource</th>
                        <th className="px-2.5 py-2">Type</th>
                        <th className="px-2.5 py-2">Party</th>
                        <th className="px-2.5 py-2">Outcome</th>
                        <th className="px-2.5 py-2">HTTP</th>
                        <th className="px-2.5 py-2">Transfer</th>
                        <th className="px-2.5 py-2">Decoded</th>
                        <th className="px-2.5 py-2">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredResources.map((r, idx) => (
                        <tr key={`${r.url}-${idx}`} className="hover:bg-slate-50">
                          <td className="max-w-sm truncate px-2.5 py-1.5 font-mono text-[10px] text-slate-900">
                            {r.url}
                          </td>
                          <td className="px-2.5 py-1.5 capitalize text-slate-700">
                            {r.resourceType}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-700">
                            {r.isFirstParty ? '1st' : '3rd'}
                          </td>
                          <td className="px-2.5 py-1.5 capitalize text-slate-700">{r.outcome}</td>
                          <td className="px-2.5 py-1.5 font-mono text-slate-700">
                            {r.httpStatus ?? '—'}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-slate-800">
                            {r.sizeUnavailable ? 'Unavailable' : formatBytes(r.transferSizeBytes)}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-slate-700">
                            {r.sizeUnavailable
                              ? 'Unavailable'
                              : formatBytes(r.decodedBodySizeBytes)}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-slate-700">
                            {r.durationMs !== null ? `${Math.round(r.durationMs)} ms` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* WATERFALL TAB */}
          {activeTab === 'waterfall' && activeCell && (
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    Relative Network Waterfall (0 – {Math.round(waterfallMaxMs)} ms)
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Source: <code>{activeCell.waterfallTimelineSource}</code> · Unknown durations
                    are marked rather than rendered as 0 ms.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Filter waterfall by type"
                    value={resTypeFilter}
                    onChange={(e) => setResTypeFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="all">All types</option>
                    <option value="document">Document</option>
                    <option value="script">JavaScript</option>
                    <option value="stylesheet">CSS</option>
                    <option value="image">Image</option>
                    <option value="font">Font</option>
                    <option value="other">Other</option>
                  </select>
                  <select
                    aria-label="Filter waterfall by party"
                    value={resPartyFilter}
                    onChange={(e) => setResPartyFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="all">1st + 3rd party</option>
                    <option value="first">1st party</option>
                    <option value="third">3rd party</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                {filteredResources
                  .slice()
                  .sort(
                    (a, b) =>
                      (a.startTimeMs ?? Number.MAX_SAFE_INTEGER) -
                      (b.startTimeMs ?? Number.MAX_SAFE_INTEGER),
                  )
                  .map((r, idx) => {
                    const hasTiming = r.startTimeMs !== null && r.durationMs !== null;
                    const leftPct = hasTiming
                      ? Math.min(98, (r.startTimeMs! / waterfallMaxMs) * 100)
                      : 0;
                    const widthPct = hasTiming
                      ? Math.max(
                          1.2,
                          Math.min(100 - leftPct, (r.durationMs! / waterfallMaxMs) * 100),
                        )
                      : 0;
                    const barColor =
                      r.outcome === 'blocked'
                        ? 'bg-slate-400'
                        : r.outcome === 'http_error' || r.outcome === 'failed'
                          ? 'bg-rose-500'
                          : r.resourceType === 'document'
                            ? 'bg-teal-700'
                            : r.resourceType === 'script'
                              ? 'bg-amber-500'
                              : r.resourceType === 'stylesheet'
                                ? 'bg-sky-600'
                                : r.resourceType === 'image'
                                  ? 'bg-emerald-600'
                                  : 'bg-slate-600';
                    let shortLabel: string;
                    try {
                      const u = new URL(r.url);
                      shortLabel = u.pathname + (u.search ? '?…' : '');
                    } catch {
                      shortLabel = r.url;
                    }
                    return (
                      <div
                        key={`${r.url}-wf-${idx}`}
                        className="grid grid-cols-[minmax(140px,240px)_1fr_76px] items-center gap-2 rounded border border-slate-100 px-2 py-1 text-[11px]"
                      >
                        <div className="truncate font-mono text-slate-800" title={r.url}>
                          {shortLabel}
                        </div>
                        <div className="relative h-4 overflow-hidden rounded bg-slate-100">
                          {hasTiming ? (
                            <div
                              className={`absolute top-0.5 bottom-0.5 rounded-sm ${barColor}`}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              title={`${r.outcome} · ${Math.round(r.startTimeMs!)}–${Math.round(r.startTimeMs! + r.durationMs!)} ms`}
                            />
                          ) : (
                            <span className="px-1.5 text-[10px] leading-4 text-slate-600">
                              {r.outcome === 'blocked'
                                ? `Blocked (${r.policyReasonCode ?? 'policy'})`
                                : 'Timing unavailable'}
                            </span>
                          )}
                        </div>
                        <div className="text-right font-mono text-[10px] text-slate-700">
                          {r.durationMs !== null ? `${Math.round(r.durationMs)} ms` : '—'}
                        </div>
                      </div>
                    );
                  })}
              </div>
              {activeCell.resourcesTruncated && (
                <p className="text-[11px] text-amber-800">
                  Summarized waterfall capped at 250 entries; does not represent a complete network
                  trace.
                </p>
              )}
            </section>
          )}

          {/* METHODOLOGY TAB */}
          {activeTab === 'methodology' && (
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs text-slate-700 shadow-xs">
              <h3 className="text-sm font-semibold text-slate-900">
                Performance Measurement Methodology &amp; Limitations
              </h3>
              <ul className="list-disc space-y-1.5 pl-5">
                <li>
                  <strong>Laboratory vs. Real-World Data:</strong> {PERFORMANCE_LAB_DISCLAIMER} No
                  Chrome UX Report (CrUX) or real-user monitoring data is collected.
                </li>
                <li>
                  <strong>INP vs. TBT:</strong> {PERFORMANCE_INP_NOTE}
                </li>
                <li>
                  <strong>Guarded Inspection Provenance:</strong> When scanning external sites, 100%
                  of traffic routes through SiteLens&apos; local authenticated guard proxy and CDP
                  request guard (<code>GET</code>/<code>HEAD</code>/<code>OPTIONS</code> only,
                  WebSockets/popups/downloads blocked). Raw timings and scores may differ from
                  unguarded Lighthouse or PageSpeed Insights.
                </li>
                <li>
                  <strong>Engine Versions:</strong> Lighthouse{' '}
                  <code>{summary.lighthouseVersion ?? 'not used (lightweight)'}</code> · Chromium{' '}
                  <code>{summary.chromiumVersion ?? 'unavailable'}</code>.
                </li>
                <li>
                  <strong>Profiles &amp; Throttling:</strong> Desktop (<code>1280×720 @1x</code>,
                  simulated 40ms RTT / 10,240 Kbps / 1× CPU) and Mobile (<code>412×823 @1.75x</code>
                  , simulated 150ms RTT / 1,638.4 Kbps / 4× CPU — Chromium emulation, not a physical
                  phone). Lightweight mode runs unthrottled on the primary guarded Chromium
                  navigation with zero extra HTTP requests.
                </li>
                <li>
                  <strong>Cache &amp; Repeats:</strong> Detailed audits run in cold isolated browser
                  state. Multiple repeats report the median and observed min–max range while keeping
                  incomplete attempts separate.
                </li>
                <li>
                  <strong>Resource Sizing:</strong> Cross-origin resources lacking{' '}
                  <code>Timing-Allow-Origin</code> are marked <em>Unavailable</em> rather than{' '}
                  <code>0 B</code>.
                </li>
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
