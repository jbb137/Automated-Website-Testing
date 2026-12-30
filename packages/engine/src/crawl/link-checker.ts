import {
  DEFAULT_LINK_GET_MAX_BYTES,
  emptyLinkCheckSummary,
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  type LinkCheckGroup,
  type LinkCheckSummary,
  type LinkSkipReason,
  type LinkSourceRef,
  type LinkStatus,
  type RedirectHop,
} from '@sitelens/shared';
import type { CrawlBudget } from '../security/crawl-budget.js';
import type { GuardProxyHandle } from '../security/guard-proxy.js';
import { guardedFetch } from '../security/guarded-fetch.js';
import type { DnsLookupFn } from '../security/ip-check.js';
import { isUserExcludedPath } from './exclusions.js';
import { isWithinCrawlScope, type CrawlScope } from './url-normalizer.js';

export interface DiscoveredLinkEntry {
  destinationUrl: string;
  normalizedUrl: string;
  sourcePages: LinkSourceRef[];
  occurrenceCount: number;
}

export interface CrawledDestinationRecord {
  httpStatus: number | null;
  finalUrl: string | null;
  redirectChain: RedirectHop[];
  navigationSucceeded: boolean;
  errorMessage: string | null;
}

export interface CheckLinksOptions {
  destinations: DiscoveredLinkEntry[];
  crawledPages: Map<string, CrawledDestinationRecord>;
  skippedLinks: LinkCheckGroup[];
  outOfScopeLinks: LinkCheckGroup[];
  totalDiscoveredLinks: number;
  scope: CrawlScope;
  excludedPaths?: readonly string[];
  proxy: GuardProxyHandle;
  budget: CrawlBudget;
  maxUniqueLinkChecks: number;
  allowedPorts: readonly number[];
  maxRedirects: number;
  requestDelayMs: number;
  timeoutMs?: number;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  abortSignal?: AbortSignal;
  onProgress?: (checked: number, total: number, brokenUnique: number) => void;
}

export interface CheckLinksResult {
  groups: LinkCheckGroup[];
  skippedLinks: LinkCheckGroup[];
  outOfScopeLinks: LinkCheckGroup[];
  summary: LinkCheckSummary;
  rateLimited: boolean;
  linkCheckLimitReached: boolean;
  skippedDueToBudgetCount: number;
  skippedDueToLinkCapCount: number;
}

const HEAD_RETRY_WITH_GET_STATUSES = new Set([400, 403, 404, 405, 410, 500, 501, 502, 503]);

function delay(ms: number, abortSignal?: AbortSignal): Promise<void> {
  if (ms <= 0 || abortSignal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolveDelay) => {
    const timer = setTimeout(() => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolveDelay();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolveDelay();
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

function classifyHttpStatus(
  statusCode: number,
  redirectCount: number,
): { status: LinkStatus; message: string } {
  if (statusCode === 404 || statusCode === 410) {
    return {
      status: 'broken',
      message: `Confirmed broken link (HTTP ${statusCode}).`,
    };
  }
  if (statusCode === 401 || statusCode === 403) {
    return {
      status: 'access_restricted',
      message: `Destination restricted access (HTTP ${statusCode}); not classified as a confirmed broken link.`,
    };
  }
  if (statusCode === 429) {
    return {
      status: 'rate_limited',
      message: 'Destination returned HTTP 429 Too Many Requests.',
    };
  }
  if (statusCode >= 500) {
    return {
      status: 'server_error',
      message: `Destination returned server error HTTP ${statusCode}.`,
    };
  }
  if (statusCode >= 200 && statusCode < 300) {
    if (statusCode === 202) {
      return {
        status: 'inconclusive',
        message: 'Destination returned HTTP 202 Accepted (non-final status).',
      };
    }
    return redirectCount > 0
      ? {
          status: 'redirected',
          message: `Reachable after ${redirectCount} redirect${redirectCount === 1 ? '' : 's'} (HTTP ${statusCode}).`,
        }
      : {
          status: 'reachable',
          message: `Reachable (HTTP ${statusCode}).`,
        };
  }
  return {
    status: 'inconclusive',
    message: `Unexpected HTTP ${statusCode} response; verify manually.`,
  };
}

function classifyFetchFailure(code: string): LinkStatus {
  if (
    code === 'REDIRECT_LOOP' ||
    code === 'REDIRECT_LIMIT_EXCEEDED' ||
    code === 'REDIRECT_INVALID' ||
    code === 'OUT_OF_SCOPE'
  ) {
    return 'redirect_error';
  }
  if (
    code === 'DNS_FAILURE' ||
    code === 'TLS_ERROR' ||
    code === 'NETWORK_ERROR' ||
    code === 'TIMEOUT'
  ) {
    return 'network_failure';
  }
  return 'inconclusive';
}

export async function runBrokenLinkChecks(options: CheckLinksOptions): Promise<CheckLinksResult> {
  const sorted = [...options.destinations].sort((a, b) =>
    a.normalizedUrl.localeCompare(b.normalizedUrl),
  );
  const groups: LinkCheckGroup[] = [];
  const extraSkipped: LinkCheckGroup[] = [...options.skippedLinks];
  let rateLimited = false;
  let linkCheckLimitReached = false;
  let skippedDueToBudgetCount = 0;
  let skippedDueToLinkCapCount = 0;
  let checkedCount = 0;
  let reusedCount = 0;
  let brokenUniqueCount = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i]!;
    const now = new Date().toISOString();
    const redactedDest = redactSensitiveUrl(entry.destinationUrl);

    // 1. Reuse existing crawled page result — zero redundant network request!
    const existing = options.crawledPages.get(entry.normalizedUrl);
    if (existing) {
      reusedCount += 1;
      checkedCount += 1;
      let status: LinkStatus;
      let message: string;
      if (existing.httpStatus !== null) {
        const classified = classifyHttpStatus(existing.httpStatus, existing.redirectChain.length);
        status = classified.status;
        message = `${classified.message} (Reused from page inspection.)`;
      } else if (existing.errorMessage?.toLowerCase().includes('redirect')) {
        status = 'redirect_error';
        message = existing.errorMessage;
      } else {
        status = 'network_failure';
        message = existing.errorMessage ?? 'Page navigation failed during crawl.';
      }
      if (status === 'broken') brokenUniqueCount += 1;

      groups.push({
        destinationUrl: redactedDest,
        status,
        skipReason: null,
        httpStatus: existing.httpStatus,
        methodUsed: 'page_inspection',
        reusedFromPageInspection: true,
        redirectChain: existing.redirectChain,
        sourcePages: entry.sourcePages,
        occurrenceCount: entry.occurrenceCount,
        message,
        timestamp: now,
        diagnostic: sanitizeEvidenceRecord({
          finalUrl: existing.finalUrl ?? redactedDest,
          navigationSucceeded: existing.navigationSucceeded,
        }),
      });
      options.onProgress?.(checkedCount, sorted.length, brokenUniqueCount);
      continue;
    }

    // 2. Enforce max unique link-check limit, crawl rate-limit stop, abort, and shared request budget.
    if (checkedCount - reusedCount >= options.maxUniqueLinkChecks) {
      linkCheckLimitReached = true;
      skippedDueToLinkCapCount += 1;
      extraSkipped.push({
        destinationUrl: redactedDest,
        status: 'skipped',
        skipReason: 'link_check_limit_exceeded' as LinkSkipReason,
        httpStatus: null,
        methodUsed: 'none',
        reusedFromPageInspection: false,
        redirectChain: [],
        sourcePages: entry.sourcePages,
        occurrenceCount: entry.occurrenceCount,
        message: `Skipped link check after reaching maxUniqueLinkChecks (${options.maxUniqueLinkChecks}).`,
        timestamp: now,
        diagnostic: {},
      });
      continue;
    }

    if (rateLimited || options.abortSignal?.aborted || options.budget.hasAnyLimitReached()) {
      if (!rateLimited && !options.abortSignal?.aborted && options.budget.hasAnyLimitReached()) {
        skippedDueToBudgetCount += 1;
      }
      groups.push({
        destinationUrl: redactedDest,
        status: 'inconclusive',
        skipReason: null,
        httpStatus: null,
        methodUsed: 'none',
        reusedFromPageInspection: false,
        redirectChain: [],
        sourcePages: entry.sourcePages,
        occurrenceCount: entry.occurrenceCount,
        message: rateLimited
          ? 'Link check stopped after origin returned HTTP 429 rate limiting.'
          : options.abortSignal?.aborted
            ? 'Link check cancelled before execution.'
            : 'Link check skipped because crawl-wide budget limit was reached.',
        timestamp: now,
        diagnostic: {},
      });
      continue;
    }

    if (options.requestDelayMs > 0 && checkedCount > reusedCount) {
      await delay(options.requestDelayMs, options.abortSignal);
    }

    const fetchCommon = {
      url: entry.destinationUrl,
      proxy: options.proxy,
      budget: options.budget,
      allowedPorts: options.allowedPorts,
      maxRedirects: options.maxRedirects,
      maxBodyBytes: DEFAULT_LINK_GET_MAX_BYTES,
      timeoutMs: options.timeoutMs ?? 8_000,
      abortSignal: options.abortSignal,
      lookupFn: options.lookupFn,
      allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
      isInScope: (candidate: URL) =>
        isWithinCrawlScope(candidate, options.scope) &&
        isUserExcludedPath(candidate.pathname, options.excludedPaths) === null,
    };

    // HEAD first; confirm uncertain or broken results (404/410/405/403/5xx/error) with one safe GET.
    let probeResult = await guardedFetch({ ...fetchCommon, method: 'HEAD' });
    let fellBackToGet = false;

    const shouldConfirmWithGet =
      (!probeResult.ok && probeResult.code === 'NETWORK_ERROR') ||
      (probeResult.ok && HEAD_RETRY_WITH_GET_STATUSES.has(probeResult.statusCode));

    if (
      shouldConfirmWithGet &&
      !options.abortSignal?.aborted &&
      !options.budget.hasAnyLimitReached()
    ) {
      fellBackToGet = true;
      const getResult = await guardedFetch({ ...fetchCommon, method: 'GET' });
      if (getResult.ok || getResult.code !== 'REQUEST_LIMIT_EXCEEDED') {
        probeResult = getResult;
      }
    }

    checkedCount += 1;

    if (!probeResult.ok) {
      const status = classifyFetchFailure(probeResult.code);
      groups.push({
        destinationUrl: redactedDest,
        status,
        skipReason: null,
        httpStatus: null,
        methodUsed: probeResult.methodUsed,
        reusedFromPageInspection: false,
        redirectChain: probeResult.redirectChain,
        sourcePages: entry.sourcePages,
        occurrenceCount: entry.occurrenceCount,
        message: probeResult.message,
        timestamp: now,
        diagnostic: sanitizeEvidenceRecord({
          failureCode: probeResult.code,
          fellBackToGet,
          finalUrl: probeResult.finalUrl ?? redactedDest,
        }),
      });
    } else {
      const classified = classifyHttpStatus(
        probeResult.statusCode,
        probeResult.redirectChain.length,
      );
      if (classified.status === 'broken') brokenUniqueCount += 1;
      if (classified.status === 'rate_limited') rateLimited = true;
      groups.push({
        destinationUrl: redactedDest,
        status: classified.status,
        skipReason: null,
        httpStatus: probeResult.statusCode,
        methodUsed: probeResult.methodUsed,
        reusedFromPageInspection: false,
        redirectChain: probeResult.redirectChain,
        sourcePages: entry.sourcePages,
        occurrenceCount: entry.occurrenceCount,
        message: fellBackToGet
          ? `${classified.message} (Confirmed via GET after HEAD response.)`
          : classified.message,
        timestamp: now,
        diagnostic: sanitizeEvidenceRecord({
          statusText: probeResult.statusText,
          contentType: probeResult.contentType,
          fellBackToGet,
          finalUrl: probeResult.finalUrl,
        }),
      });
    }

    options.onProgress?.(checkedCount, sorted.length, brokenUniqueCount);
  }

  const summary = emptyLinkCheckSummary();
  summary.totalDiscoveredLinks = options.totalDiscoveredLinks;
  summary.uniqueInternalDestinations = sorted.length;
  summary.uniqueCheckedDestinations = checkedCount;
  summary.reusedFromPageInspections = reusedCount;
  summary.skippedLinksCount = extraSkipped.reduce(
    (acc, g) => acc + Math.max(1, g.occurrenceCount),
    0,
  );
  summary.outOfScopeLinksCount = options.outOfScopeLinks.reduce(
    (acc, g) => acc + Math.max(1, g.occurrenceCount),
    0,
  );

  for (const g of groups) {
    if (g.status === 'reachable') summary.uniqueReachable += 1;
    else if (g.status === 'broken') {
      summary.uniqueBrokenDestinations += 1;
      summary.brokenLinkOccurrences += Math.max(1, g.occurrenceCount);
    } else if (g.status === 'redirected') summary.uniqueRedirected += 1;
    else if (g.status === 'redirect_error') summary.uniqueRedirectErrors += 1;
    else if (g.status === 'server_error') summary.uniqueServerErrors += 1;
    else if (g.status === 'access_restricted') summary.uniqueRestricted += 1;
    else if (g.status === 'rate_limited') summary.uniqueRateLimited += 1;
    else if (g.status === 'network_failure') summary.uniqueNetworkFailures += 1;
    else if (g.status === 'inconclusive') summary.uniqueInconclusive += 1;
  }

  return {
    groups,
    skippedLinks: extraSkipped,
    outOfScopeLinks: options.outOfScopeLinks,
    summary,
    rateLimited,
    linkCheckLimitReached,
    skippedDueToBudgetCount,
    skippedDueToLinkCapCount,
  };
}
