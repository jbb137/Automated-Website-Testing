import { redactSensitiveUrl } from '@sitelens/shared';

export interface CrawlScope {
  origin: string;
  protocol: 'http:' | 'https:';
  hostname: string;
  port: number;
  pathPrefix: string;
}

export interface NormalizedLinkSuccess {
  ok: true;
  url: URL;
  normalizedUrl: string;
  redactedUrl: string;
  hasQuery: boolean;
}

export interface NormalizedLinkFailure {
  ok: false;
  reason: 'empty' | 'fragment_only' | 'unsupported_scheme' | 'invalid_url' | 'credentials';
  rawHref: string;
}

export type NormalizedLinkResult = NormalizedLinkSuccess | NormalizedLinkFailure;

/**
 * Derives strict exact origin + directory path prefix scope for multi-page crawling.
 * Does NOT auto-expand apex <-> www. or sibling subdomains.
 */
export function deriveCrawlScope(startUrlString: string): CrawlScope {
  const parsed = new URL(startUrlString);
  const protocol = parsed.protocol === 'https:' ? 'https:' : 'http:';
  const hostname = parsed.hostname.toLowerCase();
  const port = parsed.port ? Number(parsed.port) : protocol === 'https:' ? 443 : 80;
  const pathname = parsed.pathname || '/';

  let pathPrefix = '/';
  if (pathname !== '/') {
    const lastSlash = pathname.lastIndexOf('/');
    pathPrefix = lastSlash >= 0 ? pathname.slice(0, lastSlash + 1) : '/';
  }

  return {
    origin: `${protocol}//${parsed.host.toLowerCase()}`,
    protocol,
    hostname,
    port,
    pathPrefix,
  };
}

/**
 * Strictly checks exact origin (scheme + hostname + port) and starting path directory prefix.
 */
export function isWithinCrawlScope(candidate: URL, scope: CrawlScope): boolean {
  const candidateProtocol = candidate.protocol.toLowerCase();
  if (candidateProtocol !== scope.protocol) {
    return false;
  }
  const candidateHost = candidate.hostname.toLowerCase();
  if (candidateHost !== scope.hostname) {
    return false;
  }
  const candidatePort = candidate.port
    ? Number(candidate.port)
    : candidateProtocol === 'https:'
      ? 443
      : 80;
  if (candidatePort !== scope.port) {
    return false;
  }

  const candidatePath = candidate.pathname || '/';
  if (scope.pathPrefix === '/') {
    return true;
  }
  const prefixNoTrailingSlash = scope.pathPrefix.slice(0, -1);
  return candidatePath === prefixNoTrailingSlash || candidatePath.startsWith(scope.pathPrefix);
}

/**
 * Conservatively normalizes a discovered href resolved against document.baseURI.
 * Strips #fragments, normalizes scheme/host casing and default ports, preserves trailing slashes.
 */
export function normalizeDiscoveredUrl(rawHref: string, baseUri: string): NormalizedLinkResult {
  const trimmed = rawHref.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty', rawHref };
  }
  if (trimmed.startsWith('#')) {
    return { ok: false, reason: 'fragment_only', rawHref: trimmed };
  }

  // Reject explicit non-http(s) schemes before parsing.
  const explicitScheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (explicitScheme) {
    const lower = `${explicitScheme[1]!.toLowerCase()}:`;
    if (lower !== 'http:' && lower !== 'https:') {
      return { ok: false, reason: 'unsupported_scheme', rawHref: trimmed };
    }
  }

  let resolved: URL;
  try {
    resolved = new URL(trimmed, baseUri);
  } catch {
    return { ok: false, reason: 'invalid_url', rawHref: trimmed };
  }

  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return { ok: false, reason: 'unsupported_scheme', rawHref: trimmed };
  }
  if (resolved.username || resolved.password) {
    return { ok: false, reason: 'credentials', rawHref: redactSensitiveUrl(trimmed) };
  }

  // Strip fragment (SPA hash routes are documented as an explicit Phase 2B limitation).
  resolved.hash = '';
  resolved.protocol = resolved.protocol.toLowerCase();
  resolved.hostname = resolved.hostname.toLowerCase();

  // Remove default ports so :80/:443 normalize identically.
  if (
    (resolved.protocol === 'http:' && resolved.port === '80') ||
    (resolved.protocol === 'https:' && resolved.port === '443')
  ) {
    resolved.port = '';
  }

  const normalizedUrl = resolved.toString();
  return {
    ok: true,
    url: resolved,
    normalizedUrl,
    redactedUrl: redactSensitiveUrl(normalizedUrl),
    hasQuery: resolved.search.length > 0,
  };
}
