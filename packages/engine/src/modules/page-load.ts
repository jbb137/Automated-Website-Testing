import type { Page, Response } from 'playwright';
import { redactSensitiveUrl, type PageLoadSummary } from '@sitelens/shared';
import type { RunContext } from '../context.js';
import type { BrowserGuardState } from '../security/browser-guard.js';
import { isProxyTransportErrorMessage } from '../diagnostics/rules.js';
import { severityForMainDocumentStatus } from '../severity.js';

export interface PageLoadOutcome {
  summary: PageLoadSummary;
}

export function classifyNavigationErrorKind(message: string, errorName: string): string {
  if (isProxyTransportErrorMessage(message)) return 'proxy_error';
  const upper = `${errorName} ${message}`.toUpperCase();
  if (upper.includes('TIMEOUT')) return 'timeout';
  if (upper.includes('ERR_NAME_NOT_RESOLVED') || upper.includes('ENOTFOUND')) return 'dns_failure';
  if (upper.includes('ERR_CERT_') || upper.includes('ERR_SSL_')) return 'tls_error';
  if (upper.includes('ERR_TOO_MANY_REDIRECTS')) return 'redirect_loop';
  if (upper.includes('ERR_BLOCKED_BY_CLIENT')) return 'policy_blocked';
  return 'connection_failure';
}

export async function runPageLoadCheck(
  page: Page,
  context: RunContext,
  targetUrl: string,
  timeoutMs: number,
  guardState: BrowserGuardState | null = null,
): Promise<PageLoadOutcome> {
  const redactedTarget = redactSensitiveUrl(targetUrl);
  const startTime = Date.now();
  const deadlineMs = startTime + timeoutMs;
  let currentUrl = targetUrl;
  let mainResponse: Response | null;

  guardState?.setNavigating(true);
  try {
    while (true) {
      const remainingMs = Math.max(100, deadlineMs - Date.now());
      try {
        mainResponse = await page.goto(currentUrl, {
          waitUntil: 'load',
          timeout: remainingMs,
        });
        break;
      } catch (error: unknown) {
        const nextRedirect = guardState?.consumePendingRedirect() ?? null;
        if (nextRedirect) {
          if (Date.now() >= deadlineMs) {
            throw new Error(`Browser navigation timed out after ${timeoutMs}ms during redirect.`, {
              cause: error,
            });
          }
          currentUrl = nextRedirect;
          continue;
        }
        throw error;
      }
    }
  } catch (error: unknown) {
    const loadDurationMs = Date.now() - startTime;
    const message = error instanceof Error ? error.message : String(error);
    const errorName = error instanceof Error ? error.name : 'NavigationError';
    const errorKind = classifyNavigationErrorKind(message, errorName);

    // Let correlation.ts group ERR_BLOCKED_BY_CLIENT navigation failures with the triggering policy block.
    const descriptionMap: Record<string, string> = {
      timeout: `Browser navigation to ${redactedTarget} timed out after ${timeoutMs}ms.`,
      dns_failure: `DNS lookup failed for ${redactedTarget}. Verify the domain name exists and is reachable.`,
      tls_error: `TLS certificate verification failed for ${redactedTarget}. SiteLens QA does not bypass invalid certificates.`,
      redirect_loop: `Navigation to ${redactedTarget} entered a redirect loop and was stopped.`,
      policy_blocked: `Navigation to ${redactedTarget} was blocked by SiteLens QA's safety policy.`,
      proxy_error: `Local guard proxy or transport connection ended before completing navigation to ${redactedTarget}. This is not confirmed as a website defect.`,
      connection_failure: `Browser navigation to ${redactedTarget} did not complete successfully.`,
    };

    context.addFinding({
      module: 'page-load',
      category: errorKind === 'proxy_error' ? 'proxy_error' : 'navigation',
      severity:
        errorKind === 'policy_blocked' || errorKind === 'proxy_error' ? 'medium' : 'critical',
      title:
        errorKind === 'proxy_error'
          ? 'Proxy or transport connection failed'
          : errorKind === 'tls_error'
            ? 'TLS certificate verification failed'
            : errorKind === 'dns_failure'
              ? 'Domain DNS resolution failed'
              : errorKind === 'timeout'
                ? 'Page navigation timed out'
                : errorKind === 'redirect_loop'
                  ? 'Redirect loop detected'
                  : errorKind === 'policy_blocked'
                    ? 'Navigation aborted by safety policy'
                    : 'Page failed to load',
      description: descriptionMap[errorKind] ?? descriptionMap.connection_failure!,
      affectedUrl: redactedTarget,
      evidence: {
        errorKind,
        errorName,
        errorMessage: message.slice(0, 1000),
        timeoutMs,
      },
    });

    return {
      summary: {
        requestedUrl: redactedTarget,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs,
        observationDurationMs: 0,
        redirectCount: context.redirectChain.length,
      },
    };
  } finally {
    guardState?.setNavigating(false);
  }

  // Record redirect chain for unguarded demo fixture navigations (strict_public populates via browser-guard).
  if (mainResponse && context.redirectChain.length === 0) {
    const chain: Array<{ fromUrl: string; toUrl: string; statusCode: number }> = [];
    let currentReq = mainResponse.request();
    while (true) {
      const prevReq = currentReq.redirectedFrom();
      if (!prevReq) break;
      const prevRes = await prevReq.response().catch(() => null);
      const status = prevRes?.status() ?? 302;
      if (status >= 300 && status <= 399) {
        chain.unshift({
          fromUrl: prevReq.url(),
          toUrl: currentReq.url(),
          statusCode: status,
        });
      }
      currentReq = prevReq;
    }
    for (const hop of chain) {
      context.addRedirectHop(hop);
    }
  }

  const loadDurationMs = Date.now() - startTime;
  const httpStatus = mainResponse ? mainResponse.status() : null;
  const finalUrl = redactSensitiveUrl(page.url() || currentUrl);
  let pageTitle: string | null;

  try {
    pageTitle = await page.title();
  } catch {
    pageTitle = null;
  }

  if (httpStatus === null) {
    context.addFinding({
      module: 'page-load',
      category: 'navigation',
      severity: 'critical',
      title: 'Missing main document HTTP response',
      description:
        'Navigation completed without an observable HTTP response for the main document.',
      affectedUrl: finalUrl,
      evidence: {
        loadDurationMs,
      },
    });
    return {
      summary: {
        requestedUrl: redactedTarget,
        finalUrl,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle,
        loadDurationMs,
        observationDurationMs: 0,
        redirectCount: context.redirectChain.length,
      },
    };
  }

  if (httpStatus === 401 || httpStatus === 403) {
    context.markNetworkErrorUrl(finalUrl);
    context.markRestrictedOrRateLimited();
    context.addLimitation({
      code: 'MAIN_DOCUMENT_RESTRICTED',
      message: `Main document returned HTTP ${httpStatus} (may indicate login wall, WAF, or anti-bot protection — not confirmed as a website defect).`,
    });
    context.addFinding({
      module: 'page-load',
      category: 'access_restricted',
      severity: 'info',
      title: `Access restricted on main document (HTTP ${httpStatus})`,
      description: `The page responded with HTTP ${httpStatus}. This may reflect authentication, firewall rules, or bot protection rather than a confirmed site defect.`,
      affectedUrl: finalUrl,
      evidence: {
        httpStatus,
        statusText: mainResponse?.statusText() ?? '',
        resourceType: 'document',
        isConfirmedSiteDefect: false,
      },
    });
  } else if (httpStatus === 429) {
    const proxyLimitHeader = mainResponse?.headers()['x-sitelens-proxy-limit'];
    if (context.isInternalProxyLimitHeader(proxyLimitHeader)) {
      context.markNetworkErrorUrl(finalUrl);
      return {
        summary: {
          requestedUrl: redactedTarget,
          finalUrl,
          navigationSucceeded: false,
          httpStatus: null,
          pageTitle: null,
          loadDurationMs,
          observationDurationMs: 0,
          redirectCount: context.redirectChain.length,
        },
      };
    }
    context.markNetworkErrorUrl(finalUrl);
    context.markRestrictedOrRateLimited();
    context.addLimitation({
      code: 'MAIN_DOCUMENT_RATE_LIMITED',
      message: 'Target site rate-limited the main document request (HTTP 429).',
    });
    context.addFinding({
      module: 'page-load',
      category: 'rate_limited',
      severity: 'low',
      title: 'Main document rate limited (HTTP 429)',
      description:
        'The target website returned HTTP 429 Too Many Requests. Wait before retrying the scan.',
      affectedUrl: finalUrl,
      evidence: {
        httpStatus,
        statusText: mainResponse?.statusText() ?? '',
        resourceType: 'document',
        isConfirmedSiteDefect: false,
      },
    });
  } else if (httpStatus >= 400) {
    context.markNetworkErrorUrl(finalUrl);
    context.addFinding({
      module: 'page-load',
      category: 'navigation',
      severity: severityForMainDocumentStatus(httpStatus),
      title: `Main document returned HTTP ${httpStatus}`,
      description:
        `The requested page responded with HTTP status ${httpStatus} ${mainResponse?.statusText() ?? ''}.`.trim(),
      affectedUrl: finalUrl,
      evidence: {
        httpStatus,
        statusText: mainResponse?.statusText() ?? '',
        resourceType: 'document',
      },
    });
  }

  return {
    summary: {
      requestedUrl: redactedTarget,
      finalUrl,
      navigationSucceeded: httpStatus < 400,
      httpStatus,
      pageTitle,
      loadDurationMs,
      observationDurationMs: 0,
      redirectCount: context.redirectChain.length,
    },
  };
}
