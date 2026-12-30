import { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Globe, Layers } from 'lucide-react';
import type { FindingGroup } from '@sitelens/shared';
import {
  categoryLabel,
  classificationMeta,
  confidenceMeta,
  formatTimestamp,
  severityClasses,
} from '../lib/format.js';

interface FindingGroupsListProps {
  groups: FindingGroup[];
  isRunning: boolean;
}

export function FindingGroupsList({ groups, isRunning }: FindingGroupsListProps) {
  const [clsFilter, setClsFilter] = useState('all');
  const [sevFilter, setSevFilter] = useState('all');
  const [catFilter, setCatFilter] = useState('all');
  const [confFilter, setConfFilter] = useState('all');
  const [pageFilter, setPageFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const categories = useMemo(
    () => Array.from(new Set(groups.map((g) => g.category))).sort(),
    [groups],
  );
  const allPages = useMemo(
    () => Array.from(new Set(groups.flatMap((g) => g.affectedPages))).sort(),
    [groups],
  );

  const visibleGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (clsFilter !== 'all' && g.classification !== clsFilter) return false;
      if (sevFilter !== 'all' && g.severity !== sevFilter) return false;
      if (catFilter !== 'all' && g.category !== catFilter) return false;
      if (confFilter !== 'all' && g.confidence !== confFilter) return false;
      if (pageFilter !== 'all' && !g.affectedPages.includes(pageFilter)) return false;
      if (q && !`${g.title} ${g.description} ${g.sourceResource ?? ''}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [groups, clsFilter, sevFilter, catFilter, confFilter, pageFilter, search]);

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section
      aria-labelledby="grouped-findings-heading"
      className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs"
    >
      <div className="space-y-3 border-b border-slate-200 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="grouped-findings-heading" className="text-sm font-semibold text-slate-900">
            Grouped Findings ({groups.length} unique groups)
          </h3>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search groups..."
            className="w-48 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-teal-600 focus:outline-none sm:w-56"
          />
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <select
            aria-label="Filter by classification"
            value={clsFilter}
            onChange={(e) => setClsFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Classifications</option>
            <option value="detected_issue">Detected Issues</option>
            <option value="potential_issue">Needs Verification</option>
            <option value="scan_limitation">Scan Limitations</option>
            <option value="informational">Informational</option>
            <option value="legacy_unclassified">Legacy</option>
          </select>

          <select
            aria-label="Filter by severity"
            value={sevFilter}
            onChange={(e) => setSevFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="info">Info</option>
          </select>

          <select
            aria-label="Filter by category"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {categoryLabel(cat as Parameters<typeof categoryLabel>[0])}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by confidence"
            value={confFilter}
            onChange={(e) => setConfFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Verification Status</option>
            <option value="directly_observed">Directly Observed</option>
            <option value="supported_by_correlation">Correlated Evidence</option>
            <option value="suspected_relationship">Suspected Link</option>
            <option value="requires_manual_verification">Verify Manually</option>
          </select>

          <select
            aria-label="Filter by affected page"
            value={pageFilter}
            onChange={(e) => setPageFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Pages ({allPages.length})</option>
            {allPages.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="p-5">
        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 px-6 py-10 text-center">
            <CheckCircle2 className="mb-2 h-7 w-7 text-emerald-600" />
            <div className="text-sm font-semibold text-slate-900">
              {isRunning
                ? 'Grouping observations as pages complete...'
                : 'No issues detected in the executed checks'}
            </div>
            <p className="mt-1 max-w-md text-xs text-slate-600">
              {isRunning
                ? 'Final cross-page fingerprints and diagnostic groups appear once the crawl completes.'
                : 'Console output, exceptions, HTTP/network responses, and soft-404 heuristics did not trigger finding groups.'}
            </p>
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-6 py-8 text-center text-xs text-slate-600">
            No finding groups match the selected filters.
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleGroups.map((group) => {
              const expanded = expandedIds.has(group.groupId);
              const cls = classificationMeta(group.classification);
              const conf = confidenceMeta(group.confidence);

              return (
                <article
                  key={group.groupId}
                  className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => toggleExpanded(group.groupId)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50"
                  >
                    {expanded ? (
                      <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${cls.className}`}
                        >
                          {cls.label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ring-1 ${severityClasses(
                            group.severity,
                          )}`}
                        >
                          {group.severity}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${conf.className}`}
                        >
                          {conf.label}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                          {categoryLabel(group.category as Parameters<typeof categoryLabel>[0])}
                        </span>
                        {group.isThirdPartyOrigin && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-200">
                            <Globe className="h-3 w-3" />
                            Third-Party
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
                          <Layers className="h-3 w-3" />
                          {group.occurrenceCount} occurrence{group.occurrenceCount === 1 ? '' : 's'}{' '}
                          · {group.affectedPageCount} page{group.affectedPageCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-semibold text-slate-900">
                        {group.title}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">
                        {group.description}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-slate-500">
                        <span className="max-w-full truncate font-mono">
                          {group.sourceResource ?? group.sourceOrigin ?? '—'}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {group.groupId}
                        </span>
                      </div>
                    </div>
                  </button>

                  {expanded && (
                    <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs">
                      {group.diagnostic && (
                        <div className="grid gap-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2">
                          <div>
                            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Observed
                            </div>
                            <p className="mt-0.5 text-slate-800">{group.diagnostic.observed}</p>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Why It May Matter
                            </div>
                            <p className="mt-0.5 text-slate-800">
                              {group.diagnostic.whyItMayMatter}
                            </p>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Suggested Investigation
                            </div>
                            <p className="mt-0.5 text-slate-800">
                              {group.diagnostic.investigation}
                            </p>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Verification &amp; Limits
                            </div>
                            <p className="mt-0.5 text-slate-800">
                              {group.diagnostic.manualVerificationNeeded
                                ? 'Manual verification recommended.'
                                : 'Directly observed in executed checks.'}
                              {group.diagnostic.scannerLimitationsNote
                                ? ` ${group.diagnostic.scannerLimitationsNote}`
                                : ''}
                            </p>
                          </div>
                        </div>
                      )}

                      {(group.severityReason || group.groupingReason) && (
                        <div className="space-y-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-indigo-950">
                          {group.severityReason && (
                            <div>
                              <strong>Severity rationale:</strong> {group.severityReason}
                            </div>
                          )}
                          {group.groupingReason && (
                            <div>
                              <strong>Grouping / correlation note:</strong> {group.groupingReason}
                            </div>
                          )}
                        </div>
                      )}

                      <div>
                        <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                          Affected Pages ({group.affectedPageCount})
                        </div>
                        <ul className="max-h-36 space-y-0.5 overflow-auto rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-700">
                          {group.affectedPages.map((p) => (
                            <li key={p} className="break-all">
                              {p}
                            </li>
                          ))}
                        </ul>
                      </div>

                      {group.relatedEvents.length > 0 && (
                        <div>
                          <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                            Related Correlated Events ({group.relatedEvents.length})
                          </div>
                          <div className="space-y-1.5">
                            {group.relatedEvents.map((ev, idx) => (
                              <div
                                key={`${ev.eventType}-${ev.timestamp}-${idx}`}
                                className="rounded-lg border border-slate-200 bg-white p-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-800">{ev.summary}</span>
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                    {ev.eventType}
                                  </span>
                                </div>
                                <div className="mt-0.5 break-all font-mono text-[11px] text-slate-500">
                                  {ev.affectedUrl}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                          Representative Evidence (Sanitized) · Latest:{' '}
                          {formatTimestamp(group.occurrenceTimestamps[0] ?? null)}
                        </div>
                        <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] whitespace-pre-wrap text-slate-800">
                          {JSON.stringify(group.representativeEvidence, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
