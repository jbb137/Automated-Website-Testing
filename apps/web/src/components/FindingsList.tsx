import { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Layers } from 'lucide-react';
import type { Finding, FindingClassification } from '@sitelens/shared';
import {
  categoryLabel,
  classificationMeta,
  confidenceMeta,
  formatTimestamp,
  severityClasses,
} from '../lib/format.js';

interface FindingsListProps {
  findings: Finding[];
  isRunning: boolean;
}

type FilterKey = 'all' | FindingClassification;

const FILTER_OPTIONS: readonly { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'detected_issue', label: 'Detected Issues' },
  { key: 'potential_issue', label: 'Needs Verification' },
  { key: 'scan_limitation', label: 'Limitations' },
  { key: 'informational', label: 'Info' },
  { key: 'legacy_unclassified', label: 'Legacy' },
];

export function FindingsList({ findings, isRunning }: FindingsListProps) {
  const [selectedFilter, setSelectedFilter] = useState<FilterKey>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const countsByGroup = useMemo(() => {
    const map = new Map<FilterKey, number>();
    map.set('all', findings.length);
    for (const finding of findings) {
      map.set(finding.classification, (map.get(finding.classification) ?? 0) + 1);
    }
    return map;
  }, [findings]);

  const effectiveFilter =
    selectedFilter !== 'all' && (countsByGroup.get(selectedFilter) ?? 0) === 0
      ? 'all'
      : selectedFilter;

  const visibleFindings = useMemo(() => {
    if (effectiveFilter === 'all') {
      return findings;
    }
    return findings.filter((item) => item.classification === effectiveFilter);
  }, [findings, effectiveFilter]);

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <section
      aria-labelledby="findings-heading"
      className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs"
    >
      <div className="border-b border-slate-200 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="findings-heading" className="text-sm font-semibold text-slate-900">
            Findings &amp; Observations ({findings.length})
          </h3>
          {findings.length > 0 && (
            <span className="text-xs text-slate-500">
              Click any row to inspect grouped events &amp; evidence
            </span>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter findings">
          {FILTER_OPTIONS.filter(
            (opt) => opt.key === 'all' || (countsByGroup.get(opt.key) ?? 0) > 0,
          ).map((option) => {
            const count = countsByGroup.get(option.key) ?? 0;
            const active = effectiveFilter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedFilter(option.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>{option.label}</span>
                <span
                  className={`font-mono text-[10px] ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-5">
        {findings.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 px-6 py-10 text-center">
            <CheckCircle2 className="mb-2 h-7 w-7 text-emerald-600" />
            <div className="text-sm font-semibold text-slate-900">
              {isRunning
                ? 'Collecting browser events...'
                : 'No issues detected in the executed checks'}
            </div>
            <p className="mt-1 max-w-md text-xs text-slate-600">
              {isRunning
                ? 'Console errors, uncaught exceptions, failed requests, and policy events will appear here.'
                : 'Console output, uncaught exceptions, and observed HTTP/network requests did not trigger findings during the inspection window.'}
            </p>
          </div>
        ) : visibleFindings.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-6 py-8 text-center text-xs text-slate-600">
            No items match the selected filter.
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleFindings.map((finding) => {
              const expanded = expandedIds.has(finding.id);
              const classMeta = classificationMeta(finding.classification);
              const confMeta = confidenceMeta(finding.confidence);
              const relatedCount = finding.relatedEvents?.length ?? 0;

              return (
                <article
                  key={finding.id}
                  className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => toggleExpanded(finding.id)}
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
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${classMeta.className}`}
                        >
                          {classMeta.label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ring-1 ${severityClasses(
                            finding.severity,
                          )}`}
                        >
                          {finding.severity}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {categoryLabel(finding.category)}
                        </span>
                        {finding.confidence && finding.confidence !== 'legacy_unknown' && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${confMeta.className}`}
                          >
                            {confMeta.label}
                          </span>
                        )}
                        {relatedCount > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
                            <Layers className="h-3 w-3" />+{relatedCount} grouped
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 text-sm font-semibold text-slate-900">
                        {finding.title}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">
                        {finding.description}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        <span className="max-w-full truncate font-mono">{finding.affectedUrl}</span>
                        <span>{formatTimestamp(finding.timestamp)}</span>
                      </div>
                    </div>
                  </button>

                  {expanded && (
                    <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs">
                      {(finding.groupingReason || finding.severityReason) && (
                        <div className="space-y-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-indigo-950">
                          {finding.severityReason && (
                            <div>
                              <strong>Severity rationale:</strong> {finding.severityReason}
                            </div>
                          )}
                          {finding.groupingReason && (
                            <div>
                              <strong>Correlation note:</strong> {finding.groupingReason}
                            </div>
                          )}
                        </div>
                      )}

                      {finding.diagnostic && (
                        <div className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2">
                          <div>
                            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Why It May Matter
                            </div>
                            <p className="mt-0.5 text-slate-700">
                              {finding.diagnostic.whyItMayMatter}
                            </p>
                          </div>
                          <div>
                            <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                              Suggested Investigation
                            </div>
                            <p className="mt-0.5 text-slate-700">
                              {finding.diagnostic.investigation}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                            Check Module
                          </div>
                          <div className="mt-0.5 font-mono text-slate-800">{finding.module}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                            Affected URL
                          </div>
                          <div className="mt-0.5 break-all font-mono text-slate-800">
                            {finding.affectedUrl}
                          </div>
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                          Observed Evidence (Sanitized)
                        </div>
                        <pre className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-800">
                          {JSON.stringify(finding.evidence, null, 2)}
                        </pre>
                      </div>

                      {relatedCount > 0 && (
                        <div>
                          <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                            Related Grouped Events ({relatedCount})
                          </div>
                          <div className="space-y-2">
                            {finding.relatedEvents.map((related, idx) => (
                              <div
                                key={`${related.eventType}-${related.timestamp}-${idx}`}
                                className="rounded-lg border border-slate-200 bg-white p-2.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-800">
                                    {related.summary}
                                  </span>
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                    {related.eventType}
                                  </span>
                                </div>
                                <div className="mt-0.5 break-all font-mono text-[11px] text-slate-500">
                                  {related.affectedUrl}
                                </div>
                                <pre className="mt-1.5 max-h-40 overflow-auto rounded bg-slate-50 p-2 font-mono text-[10px] whitespace-pre-wrap text-slate-700">
                                  {JSON.stringify(related.evidence, null, 2)}
                                </pre>
                              </div>
                            ))}
                          </div>
                        </div>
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
  );
}
