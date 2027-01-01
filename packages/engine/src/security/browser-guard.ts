import type { BrowserContext, Page, Request, Route } from 'playwright';
import {
  DEFAULT_EXTERNAL_ALLOWED_METHODS,
  DEFAULT_EXTERNAL_ALLOWED_PORTS,
  isSameAuthorizedScope,
  redactSensitiveUrl,
  type BrowserEngineId,
  type RedirectHop,
  type ScanLimitation,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';
import type { LaunchOptions } from 'playwright';
import type { CrawlBudget } from './crawl-budget.js';
import type { GuardProxyHandle, PolicyBlockEvent } from './guard-proxy.js';
import { validateExternalUrlWithDns, type DnsLookupFn } from './ip-check.js';
import { isProxyTransportErrorMessage } from '../diagnostics/rules.js';

export interface TransportFailureEvent {
  errorKind: 'proxy_error' | 'timeout' | 'dns_failure' | 'tls_error' | 'connection_failure';
  message: string;
  sourceUrl: string;
  affectedUrl: string;
  layer: 'browser_guard';
  timestamp: string;
  isTopLevel: boolean;
  resourceType?: string;
}

export function buildHardenedChromiumArgs(): string[] {
  return [
    // Force Chromium to route loopback/localhost through our guard proxy instead of bypassing it.
    '--proxy-bypass-list=<-loopback>',
    // Prevent Chromium from resolving external DNS directly outside the proxy (WebRTC/prefetch/UDP).
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--disable-quic',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-component-update',
    '--disable-default-apps',
    '--no-first-run',
  ];
}

export function buildHardenedFirefoxUserPrefs(): Record<string, string | number | boolean> {
  return {
    // Force Firefox to route localhost/127.0.0.1 through the guard proxy (empirically verified sentinelHits=0).
    // Note: Do NOT set 'dom.serviceWorkers.enabled': false here — in Playwright Firefox 162 it breaks
    // context.route()/page.route() interception; service workers are blocked via newContext({ serviceWorkers: 'block' }).
    'network.proxy.allow_hijacking_localhost': true,
    'network.proxy.no_proxies_on': '',
    'network.dns.disablePrefetch': true,
    'network.http.speculative-parallel-limit': 0,
    'network.prefetch-next': false,
  };
}

export function buildBrowserLaunchOptions(
  engine: BrowserEngineId,
  guardProxy: GuardProxyHandle | null,
): LaunchOptions {
  const base: LaunchOptions = {
    headless: true,
    ...(guardProxy
      ? {
          proxy: {
            server: guardProxy.serverUrl,
            username: guardProxy.username,
            password: guardProxy.password,
          },
        }
      : {}),
  };
  if (engine === 'chromium') {
    return guardProxy ? { ...base, args: buildHardenedChromiumArgs() } : { headless: true };
  }
  if (engine === 'firefox') {
    return guardProxy
      ? { ...base, firefoxUserPrefs: buildHardenedFirefoxUserPrefs() }
      : { headless: true };
  }
  return base;
}

export interface BrowserGuardAccountingHooks {
  onTopLevelNav?: () => void;
  onRoutedRequest?: () => void;
  onAllowed?: () => void;
  onBlocked?: () => void;
  onBudgetUnitConsumed?: () => void;
}

export interface BrowserGuardOptions {
  context: BrowserContext;
  page: Page;
  initialUrl: string;
  limits: ScanLimitsSnapshot;
  budget?: CrawlBudget;
  /** Optional strict scope predicate (used by crawl mode for exact origin + path prefix). */
  scopePredicate?: (candidateUrl: URL) => boolean;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  onPolicyBlock: (event: PolicyBlockEvent) => void;
  onBlockedRequest?: (info: {
    request: Request;
    reasonCode: string;
    method: string;
    resourceType: string;
    isTopLevel: boolean;
    url: string;
  }) => void;
  onTransportFailure?: (event: TransportFailureEvent) => void;
  onRedirectHop: (hop: RedirectHop) => void;
  onRedirectHandoff?: (abortedUrl: string) => void;
  onLimitation: (limitation: ScanLimitation) => void;
  accountingHooks?: BrowserGuardAccountingHooks;
}

export interface BrowserGuardState {
  getRequestCount: () => number;
  getRedirectCount: () => number;
  hasTopLevelPolicyBlock: () => boolean;
  hasRequestLimitReached: () => boolean;
  setNavigating: (active: boolean) => void;
  consumePendingRedirect: () => string | null;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function attachBrowserSecurityGuards(
  options: BrowserGuardOptions,
): Promise<BrowserGuardState> {
  const { context, page, limits } = options;
  const initialParsed = new URL(options.initialUrl);
  const initialHostname = initialParsed.hostname.toLowerCase();
  const allowedMethods = new Set(
    (limits.allowedMethods.length > 0
      ? limits.allowedMethods
      : DEFAULT_EXTERNAL_ALLOWED_METHODS
    ).map((method) => method.toUpperCase()),
  );
  const allowedPorts =
    limits.allowedPorts.length > 0 ? limits.allowedPorts : DEFAULT_EXTERNAL_ALLOWED_PORTS;

  let outgoingRequests = 0;
  let redirectCount = 0;
  let requestLimitReached = false;
  let topLevelPolicyBlocked = false;
  let popupCount = 0;
  let websocketCount = 0;
  let isNavigating = false;
  let pendingRedirect: string | null = null;
  const visitedTopLevelUrls = new Set<string>([initialParsed.toString()]);

  const isTargetInScope = (candidate: URL): boolean =>
    options.scopePredicate
      ? options.scopePredicate(candidate)
      : isSameAuthorizedScope(initialHostname, candidate.hostname);

  const tryConsumeBudgetRequest = (): boolean => {
    if (outgoingRequests >= limits.maxRequests) {
      return false;
    }
    if (options.budget && !options.budget.tryConsumeRequest()) {
      return false;
    }
    outgoingRequests += 1;
    options.accountingHooks?.onBudgetUnitConsumed?.();
    return true;
  };

  // Block popups / extra windows spawned by inspected pages.
  context.on('page', (newPage) => {
    if (newPage !== page) {
      popupCount += 1;
      options.onLimitation({
        code: 'POPUP_BLOCKED',
        message: 'One or more browser popup windows were blocked by scan policy.',
        count: popupCount,
      });
      void newPage.close().catch(() => undefined);
    }
  });

  // Block outgoing WebSockets conservatively during observational scans.
  const classifyFetchFailureKind = (message: string): TransportFailureEvent['errorKind'] => {
    if (isProxyTransportErrorMessage(message)) return 'proxy_error';
    const upper = message.toUpperCase();
    if (upper.includes('TIMEOUT') || upper.includes('TIMED_OUT') || upper.includes('TIMED OUT')) {
      return 'timeout';
    }
    if (upper.includes('ERR_NAME_NOT_RESOLVED') || upper.includes('ENOTFOUND')) {
      return 'dns_failure';
    }
    if (upper.includes('ERR_CERT_') || upper.includes('ERR_SSL_') || upper.includes('TLS')) {
      return 'tls_error';
    }
    return 'connection_failure';
  };

  await context.routeWebSocket('**/*', (ws) => {
    websocketCount += 1;
    options.onPolicyBlock({
      reasonCode: 'WEBSOCKET_BLOCKED',
      message: 'WebSocket connection blocked during observational single-page scan.',
      affectedUrl: redactSensitiveUrl(ws.url()),
      layer: 'browser_guard',
      severity: 'info',
      timestamp: new Date().toISOString(),
      resourceType: 'websocket',
    });
    options.onLimitation({
      code: 'WEBSOCKET_BLOCKED',
      message: 'WebSocket connections are blocked in Phase 2A observational scans.',
      count: websocketCount,
    });
    void ws.close({ code: 1008, reason: 'Blocked by SiteLens QA policy' });
  });

  const blockRoute = async (
    route: Route,
    reasonCode: string,
    message: string,
    sourceUrl: string,
    affectedUrl: string,
    severity: 'info' | 'medium' | 'high',
    isTopLevel: boolean,
    method?: string,
    resourceType?: string,
  ): Promise<void> => {
    if (isTopLevel) {
      topLevelPolicyBlocked = true;
    }
    options.budget?.recordBrowserBlocked();
    options.accountingHooks?.onBlocked?.();
    options.onBlockedRequest?.({
      request: route.request(),
      reasonCode,
      method: method ?? route.request().method(),
      resourceType: resourceType ?? route.request().resourceType(),
      isTopLevel,
      url: redactSensitiveUrl(affectedUrl),
    });
    options.onPolicyBlock({
      reasonCode,
      message,
      sourceUrl: redactSensitiveUrl(sourceUrl),
      affectedUrl: redactSensitiveUrl(affectedUrl),
      layer: 'browser_guard',
      severity,
      timestamp: new Date().toISOString(),
      isTopLevel,
      ...(method ? { method } : {}),
      ...(resourceType ? { resourceType } : {}),
      isPolicyBlock: true,
    });
    await route.abort('blockedbyclient');
  };

  await context.route('**/*', async (route) => {
    const request = route.request();
    const rawUrl = request.url();
    const isTopLevelNavigation =
      request.isNavigationRequest() && request.frame() === page.mainFrame();
    const resourceType = request.resourceType();

    // Permit harmless inline data:/blob: resources only for subresources, never top-level navigation.
    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
      if (isTopLevelNavigation) {
        await blockRoute(
          route,
          'URL_SCHEME_DISALLOWED',
          'Top-level navigation to data:/blob: URLs is blocked.',
          rawUrl.slice(0, 120),
          rawUrl.slice(0, 120),
          'high',
          true,
        );
        return;
      }
      await route.continue();
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      await blockRoute(
        route,
        'URL_INVALID',
        'Blocked malformed outgoing request URL.',
        rawUrl,
        rawUrl,
        'medium',
        isTopLevelNavigation,
      );
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      await blockRoute(
        route,
        'URL_SCHEME_DISALLOWED',
        `Blocked disallowed URL scheme "${parsed.protocol}".`,
        rawUrl,
        rawUrl,
        'high',
        isTopLevelNavigation,
      );
      return;
    }

    const method = request.method().toUpperCase();
    options.budget?.recordRoutedRequestAttempt();
    options.accountingHooks?.onRoutedRequest?.();
    if (isTopLevelNavigation) {
      options.budget?.recordTopLevelNavigationAttempt();
      options.accountingHooks?.onTopLevelNav?.();
    }
    if (!allowedMethods.has(method)) {
      options.onLimitation({
        code: 'HTTP_METHOD_BLOCKED',
        message: `Blocked non-observational HTTP methods (allowed: ${Array.from(allowedMethods).join(', ')}).`,
      });
      await blockRoute(
        route,
        'METHOD_DISALLOWED',
        `Observational scan blocked outgoing HTTP ${method} request.`,
        rawUrl,
        rawUrl,
        'info',
        isTopLevelNavigation,
        method,
        resourceType,
      );
      return;
    }

    // Layer 2 URL + DNS + scope validation run BEFORE consuming an outgoing network budget unit
    // so blocked unsafe/out-of-scope URLs never inflate actual transmitted request consumption.
    const validation = await validateExternalUrlWithDns(rawUrl, {
      allowedPorts,
      lookupFn: options.lookupFn,
      allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
    });
    if (!validation.ok) {
      await blockRoute(
        route,
        validation.code,
        validation.reason,
        rawUrl,
        rawUrl,
        validation.code.startsWith('DNS_') ? 'medium' : 'high',
        isTopLevelNavigation,
        method,
        resourceType,
      );
      return;
    }

    if (isTopLevelNavigation && !isTargetInScope(parsed)) {
      await blockRoute(
        route,
        'REDIRECT_OUT_OF_SCOPE',
        `Blocked top-level navigation outside authorized scope (${initialHostname} -> ${parsed.hostname}${parsed.pathname}).`,
        rawUrl,
        rawUrl,
        'medium',
        true,
        method,
        resourceType,
      );
      return;
    }

    if (!tryConsumeBudgetRequest()) {
      if (!requestLimitReached) {
        requestLimitReached = true;
        const limitValue = options.budget ? options.budget.maxRequests : limits.maxRequests;
        options.onLimitation({
          code: 'REQUEST_LIMIT_REACHED',
          message: `Scan reached the maximum limit of ${limitValue} outgoing requests.`,
          count: options.budget ? options.budget.getStats().requestsUsed : outgoingRequests,
        });
      }
      await blockRoute(
        route,
        'REQUEST_LIMIT_EXCEEDED',
        `Exceeded maximum outgoing request limit (${options.budget ? options.budget.maxRequests : limits.maxRequests}).`,
        rawUrl,
        rawUrl,
        'info',
        isTopLevelNavigation,
        method,
        resourceType,
      );
      return;
    }

    options.budget?.recordBrowserAllowed();
    options.accountingHooks?.onAllowed?.();

    if (!isTopLevelNavigation) {
      await route.continue();
      return;
    }

    // Inspect top-level 3xx redirects before Chromium connects so EVERY hop is validated.
    // Playwright's context.route() is NOT re-invoked for Chromium-followed redirect hops.
    // When redirecting during page.goto(), hand the validated URL back so runPageLoadCheck
    // re-navigates genuinely (fixing window.location, document.baseURI, and relative URLs).
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      const status = response.status();
      const locationHeader = response.headers()['location'];

      if (REDIRECT_STATUSES.has(status) && locationHeader) {
        let nextUrl: URL;
        try {
          nextUrl = new URL(locationHeader, rawUrl);
        } catch {
          await blockRoute(
            route,
            'REDIRECT_INVALID',
            `Blocked malformed redirect target from ${redactSensitiveUrl(rawUrl)}.`,
            rawUrl,
            rawUrl,
            'medium',
            true,
          );
          return;
        }

        const nextUrlString = nextUrl.toString();
        const redactedFrom = redactSensitiveUrl(rawUrl);
        const redactedTo = redactSensitiveUrl(nextUrlString);

        if (visitedTopLevelUrls.has(nextUrlString)) {
          options.onRedirectHop({ fromUrl: redactedFrom, toUrl: redactedTo, statusCode: status });
          await blockRoute(
            route,
            'REDIRECT_LOOP',
            `Stopped redirect loop targeting ${redactedTo}.`,
            rawUrl,
            nextUrlString,
            'medium',
            true,
          );
          return;
        }

        if (redirectCount >= limits.maxRedirects) {
          options.onLimitation({
            code: 'REDIRECT_LIMIT_REACHED',
            message: `Exceeded maximum of ${limits.maxRedirects} top-level redirects.`,
            count: redirectCount,
          });
          await blockRoute(
            route,
            'REDIRECT_LIMIT_EXCEEDED',
            `Stopped after exceeding maximum redirect count (${limits.maxRedirects}).`,
            rawUrl,
            nextUrlString,
            'medium',
            true,
          );
          return;
        }

        if (!isTargetInScope(nextUrl)) {
          options.onRedirectHop({ fromUrl: redactedFrom, toUrl: redactedTo, statusCode: status });
          await blockRoute(
            route,
            'REDIRECT_OUT_OF_SCOPE',
            `Blocked redirect outside authorized scope (${initialHostname} -> ${nextUrl.hostname}${nextUrl.pathname}).`,
            rawUrl,
            nextUrlString,
            'medium',
            true,
          );
          return;
        }

        const nextValidation = await validateExternalUrlWithDns(nextUrlString, {
          allowedPorts,
          lookupFn: options.lookupFn,
          allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
        });
        if (!nextValidation.ok) {
          options.onRedirectHop({ fromUrl: redactedFrom, toUrl: redactedTo, statusCode: status });
          await blockRoute(
            route,
            nextValidation.code,
            `Blocked unsafe redirect target: ${nextValidation.reason}`,
            rawUrl,
            nextUrlString,
            'high',
            true,
          );
          return;
        }

        if (
          outgoingRequests >= limits.maxRequests ||
          (options.budget && options.budget.getStats().requestsUsed >= options.budget.maxRequests)
        ) {
          if (!requestLimitReached) {
            requestLimitReached = true;
            const limitValue = options.budget ? options.budget.maxRequests : limits.maxRequests;
            options.onLimitation({
              code: 'REQUEST_LIMIT_REACHED',
              message: `Scan reached the maximum limit of ${limitValue} outgoing requests.`,
              count: options.budget ? options.budget.getStats().requestsUsed : outgoingRequests,
            });
          }
          await blockRoute(
            route,
            'REQUEST_LIMIT_EXCEEDED',
            `Exceeded maximum outgoing request limit (${options.budget ? options.budget.maxRequests : limits.maxRequests}).`,
            rawUrl,
            nextUrlString,
            'info',
            true,
          );
          return;
        }

        redirectCount += 1;
        options.budget?.recordRedirectHop();
        visitedTopLevelUrls.add(nextUrlString);
        options.onRedirectHop({ fromUrl: redactedFrom, toUrl: redactedTo, statusCode: status });

        if (isNavigating) {
          pendingRedirect = nextUrlString;
          options.onRedirectHandoff?.(rawUrl);
          await route.abort('aborted');
          return;
        }

        // Post-load top-level redirect triggered by JS/meta refresh: do not let Chromium follow unvalidated.
        options.onLimitation({
          code: 'POST_LOAD_REDIRECT_DEFERRED',
          message: `A top-level redirect after page load (${redactedTo}) was stopped to preserve scope and accurate document location.`,
        });
        options.onRedirectHandoff?.(rawUrl);
        await route.abort('aborted');
        return;
      }

      await route.fulfill({ response });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      const budgetStats = options.budget?.getStats();
      if (budgetStats?.requestLimitReached) {
        await blockRoute(
          route,
          'REQUEST_LIMIT_EXCEEDED',
          `Exceeded maximum outgoing request limit (${budgetStats.maxRequests}).`,
          rawUrl,
          rawUrl,
          'info',
          true,
          method,
          resourceType,
        );
        return;
      }
      if (budgetStats?.byteLimitReached) {
        await blockRoute(
          route,
          'TRANSFER_LIMIT_EXCEEDED',
          `Exceeded maximum transfer limit (${budgetStats.maxTransferBytes} bytes).`,
          rawUrl,
          rawUrl,
          'info',
          true,
          method,
          resourceType,
        );
        return;
      }
      const errorKind = classifyFetchFailureKind(message);
      const now = new Date().toISOString();
      if (options.onTransportFailure) {
        options.onTransportFailure({
          errorKind,
          message: message.slice(0, 400),
          sourceUrl: redactSensitiveUrl(rawUrl),
          affectedUrl: redactSensitiveUrl(rawUrl),
          layer: 'browser_guard',
          timestamp: now,
          isTopLevel: true,
          resourceType,
        });
      }
      await route.abort('failed');
    }
  });

  return {
    getRequestCount: () => outgoingRequests,
    getRedirectCount: () => redirectCount,
    hasTopLevelPolicyBlock: () => topLevelPolicyBlocked,
    hasRequestLimitReached: () => requestLimitReached,
    setNavigating: (active: boolean) => {
      isNavigating = active;
      if (!active) {
        pendingRedirect = null;
      }
    },
    consumePendingRedirect: () => {
      const next = pendingRedirect;
      pendingRedirect = null;
      return next;
    },
  };
}
