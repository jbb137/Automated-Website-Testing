import type {
  ExecutionStatus,
  FindingCategory,
  FindingClassification,
  FindingConfidence,
  FindingSeverity,
  InspectionCoverage,
  LinkSkipReason,
  LinkStatus,
  RunRecord,
  RunSummary,
  TerminationReason,
} from '@sitelens/shared';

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
    case 'proxy_error':
      return 'Proxy / Transport Error';
    case 'resource_limit':
      return 'Resource Budget Limit';
    case 'broken_link':
      return 'Broken Link';
    case 'soft_404_suspected':
      return 'Suspected Soft 404';
  }
}

export function confidenceMeta(confidence: FindingConfidence | undefined): {
  label: string;
  className: string;
} {
  switch (confidence) {
    case 'directly_observed':
      return {
        label: 'Directly Observed',
        className: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
      };
    case 'supported_by_correlation':
      return {
        label: 'Correlated Evidence',
        className: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
      };
    case 'suspected_relationship':
      return {
        label: 'Suspected Link',
        className: 'bg-amber-50 text-amber-800 ring-amber-200',
      };
    case 'requires_manual_verification':
      return {
        label: 'Verify Manually',
        className: 'bg-amber-50 text-amber-900 ring-amber-300',
      };
    default:
      return {
        label: 'Legacy',
        className: 'bg-slate-100 text-slate-600 ring-slate-200',
      };
  }
}

export function terminationReasonLabel(
  reason: TerminationReason | null | undefined,
  executionStatus?: ExecutionStatus,
): string {
  if (!reason && (executionStatus === 'queued' || executionStatus === 'running')) {
    return executionStatus === 'queued' ? 'Queued' : 'In Progress';
  }
  switch (reason) {
    case 'queue_exhausted':
      return 'Full Discovery Queue Completed';
    case 'page_limit_reached':
      return 'Stopped: Page Limit Reached';
    case 'depth_limit_reached':
      return 'Completed to Depth Limit';
    case 'request_limit_reached':
      return 'Stopped: Request Limit Reached';
    case 'byte_limit_reached':
      return 'Stopped: Byte Transfer Limit Reached';
    case 'time_limit_reached':
      return 'Stopped: Time Limit Reached';
    case 'rate_limited':
      return 'Stopped: Rate Limited (HTTP 429)';
    case 'cancelled':
      return 'Cancelled by User';
    case 'interrupted':
      return 'Interrupted (Server Restart)';
    case 'engine_error':
      return 'Stopped: Engine Error';
    default:
      return executionStatus === 'queued' || executionStatus === 'running'
        ? 'In Progress'
        : 'Pending';
  }
}

export function linkStatusMeta(status: LinkStatus): { label: string; className: string } {
  switch (status) {
    case 'reachable':
      return { label: 'Reachable', className: 'bg-emerald-50 text-emerald-800 ring-emerald-200' };
    case 'broken':
      return { label: 'Broken', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    case 'redirected':
      return { label: 'Redirected', className: 'bg-teal-50 text-teal-800 ring-teal-200' };
    case 'redirect_error':
      return { label: 'Redirect Error', className: 'bg-orange-50 text-orange-800 ring-orange-200' };
    case 'server_error':
      return { label: 'Server Error', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    case 'access_restricted':
      return { label: 'Restricted', className: 'bg-sky-50 text-sky-800 ring-sky-200' };
    case 'rate_limited':
      return { label: 'Rate Limited', className: 'bg-amber-50 text-amber-800 ring-amber-200' };
    case 'network_failure':
      return { label: 'Network Error', className: 'bg-orange-50 text-orange-800 ring-orange-200' };
    case 'inconclusive':
      return { label: 'Inconclusive', className: 'bg-amber-50 text-amber-800 ring-amber-200' };
    case 'skipped':
      return { label: 'Skipped', className: 'bg-slate-100 text-slate-600 ring-slate-200' };
  }
}

export function linkSkipReasonLabel(reason: LinkSkipReason | null | undefined): string {
  switch (reason) {
    case 'out_of_scope':
      return 'Out of scope';
    case 'unsupported_scheme':
      return 'Unsupported scheme';
    case 'download_attribute':
      return 'Download attribute';
    case 'non_html_extension':
      return 'Non-HTML file';
    case 'query_string_skipped':
      return 'Query string excluded';
    case 'excluded_auth_or_action':
      return 'Auth / state-changing path';
    case 'sensitive_url':
      return 'Sensitive URL/token';
    case 'robots_disallowed':
      return 'Disallowed by robots.txt';
    case 'user_excluded':
      return 'User-excluded path';
    case 'depth_limit_exceeded':
      return 'Depth limit';
    case 'page_limit_exceeded':
      return 'Page limit';
    case 'link_check_limit_exceeded':
      return 'Link-check cap';
    case 'duplicate_alias':
      return 'Redirect alias';
    case 'extraction_cap_reached':
      return 'Extraction cap';
    default:
      return 'Skipped';
  }
}

export function classificationMeta(classification: FindingClassification): {
  label: string;
  className: string;
} {
  switch (classification) {
    case 'detected_issue':
      return { label: 'Detected Issue', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    case 'potential_issue':
      return {
        label: 'Needs Verification',
        className: 'bg-amber-50 text-amber-800 ring-amber-200',
      };
    case 'scan_limitation':
      return { label: 'Limitation', className: 'bg-sky-50 text-sky-800 ring-sky-200' };
    case 'informational':
      return { label: 'Informational', className: 'bg-slate-100 text-slate-700 ring-slate-200' };
    case 'legacy_unclassified':
      return { label: 'Legacy', className: 'bg-slate-100 text-slate-600 ring-slate-300' };
  }
}

export function coverageMeta(coverage: InspectionCoverage): {
  label: string;
  className: string;
} {
  switch (coverage) {
    case 'full':
      return {
        label: 'Configured Checks Completed',
        className: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
      };
    case 'partial':
      return { label: 'Partial Coverage', className: 'bg-amber-50 text-amber-800 ring-amber-200' };
    case 'blocked':
      return { label: 'Blocked', className: 'bg-sky-50 text-sky-800 ring-sky-200' };
    case 'unusable':
      return { label: 'Unusable', className: 'bg-rose-50 text-rose-800 ring-rose-200' };
    case 'legacy_unknown':
      return { label: 'Legacy', className: 'bg-slate-100 text-slate-600 ring-slate-200' };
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
  if (run.executionStatus === 'cancelled') {
    return { label: 'Cancelled', className: 'bg-slate-100 text-slate-800 ring-slate-300' };
  }
  if (run.executionStatus === 'interrupted') {
    return { label: 'Interrupted', className: 'bg-orange-50 text-orange-800 ring-orange-200' };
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
