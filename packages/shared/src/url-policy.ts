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
  /^(?:token|access_token|id_token|refresh_token|oauth_token|api_?key|key|secret|client_secret|password|passwd|pwd|auth|authorization|code|code_verifier|verifier|state|nonce|csrf|xsrf|session|session_?id|sid|sig|signature|jwt|cookie|credential|bearer|email|user|username|uid|account|acct|login_hint|x-amz-signature|x-amz-security-token|x-amz-credential)$/i;

const NESTED_URL_PARAM_PATTERN = /^(?:redirect_uri|return_to|next|continue|goto|target|url)$/i;

const TOKEN_PATH_PREFIXES = new Set([
  'token',
  'tokens',
  'reset',
  'reset-password',
  'verify',
  'magic',
  'magic-link',
  'invite',
  'invites',
  'session',
  'sessions',
  'oauth',
  's',
]);

const PERSONAL_ID_PATH_PREFIXES = new Set([
  'user',
  'users',
  'account',
  'accounts',
  'profile',
  'profiles',
  'inbox',
  'member',
  'members',
]);

const JWT_SEGMENT_PATTERN = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}$/;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,}$/;
const UUID_SEGMENT_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX_PATTERN = /^[0-9a-f]{24,}$/i;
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

function redactKeyValuePairs(queryOrFragment: string): string {
  return queryOrFragment
    .split('&')
    .map((pair) => {
      const eqIndex = pair.indexOf('=');
      if (eqIndex === -1) {
        return pair;
      }
      const rawKey = pair.slice(0, eqIndex);
      const rawValue = pair.slice(eqIndex + 1);
      let decodedKey: string;
      try {
        decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      } catch {
        decodedKey = rawKey;
      }
      if (SENSITIVE_PARAM_PATTERN.test(decodedKey)) {
        return `${rawKey}=[REDACTED]`;
      }
      if (NESTED_URL_PARAM_PATTERN.test(decodedKey) && rawValue) {
        try {
          const decodedVal = decodeURIComponent(rawValue);
          if (decodedVal.startsWith('http://') || decodedVal.startsWith('https://')) {
            return `${rawKey}=${encodeURIComponent(redactSensitiveUrl(decodedVal))}`;
          }
        } catch {
          return pair;
        }
      }
      if (JWT_SEGMENT_PATTERN.test(rawValue)) {
        return `${rawKey}=[REDACTED_JWT]`;
      }
      return pair;
    })
    .join('&');
}

function redactPathSegments(pathPart: string): string {
  const segments = pathPart.split('/');
  let previousLower = '';
  const redacted = segments.map((segment) => {
    const decoded = (() => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })();

    let replacement = segment;
    if (decoded.includes('@') && /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(decoded)) {
      replacement = '[REDACTED_EMAIL]';
    } else if (JWT_SEGMENT_PATTERN.test(decoded)) {
      replacement = '[REDACTED_JWT]';
    } else if (TOKEN_PATH_PREFIXES.has(previousLower) && OPAQUE_TOKEN_PATTERN.test(decoded)) {
      replacement = '[REDACTED_TOKEN]';
    } else if (
      PERSONAL_ID_PATH_PREFIXES.has(previousLower) &&
      (UUID_SEGMENT_PATTERN.test(decoded) || LONG_HEX_PATTERN.test(decoded))
    ) {
      replacement = '[REDACTED_ID]';
    }

    previousLower = decoded.toLowerCase();
    return replacement;
  });
  return redacted.join('/');
}

/**
 * Redacts sensitive query parameters, nested redirect_uri params, OAuth fragments,
 * and token/email/identifier path segments using pure string operations.
 */
export function redactSensitiveUrl(rawUrl: string): string {
  if (!rawUrl) {
    return rawUrl;
  }

  const hashIndex = rawUrl.indexOf('#');
  const withoutHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
  const rawHash = hashIndex === -1 ? '' : rawUrl.slice(hashIndex + 1);

  const queryIndex = withoutHash.indexOf('?');
  const baseWithoutQuery = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1);

  let redactedBase = baseWithoutQuery;
  const schemeEnd = baseWithoutQuery.indexOf('://');
  if (schemeEnd !== -1) {
    const authorityEnd = baseWithoutQuery.indexOf('/', schemeEnd + 3);
    if (authorityEnd !== -1) {
      const origin = baseWithoutQuery.slice(0, authorityEnd);
      const pathPart = baseWithoutQuery.slice(authorityEnd);
      redactedBase = `${origin}${redactPathSegments(pathPart)}`;
    }
  } else if (baseWithoutQuery.startsWith('/')) {
    redactedBase = redactPathSegments(baseWithoutQuery);
  }

  const redactedQuery = rawQuery
    ? `?${redactKeyValuePairs(rawQuery)}`
    : queryIndex !== -1
      ? '?'
      : '';
  const redactedHash =
    hashIndex === -1
      ? ''
      : rawHash.includes('=')
        ? `#${redactKeyValuePairs(rawHash)}`
        : `#${rawHash}`;

  return `${redactedBase}${redactedQuery}${redactedHash}`;
}

function stripAnsiEscapes(value: string): string {
  // Remove terminal ANSI color sequences (e.g. ESC[2m ... ESC[22m) emitted by Playwright logs.
  let out = '';
  let i = 0;
  while (i < value.length) {
    if (value.charCodeAt(i) === 0x1b && value[i + 1] === '[') {
      let j = i + 2;
      while (j < value.length && value.charCodeAt(j) >= 0x30 && value.charCodeAt(j) <= 0x3f) {
        j += 1;
      }
      while (j < value.length && value.charCodeAt(j) >= 0x20 && value.charCodeAt(j) <= 0x2f) {
        j += 1;
      }
      i = j < value.length ? j + 1 : j;
      continue;
    }
    out += value[i]!;
    i += 1;
  }
  return out;
}

/**
 * Sanitizes free-text evidence (Playwright error strings, console logs, exception messages,
 * stack snippets) by stripping ANSI codes and redacting embedded URLs, bearer/basic credentials,
 * JWTs, emails, and cookie pairs.
 */
export function sanitizeEvidenceText(rawText: string): string {
  if (!rawText) {
    return rawText;
  }

  let sanitized = stripAnsiEscapes(rawText).replace(/https?:\/\/[^\s"'<>)\]]+/gi, (match) =>
    redactSensitiveUrl(match),
  );
  sanitized = sanitized.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]');
  sanitized = sanitized.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g,
    '[REDACTED_JWT]',
  );
  sanitized = sanitized.replace(
    /\b(authorization|cookie|set-cookie)\s*([:=])\s*[^\r\n;]+/gi,
    '$1$2 [REDACTED]',
  );
  sanitized = sanitized.replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
  return sanitized;
}

export function sanitizeEvidenceRecord(
  evidence: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (depth > 4) {
    return { truncated: true };
  }
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(evidence)) {
    if (SENSITIVE_PARAM_PATTERN.test(key) && key !== 'isConfirmedSiteDefect') {
      output[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      output[key] = sanitizeEvidenceText(value);
    } else if (Array.isArray(value)) {
      output[key] = value.map((item) => {
        if (typeof item === 'string') return sanitizeEvidenceText(item);
        if (item && typeof item === 'object') {
          return sanitizeEvidenceRecord(item as Record<string, unknown>, depth + 1);
        }
        return item;
      });
    } else if (value && typeof value === 'object') {
      output[key] = sanitizeEvidenceRecord(value as Record<string, unknown>, depth + 1);
    } else {
      output[key] = value;
    }
  }
  return output;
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
