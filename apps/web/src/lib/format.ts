import type { FindingCategory, FindingSeverity, RunRecord, RunSummary } from '@sitelens/shared';

export function formatDuration(ms: number | null): string {
  if (ms === null) {
    return '—';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function categoryLabel(category: FindingCategory): string {
  switch (category) {
    case 'console_error':
      return 'Console Error';
    case 'uncaught_exception':
      return 'Uncaught Exception';
    case 'http_error':
      return 'HTTP Error';
    case 'network_failure':
      return 'Network Failure';
    case 'navigation':
      return 'Navigation';
    case 'evidence_error':
      return 'Evidence Error';
    case 'access_restricted':
      return 'Access Restricted';
    case 'rate_limited':
      return 'Rate Limited';
    case 'policy_blocked':
      return 'Policy Blocked';
  }
}

export function severityClasses(severity: FindingSeverity): string {
  switch (severity) {
    case 'critical':
      return 'bg-rose-50 text-rose-800 ring-rose-200';
    case 'high':
      return 'bg-orange-50 text-orange-800 ring-orange-200';
    case 'medium':
      return 'bg-amber-50 text-amber-800 ring-amber-200';
    case 'low':
      return 'bg-sky-50 text-sky-800 ring-sky-200';
    case 'info':
      return 'bg-slate-100 text-slate-700 ring-slate-200';
  }
}

export function outcomeBadge(
  run: Pick<RunRecord | RunSummary, 'executionStatus' | 'siteOutcome'>,
): {
  label: string;
  className: string;
} {
  if (run.executionStatus === 'queued') {
    return { label: 'Queued', className: 'bg-slate-100 text-slate-700 ring-slate-200' };
  }
  if (run.executionStatus === 'running') {
    return { label: 'Running', className: 'bg-teal-50 text-teal-800 ring-teal-200' };
  }
  if (run.executionStatus === 'engine_error') {
    return { label: 'Engine Error', className: 'bg-rose-100 text-rose-900 ring-rose-300' };
  }
  if (run.siteOutcome === 'passed') {
    return { label: 'Passed', className: 'bg-emerald-50 text-emerald-800 ring-emerald-200' };
  }
  if (run.siteOutcome === 'issues_found') {
    return { label: 'Issues Found', className: 'bg-amber-50 text-amber-800 ring-amber-200' };
  }
  return { label: 'Inconclusive', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
}
