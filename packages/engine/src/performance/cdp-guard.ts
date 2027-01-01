import {
  DEFAULT_EXTERNAL_ALLOWED_METHODS,
  DEFAULT_EXTERNAL_ALLOWED_PORTS,
  isSameAuthorizedScope,
  redactSensitiveUrl,
} from '@sitelens/shared';
import type { CrawlBudget } from '../security/crawl-budget.js';
import type { GuardProxyHandle, PolicyBlockEvent } from '../security/guard-proxy.js';
import { validateExternalUrlWithDns, type DnsLookupFn } from '../security/ip-check.js';

export interface CdpBlockedRecord {
  url: string;
  method: string;
  resourceType: string;
  reasonCode: string;
  message: string;
}

export interface CdpGuardStats {
  routedRequests: number;
  allowedRequests: number;
  blockedRequests: number;
  blockedMethodCount: number;
  blockedWsCount: number;
  blockedScopeCount: number;
  blockedRedirectCount: number;
  blockedBudgetCount: number;
  proxyAuthResponses: number;
  rateLimited: boolean;
  budgetExhausted: boolean;
  popupTargetsClosed: number;
  blockedRecords: CdpBlockedRecord[];
}

export interface CdpGuardOptions {
  cdpPort: number;
  initialUrl: string;
  guardProxy: GuardProxyHandle | null;
  isStrictPublic: boolean;
  allowedMethods?: readonly string[];
  allowedPorts?: readonly number[];
  maxRedirects?: number;
  budget?: CrawlBudget | null;
  scopePredicate?: (candidateUrl: URL) => boolean;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  abortSignal?: AbortSignal;
  onPolicyBlock?: (event: PolicyBlockEvent) => void;
  onRateLimited?: (url: string) => void;
  onBudgetExhausted?: (kind: 'request_limit' | 'byte_limit' | 'time_limit', url: string) => void;
}

export interface CdpGuardHandle {
  getStats: () => CdpGuardStats;
  close: () => void;
}

const WS_BLOCK_INIT_SCRIPT = `(() => {
  try {
    const BlockedWS = function WebSocket() {
      throw new DOMException('WebSocket connections are blocked by SiteLens QA observational policy.', 'SecurityError');
    };
    BlockedWS.CONNECTING = 0;
    BlockedWS.OPEN = 1;
    BlockedWS.CLOSING = 2;
    BlockedWS.CLOSED = 3;
    Object.defineProperty(globalThis, 'WebSocket', {
      value: BlockedWS,
      writable: false,
      configurable: false,
    });
  } catch {}
})();`;

function getHeaderValue(
  headers: Array<{ name: string; value: string }> | undefined,
  targetName: string,
): string | null {
  if (!headers) return null;
  const lower = targetName.toLowerCase();
  const hit = headers.find((h) => h.name.toLowerCase() === lower);
  return hit?.value ?? null;
}

interface CdpMessage {
  id?: number;
  method?: string;
  sessionId?: string;
  params?: Record<string, unknown>;
}

/**
 * Process-wide Chromium DevTools Protocol guard attached to ALL browser targets
 * (including any Lighthouse-created page/iframe targets) via Target.setAutoAttach.
 * Enforces proxy auth, HTTP method allowlist, scope/SSRF/redirect validation,
 * popup target closure, download denial, WebSocket blocking, HTTP 429 stopping,
 * and shared CrawlBudget accounting without weakening guard-proxy enforcement.
 */
export async function attachCdpSecurityGuard(options: CdpGuardOptions): Promise<CdpGuardHandle> {
  const versionRes = await fetch(`http://127.0.0.1:${options.cdpPort}/json/version`);
  if (!versionRes.ok) {
    throw new Error(`Failed to reach local CDP endpoint on 127.0.0.1:${options.cdpPort}.`);
  }
  const versionInfo = (await versionRes.json()) as { webSocketDebuggerUrl?: string };
  if (!versionInfo.webSocketDebuggerUrl) {
    throw new Error('Local CDP endpoint did not return a webSocketDebuggerUrl.');
  }

  const ws = new WebSocket(versionInfo.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed to connect to local CDP WebSocket.'));
    };
    const cleanup = () => {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onError);
    };
    ws.addEventListener('open', onOpen);
    ws.addEventListener('error', onError);
  });

  const allowedMethods = new Set(
    (options.allowedMethods ?? DEFAULT_EXTERNAL_ALLOWED_METHODS).map((m) => m.toUpperCase()),
  );
  const allowedPorts = options.allowedPorts ?? DEFAULT_EXTERNAL_ALLOWED_PORTS;
  const maxRedirects = options.maxRedirects ?? 5;
  const initialParsed = new URL(options.initialUrl);
  let primaryPageTargetId: string | null = null;
  let redirectCount = 0;
  let closed = false;
  let nextId = 1;
  const pending = new Map<number, (msg: CdpMessage) => void>();

  const stats: CdpGuardStats = {
    routedRequests: 0,
    allowedRequests: 0,
    blockedRequests: 0,
    blockedMethodCount: 0,
    blockedWsCount: 0,
    blockedScopeCount: 0,
    blockedRedirectCount: 0,
    blockedBudgetCount: 0,
    proxyAuthResponses: 0,
    rateLimited: false,
    budgetExhausted: false,
    popupTargetsClosed: 0,
    blockedRecords: [],
  };

  const recordBlock = (
    url: string,
    method: string,
    resourceType: string,
    reasonCode: string,
    message: string,
  ) => {
    const safeUrl = redactSensitiveUrl(url);
    stats.blockedRequests += 1;
    if (stats.blockedRecords.length < 100) {
      stats.blockedRecords.push({ url: safeUrl, method, resourceType, reasonCode, message });
    }
    options.onPolicyBlock?.({
      reasonCode,
      message,
      sourceUrl: safeUrl,
      affectedUrl: safeUrl,
      layer: 'browser_guard',
      severity:
        reasonCode === 'METHOD_DISALLOWED' || reasonCode === 'WEBSOCKET_BLOCKED'
          ? 'info'
          : 'medium',
      timestamp: new Date().toISOString(),
      isTopLevel: resourceType === 'Document',
      method,
      resourceType: resourceType.toLowerCase(),
      isPolicyBlock: true,
    });
  };

  const send = (
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<CdpMessage> =>
    new Promise((resolve) => {
      if (closed || ws.readyState !== WebSocket.OPEN) {
        resolve({});
        return;
      }
      const id = nextId++;
      pending.set(id, resolve);
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        pending.delete(id);
        resolve({});
      }
    });

  const isInScope = (candidate: URL): boolean => {
    if (options.scopePredicate) {
      return options.scopePredicate(candidate);
    }
    if (!options.isStrictPublic) {
      return candidate.origin === initialParsed.origin;
    }
    return isSameAuthorizedScope(initialParsed.toString(), candidate.toString());
  };

  const checkDestinationAllowed = async (
    rawUrl: string,
  ): Promise<{ ok: true; parsed: URL } | { ok: false; code: string; reason: string }> => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return {
        ok: false,
        code: 'URL_INVALID',
        reason: `Invalid URL: ${redactSensitiveUrl(rawUrl)}`,
      };
    }
    if (!options.isStrictPublic) {
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
          ok: false,
          code: 'URL_SCHEME_DISALLOWED',
          reason: `Disallowed URL scheme: ${parsed.protocol}`,
        };
      }
      return { ok: true, parsed };
    }
    if (options.allowPrivateNetworkForTest) {
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
          ok: false,
          code: 'URL_SCHEME_DISALLOWED',
          reason: `Disallowed URL scheme: ${parsed.protocol}`,
        };
      }
      return { ok: true, parsed };
    }
    const validated = await validateExternalUrlWithDns(rawUrl, {
      allowedPorts,
      lookupFn: options.lookupFn,
    });
    if (!validated.ok) {
      return { ok: false, code: validated.code, reason: validated.reason };
    }
    return { ok: true, parsed: validated.url };
  };

  ws.addEventListener('message', (ev) => {
    void (async () => {
      try {
        const msg = JSON.parse(String(ev.data)) as CdpMessage;
        if (msg.id && pending.has(msg.id)) {
          const fn = pending.get(msg.id)!;
          pending.delete(msg.id);
          fn(msg);
          return;
        }
        const params = msg.params ?? {};
        const sid = msg.sessionId;

        if (msg.method === 'Target.attachedToTarget') {
          const targetInfo = (params.targetInfo ?? {}) as {
            targetId?: string;
            type?: string;
            url?: string;
          };
          const childSid = typeof params.sessionId === 'string' ? params.sessionId : undefined;
          const targetType = targetInfo.type ?? '';
          const targetId = targetInfo.targetId ?? null;

          if (targetType === 'page' && targetId) {
            if (!primaryPageTargetId) {
              primaryPageTargetId = targetId;
            } else if (targetId !== primaryPageTargetId) {
              // Auto-close any unexpected popup page target spawned by untrusted scripts.
              stats.popupTargetsClosed += 1;
              recordBlock(
                targetInfo.url || options.initialUrl,
                'GET',
                'popup',
                'POPUP_BLOCKED',
                'Blocked unexpected secondary page target during performance audit.',
              );
              await send('Target.closeTarget', { targetId });
              return;
            }
          }

          if (
            childSid &&
            (targetType === 'page' || targetType === 'iframe' || targetType === 'other')
          ) {
            if (options.isStrictPublic && targetType === 'page') {
              await send('Page.enable', {}, childSid);
              await send(
                'Page.addScriptToEvaluateOnNewDocument',
                { source: WS_BLOCK_INIT_SCRIPT },
                childSid,
              );
            }
            await send('Network.enable', {}, childSid);
            await send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*'] }, childSid);
            await send(
              'Fetch.enable',
              {
                handleAuthRequests: Boolean(options.guardProxy),
                patterns: [
                  { urlPattern: '*', requestStage: 'Request' },
                  { urlPattern: '*', requestStage: 'Response' },
                ],
              },
              childSid,
            );
            await send(
              'Target.setAutoAttach',
              { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
              childSid,
            );
          }
          if (childSid) {
            await send('Runtime.runIfWaitingForDebugger', {}, childSid);
          }
          return;
        }

        if (msg.method === 'Fetch.authRequired') {
          const requestId = String(params.requestId ?? '');
          const authChallenge = (params.authChallenge ?? {}) as {
            source?: string;
            origin?: string;
          };
          if (
            options.guardProxy &&
            authChallenge.source === 'Proxy' &&
            authChallenge.origin?.includes(`127.0.0.1:${options.guardProxy.port}`)
          ) {
            stats.proxyAuthResponses += 1;
            await send(
              'Fetch.continueWithAuth',
              {
                requestId,
                authChallengeResponse: {
                  response: 'ProvideCredentials',
                  username: options.guardProxy.username,
                  password: options.guardProxy.password,
                },
              },
              sid,
            );
          } else {
            await send(
              'Fetch.continueWithAuth',
              { requestId, authChallengeResponse: { response: 'CancelAuth' } },
              sid,
            );
          }
          return;
        }

        if (msg.method === 'Fetch.requestPaused') {
          const requestId = String(params.requestId ?? '');
          const request = (params.request ?? {}) as {
            url?: string;
            method?: string;
            headers?: Record<string, string>;
          };
          const resourceType = String(params.resourceType ?? 'Other');
          const url = String(request.url ?? '');
          const method = String(request.method ?? 'GET').toUpperCase();
          const responseStatusCode =
            typeof params.responseStatusCode === 'number' ? params.responseStatusCode : undefined;
          const responseHeaders = params.responseHeaders as
            Array<{ name: string; value: string }> | undefined;

          // Response stage: inspect HTTP 429 & 3xx redirect hops before Chromium follows them.
          if (responseStatusCode !== undefined) {
            if (responseStatusCode === 429) {
              const proxyLimit = getHeaderValue(responseHeaders, 'x-sitelens-proxy-limit');
              const isLocalProxyCap =
                Boolean(options.guardProxy) &&
                Boolean(proxyLimit?.startsWith(`${options.guardProxy!.limitToken}:`));
              if (!isLocalProxyCap) {
                stats.rateLimited = true;
                options.onRateLimited?.(redactSensitiveUrl(url));
                recordBlock(
                  url,
                  method,
                  resourceType,
                  'RATE_LIMITED',
                  'Server returned HTTP 429 during performance audit; stopping audit.',
                );
                await send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, sid);
                return;
              }
            }
            if (
              responseStatusCode >= 300 &&
              responseStatusCode < 400 &&
              resourceType === 'Document'
            ) {
              const location = getHeaderValue(responseHeaders, 'location');
              if (location) {
                redirectCount += 1;
                if (redirectCount > maxRedirects) {
                  stats.blockedRedirectCount += 1;
                  recordBlock(
                    url,
                    method,
                    resourceType,
                    'TOO_MANY_REDIRECTS',
                    `Exceeded maximum redirect count (${maxRedirects}) during performance audit.`,
                  );
                  await send(
                    'Fetch.failRequest',
                    { requestId, errorReason: 'BlockedByClient' },
                    sid,
                  );
                  return;
                }
                let resolved: URL;
                try {
                  resolved = new URL(location, url);
                } catch {
                  stats.blockedRedirectCount += 1;
                  recordBlock(
                    location,
                    method,
                    resourceType,
                    'URL_INVALID',
                    'Blocked malformed redirect target during performance audit.',
                  );
                  await send(
                    'Fetch.failRequest',
                    { requestId, errorReason: 'BlockedByClient' },
                    sid,
                  );
                  return;
                }
                if (!isInScope(resolved)) {
                  stats.blockedRedirectCount += 1;
                  recordBlock(
                    resolved.toString(),
                    method,
                    resourceType,
                    'OUT_OF_SCOPE_REDIRECT',
                    'Blocked out-of-scope redirect during performance audit.',
                  );
                  await send(
                    'Fetch.failRequest',
                    { requestId, errorReason: 'BlockedByClient' },
                    sid,
                  );
                  return;
                }
                const dest = await checkDestinationAllowed(resolved.toString());
                if (!dest.ok) {
                  stats.blockedRedirectCount += 1;
                  recordBlock(resolved.toString(), method, resourceType, dest.code, dest.reason);
                  await send(
                    'Fetch.failRequest',
                    { requestId, errorReason: 'BlockedByClient' },
                    sid,
                  );
                  return;
                }
              }
            }
            await send('Fetch.continueResponse', { requestId }, sid);
            return;
          }

          // Request stage: non-network inline schemes are allowed for subresources.
          if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) {
            if (resourceType === 'Document' && url.startsWith('data:')) {
              recordBlock(
                url,
                method,
                resourceType,
                'URL_SCHEME_DISALLOWED',
                'Blocked data: top-level document navigation.',
              );
              await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid);
              return;
            }
            await send('Fetch.continueRequest', { requestId }, sid);
            return;
          }

          stats.routedRequests += 1;

          if (options.abortSignal?.aborted || stats.rateLimited) {
            await send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, sid);
            return;
          }

          if (resourceType === 'WebSocket' || url.startsWith('ws://') || url.startsWith('wss://')) {
            stats.blockedWsCount += 1;
            recordBlock(
              url,
              method,
              resourceType,
              'WEBSOCKET_BLOCKED',
              'Observational performance audit blocked WebSocket request.',
            );
            await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid);
            return;
          }

          if (!allowedMethods.has(method)) {
            stats.blockedMethodCount += 1;
            recordBlock(
              url,
              method,
              resourceType,
              'METHOD_DISALLOWED',
              `Observational performance audit blocked outgoing HTTP ${method} request.`,
            );
            await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid);
            return;
          }

          const dest = await checkDestinationAllowed(url);
          if (!dest.ok) {
            stats.blockedScopeCount += 1;
            recordBlock(url, method, resourceType, dest.code, dest.reason);
            await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid);
            return;
          }

          if (resourceType === 'Document' && !isInScope(dest.parsed)) {
            stats.blockedScopeCount += 1;
            recordBlock(
              url,
              method,
              resourceType,
              'URL_OUT_OF_SCOPE',
              'Blocked top-level navigation outside authorized audit scope.',
            );
            await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid);
            return;
          }

          if (options.budget) {
            const consumed = options.budget.tryConsumeRequest();
            if (!consumed) {
              stats.blockedBudgetCount += 1;
              stats.budgetExhausted = true;
              const statsNow = options.budget.getStats();
              const kind = statsNow.timeLimitReached
                ? 'time_limit'
                : statsNow.byteLimitReached
                  ? 'byte_limit'
                  : 'request_limit';
              options.onBudgetExhausted?.(kind, redactSensitiveUrl(url));
              recordBlock(
                url,
                method,
                resourceType,
                kind === 'byte_limit'
                  ? 'TRANSFER_LIMIT_EXCEEDED'
                  : kind === 'time_limit'
                    ? 'TIME_LIMIT_EXCEEDED'
                    : 'REQUEST_LIMIT_EXCEEDED',
                `Shared crawl budget exhausted (${kind}) during performance audit.`,
              );
              await send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }, sid);
              return;
            }
          }

          stats.allowedRequests += 1;
          await send('Fetch.continueRequest', { requestId }, sid);
        }
      } catch {
        // Ignore teardown parse/dispatch races once socket closes.
      }
    })();
  });

  // Deny browser downloads globally across the audit Chromium process.
  await send('Browser.setDownloadBehavior', { behavior: 'deny' });
  await send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
  });

  return {
    getStats: () => ({
      ...stats,
      blockedRecords: [...stats.blockedRecords],
    }),
    close: () => {
      if (closed) return;
      closed = true;
      for (const [, fn] of pending) {
        fn({});
      }
      pending.clear();
      try {
        ws.close();
      } catch {
        // Ignore close races.
      }
    },
  };
}
