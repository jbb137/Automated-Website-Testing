import { lookup as dnsLookup } from 'node:dns/promises';
import { isIPv4, isIPv6 } from 'node:net';
import {
  DEFAULT_EXTERNAL_ALLOWED_PORTS,
  redactSensitiveUrl,
  validateExternalUrlSyntax,
} from '@sitelens/shared';

export interface DnsAddressRecord {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddressRecord[]>;

export interface IpClassification {
  isPublic: boolean;
  family: 4 | 6;
  normalized: string;
  reason?: string;
}

export interface HostValidationSuccess {
  ok: true;
  hostname: string;
  address: string;
  family: 4 | 6;
  allAddresses: DnsAddressRecord[];
}

export interface HostValidationFailure {
  ok: false;
  code: string;
  reason: string;
}

export type HostValidationResult = HostValidationSuccess | HostValidationFailure;

export interface UrlValidationOptions {
  allowedPorts?: readonly number[];
  lookupFn?: DnsLookupFn;
  /** Strictly internal test hook; never exposed via API. */
  allowPrivateNetworkForTest?: boolean;
}

export interface ValidatedExternalUrl {
  ok: true;
  url: URL;
  normalizedUrl: string;
  hostname: string;
  port: number;
  resolvedAddress: string;
  resolvedFamily: 4 | 6;
}

export interface RejectedExternalUrl {
  ok: false;
  code: string;
  reason: string;
}

export type ValidatedExternalUrlResult = ValidatedExternalUrl | RejectedExternalUrl;

export async function defaultDnsLookup(hostname: string): Promise<DnsAddressRecord[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
}

function classifyIpv4Octets(a: number, b: number, c: number, _d: number): string | null {
  if (a === 0) return 'unspecified network (0.0.0.0/8)';
  if (a === 10) return 'private network (10.0.0.0/8)';
  if (a === 100 && b >= 64 && b <= 127) return 'carrier-grade NAT (100.64.0.0/10)';
  if (a === 127) return 'loopback (127.0.0.0/8)';
  if (a === 169 && b === 254) return 'link-local / metadata (169.254.0.0/16)';
  if (a === 172 && b >= 16 && b <= 31) return 'private network (172.16.0.0/12)';
  if (a === 192 && b === 0 && c === 0) return 'IETF protocol assignments (192.0.0.0/24)';
  if (a === 192 && b === 0 && c === 2) return 'TEST-NET-1 (192.0.2.0/24)';
  if (a === 192 && b === 168) return 'private network (192.168.0.0/16)';
  if (a === 198 && (b === 18 || b === 19)) return 'benchmarking (198.18.0.0/15)';
  if (a === 198 && b === 51 && c === 100) return 'TEST-NET-2 (198.51.100.0/24)';
  if (a === 203 && b === 0 && c === 113) return 'TEST-NET-3 (203.0.113.0/24)';
  if (a >= 224 && a <= 239) return 'multicast (224.0.0.0/4)';
  if (a >= 240) return 'reserved / broadcast (240.0.0.0/4)';
  return null;
}

function expandIpv6ToHextets(raw: string): number[] | null {
  const withoutZone = raw.split('%')[0] ?? raw;
  const parts = withoutZone.toLowerCase().split('::');
  if (parts.length > 2) {
    return null;
  }

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.includes('.')) {
        if (i !== tokens.length - 1 || !isIPv4(token)) {
          return null;
        }
        const octets = token.split('.').map(Number);
        if (octets.length !== 4) return null;
        out.push(((octets[0]! << 8) | octets[1]!) & 0xffff);
        out.push(((octets[2]! << 8) | octets[3]!) & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  const left = parseSide(parts[0] ?? '');
  if (!left) return null;
  if (parts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(parts[1] ?? '');
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function classifyIpv6Hextets(h: number[]): string | null {
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;
  if (
    h0 === undefined ||
    h1 === undefined ||
    h2 === undefined ||
    h3 === undefined ||
    h4 === undefined ||
    h5 === undefined ||
    h6 === undefined ||
    h7 === undefined
  ) {
    return 'malformed IPv6';
  }

  // :: unspecified
  if (h.every((word) => word === 0)) {
    return 'unspecified (::)';
  }
  // ::1 loopback
  if (
    h0 === 0 &&
    h1 === 0 &&
    h2 === 0 &&
    h3 === 0 &&
    h4 === 0 &&
    h5 === 0 &&
    h6 === 0 &&
    h7 === 1
  ) {
    return 'loopback (::1)';
  }
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    const a = (h6 >> 8) & 0xff;
    const b = h6 & 0xff;
    const c = (h7 >> 8) & 0xff;
    const d = h7 & 0xff;
    const v4Reason = classifyIpv4Octets(a, b, c, d);
    return v4Reason ? `IPv4-mapped ${v4Reason}` : 'IPv4-mapped IPv6 address';
  }
  // 64:ff9b::/96 NAT64 well-known prefix
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return 'NAT64 embedded IPv4 prefix (64:ff9b::/96)';
  }
  // 2002::/16 6to4 prefix (can embed private IPv4)
  if (h0 === 0x2002) {
    const a = (h1 >> 8) & 0xff;
    const b = h1 & 0xff;
    const c = (h2 >> 8) & 0xff;
    const d = h2 & 0xff;
    const v4Reason = classifyIpv4Octets(a, b, c, d);
    return v4Reason ? `6to4 ${v4Reason}` : '6to4 transition prefix (2002::/16)';
  }
  // 2001:0000::/32 Teredo
  if (h0 === 0x2001 && h1 === 0x0000) {
    return 'Teredo transition prefix (2001::/32)';
  }
  // 2001:db8::/32 documentation
  if (h0 === 0x2001 && h1 === 0x0db8) {
    return 'documentation prefix (2001:db8::/32)';
  }
  // fc00::/7 unique local
  if ((h0 & 0xfe00) === 0xfc00) {
    return 'unique local private address (fc00::/7)';
  }
  // fe80::/10 link-local
  if ((h0 & 0xffc0) === 0xfe80) {
    return 'link-local address (fe80::/10)';
  }
  // ff00::/8 multicast
  if ((h0 & 0xff00) === 0xff00) {
    return 'multicast address (ff00::/8)';
  }
  return null;
}

export function classifyIpAddress(rawIp: string): IpClassification {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  if (isIPv4(cleaned)) {
    const [a, b, c, d] = cleaned.split('.').map(Number);
    const reason = classifyIpv4Octets(a!, b!, c!, d!);
    return reason
      ? { isPublic: false, family: 4, normalized: cleaned, reason }
      : { isPublic: true, family: 4, normalized: cleaned };
  }

  if (isIPv6(cleaned.split('%')[0] ?? cleaned)) {
    const hextets = expandIpv6ToHextets(cleaned);
    if (!hextets) {
      return { isPublic: false, family: 6, normalized: cleaned, reason: 'malformed IPv6 address' };
    }
    const reason = classifyIpv6Hextets(hextets);
    return reason
      ? { isPublic: false, family: 6, normalized: cleaned.toLowerCase(), reason }
      : { isPublic: true, family: 6, normalized: cleaned.toLowerCase() };
  }

  return { isPublic: false, family: 4, normalized: cleaned, reason: 'not a valid IP address' };
}

export function isDisallowedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  return (
    !normalized ||
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  );
}

export async function resolveAndValidateHost(
  rawHostname: string,
  options: Pick<UrlValidationOptions, 'lookupFn' | 'allowPrivateNetworkForTest'> = {},
): Promise<HostValidationResult> {
  const hostname = rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!hostname) {
    return { ok: false, code: 'HOST_EMPTY', reason: 'Hostname is empty.' };
  }

  if (!options.allowPrivateNetworkForTest && isDisallowedHostname(hostname)) {
    return {
      ok: false,
      code: 'URL_LOCAL_HOST_DISALLOWED',
      reason: `Hostname "${hostname}" is not permitted for external scans.`,
    };
  }

  if (isIPv4(hostname) || isIPv6(hostname.split('%')[0] ?? hostname)) {
    const classified = classifyIpAddress(hostname);
    if (!options.allowPrivateNetworkForTest && !classified.isPublic) {
      return {
        ok: false,
        code: 'URL_PRIVATE_IP_DISALLOWED',
        reason: `IP address ${classified.normalized} is blocked (${classified.reason}).`,
      };
    }
    return {
      ok: true,
      hostname,
      address: classified.normalized,
      family: classified.family,
      allAddresses: [{ address: classified.normalized, family: classified.family }],
    };
  }

  const lookupFn = options.lookupFn ?? defaultDnsLookup;
  let records: DnsAddressRecord[];
  try {
    records = await lookupFn(hostname);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      code: 'DNS_RESOLUTION_FAILED',
      reason: `Could not resolve hostname "${hostname}": ${message}`,
    };
  }

  if (records.length === 0) {
    return {
      ok: false,
      code: 'DNS_RESOLUTION_EMPTY',
      reason: `Hostname "${hostname}" returned no DNS address records.`,
    };
  }

  for (const record of records) {
    const classified = classifyIpAddress(record.address);
    if (!options.allowPrivateNetworkForTest && !classified.isPublic) {
      return {
        ok: false,
        code: 'URL_PRIVATE_IP_DISALLOWED',
        reason: `Hostname "${hostname}" resolved to disallowed IP ${classified.normalized} (${classified.reason}).`,
      };
    }
  }

  const first = records[0]!;
  const family: 4 | 6 = first.family === 6 ? 6 : 4;
  return {
    ok: true,
    hostname,
    address: first.address,
    family,
    allAddresses: records,
  };
}

export async function validateExternalUrlWithDns(
  rawUrl: string,
  options: UrlValidationOptions = {},
): Promise<ValidatedExternalUrlResult> {
  const allowedPorts = options.allowedPorts ?? DEFAULT_EXTERNAL_ALLOWED_PORTS;

  if (!options.allowPrivateNetworkForTest) {
    const syntax = validateExternalUrlSyntax(rawUrl, allowedPorts);
    if (!syntax.ok) {
      return { ok: false, code: syntax.code, reason: syntax.reason };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      ok: false,
      code: 'URL_INVALID',
      reason: 'URL could not be parsed as a valid web address.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'URL_SCHEME_DISALLOWED',
      reason: 'Only http:// and https:// URLs are allowed.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'URL_CREDENTIALS_DISALLOWED',
      reason: 'URLs containing embedded usernames or passwords are not permitted.',
    };
  }

  const defaultPort = parsed.protocol === 'https:' ? 443 : 80;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !allowedPorts.includes(port)) {
    return {
      ok: false,
      code: 'URL_PORT_DISALLOWED',
      reason: `Port ${port} is not allowed. Permitted ports: ${allowedPorts.join(', ')}.`,
    };
  }

  const hostResult = await resolveAndValidateHost(parsed.hostname, options);
  if (!hostResult.ok) {
    return hostResult;
  }

  const normalizedUrl = redactSensitiveUrl(parsed.toString());
  return {
    ok: true,
    url: parsed,
    normalizedUrl,
    hostname: hostResult.hostname,
    port,
    resolvedAddress: hostResult.address,
    resolvedFamily: hostResult.family,
  };
}
