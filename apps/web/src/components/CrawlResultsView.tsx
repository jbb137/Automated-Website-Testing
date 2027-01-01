import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  Link2Off,
  Loader2,
  X,
} from 'lucide-react';
import type {
  CrawlGroupsPayload,
  CrawlLinksPayload,
  CrawlPageRecord,
  CrawlPageSummary,
  LinkCheckGroup,
  RunRecord,
} from '@sitelens/shared';
import { fetchCrawlGroups, fetchCrawlLinks, fetchCrawlPage } from '../lib/api.js';
import {
  coverageMeta,
  formatBytes,
  formatDuration,
  linkSkipReasonLabel,
  linkStatusMeta,
  terminationReasonLabel,
} from '../lib/format.js';
import { AccessibilityResultsView } from './AccessibilityResultsView.js';
import { CrossBrowserResultsView } from './CrossBrowserResultsView.js';
import { FindingGroupsList } from './FindingGroupsList.js';
import { PerformanceResultsView } from './PerformanceResultsView.js';
import { ResponsiveResultsView } from './ResponsiveResultsView.js';
import { ScanPlanPanel } from './ScanPlanPanel.js';
import { FindingsList } from './FindingsList.js';
import { ScreenshotViewer } from './ScreenshotViewer.js';

interface CrawlResultsViewProps {
  run: RunRecord;
  isRunning: boolean;
}

type CrawlTab =
  'pages' | 'links' | 'findings' | 'accessibility' | 'responsive' | 'cross-browser' | 'performance';
type PageFilter = 'all' | 'issues' | 'passed' | 'inconclusive' | 'blocked';
type PageSort = 'order' | 'url' | 'status' | 'issues' | 'duration';
type LinkFilter =
  | 'all'
  | 'broken'
  | 'redirected'
  | 'redirect_error'
  | 'server_error'
  | 'access_restricted'
  | 'rate_limited'
  | 'network_failure'
  | 'inconclusive'
  | 'skipped'
  | 'out_of_scope';

export function CrawlResultsView({ run, isRunning }: CrawlResultsViewProps) {
  const [activeTab, setActiveTab] = useState<CrawlTab>('pages');
  const [pageFilter, setPageFilter] = useState<PageFilter>('all');
  const [pageSearch, setPageSearch] = useState('');
  const [pageSort, setPageSort] = useState<PageSort>('order');

  const [selectedPageRecord, setSelectedPageRecord] = useState<CrawlPageRecord | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [pageLoadError, setPageLoadError] = useState<string | null>(null);

  const [linksState, setLinksState] = useState<{
    payload: CrawlLinksPayload | null;
    error: string | null;
    loaded: boolean;
  }>({ payload: null, error: null, loaded: false });
  const [groupsState, setGroupsState] = useState<{
    payload: CrawlGroupsPayload | null;
    error: string | null;
    loaded: boolean;
  }>({ payload: null, error: null, loaded: false });
  const [linkFilter, setLinkFilter] = useState<LinkFilter>('all');
  const [linkSearch, setLinkSearch] = useState('');
  const [expandedLinks, setExpandedLinks] = useState<Set<string>>(() => new Set());

  const runIsTerminal =
    run.executionStatus === 'completed' ||
    run.executionStatus === 'cancelled' ||
    run.executionStatus === 'interrupted' ||
    run.executionStatus === 'engine_error';

  const linksPayload = linksState.payload;
  const linksError = linksState.error;
  const loadingLinks = runIsTerminal && activeTab === 'links' && !linksState.loaded;
  const groupsPayload = groupsState.payload;
  const groupsError = groupsState.error;
  const loadingGroups = runIsTerminal && activeTab === 'findings' && !groupsState.loaded;

  useEffect(() => {
    if (!runIsTerminal || activeTab !== 'links' || linksState.loaded) {
      return;
    }
    let cancelled = false;
    fetchCrawlLinks(run.id)
      .then((payload) => {
        if (!cancelled) setLinksState({ payload, error: null, loaded: true });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLinksState({
            payload: null,
            error: error instanceof Error ? error.message : 'Unable to load broken-link inventory.',
            loaded: true,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, runIsTerminal, activeTab, linksState.loaded]);

  useEffect(() => {
    if (!runIsTerminal || activeTab !== 'findings' || groupsState.loaded) {
      return;
    }
    let cancelled = false;
    fetchCrawlGroups(run.id)
      .then((payload) => {
        if (!cancelled) setGroupsState({ payload, error: null, loaded: true });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setGroupsState({
            payload: null,
            error: error instanceof Error ? error.message : null,
            loaded: true,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, runIsTerminal, activeTab, groupsState.loaded]);

  const handleInspectPage = async (summary: CrawlPageSummary) => {
    setLoadingPage(true);
    setPageLoadError(null);
    try {
      const record = await fetchCrawlPage(run.id, summary.pageId);
      setSelectedPageRecord(record);
    } catch (error: unknown) {
      setPageLoadError(
        error instanceof Error ? error.message : 'Unable to load page inspection record.',
      );
    } finally {
      setLoadingPage(false);
    }
  };

  const counts = run.classificationCounts;
  const groupCounts = run.findingGroupCounts;
  const linkSummary = run.linkSummary;
  const progress = run.crawlProgress;
  const isActivelyRunning =
    isRunning || run.executionStatus === 'queued' || run.executionStatus === 'running';

  const displayDetectedGroups =
    groupCounts?.detectedIssueGroups ??
    (isActivelyRunning ? (progress?.detectedIssuesSoFar ?? 0) : (counts?.detectedIssues ?? 0));
  const displayDetectedOccurrences =
    groupCounts?.detectedIssueOccurrences ?? counts?.detectedIssues ?? displayDetectedGroups;
  const displayPotentialGroups =
    groupCounts?.potentialIssueGroups ??
    (isActivelyRunning ? (progress?.potentialIssuesSoFar ?? 0) : (counts?.potentialIssues ?? 0));
  const displayLimitationGroups =
    groupCounts?.scanLimitationGroups ??
    (isActivelyRunning ? (progress?.limitationsSoFar ?? 0) : (counts?.scanLimitations ?? 0));
  const displayInfoGroups = groupCounts?.informationalGroups ?? counts?.informational ?? 0;
  const displayDurationMs = isActivelyRunning ? (progress?.elapsedMs ?? 0) : run.totalDurationMs;
  const totalDisplayedGroups = groupCounts?.totalGroups ?? run.findings.length;

  const coverageBreakdown = useMemo(() => {
    const out = { full: 0, partial: 0, blocked: 0, unusable: 0 };
    for (const p of run.crawlPages) {
      if (p.inspectionCoverage === 'full') out.full += 1;
      else if (p.inspectionCoverage === 'partial') out.partial += 1;
      else if (p.inspectionCoverage === 'blocked') out.blocked += 1;
      else if (p.inspectionCoverage === 'unusable') out.unusable += 1;
    }
    return out;
  }, [run.crawlPages]);

  const filteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    const list = run.crawlPages.filter((p) => {
      if (pageFilter === 'issues' && p.detectedIssues === 0) return false;
      if (pageFilter === 'passed' && p.siteOutcome !== 'passed') return false;
      if (pageFilter === 'inconclusive' && p.siteOutcome !== 'inconclusive') return false;
      if (
        pageFilter === 'blocked' &&
        p.inspectionCoverage !== 'blocked' &&
        p.inspectionCoverage !== 'unusable'
      ) {
        return false;
      }
      if (
        q &&
        !p.requestedUrl.toLowerCase().includes(q) &&
        !(p.pageTitle ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    if (pageSort === 'url')
      return [...list].sort((a, b) => a.requestedUrl.localeCompare(b.requestedUrl));
    if (pageSort === 'status')
      return [...list].sort((a, b) => (b.httpStatus ?? -1) - (a.httpStatus ?? -1));
    if (pageSort === 'issues') return [...list].sort((a, b) => b.detectedIssues - a.detectedIssues);
    if (pageSort === 'duration') {
      return [...list].sort((a, b) => (b.totalDurationMs ?? 0) - (a.totalDurationMs ?? 0));
    }
    return list;
  }, [run.crawlPages, pageFilter, pageSearch, pageSort]);

  const visibleLinks: LinkCheckGroup[] = useMemo(() => {
    if (!linksPayload) return [];
    const all: LinkCheckGroup[] = [
      ...linksPayload.groups,
      ...linksPayload.skippedLinks,
      ...linksPayload.outOfScopeLinks,
    ];
    const q = linkSearch.trim().toLowerCase();
    return all.filter((item) => {
      if (linkFilter === 'out_of_scope' && item.skipReason !== 'out_of_scope') return false;
      if (linkFilter !== 'all' && linkFilter !== 'out_of_scope' && item.status !== linkFilter) {
        return false;
      }
      if (q && !item.destinationUrl.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [linksPayload, linkFilter, linkSearch]);

  const toggleLinkExpanded = (key: string) => {
    setExpandedLinks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <ScanPlanPanel run={run} />
      {/* Overview Cards */}
      <section
        aria-label="Website crawl overview"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Pages Inspected / Discovered</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
            {progress?.pagesInspected ?? run.crawlPages.length}
            <span className="text-base font-normal text-slate-600">
              {' '}
              / {progress?.pagesDiscovered ?? run.crawlPages.length}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {coverageBreakdown.full} completed · {coverageBreakdown.partial} partial ·{' '}
            {coverageBreakdown.blocked + coverageBreakdown.unusable} blocked/unusable
            {(progress?.pagesSkipped ?? 0) > 0 ? ` · ${progress!.pagesSkipped} skipped` : ''}
            {(progress?.pagesUnattempted ?? 0) > 0
              ? ` · ${progress!.pagesUnattempted} unattempted`
              : ''}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            {groupCounts
              ? isActivelyRunning
                ? 'Core Diagnostic Issue Groups (Provisional)'
                : 'Core Diagnostic Issue Groups'
              : 'Core Diagnostic Issues'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
            {displayDetectedGroups}
            {groupCounts && displayDetectedOccurrences !== displayDetectedGroups && (
              <span className="ml-1.5 text-sm font-normal text-slate-500">
                ({displayDetectedOccurrences} occ)
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {displayPotentialGroups > 0 && (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                {displayPotentialGroups} Verify
              </span>
            )}
            {displayLimitationGroups > 0 && (
              <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                {displayLimitationGroups} Limit{displayLimitationGroups === 1 ? '' : 's'}
              </span>
            )}
            {displayInfoGroups > 0 && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                {displayInfoGroups} Info
              </span>
            )}
            {isActivelyRunning &&
              displayDetectedGroups === 0 &&
              displayPotentialGroups === 0 &&
              displayLimitationGroups === 0 && (
                <span className="text-[11px] text-slate-500">Provisional — scanning...</span>
              )}
            {!isActivelyRunning &&
              displayDetectedGroups === 0 &&
              displayPotentialGroups === 0 &&
              displayLimitationGroups === 0 &&
              displayInfoGroups === 0 && (
                <span className="text-[11px] text-slate-500">No issues in executed checks</span>
              )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Broken Links (Unique / Total)</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
            {linkSummary?.uniqueBrokenDestinations ?? 0}
            <span className="text-base font-normal text-slate-600">
              {' '}
              / {linkSummary?.brokenLinkOccurrences ?? 0}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Checked {linkSummary?.uniqueCheckedDestinations ?? 0} unique (reused{' '}
            {linkSummary?.reusedFromPageInspections ?? 0})
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">
            {isActivelyRunning ? 'Elapsed & Status' : 'Duration & Stop Reason'}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tracking-tight text-slate-900">
            {formatDuration(displayDurationMs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            <span>{terminationReasonLabel(run.terminationReason, run.executionStatus)}</span>
            {progress ? ` · ${formatBytes(progress.bytesTransferred)}` : ''}
          </div>
        </div>
      </section>

      {(run.limitations.length > 0 ||
        (run.crawlConfig?.excludedPaths?.length ?? 0) > 0 ||
        (progress?.budgetExhaustions?.length ?? 0) > 0) && (
        <section
          aria-label="Crawl limitations"
          className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-950"
        >
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <Info className="h-3.5 w-3.5 text-sky-700" />
            <span>Crawl Scope Notes &amp; Applied Limits</span>
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-sky-900">
            {(run.crawlConfig?.excludedPaths?.length ?? 0) > 0 && (
              <li>
                User-excluded paths:{' '}
                <span className="font-mono">{run.crawlConfig!.excludedPaths.join(', ')}</span>
              </li>
            )}
            {(progress?.budgetExhaustions ?? []).map((b) => (
              <li key={`budget-${b.kind}`}>
                <strong>Budget exhausted ({b.kind.replace(/_/g, ' ')}):</strong>{' '}
                <span className="font-mono">
                  {b.countedUsage} / {b.configuredMax}
                </span>{' '}
                ({b.blockedAttempts} blocked attempt{b.blockedAttempts === 1 ? '' : 's'}
                {b.firstAffectedPage ? `, first at ${b.firstAffectedPage}` : ''})
              </li>
            ))}
            {run.limitations.map((item) => (
              <li key={item.code}>
                {item.message}
                {item.count !== undefined ? ` (count: ${item.count})` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Sub-navigation Tabs */}
      <div
        role="tablist"
        aria-label="Website-wide results sections"
        className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pages'}
          onClick={() => setActiveTab('pages')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === 'pages'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Pages ({run.crawlPages.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'links'}
          onClick={() => setActiveTab('links')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === 'links'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Broken Links &amp; Inventory ({linkSummary?.uniqueBrokenDestinations ?? 0} broken)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'findings'}
          onClick={() => setActiveTab('findings')}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            activeTab === 'findings'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          Aggregated Findings ({totalDisplayedGroups})
        </button>
        {run.accessibilitySummary && run.accessibilitySummary.status !== 'not_run' && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'accessibility'}
            onClick={() => setActiveTab('accessibility')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === 'accessibility'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            Accessibility ({run.accessibilitySummary.uniqueViolationRuleGroups} rule
            {run.accessibilitySummary.uniqueViolationRuleGroups === 1 ? '' : 's'})
          </button>
        )}
        {run.responsiveSummary && run.responsiveSummary.status !== 'not_run' && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'responsive'}
            onClick={() => setActiveTab('responsive')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === 'responsive'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            Responsive ({run.responsiveSummary.uniqueDetectedIssueGroups} issue
            {run.responsiveSummary.uniqueDetectedIssueGroups === 1 ? '' : 's'})
          </button>
        )}
        {run.crossBrowserSummary && run.crossBrowserSummary.status !== 'not_run' && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'cross-browser'}
            onClick={() => setActiveTab('cross-browser')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === 'cross-browser'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            Cross-Browser ({run.crossBrowserSummary.uniqueDetectedIssueGroups} issue
            {run.crossBrowserSummary.uniqueDetectedIssueGroups === 1 ? '' : 's'})
          </button>
        )}
        {run.performanceSummary && run.performanceSummary.status !== 'not_run' && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'performance'}
            onClick={() => setActiveTab('performance')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === 'performance'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            Performance ({run.performanceSummary.opportunityGroupCount} opp)
          </button>
        )}
      </div>

      {/* PAGES TAB */}
      {activeTab === 'pages' && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['issues', 'With Issues'],
                  ['passed', 'Passed'],
                  ['inconclusive', 'Inconclusive'],
                  ['blocked', 'Blocked/Unusable'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPageFilter(key)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    pageFilter === key
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={pageSearch}
                onChange={(e) => setPageSearch(e.target.value)}
                placeholder="Filter by URL or title..."
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
              />
              <select
                aria-label="Sort pages"
                value={pageSort}
                onChange={(e) => setPageSort(e.target.value as PageSort)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="order">Discovery order</option>
                <option value="issues">Most issues</option>
                <option value="status">HTTP status</option>
                <option value="duration">Slowest</option>
                <option value="url">URL A–Z</option>
              </select>
            </div>
          </div>

          {pageLoadError && (
            <div className="mx-4 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {pageLoadError}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5">Page</th>
                  <th className="px-2.5 py-2.5">Depth</th>
                  <th className="px-2.5 py-2.5">HTTP</th>
                  <th className="px-2.5 py-2.5">Coverage</th>
                  <th className="px-2.5 py-2.5">Issues</th>
                  <th className="px-2.5 py-2.5">Broken Links</th>
                  <th className="px-2.5 py-2.5">Duration</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredPages.map((p) => {
                  const cov = coverageMeta(p.inspectionCoverage);
                  return (
                    <tr key={p.pageId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <div className="max-w-[340px] truncate font-semibold text-slate-900">
                          {p.pageTitle ?? p.requestedUrl}
                        </div>
                        <div className="max-w-[340px] truncate font-mono text-[11px] text-slate-500">
                          {p.requestedUrl}
                          {p.redirectCount > 0 && p.finalUrl && p.finalUrl !== p.requestedUrl
                            ? ` → ${p.finalUrl}`
                            : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-700">
                        {p.depth}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono font-semibold text-slate-800">
                        {p.httpStatus ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${cov.className}`}
                        >
                          {cov.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-800">
                        {p.detectedIssues}
                        {p.potentialIssues + p.scanLimitations > 0 && (
                          <span className="ml-1 text-[10px] text-slate-500">
                            (+{p.potentialIssues + p.scanLimitations})
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-800">
                        {p.brokenLinksOnPage}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-slate-600">
                        {formatDuration(p.totalDurationMs)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void handleInspectPage(p)}
                          disabled={loadingPage}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                        >
                          Inspect Page
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredPages.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      {isRunning
                        ? 'Waiting for first completed page...'
                        : 'No pages match filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* LINKS TAB */}
      {activeTab === 'links' && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-600">
                <strong>{linkSummary?.uniqueBrokenDestinations ?? 0}</strong> unique broken
                destination(s) across <strong>{linkSummary?.brokenLinkOccurrences ?? 0}</strong>{' '}
                occurrence(s) · {linkSummary?.skippedLinksCount ?? 0} skipped ·{' '}
                {linkSummary?.outOfScopeLinksCount ?? 0} out of scope
              </div>
              <input
                type="search"
                value={linkSearch}
                onChange={(e) => setLinkSearch(e.target.value)}
                placeholder="Search destination URL..."
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['broken', 'Broken'],
                  ['redirected', 'Redirected'],
                  ['redirect_error', 'Redirect Error'],
                  ['server_error', 'Server Error'],
                  ['access_restricted', 'Restricted'],
                  ['rate_limited', 'Rate Limited'],
                  ['network_failure', 'Network Error'],
                  ['inconclusive', 'Inconclusive'],
                  ['skipped', 'Skipped'],
                  ['out_of_scope', 'Out of Scope'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLinkFilter(key)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    linkFilter === key
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4">
            {!runIsTerminal ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Broken-link results appear once crawling and HEAD/GET confirmation finish.
              </div>
            ) : loadingLinks ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading link inventory...
              </div>
            ) : linksError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {linksError}
              </div>
            ) : visibleLinks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-slate-500">
                <Link2Off className="mb-2 h-6 w-6 text-slate-600" />
                No links match the selected filter.
              </div>
            ) : (
              <div className="space-y-2">
                {visibleLinks.map((group) => {
                  const rowKey = `${group.status}|${group.skipReason ?? ''}|${group.destinationUrl}`;
                  const expanded = expandedLinks.has(rowKey);
                  const meta = linkStatusMeta(group.status);
                  return (
                    <article
                      key={rowKey}
                      className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggleLinkExpanded(rowKey)}
                        className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left text-xs hover:bg-slate-50"
                      >
                        {expanded ? (
                          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                        ) : (
                          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                            {group.httpStatus !== null && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                                HTTP {group.httpStatus}
                              </span>
                            )}
                            {group.skipReason && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                {linkSkipReasonLabel(group.skipReason)}
                              </span>
                            )}
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                              {group.methodUsed}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {group.occurrenceCount} occurrence
                              {group.occurrenceCount === 1 ? '' : 's'} · {group.sourcePages.length}{' '}
                              source page
                              {group.sourcePages.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="mt-1 break-all font-mono text-xs font-semibold text-slate-900">
                            {group.destinationUrl}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600">{group.message}</div>
                        </div>
                      </button>

                      {expanded && (
                        <div className="space-y-2 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs">
                          <div>
                            <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Source Pages ({group.sourcePages.length})
                            </div>
                            <ul className="space-y-1 font-mono text-[11px] text-slate-700">
                              {group.sourcePages.map((src, i) => (
                                <li key={`${src.sourcePageUrl}-${i}`} className="break-all">
                                  {src.sourcePageUrl}
                                  {src.linkText ? (
                                    <span className="ml-1.5 font-sans text-slate-500">
                                      (“{src.linkText}”)
                                    </span>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          </div>

                          {group.redirectChain.length > 0 && (
                            <div>
                              <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                                Redirect Chain
                              </div>
                              <ul className="space-y-0.5 font-mono text-[11px] text-slate-600">
                                {group.redirectChain.map((hop, idx) => (
                                  <li key={idx} className="flex flex-wrap items-center gap-1">
                                    <span className="rounded bg-slate-200 px-1 text-[10px]">
                                      {hop.statusCode}
                                    </span>
                                    <span>{hop.fromUrl}</span>
                                    <ArrowRight className="h-3 w-3 text-slate-600" />
                                    <span>{hop.toUrl}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {Object.keys(group.diagnostic).length > 0 && (
                            <pre className="max-h-40 overflow-auto rounded border border-slate-200 bg-white p-2 font-mono text-[10px] text-slate-700">
                              {JSON.stringify(group.diagnostic, null, 2)}
                            </pre>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* AGGREGATED FINDINGS TAB */}
      {activeTab === 'findings' &&
        (isActivelyRunning ? (
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 px-5 py-8 text-center text-xs text-teal-950">
            <div className="font-semibold">
              Provisional findings: {displayDetectedGroups} detected issue group(s),{' '}
              {displayPotentialGroups} pending verification, {displayLimitationGroups} limitation(s)
            </div>
            <p className="mt-1 text-teal-900/80">
              Full cross-page fingerprints, affected-page lists, and diagnostic templates finalize
              when the crawl finishes or is cancelled.
            </p>
          </div>
        ) : loadingGroups ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading grouped findings...
          </div>
        ) : groupsPayload && !groupsError ? (
          <FindingGroupsList groups={groupsPayload.groups} isRunning={false} />
        ) : (
          <FindingsList findings={run.findings} isRunning={false} />
        ))}

      {/* ACCESSIBILITY TAB */}
      {activeTab === 'accessibility' && (
        <AccessibilityResultsView run={run} isRunning={isActivelyRunning} />
      )}

      {/* RESPONSIVE TAB */}
      {activeTab === 'responsive' && (
        <ResponsiveResultsView run={run} isRunning={isActivelyRunning} />
      )}

      {/* CROSS-BROWSER TAB */}
      {activeTab === 'cross-browser' && (
        <CrossBrowserResultsView run={run} isRunning={isActivelyRunning} />
      )}

      {/* PERFORMANCE TAB */}
      {activeTab === 'performance' && (
        <PerformanceResultsView run={run} isRunning={isActivelyRunning} />
      )}

      {/* INDIVIDUAL CRAWLED PAGE DETAIL MODAL */}
      {selectedPageRecord && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Individual crawled page inspection"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setSelectedPageRecord(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-6xl overflow-auto rounded-xl bg-slate-50 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-sm font-bold text-slate-900">
                    {selectedPageRecord.pageTitle ?? selectedPageRecord.requestedUrl}
                  </h3>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
                    HTTP {selectedPageRecord.httpStatus ?? '—'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${coverageMeta(selectedPageRecord.inspectionCoverage).className}`}
                  >
                    {coverageMeta(selectedPageRecord.inspectionCoverage).label}
                  </span>
                </div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-slate-500">
                  Requested: {selectedPageRecord.requestedUrl}
                  {selectedPageRecord.finalUrl &&
                  selectedPageRecord.finalUrl !== selectedPageRecord.requestedUrl
                    ? ` · Final: ${selectedPageRecord.finalUrl}`
                    : ''}
                  {selectedPageRecord.baseUri ? ` · Base: ${selectedPageRecord.baseUri}` : ''}
                </div>
                {selectedPageRecord.coverageSummary && (
                  <p className="mt-1 text-xs text-slate-600">
                    {selectedPageRecord.coverageSummary}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedPageRecord(null)}
                aria-label="Close page inspection"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-4 p-5 xl:grid-cols-12">
              <div className="space-y-4 xl:col-span-7">
                {selectedPageRecord.sourceUrls.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
                    <div className="mb-1 font-semibold text-slate-800">Discovered From</div>
                    <ul className="space-y-0.5 font-mono text-[11px] text-slate-600">
                      {selectedPageRecord.sourceUrls.map((src) => (
                        <li key={src}>{src}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <FindingsList findings={selectedPageRecord.findings} isRunning={false} />
              </div>
              <div className="xl:col-span-5">
                <ScreenshotViewer
                  artifact={selectedPageRecord.artifacts[0] ?? null}
                  pageTitle={selectedPageRecord.pageTitle}
                  isRunning={false}
                  inspectionCoverage={selectedPageRecord.inspectionCoverage}
                  renderSignals={selectedPageRecord.renderSignals}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
