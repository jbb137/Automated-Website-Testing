export const MAX_EXTERNAL_URL_LENGTH = 2048;

export const DEFAULT_EXTERNAL_ALLOWED_PORTS = [80, 443] as const;
export const DEFAULT_EXTERNAL_ALLOWED_METHODS = ['GET', 'HEAD', 'OPTIONS'] as const;

export const DEFAULT_EXTERNAL_SCAN_LIMITS = {
  navigationTimeoutMs: 15_000,
  observationWindowMs: 2_000,
  runTimeoutMs: 45_000,
  maxRedirects: 5,
  maxRequests: 150,
  maxTransferBytes: 25 * 1024 * 1024,
  allowedMethods: [...DEFAULT_EXTERNAL_ALLOWED_METHODS],
  allowedPorts: [...DEFAULT_EXTERNAL_ALLOWED_PORTS],
} as const;

const SENSITIVE_PARAM_PATTERN =
  /^(?:token|access_token|id_token|refresh_token|api_?key|key|secret|client_secret|password|passwd|pwd|auth|authorization|code|session|session_?id|sid|sig|signature|jwt|cookie|credential|bearer|x-amz-signature|x-amz-security-token|x-amz-credential)$/i;

const IPV4_LITERAL_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return /\s/.test(value);
}

export interface ExternalUrlSyntaxSuccess {
  ok: true;
  normalizedUrl: string;
  protocol: 'http:' | 'https:';
  hostname: string;
  port: number;
}

export interface ExternalUrlSyntaxFailure {
  ok: false;
  code: string;
  reason: string;
}

export type ExternalUrlSyntaxResult = ExternalUrlSyntaxSuccess | ExternalUrlSyntaxFailure;

/**
 * Redacts values of common sensitive query parameters (tokens, keys, passwords, signatures)
 * using pure string operations so @sitelens/shared stays free of Node/DOM globals.
 */
export function redactSensitiveUrl(rawUrl: string): string {
  const hashIndex = rawUrl.indexOf('#');
  const withoutHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
  const hashSuffix = hashIndex === -1 ? '' : rawUrl.slice(hashIndex);

  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex === -1) {
    return rawUrl;
  }

  const base = withoutHash.slice(0, queryIndex);
  const query = withoutHash.slice(queryIndex + 1);
  if (!query) {
    return rawUrl;
  }

  const redactedPairs = query.split('&').map((pair) => {
    const eqIndex = pair.indexOf('=');
    if (eqIndex === -1) {
      return pair;
    }
    const rawKey = pair.slice(0, eqIndex);
    let decodedKey: string;
    try {
      decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    } catch {
      decodedKey = rawKey;
    }
    if (SENSITIVE_PARAM_PATTERN.test(decodedKey)) {
      return `${rawKey}=[REDACTED]`;
    }
    return pair;
  });

  return `${base}?${redactedPairs.join('&')}${hashSuffix}`;
}

export function stripWwwPrefix(hostname: string): string {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  return normalized.startsWith('www.') ? normalized.slice(4) : normalized;
}

/**
 * Allows exact same hostname or apex <-> www. equivalence (e.g. example.com <-> www.example.com).
 * Rejects unrelated domains and arbitrary subdomains.
 */
export function isSameAuthorizedScope(initialHostname: string, candidateHostname: string): boolean {
  const initial = initialHostname.trim().toLowerCase().replace(/\.$/, '');
  const candidate = candidateHostname.trim().toLowerCase().replace(/\.$/, '');
  if (!initial || !candidate) {
    return false;
  }
  if (initial === candidate) {
    return true;
  }
  // Allow only apex <-> www.<apex>, never foo.example.com <-> bar.example.com.
  return candidate === `www.${initial}` || initial === `www.${candidate}`;
}

function isDisallowedHostnameLabel(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  );
}

function isQuickNonPublicIpv4Literal(hostname: string): boolean {
  const match = IPV4_LITERAL_PATTERN.exec(hostname);
  if (!match) {
    return false;
  }
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  const [a, b, c] = octets;
  if (a === undefined || b === undefined || c === undefined) {
    return true;
  }
  if (octets.some((n) => n < 0 || n > 255)) {
    return true;
  }
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/**
 * Pure syntax check shared between UI and API pre-validation.
 * Authoritative WHATWG parsing, DNS resolution, and full IPv4/IPv6 CIDR checks
 * are always enforced server-side inside @sitelens/engine/security.
 */
export function validateExternalUrlSyntax(
  rawInput: string,
  allowedPorts: readonly number[] = DEFAULT_EXTERNAL_ALLOWED_PORTS,
): ExternalUrlSyntaxResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'URL_EMPTY',
      reason: 'Enter an authorized http:// or https:// website URL.',
    };
  }
  if (trimmed.length > MAX_EXTERNAL_URL_LENGTH) {
    return {
      ok: false,
      code: 'URL_TOO_LONG',
      reason: `URL must be ${MAX_EXTERNAL_URL_LENGTH} characters or fewer.`,
    };
  }
  if (hasControlOrWhitespace(trimmed)) {
    return {
      ok: false,
      code: 'URL_INVALID_CHARS',
      reason: 'URL must not contain spaces or control characters.',
    };
  }
  if (trimmed.includes('\\')) {
    return {
      ok: false,
      code: 'URL_INVALID_CHARS',
      reason: 'URL must not contain backslashes.',
    };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(trimmed);
  if (!schemeMatch) {
    return {
      ok: false,
      code: 'URL_SCHEME_REQUIRED',
      reason: 'URL must start with https:// or http://.',
    };
  }

  const schemeLower = `${schemeMatch[1]!.toLowerCase()}:`;
  if (schemeLower !== 'http:' && schemeLower !== 'https:') {
    return {
      ok: false,
      code: 'URL_SCHEME_DISALLOWED',
      reason: 'Only http:// and https:// URLs are allowed for website scans.',
    };
  }

  const afterScheme = trimmed.slice(schemeMatch[0].length);
  const pathStart = afterScheme.search(/[/?#]/);
  const authority = pathStart === -1 ? afterScheme : afterScheme.slice(0, pathStart);
  const rest = pathStart === -1 ? '/' : afterScheme.slice(pathStart);

  if (!authority) {
    return {
      ok: false,
      code: 'URL_MISSING_HOST',
      reason: 'URL must include a valid domain name.',
    };
  }
  if (authority.includes('@')) {
    return {
      ok: false,
      code: 'URL_CREDENTIALS_DISALLOWED',
      reason: 'URLs containing embedded usernames or passwords are not permitted.',
    };
  }

  let hostname: string;
  let portStr = '';

  if (authority.startsWith('[')) {
    const closeBracket = authority.indexOf(']');
    if (closeBracket === -1) {
      return { ok: false, code: 'URL_INVALID_HOST', reason: 'Malformed IPv6 host literal.' };
    }
    hostname = authority.slice(0, closeBracket + 1).toLowerCase();
    const afterBracket = authority.slice(closeBracket + 1);
    if (afterBracket.startsWith(':')) {
      portStr = afterBracket.slice(1);
    } else if (afterBracket.length > 0) {
      return { ok: false, code: 'URL_INVALID_HOST', reason: 'Malformed IPv6 authority section.' };
    }
  } else {
    const colonIndex = authority.lastIndexOf(':');
    if (colonIndex !== -1) {
      hostname = authority.slice(0, colonIndex).toLowerCase();
      portStr = authority.slice(colonIndex + 1);
    } else {
      hostname = authority.toLowerCase();
    }
  }

  if (!hostname) {
    return { ok: false, code: 'URL_MISSING_HOST', reason: 'URL must include a hostname.' };
  }

  const defaultPort = schemeLower === 'https:' ? 443 : 80;
  let port = defaultPort;
  if (portStr.length > 0) {
    if (!/^\d{1,5}$/.test(portStr)) {
      return { ok: false, code: 'URL_INVALID_PORT', reason: 'URL contains an invalid port.' };
    }
    port = Number(portStr);
    if (port < 1 || port > 65535) {
      return { ok: false, code: 'URL_INVALID_PORT', reason: 'URL port is out of range.' };
    }
  }

  if (isDisallowedHostnameLabel(hostname)) {
    return {
      ok: false,
      code: 'URL_LOCAL_HOST_DISALLOWED',
      reason:
        'Localhost and local network hostnames are blocked in Website Scan Mode. Use Demonstration Mode for local fixtures.',
    };
  }

  if (hostname.startsWith('[') || isQuickNonPublicIpv4Literal(hostname)) {
    if (hostname === '[::1]' || hostname === '[::]' || hostname.includes('::ffff:')) {
      return {
        ok: false,
        code: 'URL_PRIVATE_IP_DISALLOWED',
        reason: 'Loopback and IPv4-mapped IPv6 addresses are blocked for external scans.',
      };
    }
    if (isQuickNonPublicIpv4Literal(hostname)) {
      return {
        ok: false,
        code: 'URL_PRIVATE_IP_DISALLOWED',
        reason: 'Private, loopback, link-local, and reserved IP addresses are blocked.',
      };
    }
  }

  if (!allowedPorts.includes(port)) {
    return {
      ok: false,
      code: 'URL_PORT_DISALLOWED',
      reason: `Only standard HTTP (80) and HTTPS (443) ports are allowed for external scans.`,
    };
  }

  const normalizedPort = port === defaultPort ? '' : `:${port}`;
  const normalizedPath = rest.startsWith('/') ? rest : `/${rest}`;
  return {
    ok: true,
    normalizedUrl: `${schemeLower}//${hostname}${normalizedPort}${normalizedPath}`,
    protocol: schemeLower,
    hostname,
    port,
  };
}
