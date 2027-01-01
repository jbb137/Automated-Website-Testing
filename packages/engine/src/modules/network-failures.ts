import type { Page, Request, Response } from 'playwright';
import { redactSensitiveUrl, type RequestOutcomeKind } from '@sitelens/shared';
import type { RunContext } from '../context.js';
import { deriveSourceContext } from '../diagnostics/rules.js';
import { severityForNetworkFailure, severityForSubresourceStatus } from '../severity.js';
import type { CheckModule } from './index.js';

function isAmbiguousTransportError(errorText: string): boolean {
  return /^(?:net::ERR_FAILED|net::ERR_ABORTED|NS_ERROR_FAILURE|NS_BINDING_ABORTED|Blocked by Web Inspector|Load request cancelled|Load failed)$/i.test(
    errorText.trim(),
  );
}

function classifyTransportFailureKind(errorText: string): string {
  const upper = errorText.toUpperCase();
  if (upper.includes('ERR_BLOCKED_BY_CLIENT')) return 'policy_blocked';
  if (upper.includes('ERR_NAME_NOT_RESOLVED')) return 'dns_failure';
  if (upper.includes('ERR_CERT_') || upper.includes('ERR_SSL_')) return 'tls_error';
  if (upper.includes('ERR_ABORTED')) return 'aborted';
  if (upper.includes('ERR_TOO_MANY_REDIRECTS')) return 'redirect_loop';
  if (upper.includes('TIMED_OUT') || upper.includes('TIMEOUT')) return 'timeout';
  return 'connection_failure';
}

export function createNetworkFailuresModule(): CheckModule {
  return {
    name: 'network-failures',
    attach(page: Page, context: RunContext): void {
      const httpErrorUrls = new Set<string>();
      page.on('response', (response: Response) => {
        const status = response.status();
        const request = response.request();
        const resourceType = request.resourceType();
        const isMainFrame = request.frame() === page.mainFrame();
        const rawUrl = response.url();
        const url = redactSensitiveUrl(rawUrl);

        if (status < 400) {
          if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
            context.recordRequestOutcome(request, {
              url,
              method: request.method(),
              resourceType,
              isMainFrame,
              outcome: 'completed',
              httpStatus: status,
              policyReasonCode: null,
              originalError: null,
            });
          }
          return;
        }

        // Ignore our own local guard-proxy's initial HTTP 407 auth challenge (Firefox retries
        // automatically with Proxy-Authorization); verified via unforgeable per-run token.
        if (
          status === 407 &&
          context.proxyLimitToken !== null &&
          response.headers()['x-sitelens-proxy-auth'] === context.proxyLimitToken
        ) {
          return;
        }

        if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
          const isProxyLimit429 =
            status === 429 &&
            context.isInternalProxyLimitHeader(response.headers()['x-sitelens-proxy-limit']);
          context.recordRequestOutcome(request, {
            url,
            method: request.method(),
            resourceType,
            isMainFrame,
            outcome: isProxyLimit429 ? 'blocked_budget' : 'http_error',
            httpStatus: status,
            policyReasonCode: isProxyLimit429 ? 'REQUEST_LIMIT_EXCEEDED' : null,
            originalError: null,
          });
        }

        httpErrorUrls.add(url);
        const pageUrl = page.url() || context.requestedUrl;
        const source = deriveSourceContext({
          explicitSourceUrl: response.url(),
          frameUrl: request.frame()?.url(),
          isMainFrame,
          pageUrl,
        });

        // Main document HTTP >= 400 is reported by page-load to avoid double counting.
        if (resourceType === 'document' && isMainFrame) {
          context.markNetworkErrorUrl(url);
          return;
        }

        context.markNetworkErrorUrl(url);
        const statusText = response.statusText();

        if (status === 401 || status === 403) {
          context.addFinding({
            module: 'network-failures',
            category: 'access_restricted',
            severity: 'info',
            title: `Access restricted (${status}) on ${resourceType} resource`,
            description: `Request to ${url} returned HTTP ${status}. This may indicate access control, CORS/auth policy, or bot filtering rather than a confirmed defect.`,
            affectedUrl: url,
            pageUrl: redactSensitiveUrl(pageUrl),
            sourceOrigin: source.sourceOrigin,
            sourceResource: source.sourceResource,
            frameContext: source.frameContext,
            isThirdPartySource: source.isThirdPartySource,
            evidence: {
              kind: 'http_response',
              method: request.method(),
              resourceType,
              httpStatus: status,
              statusText,
              isConfirmedSiteDefect: false,
            },
          });
          return;
        }

        if (status === 429) {
          if (context.isInternalProxyLimitHeader(response.headers()['x-sitelens-proxy-limit'])) {
            // Verified per-run guard-proxy limit token — already aggregated as resource_limit.
            return;
          }
          context.addFinding({
            module: 'network-failures',
            category: 'rate_limited',
            severity: 'low',
            title: `Rate limited (HTTP 429) on ${resourceType} resource`,
            description: `Request to ${url} was rate-limited with HTTP 429 Too Many Requests.`,
            affectedUrl: url,
            pageUrl: redactSensitiveUrl(pageUrl),
            sourceOrigin: source.sourceOrigin,
            sourceResource: source.sourceResource,
            frameContext: source.frameContext,
            isThirdPartySource: source.isThirdPartySource,
            evidence: {
              kind: 'http_response',
              method: request.method(),
              resourceType,
              httpStatus: status,
              statusText,
              isConfirmedSiteDefect: false,
            },
          });
          return;
        }

        context.addFinding({
          module: 'network-failures',
          category: 'http_error',
          severity: severityForSubresourceStatus(status),
          title: `HTTP ${status} error on ${resourceType} resource`,
          description: `Request to ${url} returned HTTP ${status}${statusText ? ` ${statusText}` : ''}.`,
          affectedUrl: url,
          pageUrl: redactSensitiveUrl(pageUrl),
          sourceOrigin: source.sourceOrigin,
          sourceResource: source.sourceResource,
          frameContext: source.frameContext,
          isThirdPartySource: source.isThirdPartySource,
          evidence: {
            kind: 'http_response',
            method: request.method(),
            resourceType,
            httpStatus: status,
            statusText,
          },
        });
      });

      page.on('requestfailed', (request: Request) => {
        const resourceType = request.resourceType();
        const rawUrl = request.url();
        const url = redactSensitiveUrl(rawUrl);
        const errorText = request.failure()?.errorText ?? 'Unknown transport failure';
        const isMainFrame = request.frame() === page.mainFrame();

        // Suppress only the intentional abort issued when browser-guard hands off a validated 3xx redirect
        // to a fresh page.goto() so window.location and relative URLs resolve at the true destination.
        if (
          /ERR_ABORTED|NS_BINDING_ABORTED|Load request cancelled/i.test(errorText) &&
          context.consumeRedirectHandoffUrl(rawUrl)
        ) {
          return;
        }

        // WebKit emits a secondary "Load request cancelled" transport failure after already reporting
        // an HTTP >= 400 response for the exact same resource URL; keep the real HTTP error only.
        if (/load request cancelled/i.test(errorText) && httpErrorUrls.has(url)) {
          return;
        }

        // Engine-independent attribution using exact Playwright Request reference recorded by
        // browser-guard.ts (never guessing solely from Chromium/Firefox/WebKit error strings).
        const blockedAttr = context.getBlockedRequest(request, {
          url: rawUrl,
          method: request.method(),
          resourceType,
        });
        const teardownPhase = context.getTeardownPhase();
        let requestOutcome: RequestOutcomeKind;
        let errorKind = classifyTransportFailureKind(errorText);
        let policyReasonCode: string | null = null;

        if (blockedAttr) {
          requestOutcome = blockedAttr.outcome;
          policyReasonCode = blockedAttr.reasonCode;
          errorKind = 'policy_blocked';
        } else if (teardownPhase === 'cancelled') {
          requestOutcome = 'aborted_cancelled';
          errorKind = 'aborted';
        } else if (teardownPhase === 'timeout') {
          requestOutcome = 'aborted_timeout';
          errorKind = 'timeout';
        } else if (teardownPhase === 'teardown') {
          requestOutcome = 'aborted_teardown';
          errorKind = 'aborted';
        } else if (errorKind === 'policy_blocked') {
          requestOutcome = 'blocked_environment';
        } else if (errorKind === 'aborted') {
          requestOutcome = 'unknown';
        } else {
          requestOutcome = 'transport_failure';
        }

        if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
          context.recordRequestOutcome(request, {
            url,
            method: request.method(),
            resourceType,
            isMainFrame,
            outcome: requestOutcome,
            httpStatus: null,
            policyReasonCode,
            originalError: errorText,
          });
        }

        context.markNetworkErrorUrl(url);
        const rawPageUrl = page.url();
        const pageUrl =
          !rawPageUrl || rawPageUrl === 'about:blank' ? context.requestedUrl : rawPageUrl;
        const source = deriveSourceContext({
          explicitSourceUrl: rawUrl,
          frameUrl: request.frame()?.url(),
          isMainFrame,
          pageUrl,
        });

        const ambiguousAllowedTransport =
          !blockedAttr && !teardownPhase && isAmbiguousTransportError(errorText);

        context.addFinding({
          module: 'network-failures',
          category: 'network_failure',
          severity: severityForNetworkFailure(resourceType),
          title: `Network request failed (${resourceType})`,
          description: `Transport-level request failure for ${url}: ${errorText}.`,
          affectedUrl: url,
          pageUrl: redactSensitiveUrl(pageUrl),
          sourceOrigin: source.sourceOrigin,
          sourceResource: source.sourceResource,
          frameContext: source.frameContext,
          isThirdPartySource: source.isThirdPartySource,
          evidence: {
            kind: 'transport_failure',
            errorKind,
            method: request.method(),
            resourceType,
            errorText,
            originalError: errorText,
            requestOutcome,
            ...(policyReasonCode ? { policyReasonCode } : {}),
            ...(ambiguousAllowedTransport ? { ambiguousTransport: true } : {}),
          },
        });
      });
    },
    finalize(): void {
      // Network events are recorded immediately as they occur.
    },
  };
}
