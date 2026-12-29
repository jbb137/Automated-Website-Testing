import { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight } from 'lucide-react';
import type { Finding, FindingCategory } from '@sitelens/shared';
import { categoryLabel, formatTimestamp, severityClasses } from '../lib/format.js';

interface FindingsListProps {
  findings: Finding[];
  isRunning: boolean;
}

type FilterKey = 'all' | FindingCategory;

const FILTER_OPTIONS: readonly { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'console_error', label: 'Console' },
  { key: 'uncaught_exception', label: 'Exceptions' },
  { key: 'http_error', label: 'HTTP Errors' },
  { key: 'network_failure', label: 'Network' },
  { key: 'navigation', label: 'Navigation' },
  { key: 'access_restricted', label: 'Restricted' },
  { key: 'rate_limited', label: 'Rate Limited' },
  { key: 'policy_blocked', label: 'Policy Blocked' },
  { key: 'evidence_error', label: 'Evidence' },
];

export function FindingsList({ findings, isRunning }: FindingsListProps) {
  const [selectedFilter, setSelectedFilter] = useState<FilterKey>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const countsByCategory = useMemo(() => {
    const map = new Map<FilterKey, number>();
    map.set('all', findings.length);
    for (const finding of findings) {
      map.set(finding.category, (map.get(finding.category) ?? 0) + 1);
    }
    return map;
  }, [findings]);

  const effectiveFilter =
    selectedFilter !== 'all' && (countsByCategory.get(selectedFilter) ?? 0) === 0
      ? 'all'
      : selectedFilter;

  const visibleFindings = useMemo(() => {
    if (effectiveFilter === 'all') {
      return findings;
    }
    return findings.filter((item) => item.category === effectiveFilter);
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
            Detailed Findings ({findings.length})
          </h3>
          {findings.length > 0 && (
            <span className="text-xs text-slate-500">Click any row to inspect raw evidence</span>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter findings">
          {FILTER_OPTIONS.filter(
            (opt) => opt.key === 'all' || (countsByCategory.get(opt.key) ?? 0) > 0,
          ).map((option) => {
            const count = countsByCategory.get(option.key) ?? 0;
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
            No findings match the selected category filter.
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleFindings.map((finding) => {
              const expanded = expandedIds.has(finding.id);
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
                      <div className="flex flex-wrap items-center gap-2">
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
                        <span className="text-sm font-semibold text-slate-900">
                          {finding.title}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                        {finding.description}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                        <span className="max-w-full truncate font-mono">{finding.affectedUrl}</span>
                        <span>{formatTimestamp(finding.timestamp)}</span>
                      </div>
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs">
                      <div className="mb-2 grid gap-2 sm:grid-cols-2">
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
                          Observed Evidence
                        </div>
                        <pre className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-800">
                          {JSON.stringify(finding.evidence, null, 2)}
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
