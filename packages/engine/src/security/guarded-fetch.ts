import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import {
  DEFAULT_EXTERNAL_ALLOWED_PORTS,
  redactSensitiveUrl,
  type RedirectHop,
} from '@sitelens/shared';
import type { CrawlBudget } from './crawl-budget.js';
import type { GuardProxyHandle, PolicyBlockEvent } from './guard-proxy.js';
import { validateExternalUrlWithDns, type DnsLookupFn } from './ip-check.js';

export type GuardedMethod = 'GET' | 'HEAD';

export interface GuardedFetchOptions {
  url: string;
  method: GuardedMethod;
  proxy: GuardProxyHandle;
  budget?: CrawlBudget;
  allowedPorts?: readonly number[];
  maxRedirects?: number;
  maxBodyBytes?: number;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  /** Optional strict scope predicate applied to initial URL and every redirect hop. */
  isInScope?: (candidateUrl: URL) => boolean;
  /** Allow HEAD fallback to GET to stay explicit at caller level. */
  onPolicyBlock?: (event: PolicyBlockEvent) => void;
  userAgent?: string;
}

export interface GuardedFetchSuccess {
  ok: true;
  requestedUrl: string;
  finalUrl: string;
  statusCode: number;
  statusText: string;
  methodUsed: GuardedMethod;
  contentType: string | null;
  body: Buffer;
  bodyTruncated: boolean;
  redirectChain: RedirectHop[];
}

export type GuardedFetchFailureCode =
  | 'POLICY_BLOCKED'
  | 'OUT_OF_SCOPE'
  | 'REDIRECT_LOOP'
  | 'REDIRECT_LIMIT_EXCEEDED'
  | 'REDIRECT_INVALID'
  | 'REQUEST_LIMIT_EXCEEDED'
  | 'TRANSFER_LIMIT_EXCEEDED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'DNS_FAILURE'
  | 'TLS_ERROR'
  | 'NETWORK_ERROR';

export interface GuardedFetchFailure {
  ok: false;
  code: GuardedFetchFailureCode;
  message: string;
  requestedUrl: string;
  finalUrl: string | null;
  methodUsed: GuardedMethod;
  redirectChain: RedirectHop[];
}

export type GuardedFetchResult = GuardedFetchSuccess | GuardedFetchFailure;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

interface RawSingleResponse {
  statusCode: number;
  statusText: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
  bodyTruncated: boolean;
}

function encodeProxyAuth(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

function headerAsString(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return null;
}

function classifyFetchErrorCode(error: unknown): GuardedFetchFailureCode {
  const err = error as { code?: string; name?: string; message?: string };
  const combined = `${err?.code ?? ''} ${err?.name ?? ''} ${err?.message ?? ''}`.toUpperCase();
  if (combined.includes('ABORT') || combined.includes('CANCEL')) return 'CANCELLED';
  if (combined.includes('TIMEOUT') || combined.includes('TIMEDOUT')) return 'TIMEOUT';
  if (
    combined.includes('ENOTFOUND') ||
    combined.includes('EAI_AGAIN') ||
    combined.includes('DNS')
  ) {
    return 'DNS_FAILURE';
  }
  if (
    combined.includes('CERT_') ||
    combined.includes('TLS') ||
    combined.includes('SSL') ||
    combined.includes('SELF_SIGNED') ||
    combined.includes('UNABLE_TO_VERIFY')
  ) {
    return 'TLS_ERROR';
  }
  return 'NETWORK_ERROR';
}

function readBoundedResponse(
  res: IncomingMessage,
  method: GuardedMethod,
  maxBodyBytes: number,
  destroyTransport: () => void,
): Promise<RawSingleResponse> {
  return new Promise((resolveResponse, rejectResponse) => {
    const statusCode = res.statusCode ?? 0;
    const statusText = res.statusMessage ?? '';
    const headers = res.headers;

    if (
      method === 'HEAD' ||
      statusCode === 204 ||
      statusCode === 304 ||
      REDIRECT_STATUSES.has(statusCode)
    ) {
      res.resume();
      res.destroy();
      resolveResponse({
        statusCode,
        statusText,
        headers,
        body: Buffer.alloc(0),
        bodyTruncated: false,
      });
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let bodyTruncated = false;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolveResponse({
        statusCode,
        statusText,
        headers,
        body: Buffer.concat(chunks),
        bodyTruncated,
      });
    };

    res.on('data', (chunk: Buffer) => {
      if (settled) return;
      const remaining = maxBodyBytes - total;
      if (remaining <= 0) {
        bodyTruncated = true;
        destroyTransport();
        finish();
        return;
      }
      if (chunk.byteLength > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        total += remaining;
        bodyTruncated = true;
        destroyTransport();
        finish();
        return;
      }
      chunks.push(chunk);
      total += chunk.byteLength;
    });

    res.on('end', finish);
    res.on('close', finish);
    res.on('error', (error) => {
      if (settled) return;
      settled = true;
      rejectResponse(error);
    });
  });
}

async function openHttpsTunnelViaProxy(
  proxy: GuardProxyHandle,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
  abortSignal?: AbortSignal,
): Promise<{ rawSocket: Socket; tlsSocket: ReturnType<typeof tlsConnect> }> {
  const proxyUrl = new URL(proxy.serverUrl);
  const proxyPort = Number(proxyUrl.port);
  const proxyAuth = encodeProxyAuth(proxy.username, proxy.password);
  const formattedHost =
    targetHost.includes(':') && !targetHost.startsWith('[') ? `[${targetHost}]` : targetHost;

  const rawSocket = await new Promise<Socket>((resolveSocket, rejectSocket) => {
    const socket = netConnect({ host: proxyUrl.hostname, port: proxyPort });
    let headerBuffer = '';
    let settled = false;

    const cleanup = () => {
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('timeout', onTimeout);
      if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      rejectSocket(err);
    };

    const onAbort = () => fail(new Error('Request cancelled.'));
    const onTimeout = () => fail(new Error(`Proxy CONNECT timed out after ${timeoutMs}ms.`));
    const onError = (err: Error) => fail(err);

    const onData = (chunk: Buffer) => {
      headerBuffer += chunk.toString('latin1');
      const headerEnd = headerBuffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) {
        if (headerBuffer.length > 8192) {
          fail(new Error('Oversized proxy CONNECT response.'));
        }
        return;
      }
      const statusLine = headerBuffer.slice(0, headerBuffer.indexOf('\r\n'));
      const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(statusLine);
      const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
      if (statusCode !== 200) {
        const bodyPreview = headerBuffer
          .slice(headerEnd + 4)
          .trim()
          .slice(0, 200);
        fail(
          new Error(
            statusCode === 403
              ? `Proxy blocked destination (HTTP 403): ${bodyPreview}`
              : `Proxy CONNECT failed (HTTP ${statusCode}): ${bodyPreview}`,
          ),
        );
        return;
      }
      settled = true;
      cleanup();
      resolveSocket(socket);
    };

    if (abortSignal?.aborted) {
      fail(new Error('Request cancelled.'));
      return;
    }
    abortSignal?.addEventListener('abort', onAbort, { once: true });
    socket.setTimeout(timeoutMs);
    socket.once('timeout', onTimeout);
    socket.once('error', onError);
    socket.on('data', onData);

    socket.once('connect', () => {
      socket.write(
        `CONNECT ${formattedHost}:${targetPort} HTTP/1.1\r\nHost: ${formattedHost}:${targetPort}\r\nProxy-Authorization: ${proxyAuth}\r\nConnection: close\r\n\r\n`,
      );
    });
  });

  const cleanSni = targetHost.replace(/^\[|\]$/g, '');
  const tlsSocket = await new Promise<ReturnType<typeof tlsConnect>>((resolveTls, rejectTls) => {
    const wrapped = tlsConnect({
      socket: rawSocket,
      servername: cleanSni,
      rejectUnauthorized: true,
    });
    const onError = (err: Error) => {
      wrapped.destroy();
      rawSocket.destroy();
      rejectTls(err);
    };
    const onAbort = () => {
      wrapped.destroy();
      rawSocket.destroy();
      rejectTls(new Error('Request cancelled.'));
    };
    if (abortSignal?.aborted) {
      onAbort();
      return;
    }
    abortSignal?.addEventListener('abort', onAbort, { once: true });
    wrapped.setTimeout(timeoutMs, () =>
      onError(new Error(`TLS handshake timed out after ${timeoutMs}ms.`)),
    );
    wrapped.once('error', onError);
    wrapped.once('secureConnect', () => {
      wrapped.removeListener('error', onError);
      if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
      resolveTls(wrapped);
    });
  });

  return { rawSocket, tlsSocket };
}

async function performSingleRequestViaProxy(
  targetUrl: URL,
  method: GuardedMethod,
  options: {
    proxy: GuardProxyHandle;
    maxBodyBytes: number;
    timeoutMs: number;
    userAgent: string;
    abortSignal?: AbortSignal;
  },
): Promise<RawSingleResponse> {
  const proxyUrl = new URL(options.proxy.serverUrl);
  const proxyPort = Number(proxyUrl.port);
  const proxyAuth = encodeProxyAuth(options.proxy.username, options.proxy.password);
  const headers: Record<string, string> = {
    'User-Agent': options.userAgent,
    Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
    'Accept-Encoding': 'identity',
    Connection: 'close',
  };

  if (targetUrl.protocol === 'http:') {
    return new Promise<RawSingleResponse>((resolveReq, rejectReq) => {
      const req = httpRequest(
        {
          host: proxyUrl.hostname,
          port: proxyPort,
          method,
          path: targetUrl.toString(),
          headers: {
            ...headers,
            Host: targetUrl.host,
            'Proxy-Authorization': proxyAuth,
          },
          timeout: options.timeoutMs,
        },
        (res) => {
          void readBoundedResponse(res, method, options.maxBodyBytes, () => req.destroy()).then(
            resolveReq,
            rejectReq,
          );
        },
      );

      const onAbort = () => req.destroy(new Error('Request cancelled.'));
      if (options.abortSignal?.aborted) {
        onAbort();
        return;
      }
      options.abortSignal?.addEventListener('abort', onAbort, { once: true });
      req.once('close', () => options.abortSignal?.removeEventListener('abort', onAbort));
      req.once('timeout', () =>
        req.destroy(new Error(`Request timed out after ${options.timeoutMs}ms.`)),
      );
      req.once('error', rejectReq);
      req.end();
    });
  }

  const targetPort = targetUrl.port ? Number(targetUrl.port) : 443;
  const { rawSocket, tlsSocket } = await openHttpsTunnelViaProxy(
    options.proxy,
    targetUrl.hostname,
    targetPort,
    options.timeoutMs,
    options.abortSignal,
  );

  return new Promise<RawSingleResponse>((resolveReq, rejectReq) => {
    const req = httpsRequest(
      {
        host: targetUrl.hostname,
        port: targetPort,
        method,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        headers: {
          ...headers,
          Host: targetUrl.host,
        },
        agent: false,
        createConnection: () => tlsSocket,
        timeout: options.timeoutMs,
      },
      (res) => {
        void readBoundedResponse(res, method, options.maxBodyBytes, () => {
          req.destroy();
          tlsSocket.destroy();
          rawSocket.destroy();
        }).then(resolveReq, rejectReq);
      },
    );

    const onAbort = () => {
      req.destroy(new Error('Request cancelled.'));
      tlsSocket.destroy();
      rawSocket.destroy();
    };
    if (options.abortSignal?.aborted) {
      onAbort();
      return;
    }
    options.abortSignal?.addEventListener('abort', onAbort, { once: true });
    req.once('close', () => {
      options.abortSignal?.removeEventListener('abort', onAbort);
      tlsSocket.destroy();
      rawSocket.destroy();
    });
    req.once('timeout', () => {
      req.destroy(new Error(`Request timed out after ${options.timeoutMs}ms.`));
      tlsSocket.destroy();
      rawSocket.destroy();
    });
    req.once('error', rejectReq);
    req.end();
  });
}

/**
 * Pure Node HTTP/HTTPS client routed strictly through the run's authenticated local guard proxy.
 * Used for robots.txt and broken-link HEAD/GET verification so 100% of crawl egress shares
 * one single IP-pinning, port-blocking, byte-capped choke point.
 */
export async function guardedFetch(options: GuardedFetchOptions): Promise<GuardedFetchResult> {
  const allowedPorts = options.allowedPorts ?? DEFAULT_EXTERNAL_ALLOWED_PORTS;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const userAgent = options.userAgent ?? 'SiteLensQA/0.2 (+local-observational-qa)';
  const requestedRedacted = redactSensitiveUrl(options.url);
  const redirectChain: RedirectHop[] = [];
  const visited = new Set<string>();

  let currentUrlString = options.url;
  let currentMethod: GuardedMethod = options.method;
  let hops = 0;

  while (true) {
    if (options.abortSignal?.aborted) {
      return {
        ok: false,
        code: 'CANCELLED',
        message: 'Request cancelled.',
        requestedUrl: requestedRedacted,
        finalUrl: null,
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    if (options.budget?.isTimeExpired()) {
      return {
        ok: false,
        code: 'TIMEOUT',
        message: 'Crawl duration limit reached.',
        requestedUrl: requestedRedacted,
        finalUrl: null,
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    const validation = await validateExternalUrlWithDns(currentUrlString, {
      allowedPorts,
      lookupFn: options.lookupFn,
      allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
    });
    if (!validation.ok) {
      options.onPolicyBlock?.({
        reasonCode: validation.code,
        message: validation.reason,
        sourceUrl: requestedRedacted,
        affectedUrl: redactSensitiveUrl(currentUrlString),
        layer: 'browser_guard',
        severity: validation.code.startsWith('DNS_') ? 'medium' : 'high',
        timestamp: new Date().toISOString(),
        isTopLevel: false,
        method: currentMethod,
      });
      return {
        ok: false,
        code: validation.code.startsWith('DNS_') ? 'DNS_FAILURE' : 'POLICY_BLOCKED',
        message: validation.reason,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(currentUrlString),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    if (options.isInScope && !options.isInScope(validation.url)) {
      return {
        ok: false,
        code: 'OUT_OF_SCOPE',
        message: `Destination ${redactSensitiveUrl(currentUrlString)} is outside the authorized crawl scope.`,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(currentUrlString),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    if (options.budget && !options.budget.tryConsumeRequest()) {
      return {
        ok: false,
        code: 'REQUEST_LIMIT_EXCEEDED',
        message: `Exceeded crawl-wide request budget (${options.budget.maxRequests}).`,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(currentUrlString),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    const canonical = validation.url.toString();
    visited.add(canonical);

    const remainingTime = options.budget
      ? Math.min(timeoutMs, Math.max(500, options.budget.remainingMs()))
      : timeoutMs;
    options.budget?.recordGuardedFetchAttempt();
    let rawRes: RawSingleResponse;
    try {
      rawRes = await performSingleRequestViaProxy(validation.url, currentMethod, {
        proxy: options.proxy,
        maxBodyBytes,
        timeoutMs: remainingTime,
        userAgent,
        abortSignal: options.abortSignal,
      });
    } catch (error: unknown) {
      const code = options.abortSignal?.aborted
        ? 'CANCELLED'
        : options.proxy.getStats().byteLimitReached
          ? 'TRANSFER_LIMIT_EXCEEDED'
          : classifyFetchErrorCode(error);
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        code,
        message: message.slice(0, 400),
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(currentUrlString),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    options.budget?.recordObservedHttpResponse();
    const proxyLimitHeader = headerAsString(rawRes.headers['x-sitelens-proxy-limit']);
    const expectedPrefix = `${options.proxy.limitToken}:`;
    if (rawRes.statusCode === 429 && proxyLimitHeader?.startsWith(expectedPrefix)) {
      const limitKind = proxyLimitHeader.slice(expectedPrefix.length);
      return {
        ok: false,
        code: limitKind === 'byte' ? 'TRANSFER_LIMIT_EXCEEDED' : 'REQUEST_LIMIT_EXCEEDED',
        message:
          limitKind === 'byte'
            ? `Guard proxy transfer limit reached (${options.budget?.maxTransferBytes ?? 0} bytes).`
            : `Guard proxy request/connection limit reached (${options.budget?.maxRequests ?? 0} requests).`,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(canonical),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    const location = headerAsString(rawRes.headers['location']);
    if (!REDIRECT_STATUSES.has(rawRes.statusCode) || !location) {
      return {
        ok: true,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(canonical),
        statusCode: rawRes.statusCode,
        statusText: rawRes.statusText,
        methodUsed: currentMethod,
        contentType: headerAsString(rawRes.headers['content-type']),
        body: rawRes.body,
        bodyTruncated: rawRes.bodyTruncated,
        redirectChain,
      };
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, validation.url);
    } catch {
      return {
        ok: false,
        code: 'REDIRECT_INVALID',
        message: `Malformed Location header from ${redactSensitiveUrl(canonical)}.`,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(canonical),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    const nextString = nextUrl.toString();
    redirectChain.push({
      fromUrl: redactSensitiveUrl(canonical),
      toUrl: redactSensitiveUrl(nextString),
      statusCode: rawRes.statusCode,
    });

    if (visited.has(nextString)) {
      return {
        ok: false,
        code: 'REDIRECT_LOOP',
        message: `Redirect loop detected targeting ${redactSensitiveUrl(nextString)}.`,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(nextString),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    if (hops >= maxRedirects) {
      return {
        ok: false,
        code: 'REDIRECT_LIMIT_EXCEEDED',
        message: `Exceeded maximum redirect count (${maxRedirects}).`,
        requestedUrl: requestedRedacted,
        finalUrl: redactSensitiveUrl(nextString),
        methodUsed: currentMethod,
        redirectChain,
      };
    }

    hops += 1;
    options.budget?.recordRedirectHop();
    currentUrlString = nextString;
    if (rawRes.statusCode === 303) {
      currentMethod = 'GET';
    }
  }
}
