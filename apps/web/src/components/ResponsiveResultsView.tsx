import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Info,
  Loader2,
  Maximize2,
  MonitorSmartphone,
  X,
} from 'lucide-react';
import type {
  ResponsiveAnalysisStatus,
  ResponsiveCellStatus,
  ResponsiveFindingGroup,
  ResponsivePageProfileCell,
  ResponsiveRunPayload,
  RunRecord,
} from '@sitelens/shared';
import { fetchResponsiveReport } from '../lib/api.js';
import {
  classificationMeta,
  confidenceMeta,
  formatDuration,
  severityClasses,
} from '../lib/format.js';

interface ResponsiveResultsViewProps {
  run: RunRecord;
  isRunning?: boolean;
}

type RespTab = 'overview' | 'comparison' | 'matrix' | 'findings';

function moduleStatusBadge(status: ResponsiveAnalysisStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'completed':
      return {
        label: 'Checks Completed',
        className: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
      };
    case 'partial':
      return {
        label: 'Partially Completed',
        className: 'bg-amber-50 text-amber-800 ring-amber-200',
      };
    case 'skipped':
      return { label: 'Skipped', className: 'bg-slate-100 text-slate-700 ring-slate-200' };
    case 'cancelled':
      return { label: 'Cancelled', className: 'bg-slate-100 text-slate-700 ring-slate-300' };
    case 'failed':
      return { label: 'Unavailable', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    default:
      return { label: 'Not Run', className: 'bg-slate-100 text-slate-700 ring-slate-200' };
  }
}

function cellStatusMeta(status: ResponsiveCellStatus): { label: string; className: string } {
  switch (status) {
    case 'passed':
      return {
        label: 'No Issues',
        className: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
      };
    case 'issues_found':
      return { label: 'Issues Found', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    case 'needs_verification':
      return { label: 'Verify', className: 'bg-amber-50 text-amber-900 ring-amber-200' };
    case 'partial':
      return { label: 'Partial', className: 'bg-amber-50 text-amber-800 ring-amber-200' };
    case 'blocked':
      return { label: 'Blocked', className: 'bg-sky-50 text-sky-800 ring-sky-200' };
    case 'skipped':
      return { label: 'Skipped', className: 'bg-slate-100 text-slate-700 ring-slate-200' };
    case 'unattempted':
      return { label: 'Unattempted', className: 'bg-slate-100 text-slate-700 ring-slate-300' };
    case 'cancelled':
      return { label: 'Cancelled', className: 'bg-slate-100 text-slate-700 ring-slate-300' };
    default:
      return { label: 'Failed', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
  }
}

function overlayStroke(kind: 'overflow' | 'clipped' | 'overlap' | 'fixed_control'): string {
  if (kind === 'overflow' || kind === 'fixed_control') return '#dc2626';
  if (kind === 'clipped') return '#d97706';
  return '#7c3aed';
}

function checkIdLabel(checkId: string): string {
  return checkId.replace(/_/g, ' ');
}

export function ResponsiveResultsView({ run, isRunning = false }: ResponsiveResultsViewProps) {
  const [activeTab, setActiveTab] = useState<RespTab>('overview');
  const [selectedPageUrl, setSelectedPageUrl] = useState<string>('');
  const [showOverlays, setShowOverlays] = useState<boolean>(true);
  const [lightboxCell, setLightboxCell] = useState<ResponsivePageProfileCell | null>(null);

  const [viewportFilter, setViewportFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [classificationFilter, setClassificationFilter] = useState<string>('all');
  const [checkFilter, setCheckFilter] = useState<string>('all');
  const [pageFilter, setPageFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());

  const runIsTerminal =
    !isRunning &&
    (run.executionStatus === 'completed' ||
      run.executionStatus === 'cancelled' ||
      run.executionStatus === 'interrupted' ||
      run.executionStatus === 'engine_error');

  const summary = run.responsiveSummary ?? null;
  const hasResponsive = summary !== null && summary.status !== 'not_run';

  const [reportState, setReportState] = useState<{
    runId: string;
    payload: ResponsiveRunPayload | null;
    error: string | null;
    loaded: boolean;
  }>({ runId: run.id, payload: null, error: null, loaded: false });

  useEffect(() => {
    if (!hasResponsive || !runIsTerminal) return;
    let cancelled = false;
    fetchResponsiveReport(run.id)
      .then((payload) => {
        if (!cancelled) {
          setReportState({ runId: run.id, payload, error: null, loaded: true });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setReportState({
            runId: run.id,
            payload: null,
            error: error instanceof Error ? error.message : 'Unable to load responsive results.',
            loaded: true,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, hasResponsive, runIsTerminal]);

  const payload = reportState.runId === run.id ? reportState.payload : null;
  const loadError = reportState.runId === run.id ? reportState.error : null;
  const loading =
    hasResponsive && runIsTerminal && (reportState.runId !== run.id || !reportState.loaded);
  const effectiveSummary = payload?.summary ?? summary;
  const pages = useMemo(() => payload?.pages ?? [], [payload]);
  const cells = useMemo(() => payload?.cells ?? [], [payload]);
  const allGroups = useMemo(() => payload?.groups ?? [], [payload]);

  const activeComparisonPage =
    selectedPageUrl && pages.includes(selectedPageUrl) ? selectedPageUrl : (pages[0] ?? '');

  const comparisonCells = useMemo(
    () => cells.filter((c) => c.pageUrl === activeComparisonPage),
    [cells, activeComparisonPage],
  );

  const checkIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of allGroups) set.add(g.checkId);
    return Array.from(set).sort();
  }, [allGroups]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allGroups.filter((g) => {
      if (viewportFilter !== 'all' && !g.affectedViewports.includes(viewportFilter as never)) {
        return false;
      }
      if (severityFilter !== 'all' && g.severity !== severityFilter) return false;
      if (classificationFilter !== 'all' && g.classification !== classificationFilter) {
        return false;
      }
      if (checkFilter !== 'all' && g.checkId !== checkFilter) return false;
      if (pageFilter !== 'all' && !g.affectedPages.includes(pageFilter)) return false;
      if (
        q &&
        !`${g.checkId} ${g.title} ${g.description} ${g.selectorSignature}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [
    allGroups,
    viewportFilter,
    severityFilter,
    classificationFilter,
    checkFilter,
    pageFilter,
    searchQuery,
  ]);

  if (!hasResponsive || !effectiveSummary) {
    return (
      <section className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <MonitorSmartphone className="mx-auto mb-2.5 h-8 w-8 text-slate-500" />
        <h3 className="text-sm font-semibold text-slate-900">Responsive testing not performed</h3>
        <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-slate-600">
          This run did not execute multi-viewport responsive analysis. Start a new scan with{' '}
          <strong>Include Responsive Analysis</strong> enabled to inspect desktop, tablet, and
          mobile Chromium-emulated viewports.
        </p>
      </section>
    );
  }

  const statusMeta = moduleStatusBadge(effectiveSummary.status);
  const profiles = effectiveSummary.profilesSelected;

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderGroupCard = (g: ResponsiveFindingGroup) => {
    const expanded = expandedGroups.has(g.groupId);
    const cls = classificationMeta(g.classification);
    const conf = confidenceMeta(g.confidence);
    return (
      <article
        key={g.groupId}
        className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
      >
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => toggleGroup(g.groupId)}
          className="flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-slate-50"
        >
          {expanded ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${cls.className}`}
              >
                {cls.label}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${severityClasses(g.severity)}`}
              >
                {g.severity.toUpperCase()}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${conf.className}`}
              >
                {conf.label}
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                {checkIdLabel(g.checkId)}
              </span>
              <span className="text-[10px] text-slate-600">
                {g.occurrenceCount} occurrence{g.occurrenceCount === 1 ? '' : 's'} ·{' '}
                {g.affectedPageCount} page{g.affectedPageCount === 1 ? '' : 's'} ·{' '}
                {g.affectedViewports.join(', ')}
              </span>
            </div>
            <div className="text-sm font-semibold text-slate-900">{g.title}</div>
            <div className="text-xs text-slate-600">{g.description}</div>
          </div>
        </button>

        {expanded && (
          <div className="space-y-3 border-t border-slate-200 bg-slate-50/70 px-4 py-4 text-xs">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="mb-1 text-[11px] font-semibold text-slate-800">
                  Potential Impact
                </div>
                <p className="leading-relaxed text-slate-700">{g.potentialImpact}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="mb-1 text-[11px] font-semibold text-slate-800">
                  Suggested Investigation
                </div>
                <p className="leading-relaxed text-slate-700">{g.suggestedInvestigation}</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
              <span>
                <strong>Selector signature:</strong>{' '}
                <code className="font-mono text-slate-800">{g.selectorSignature}</code>
              </span>
              <span>
                <strong>Engine:</strong> {g.browserEngine} {g.browserVersion}
              </span>
            </div>

            {g.relatedObservations.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/70 p-3">
                <div className="text-[11px] font-semibold text-sky-950">
                  Correlated Supporting Observations ({g.relatedObservations.length})
                </div>
                {g.relatedObservations.map((rel, rIdx) => (
                  <div
                    key={`${g.groupId}-rel-${rIdx}`}
                    className="rounded border border-sky-200/80 bg-white px-2.5 py-2 text-[11px] text-slate-700"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-900">
                        {checkIdLabel(rel.checkId)}
                      </span>
                      <code className="font-mono text-[10px] text-slate-900">{rel.selector}</code>
                      {rel.measuredOverflowPx !== null && (
                        <span className="font-mono text-[10px] font-semibold text-rose-800">
                          +{rel.measuredOverflowPx}px
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-700">{rel.observation}</p>
                    <p className="mt-0.5 text-[10px] text-slate-600">{rel.reason}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-slate-800">
                Page-Profile Occurrences ({g.occurrences.length}
                {g.occurrencesTruncated ? ' shown; truncated at cap' : ''})
              </div>
              {g.occurrences.map((occ, idx) => (
                <div
                  key={`${g.groupId}-${occ.pageUrl}-${occ.profileId}-${idx}`}
                  className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 ring-1 ring-teal-200">
                        {occ.viewportLabel} ({occ.viewportWidth}×{occ.viewportHeight}, @
                        {occ.deviceScaleFactor}x)
                      </span>
                      <span className="break-all font-mono text-[11px] font-semibold text-slate-900">
                        {occ.selector}
                        {occ.secondarySelector ? ` ↔ ${occ.secondarySelector}` : ''}
                      </span>
                    </div>
                    {occ.measuredOverflowPx !== null && (
                      <span className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-800">
                        +{occ.measuredOverflowPx}px
                      </span>
                    )}
                  </div>
                  <div className="break-all font-mono text-[10px] text-slate-600">
                    {occ.pageUrl}
                  </div>
                  <p className="text-[11px] text-slate-700">{occ.observation}</p>
                  {occ.boundingBox && (
                    <div className="font-mono text-[10px] text-slate-600">
                      Box: x={occ.boundingBox.x}, y={occ.boundingBox.y}, w={occ.boundingBox.width},
                      h={occ.boundingBox.height} CSS px
                      {occ.containerBox
                        ? ` | Container: w=${occ.containerBox.width}, h=${occ.containerBox.height} px`
                        : ''}
                    </div>
                  )}
                  {Object.keys(occ.cssProperties).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(occ.cssProperties).map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                        >
                          {k}: {v}
                        </span>
                      ))}
                    </div>
                  )}
                  {occ.htmlExcerpt && (
                    <pre
                      tabIndex={0}
                      className="overflow-x-auto rounded bg-slate-50 p-2 font-mono text-[10px] text-slate-800 focus:outline-2 focus:outline-teal-600"
                    >
                      {occ.htmlExcerpt}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-4">
      {/* Honest Banner */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <MonitorSmartphone className="h-5 w-5 text-teal-700" />
            <h2 className="text-base font-semibold text-slate-900">
              {effectiveSummary.coverageLabel}
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${statusMeta.className}`}
            >
              {statusMeta.label}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
              {effectiveSummary.browserEngine} {effectiveSummary.browserVersion}
            </span>
          </div>
          <span className="text-[11px] text-slate-600">
            Duration: {formatDuration(effectiveSummary.durationMs)}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-slate-600">{effectiveSummary.emulationDisclaimer}</p>
      </section>

      {/* Summary Cards */}
      <section
        aria-label="Responsive summary metrics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Matrix Combinations Completed</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {effectiveSummary.completedCombinations}
            <span className="text-base font-normal text-slate-600">
              {' '}
              / {effectiveSummary.plannedCombinations}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {effectiveSummary.partialCombinations} partial ·{' '}
            {effectiveSummary.unattemptedCombinations} unattempted ·{' '}
            {effectiveSummary.failedCombinations + effectiveSummary.skippedCombinations}{' '}
            failed/skipped
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Unique Responsive Issues</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {effectiveSummary.uniqueDetectedIssueGroups}
            <span className="ml-1.5 text-sm font-normal text-slate-600">
              ({effectiveSummary.totalDetectedOccurrences} occ)
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {effectiveSummary.affectedPagesCount} affected page
            {effectiveSummary.affectedPagesCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Needs Manual Verification</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {effectiveSummary.uniqueNeedsVerificationGroups}
            <span className="ml-1.5 text-sm font-normal text-slate-600">
              ({effectiveSummary.totalNeedsVerificationOccurrences} occ)
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {effectiveSummary.uniqueInformationalGroups} informational observation
            {effectiveSummary.uniqueInformationalGroups === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-600">Viewports &amp; Evidence</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
            {profiles.length}
            <span className="ml-1.5 text-sm font-normal text-slate-600">profiles</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {effectiveSummary.primaryContextReusedCount} reused ·{' '}
            {effectiveSummary.secondaryNavigationsCount} secondary navs ·{' '}
            {effectiveSummary.screenshotsCaptured} shots
          </div>
        </div>
      </section>

      {effectiveSummary.limitations.length > 0 && (
        <section className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-950">
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <Info className="h-3.5 w-3.5 text-sky-700" />
            <span>Responsive Coverage Notes &amp; Limitations</span>
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-sky-900">
            {effectiveSummary.limitations.map((msg, i) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        </section>
      )}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Responsive report sections"
        className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2"
      >
        {(
          [
            ['overview', 'Overview'],
            ['comparison', 'Viewport Comparison'],
            ['matrix', `Page-Profile Matrix (${pages.length}×${profiles.length})`],
            ['findings', `Findings (${allGroups.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
              activeTab === key
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading responsive analysis data...
        </div>
      )}

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {loadError}
        </div>
      )}

      {!loading && !loadError && activeTab === 'overview' && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-slate-900">Selected Viewport Profiles</div>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
              {profiles.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span>{p.label}</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    {p.width}×{p.height} @{p.deviceScaleFactor}x
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-slate-900">Viewport Comparison</div>
            <p className="mt-1.5 text-xs text-slate-600">
              Inspect side-by-side Chromium screenshots with toggleable SVG bounding-box overlays
              aligned to CSS pixel coordinates.
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('comparison')}
              className="mt-3 text-xs font-semibold text-teal-800 hover:underline"
            >
              Open Side-by-Side Comparison →
            </button>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-slate-900">Page-Profile Matrix</div>
            <p className="mt-1.5 text-xs text-slate-600">
              Verify exact completion status across {effectiveSummary.plannedCombinations} planned
              page-profile combination(s).
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('matrix')}
              className="mt-3 text-xs font-semibold text-teal-800 hover:underline"
            >
              Inspect Coverage Matrix →
            </button>
          </div>
        </div>
      )}

      {!loading && !loadError && activeTab === 'comparison' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
            <label className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-800">Page:</span>
              <select
                aria-label="Select page for viewport comparison"
                value={activeComparisonPage}
                onChange={(e) => setSelectedPageUrl(e.target.value)}
                className="max-w-md rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
              >
                {pages.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={showOverlays}
                onChange={(e) => setShowOverlays(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
              />
              <span>Show geometry overlays (SVG, read-only)</span>
            </label>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {comparisonCells.map((cell) => {
              const meta = cellStatusMeta(cell.status);
              return (
                <article
                  key={`${cell.pageUrl}-${cell.profile.id}`}
                  className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-3.5 py-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{cell.profile.label}</div>
                      <div className="font-mono text-[10px] text-slate-600">
                        {cell.profile.width}×{cell.profile.height} · @
                        {cell.profile.deviceScaleFactor}x ·{' '}
                        {cell.profile.isMobile ? 'mobile' : 'desktop'}
                        {cell.reusedPrimaryContext ? ' · reused' : ''}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${meta.className}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div className="relative bg-slate-100 p-2">
                    {cell.screenshotUrl ? (
                      <div className="relative mx-auto overflow-hidden rounded border border-slate-300 bg-white">
                        <img
                          src={cell.screenshotUrl}
                          alt={`${cell.profile.label} screenshot of ${cell.pageUrl}`}
                          className="block w-full"
                        />
                        {showOverlays && cell.overlayBoxes.length > 0 && (
                          <svg
                            viewBox={`0 0 ${cell.profile.width} ${cell.profile.height}`}
                            className="pointer-events-none absolute inset-0 h-full w-full"
                            aria-hidden="true"
                          >
                            {cell.overlayBoxes.map((box, i) => (
                              <g key={i}>
                                <rect
                                  x={box.x}
                                  y={box.y}
                                  width={Math.min(box.width, cell.profile.width - box.x)}
                                  height={Math.min(box.height, cell.profile.height - box.y)}
                                  fill="none"
                                  stroke={overlayStroke(box.kind)}
                                  strokeWidth={Math.max(2, cell.profile.width / 220)}
                                  strokeDasharray={box.kind === 'overlap' ? '6 4' : undefined}
                                />
                              </g>
                            ))}
                          </svg>
                        )}
                      </div>
                    ) : (
                      <div className="flex h-40 items-center justify-center rounded border border-dashed border-slate-300 bg-white px-4 text-center text-[11px] text-slate-600">
                        {cell.status === 'unattempted'
                          ? 'Unattempted (shared budget/cancel limit)'
                          : cell.errorMessage
                            ? `Unavailable: ${cell.errorMessage}`
                            : 'No screenshot captured for this profile.'}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-3.5 py-2 text-[11px] text-slate-600">
                    <span>
                      {cell.detectedIssueCount} issue{cell.detectedIssueCount === 1 ? '' : 's'} ·{' '}
                      {cell.needsVerificationCount} verify
                      {cell.geometry && cell.geometry.overflowXpx > 0
                        ? ` · +${cell.geometry.overflowXpx}px X`
                        : ''}
                    </span>
                    {cell.screenshotUrl && (
                      <button
                        type="button"
                        onClick={() => setLightboxCell(cell)}
                        className="inline-flex items-center gap-1 font-semibold text-teal-800 hover:underline"
                      >
                        <Maximize2 className="h-3 w-3" />
                        Expand
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {!loading && !loadError && activeTab === 'matrix' && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold tracking-wide text-slate-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Page URL</th>
                  {profiles.map((p) => (
                    <th key={p.id} className="whitespace-nowrap px-3 py-3">
                      <div>{p.label}</div>
                      <div className="font-mono text-[10px] font-normal text-slate-600">
                        {p.width}×{p.height}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pages.map((pUrl) => (
                  <tr key={pUrl} className="hover:bg-slate-50">
                    <td className="max-w-[300px] break-all px-4 py-2.5 font-mono text-[11px] text-slate-900">
                      {pUrl}
                    </td>
                    {profiles.map((prof) => {
                      const cell = cells.find(
                        (c) => c.pageUrl === pUrl && c.profile.id === prof.id,
                      );
                      const meta = cellStatusMeta(cell?.status ?? 'unattempted');
                      return (
                        <td key={prof.id} className="whitespace-nowrap px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPageUrl(pUrl);
                              setActiveTab('comparison');
                            }}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ring-1 ${meta.className}`}
                          >
                            <span>{meta.label}</span>
                            {cell && cell.detectedIssueCount > 0 && (
                              <span className="font-mono">({cell.detectedIssueCount})</span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!loading && !loadError && activeTab === 'findings' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <input
              type="search"
              aria-label="Search responsive findings"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search check, title, selector..."
              className="min-w-[180px] flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
            <select
              aria-label="Filter by viewport"
              value={viewportFilter}
              onChange={(e) => setViewportFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Viewports</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Severities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="info">Info</option>
            </select>
            <select
              aria-label="Filter by classification"
              value={classificationFilter}
              onChange={(e) => setClassificationFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Classifications</option>
              <option value="detected_issue">Detected Issue</option>
              <option value="potential_issue">Needs Verification</option>
              <option value="informational">Informational</option>
            </select>
            <select
              aria-label="Filter by check type"
              value={checkFilter}
              onChange={(e) => setCheckFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Checks</option>
              {checkIds.map((c) => (
                <option key={c} value={c}>
                  {checkIdLabel(c)}
                </option>
              ))}
            </select>
            {pages.length > 1 && (
              <select
                aria-label="Filter by affected page"
                value={pageFilter}
                onChange={(e) => setPageFilter(e.target.value)}
                className="max-w-[220px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Pages</option>
                {pages.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
          </div>

          {filteredGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center text-xs text-slate-600">
              {allGroups.length === 0
                ? 'No responsive layout issues detected in the executed Chromium viewport checks.'
                : 'No findings match the selected filters.'}
            </div>
          ) : (
            <div className="space-y-3">{filteredGroups.map(renderGroupCard)}</div>
          )}
        </div>
      )}

      {/* Expandable Screenshot Lightbox */}
      {lightboxCell && lightboxCell.screenshotUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${lightboxCell.profile.label} screenshot preview`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          onClick={() => setLightboxCell(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-auto rounded-xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div className="text-xs">
                <div className="font-bold text-slate-900">{lightboxCell.profile.label}</div>
                <div className="font-mono text-[11px] text-slate-600">
                  {lightboxCell.pageUrl} ({lightboxCell.profile.width}×{lightboxCell.profile.height}
                  )
                </div>
              </div>
              <button
                type="button"
                aria-label="Close screenshot preview"
                onClick={() => setLightboxCell(null)}
                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4">
              <div className="relative mx-auto max-w-full overflow-hidden rounded border border-slate-300">
                <img
                  src={lightboxCell.screenshotUrl}
                  alt={`${lightboxCell.profile.label} full-size screenshot`}
                  className="block w-full"
                />
                {showOverlays && lightboxCell.overlayBoxes.length > 0 && (
                  <svg
                    viewBox={`0 0 ${lightboxCell.profile.width} ${lightboxCell.profile.height}`}
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    {lightboxCell.overlayBoxes.map((box, i) => (
                      <rect
                        key={i}
                        x={box.x}
                        y={box.y}
                        width={Math.min(box.width, lightboxCell.profile.width - box.x)}
                        height={Math.min(box.height, lightboxCell.profile.height - box.y)}
                        fill="none"
                        stroke={overlayStroke(box.kind)}
                        strokeWidth={Math.max(2, lightboxCell.profile.width / 220)}
                        strokeDasharray={box.kind === 'overlap' ? '6 4' : undefined}
                      />
                    ))}
                  </svg>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
