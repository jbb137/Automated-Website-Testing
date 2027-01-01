import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import {
  DEFAULT_EXTERNAL_ALLOWED_METHODS,
  DEFAULT_EXTERNAL_ALLOWED_PORTS,
  DEFAULT_EXTERNAL_SCAN_LIMITS,
  redactSensitiveUrl,
} from '@sitelens/shared';
import { resolveAndValidateHost, type DnsLookupFn } from './ip-check.js';
import type { CrawlBudget } from './crawl-budget.js';

export interface PolicyBlockEvent {
  reasonCode: string;
  message: string;
  sourceUrl?: string;
  affectedUrl: string;
  layer: 'proxy' | 'browser_guard';
  severity: 'info' | 'medium' | 'high';
  timestamp: string;
  isTopLevel?: boolean;
  method?: string;
  resourceType?: string;
  isPolicyBlock?: boolean;
}

export interface GuardProxyOptions {
  allowedPorts?: readonly number[];
  allowedMethods?: readonly string[];
  maxRequests?: number;
  maxTransferBytes?: number;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
  lookupFn?: DnsLookupFn;
  budget?: CrawlBudget;
  onPolicyBlock?: (event: PolicyBlockEvent) => void;
  /** Strictly internal test hook; never exposed via API. */
  allowPrivateNetworkForTest?: boolean;
}

export interface GuardProxyStats {
  connectionsAccepted: number;
  connectionsBlocked: number;
  /** Total wire bytes received/counted from upstream before cutoff (may overshoot maxTransferBytes by up to 1 TCP chunk). */
  bytesTransferred: number;
  /** Total response bytes actually forwarded downstream to the client (never exceeds maxTransferBytes). */
  bytesForwarded: number;
  byteLimitReached: boolean;
  requestLimitReached: boolean;
}

export interface GuardProxyHandle {
  serverUrl: string;
  port: number;
  username: string;
  password: string;
  /** Per-run secret token stamped into proxy-generated X-SiteLens-Proxy-Limit headers to prevent upstream spoofing. */
  limitToken: string;
  getStats: () => GuardProxyStats;
  close: () => Promise<void>;
}

const INTERNAL_HEADER_PREFIX = 'x-sitelens-';

const HOP_BY_HOP_HEADERS = new Set([
  'proxy-authorization',
  'proxy-authenticate',
  'proxy-connection',
  'keep-alive',
  'te',
  'trailer',
  'upgrade',
]);

function verifyProxyAuth(headerValue: string | undefined, expectedAuthBuffer: Buffer): boolean {
  if (!headerValue || !headerValue.startsWith('Basic ')) {
    return false;
  }
  const actual = Buffer.from(headerValue.slice('Basic '.length).trim(), 'utf8');
  if (actual.byteLength !== expectedAuthBuffer.byteLength) {
    return false;
  }
  return timingSafeEqual(actual, expectedAuthBuffer);
}

function parseConnectTarget(rawTarget: string): { hostname: string; port: number } | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx === -1) return null;
    const hostname = trimmed.slice(1, closeIdx);
    const rest = trimmed.slice(closeIdx + 1);
    if (!rest.startsWith(':')) return null;
    const port = Number(rest.slice(1));
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { hostname, port };
  }

  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx === -1) return null;
  const hostname = trimmed.slice(0, colonIdx);
  const port = Number(trimmed.slice(colonIdx + 1));
  if (!hostname || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { hostname, port };
}

function respondProxyError(
  res: ServerResponse,
  statusCode: number,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(message);
}

function respondTunnelError(
  socket: Duplex,
  statusCode: number,
  statusText: string,
  body: string,
  extraHeaders: Record<string, string> = {},
): void {
  if (!socket.destroyed) {
    const headerLines = Object.entries(extraHeaders)
      .map(([k, v]) => `${k}: ${v}\r\n`)
      .join('');
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\n${headerLines}Connection: close\r\n\r\n${body}`,
    );
    socket.end();
    socket.destroy();
  }
}

export async function startGuardProxy(options: GuardProxyOptions = {}): Promise<GuardProxyHandle> {
  const allowedPorts = options.allowedPorts ?? DEFAULT_EXTERNAL_ALLOWED_PORTS;
  const allowedMethods = new Set(
    (options.allowedMethods ?? DEFAULT_EXTERNAL_ALLOWED_METHODS).map((m) => m.toUpperCase()),
  );
  const maxRequests = options.maxRequests ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxRequests;
  const maxTransferBytes =
    options.maxTransferBytes ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxTransferBytes;
  const connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 15_000;

  const username = 'sitelens';
  const password = randomBytes(24).toString('hex');
  const limitToken = randomBytes(16).toString('hex');
  const expectedAuthBuffer = Buffer.from(
    Buffer.from(`${username}:${password}`, 'utf8').toString('base64'),
    'utf8',
  );

  const stats: GuardProxyStats = {
    connectionsAccepted: 0,
    connectionsBlocked: 0,
    bytesTransferred: 0,
    bytesForwarded: 0,
    byteLimitReached: false,
    requestLimitReached: false,
  };

  const activeSockets = new Set<Socket>();
  const trackSocket = (socket: Socket): void => {
    activeSockets.add(socket);
    socket.once('close', () => {
      activeSockets.delete(socket);
    });
  };

  const recordBlock = (
    reasonCode: string,
    message: string,
    affectedUrl: string,
    severity: 'info' | 'medium' | 'high',
  ): void => {
    stats.connectionsBlocked += 1;
    options.onPolicyBlock?.({
      reasonCode,
      message,
      affectedUrl: redactSensitiveUrl(affectedUrl),
      layer: 'proxy',
      severity,
      timestamp: new Date().toISOString(),
    });
  };

  const consumeBytes = (
    chunkLength: number,
    activeTarget: string,
    onOverflow: () => void,
  ): boolean => {
    stats.bytesTransferred += chunkLength;
    const budgetExceeded = options.budget ? !options.budget.consumeBytes(chunkLength) : false;
    if (budgetExceeded || stats.bytesTransferred > maxTransferBytes) {
      if (!stats.byteLimitReached) {
        stats.byteLimitReached = true;
        recordBlock(
          'TRANSFER_LIMIT_EXCEEDED',
          `Scan exceeded the maximum transfer limit of ${options.budget?.maxTransferBytes ?? maxTransferBytes} bytes.`,
          activeTarget,
          'info',
        );
      }
      onOverflow();
      return false;
    }
    return true;
  };

  const handleHttpRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!verifyProxyAuth(req.headers['proxy-authorization'], expectedAuthBuffer)) {
      res.writeHead(407, {
        'Proxy-Authenticate': 'Basic realm="SiteLens Guard Proxy"',
        'X-SiteLens-Proxy-Auth': limitToken,
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Proxy authentication required.');
      return;
    }

    const rawUrl = req.url ?? '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      recordBlock('URL_INVALID', `Proxy rejected malformed HTTP URL: ${rawUrl}`, rawUrl, 'medium');
      respondProxyError(res, 400, 'Invalid proxy target URL.');
      return;
    }

    if (parsed.protocol !== 'http:') {
      recordBlock(
        'URL_SCHEME_DISALLOWED',
        `Proxy blocked non-HTTP forward request scheme: ${parsed.protocol}`,
        rawUrl,
        'high',
      );
      respondProxyError(res, 403, 'Blocked by SiteLens QA policy.');
      return;
    }

    const rawUpgrade = req.headers['upgrade'];
    const upgradeHeader = Array.isArray(rawUpgrade) ? rawUpgrade[0] : rawUpgrade;
    if (
      upgradeHeader?.toLowerCase().includes('websocket') ||
      req.headers['sec-websocket-key'] !== undefined
    ) {
      recordBlock(
        'WEBSOCKET_BLOCKED',
        'Observational scan blocked WebSocket upgrade request at guard proxy.',
        rawUrl,
        'info',
      );
      respondProxyError(res, 403, 'WebSocket connections are blocked by SiteLens QA policy.');
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (!allowedMethods.has(method)) {
      recordBlock(
        'METHOD_DISALLOWED',
        `Observational scan blocked outgoing HTTP ${method} request.`,
        rawUrl,
        'info',
      );
      respondProxyError(res, 403, 'HTTP method blocked by observational scan policy.');
      return;
    }

    const port = parsed.port ? Number(parsed.port) : 80;
    if (!allowedPorts.includes(port)) {
      recordBlock(
        'URL_PORT_DISALLOWED',
        `Proxy blocked request to disallowed port ${port}.`,
        rawUrl,
        'high',
      );
      respondProxyError(res, 403, 'Port blocked by SiteLens QA policy.');
      return;
    }

    const connectionBlocked = options.budget
      ? !options.budget.tryConsumeConnection()
      : stats.connectionsAccepted >= maxRequests;
    if (connectionBlocked) {
      if (!stats.requestLimitReached) {
        stats.requestLimitReached = true;
        recordBlock(
          'REQUEST_LIMIT_EXCEEDED',
          `Scan reached the maximum limit of ${options.budget?.maxConnections ?? maxRequests} outgoing requests.`,
          rawUrl,
          'info',
        );
      }
      respondProxyError(res, 429, 'Request limit reached.', {
        'X-SiteLens-Proxy-Limit': `${limitToken}:request`,
      });
      return;
    }

    const hostResult = await resolveAndValidateHost(parsed.hostname, {
      lookupFn: options.lookupFn,
      allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
    });

    if (!hostResult.ok) {
      recordBlock(
        hostResult.code,
        hostResult.reason,
        rawUrl,
        hostResult.code === 'DNS_RESOLUTION_FAILED' ? 'medium' : 'high',
      );
      const status = hostResult.code.startsWith('DNS_') ? 502 : 403;
      respondProxyError(res, status, hostResult.reason);
      return;
    }

    stats.connectionsAccepted += 1;

    const outgoingHeaders: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const lower = key.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower) || lower.startsWith(INTERNAL_HEADER_PREFIX)) continue;
      outgoingHeaders[key] = value;
    }
    outgoingHeaders.host = parsed.host;

    // Connect directly to the pre-validated IP address (zero secondary DNS lookup / no DNS rebinding).
    const upstreamReq = httpRequest(
      {
        host: hostResult.address,
        family: hostResult.family,
        port,
        method,
        path: `${parsed.pathname}${parsed.search}`,
        headers: outgoingHeaders,
        timeout: connectTimeoutMs,
      },
      (upstreamRes) => {
        const responseHeaders: Record<string, string | string[]> = {};
        for (const [key, value] of Object.entries(upstreamRes.headers)) {
          if (value === undefined) continue;
          const lower = key.toLowerCase();
          // Strip hop-by-hop and any spoofed internal x-sitelens-* headers sent by an upstream website.
          if (HOP_BY_HOP_HEADERS.has(lower) || lower.startsWith(INTERNAL_HEADER_PREFIX)) continue;
          responseHeaders[key] = value;
        }
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.statusMessage, responseHeaders);

        upstreamRes.on('data', (chunk: Buffer) => {
          const ok = consumeBytes(chunk.byteLength, rawUrl, () => {
            upstreamReq.destroy();
            res.destroy();
          });
          if (ok && !res.destroyed) {
            stats.bytesForwarded += chunk.byteLength;
            res.write(chunk);
          }
        });
        upstreamRes.on('end', () => {
          if (!res.destroyed) {
            res.end();
          }
        });
        upstreamRes.on('error', () => {
          res.destroy();
        });
      },
    );

    upstreamReq.on('timeout', () => {
      upstreamReq.destroy(new Error('Upstream connection timed out.'));
    });

    upstreamReq.on('error', (error: Error) => {
      respondProxyError(res, 502, `Upstream HTTP request failed: ${error.message}`);
    });

    req.on('error', () => {
      upstreamReq.destroy();
    });

    req.on('data', (chunk: Buffer) => {
      const ok = consumeBytes(chunk.byteLength, rawUrl, () => {
        upstreamReq.destroy();
        res.destroy();
      });
      if (ok && !upstreamReq.destroyed) {
        upstreamReq.write(chunk);
      }
    });
    req.on('end', () => {
      if (!upstreamReq.destroyed) {
        upstreamReq.end();
      }
    });
  };

  const handleConnect = async (req: IncomingMessage, clientSocket: Duplex, head: Buffer) => {
    const sock = clientSocket as Socket;
    trackSocket(sock);

    if (!verifyProxyAuth(req.headers['proxy-authorization'], expectedAuthBuffer)) {
      if (!sock.destroyed) {
        sock.write(
          `HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="SiteLens Guard Proxy"\r\nX-SiteLens-Proxy-Auth: ${limitToken}\r\nConnection: close\r\n\r\n`,
        );
        sock.destroy();
      }
      return;
    }

    const rawTarget = req.url ?? '';
    const parsedTarget = parseConnectTarget(rawTarget);
    if (!parsedTarget) {
      recordBlock('URL_INVALID', `Malformed CONNECT target: ${rawTarget}`, rawTarget, 'medium');
      respondTunnelError(sock, 400, 'Bad Request', 'Malformed CONNECT target.');
      return;
    }

    const affectedUrl = `https://${parsedTarget.hostname}${parsedTarget.port === 443 ? '' : `:${parsedTarget.port}`}`;
    if (!allowedPorts.includes(parsedTarget.port)) {
      recordBlock(
        'URL_PORT_DISALLOWED',
        `Proxy blocked tunnel to disallowed port ${parsedTarget.port}.`,
        affectedUrl,
        'high',
      );
      respondTunnelError(sock, 403, 'Forbidden', 'Port blocked by SiteLens QA policy.');
      return;
    }

    const connectBlocked = options.budget
      ? !options.budget.tryConsumeConnection()
      : stats.connectionsAccepted >= maxRequests;
    if (connectBlocked) {
      if (!stats.requestLimitReached) {
        stats.requestLimitReached = true;
        recordBlock(
          'REQUEST_LIMIT_EXCEEDED',
          `Scan reached the maximum limit of ${options.budget?.maxConnections ?? maxRequests} outgoing connections.`,
          affectedUrl,
          'info',
        );
      }
      respondTunnelError(sock, 429, 'Too Many Requests', 'Connection limit reached.', {
        'X-SiteLens-Proxy-Limit': `${limitToken}:request`,
      });
      return;
    }

    const hostResult = await resolveAndValidateHost(parsedTarget.hostname, {
      lookupFn: options.lookupFn,
      allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
    });

    if (!hostResult.ok) {
      recordBlock(
        hostResult.code,
        hostResult.reason,
        affectedUrl,
        hostResult.code === 'DNS_RESOLUTION_FAILED' ? 'medium' : 'high',
      );
      const statusCode = hostResult.code.startsWith('DNS_') ? 502 : 403;
      const statusText = statusCode === 502 ? 'Bad Gateway' : 'Forbidden';
      respondTunnelError(sock, statusCode, statusText, hostResult.reason);
      return;
    }

    stats.connectionsAccepted += 1;

    // Connect directly to the pre-validated IP address (zero secondary DNS lookup / no DNS rebinding).
    const upstreamSocket = netConnect({
      host: hostResult.address,
      port: parsedTarget.port,
      family: hostResult.family,
    });
    trackSocket(upstreamSocket);

    let tunnelEstablished = false;
    let connectTimedOut = false;

    upstreamSocket.setTimeout(connectTimeoutMs, () => {
      connectTimedOut = true;
      if (!tunnelEstablished) {
        respondTunnelError(sock, 504, 'Gateway Timeout', 'Upstream CONNECT timed out.');
      }
      upstreamSocket.destroy(new Error('CONNECT upstream timeout.'));
    });

    upstreamSocket.once('connect', () => {
      upstreamSocket.setTimeout(idleTimeoutMs);
      sock.setTimeout(idleTimeoutMs);

      if (sock.destroyed) {
        upstreamSocket.destroy();
        return;
      }

      tunnelEstablished = true;
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.byteLength > 0) {
        const ok = consumeBytes(head.byteLength, affectedUrl, () => {
          sock.destroy();
          upstreamSocket.destroy();
        });
        if (ok) {
          upstreamSocket.write(head);
        }
      }

      sock.on('data', (chunk: Buffer) => {
        const ok = consumeBytes(chunk.byteLength, affectedUrl, () => {
          sock.destroy();
          upstreamSocket.destroy();
        });
        if (ok && !upstreamSocket.destroyed) {
          upstreamSocket.write(chunk);
        }
      });

      upstreamSocket.on('data', (chunk: Buffer) => {
        const ok = consumeBytes(chunk.byteLength, affectedUrl, () => {
          sock.destroy();
          upstreamSocket.destroy();
        });
        if (ok && !sock.destroyed) {
          stats.bytesForwarded += chunk.byteLength;
          sock.write(chunk);
        }
      });

      sock.on('end', () => upstreamSocket.end());
      upstreamSocket.on('end', () => sock.end());
    });

    const destroyBoth = () => {
      if (!sock.destroyed) sock.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };

    sock.on('timeout', () => {
      if (!tunnelEstablished) {
        respondTunnelError(sock, 504, 'Gateway Timeout', 'Proxy client socket timed out.');
      }
      destroyBoth();
    });
    upstreamSocket.on('timeout', destroyBoth);
    sock.on('error', destroyBoth);
    upstreamSocket.on('error', () => {
      if (!tunnelEstablished && !connectTimedOut) {
        respondTunnelError(sock, 502, 'Bad Gateway', 'Upstream connection failed.');
      }
      destroyBoth();
    });
  };

  const server: Server = createServer((req, res) => {
    void handleHttpRequest(req, res).catch(() => {
      respondProxyError(res, 500, 'Internal guard proxy error.');
    });
  });

  server.on('connection', (socket) => {
    trackSocket(socket);
  });

  server.on('connect', (req, clientSocket, head) => {
    void handleConnect(req, clientSocket, head).catch(() => {
      respondTunnelError(clientSocket, 500, 'Internal Server Error', 'Guard proxy error.');
    });
  });

  server.on('upgrade', (req, clientSocket) => {
    const sock = clientSocket as Socket;
    trackSocket(sock);
    recordBlock(
      'WEBSOCKET_BLOCKED',
      'Observational scan blocked HTTP Upgrade (WebSocket) request at guard proxy.',
      req.url ?? '',
      'info',
    );
    respondTunnelError(sock, 403, 'Forbidden', 'WebSocket upgrades are blocked.');
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind local guard proxy socket.');
  }

  return {
    serverUrl: `http://127.0.0.1:${address.port}`,
    port: address.port,
    username,
    password,
    limitToken,
    getStats: () => ({ ...stats }),
    close: async () => {
      for (const socket of activeSockets) {
        socket.destroy();
      }
      activeSockets.clear();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    },
  };
}
