import { DEFAULT_ROBOTS_MAX_BYTES, type RobotsStatus } from '@sitelens/shared';
import type { CrawlBudget } from '../security/crawl-budget.js';
import type { GuardProxyHandle } from '../security/guard-proxy.js';
import { guardedFetch } from '../security/guarded-fetch.js';
import type { DnsLookupFn } from '../security/ip-check.js';

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface ParsedRobotsPolicy {
  rules: RobotsRule[];
  crawlDelayMs: number | null;
  isAllowed: (pathname: string) => boolean;
}

const MAX_ROBOTS_CRAWL_DELAY_MS = 5_000;

function matchesRobotsPattern(pathname: string, pattern: string): boolean {
  if (!pattern) {
    return false;
  }
  const anchoredEnd = pattern.endsWith('$');
  const trimmed = anchoredEnd ? pattern.slice(0, -1) : pattern;
  // Convert robots wildcard '*' into safe regex without risking catastrophic backtracking.
  const escapedParts = trimmed.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  const regexStr = `^${escapedParts.join('.*')}${anchoredEnd ? '$' : ''}`;
  try {
    return new RegExp(regexStr).test(pathname);
  } catch {
    return pathname.startsWith(pattern);
  }
}

/**
 * Minimal zero-dependency robots.txt parser supporting User-agent: * and SiteLensQA,
 * longest-match Allow/Disallow, '*' and '$' wildcards, and clamped Crawl-delay.
 * Note: robots.txt is politeness only — never a substitute for user authorization.
 */
export function parseRobotsTxt(content: string): ParsedRobotsPolicy {
  const groups = new Map<string, { rules: RobotsRule[]; crawlDelayMs: number | null }>();
  let activeAgents: string[] = [];
  let seenRuleInGroup = false;

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf('#');
    const line = (commentIdx === -1 ? rawLine : rawLine.slice(0, commentIdx)).trim();
    if (!line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      const agent = value.toLowerCase();
      if (seenRuleInGroup) {
        activeAgents = [agent];
        seenRuleInGroup = false;
      } else {
        activeAgents.push(agent);
      }
      if (!groups.has(agent)) {
        groups.set(agent, { rules: [], crawlDelayMs: null });
      }
      continue;
    }

    if (activeAgents.length === 0) continue;
    seenRuleInGroup = true;

    if (directive === 'disallow' || directive === 'allow') {
      if (!value) continue;
      for (const agent of activeAgents) {
        groups.get(agent)?.rules.push({ allow: directive === 'allow', pattern: value });
      }
    } else if (directive === 'crawl-delay') {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        const clamped = Math.min(Math.round(seconds * 1000), MAX_ROBOTS_CRAWL_DELAY_MS);
        for (const agent of activeAgents) {
          const group = groups.get(agent);
          if (group) group.crawlDelayMs = clamped;
        }
      }
    }
  }

  const chosen = groups.get('sitelensqa') ?? groups.get('*') ?? { rules: [], crawlDelayMs: null };

  const isAllowed = (pathname: string): boolean => {
    let bestMatch: RobotsRule | null = null;
    for (const rule of chosen.rules) {
      if (!matchesRobotsPattern(pathname, rule.pattern)) continue;
      if (
        !bestMatch ||
        rule.pattern.length > bestMatch.pattern.length ||
        (rule.pattern.length === bestMatch.pattern.length && rule.allow)
      ) {
        bestMatch = rule;
      }
    }
    return bestMatch ? bestMatch.allow : true;
  };

  return {
    rules: chosen.rules,
    crawlDelayMs: chosen.crawlDelayMs,
    isAllowed,
  };
}

export interface FetchRobotsResult {
  status: RobotsStatus;
  policy: ParsedRobotsPolicy;
  message: string | null;
}

const ALLOW_ALL_POLICY: ParsedRobotsPolicy = {
  rules: [],
  crawlDelayMs: null,
  isAllowed: () => true,
};

export async function fetchRobotsPolicy(options: {
  origin: string;
  proxy: GuardProxyHandle;
  budget: CrawlBudget;
  allowedPorts: readonly number[];
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  abortSignal?: AbortSignal;
}): Promise<FetchRobotsResult> {
  const robotsUrl = `${options.origin}/robots.txt`;
  const result = await guardedFetch({
    url: robotsUrl,
    method: 'GET',
    proxy: options.proxy,
    budget: options.budget,
    allowedPorts: options.allowedPorts,
    maxRedirects: 3,
    maxBodyBytes: DEFAULT_ROBOTS_MAX_BYTES,
    timeoutMs: 6_000,
    abortSignal: options.abortSignal,
    lookupFn: options.lookupFn,
    allowPrivateNetworkForTest: options.allowPrivateNetworkForTest,
    isInScope: (candidate) => candidate.origin.toLowerCase() === options.origin.toLowerCase(),
  });

  if (!result.ok) {
    return {
      status: 'unavailable',
      policy: ALLOW_ALL_POLICY,
      message: `Could not retrieve robots.txt (${result.code}: ${result.message}). Proceeding conservatively.`,
    };
  }

  if (result.statusCode === 404 || result.statusCode === 410) {
    return {
      status: 'allowed',
      policy: ALLOW_ALL_POLICY,
      message: null,
    };
  }

  if (result.statusCode === 429) {
    return {
      status: 'rate_limited',
      policy: ALLOW_ALL_POLICY,
      message: 'Origin returned HTTP 429 for robots.txt; crawl stopped to respect rate limiting.',
    };
  }

  if (result.statusCode === 401 || result.statusCode === 403) {
    return {
      status: 'restricted',
      policy: ALLOW_ALL_POLICY,
      message: `Origin returned HTTP ${result.statusCode} for robots.txt; crawl proceeded conservatively with explicit authorization.`,
    };
  }

  if (result.statusCode < 200 || result.statusCode >= 300) {
    return {
      status: 'unavailable',
      policy: ALLOW_ALL_POLICY,
      message: `Origin returned HTTP ${result.statusCode} for robots.txt.`,
    };
  }

  const text = result.body.toString('utf8');
  const policy = parseRobotsTxt(text);
  return {
    status: policy.rules.length > 0 || policy.crawlDelayMs !== null ? 'applied' : 'allowed',
    policy,
    message:
      policy.rules.length > 0
        ? `Applied ${policy.rules.length} robots.txt rule(s)${policy.crawlDelayMs ? ` and Crawl-delay ${policy.crawlDelayMs}ms` : ''}.`
        : null,
  };
}
