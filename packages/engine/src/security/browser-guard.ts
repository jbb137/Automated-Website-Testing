import type { BrowserContext, Page, Route } from 'playwright';
import {
  DEFAULT_EXTERNAL_ALLOWED_METHODS,
  DEFAULT_EXTERNAL_ALLOWED_PORTS,
  isSameAuthorizedScope,
  redactSensitiveUrl,
  type RedirectHop,
  type ScanLimitation,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';
import type { PolicyBlockEvent } from './guard-proxy.js';
import { validateExternalUrlWithDns, type DnsLookupFn } from './ip-check.js';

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

export interface BrowserGuardOptions {
  context: BrowserContext;
  page: Page;
  initialUrl: string;
  limits: ScanLimitsSnapshot;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  onPolicyBlock: (event: PolicyBlockEvent) => void;
  onRedirectHop: (hop: RedirectHop) => void;
  onLimitation: (limitation: ScanLimitation) => void;
}

export interface BrowserGuardState {
  getRequestCount: () => number;
  getRedirectCount: () => number;
  hasTopLevelPolicyBlock: () => boolean;
  hasRequestLimitReached: () => boolean;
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
  const visitedTopLevelUrls = new Set<string>([initialParsed.toString()]);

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
  await context.routeWebSocket('**/*', (ws) => {
    websocketCount += 1;
    options.onPolicyBlock({
      reasonCode: 'WEBSOCKET_BLOCKED',
      message: 'WebSocket connection blocked during observational single-page scan.',
      affectedUrl: redactSensitiveUrl(ws.url()),
      layer: 'browser_guard',
      severity: 'info',
      timestamp: new Date().toISOString(),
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
  ): Promise<void> => {
    if (isTopLevel) {
      topLevelPolicyBlocked = true;
    }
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
    });
    await route.abort('blockedbyclient');
  };

  await context.route('**/*', async (route) => {
    const request = route.request();
    const rawUrl = request.url();
    const isTopLevelNavigation =
      request.isNavigationRequest() && request.frame() === page.mainFrame();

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
      );
      return;
    }

    if (outgoingRequests >= limits.maxRequests) {
      if (!requestLimitReached) {
        requestLimitReached = true;
        options.onLimitation({
          code: 'REQUEST_LIMIT_REACHED',
          message: `Scan reached the maximum limit of ${limits.maxRequests} outgoing requests.`,
          count: outgoingRequests,
        });
      }
      await blockRoute(
        route,
        'REQUEST_LIMIT_EXCEEDED',
        `Exceeded maximum outgoing request limit (${limits.maxRequests}).`,
        rawUrl,
        rawUrl,
        'info',
        isTopLevelNavigation,
        method,
      );
      return;
    }

    // Layer 2 URL + DNS validation (Layer 1 guard proxy also pins the actual TCP IP).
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
      );
      return;
    }

    if (isTopLevelNavigation && !isSameAuthorizedScope(initialHostname, parsed.hostname)) {
      await blockRoute(
        route,
        'REDIRECT_OUT_OF_SCOPE',
        `Blocked top-level navigation outside authorized host scope (${initialHostname} -> ${parsed.hostname}).`,
        rawUrl,
        rawUrl,
        'medium',
        true,
        method,
      );
      return;
    }

    outgoingRequests += 1;

    if (!isTopLevelNavigation) {
      await route.continue();
      return;
    }

    // Inspect and manually follow top-level 3xx redirects so EVERY hop is validated.
    // Playwright's context.route() is NOT re-invoked for Chromium-followed redirect hops.
    try {
      let currentUrl = rawUrl;
      let response = await route.fetch({ maxRedirects: 0 });

      while (true) {
        const status = response.status();
        const locationHeader = response.headers()['location'];
        if (!REDIRECT_STATUSES.has(status) || !locationHeader) {
          break;
        }

        let nextUrl: URL;
        try {
          nextUrl = new URL(locationHeader, currentUrl);
        } catch {
          await blockRoute(
            route,
            'REDIRECT_INVALID',
            `Blocked malformed redirect target from ${redactSensitiveUrl(currentUrl)}.`,
            rawUrl,
            currentUrl,
            'medium',
            true,
          );
          return;
        }

        const nextUrlString = nextUrl.toString();
        const redactedFrom = redactSensitiveUrl(currentUrl);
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

        if (!isSameAuthorizedScope(initialHostname, nextUrl.hostname)) {
          options.onRedirectHop({ fromUrl: redactedFrom, toUrl: redactedTo, statusCode: status });
          await blockRoute(
            route,
            'REDIRECT_OUT_OF_SCOPE',
            `Blocked redirect outside authorized host scope (${initialHostname} -> ${nextUrl.hostname}).`,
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

        if (outgoingRequests >= limits.maxRequests) {
          if (!requestLimitReached) {
            requestLimitReached = true;
            options.onLimitation({
              code: 'REQUEST_LIMIT_REACHED',
              message: `Scan reached the maximum limit of ${limits.maxRequests} outgoing requests.`,
              count: outgoingRequests,
            });
          }
          await blockRoute(
            route,
            'REQUEST_LIMIT_EXCEEDED',
            `Exceeded maximum outgoing request limit (${limits.maxRequests}).`,
            rawUrl,
            nextUrlString,
            'info',
            true,
          );
          return;
        }

        redirectCount += 1;
        outgoingRequests += 1;
        visitedTopLevelUrls.add(nextUrlString);
        options.onRedirectHop({ fromUrl: redactedFrom, toUrl: redactedTo, statusCode: status });

        currentUrl = nextUrlString;
        response = await route.fetch({ url: nextUrlString, maxRedirects: 0 });
      }

      await route.fulfill({ response });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      await route.abort('failed');
      options.onPolicyBlock({
        reasonCode: 'NAVIGATION_FETCH_ERROR',
        message: `Top-level request failed before completion: ${message.slice(0, 300)}`,
        sourceUrl: redactSensitiveUrl(rawUrl),
        affectedUrl: redactSensitiveUrl(rawUrl),
        layer: 'browser_guard',
        severity: 'medium',
        timestamp: new Date().toISOString(),
        isTopLevel: true,
      });
    }
  });

  return {
    getRequestCount: () => outgoingRequests,
    getRedirectCount: () => redirectCount,
    hasTopLevelPolicyBlock: () => topLevelPolicyBlocked,
    hasRequestLimitReached: () => requestLimitReached,
  };
}
