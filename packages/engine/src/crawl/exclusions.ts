import { redactSensitiveUrl, type LinkSkipReason } from '@sitelens/shared';
import {
  isWithinCrawlScope,
  type CrawlScope,
  type NormalizedLinkSuccess,
} from './url-normalizer.js';

const NON_HTML_EXTENSION_PATTERN =
  /\.(?:pdf|zip|tar|gz|tgz|bz2|7z|rar|png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff|mp4|webm|mov|avi|mkv|mp3|wav|ogg|m4a|flac|woff2?|ttf|otf|eot|csv|tsv|xlsx?|docx?|pptx?|xml|rss|atom|json|dmg|exe|msi|apk|ipa|iso|bin)$/i;

const EXCLUDED_PATH_SEGMENT_PATTERN =
  /^(?:logout|log-out|log_out|signout|sign-out|sign_out|signin|sign-in|sign_in|login|log-in|log_in|register|signup|sign-up|account|accounts|settings|profile|password|reset-password|forgot-password|checkout|cart|basket|purchase|buy|pay|payment|billing|order|orders|subscribe|unsubscribe|delete|remove|cancel|destroy|deactivate|admin|wp-admin|oauth|auth)$/i;

const EXCLUDED_ACTION_SEGMENT_PATTERN =
  /(?:delete[-_]|remove[-_]|logout|signout|unsubscribe|checkout|purchase)/i;

const SENSITIVE_QUERY_OR_PATH_PATTERN =
  /(?:token|access_token|id_token|refresh_token|api_?key|secret|password|passwd|pwd|session|session_?id|sid|jwt|signature|x-amz-signature)/i;

export type LinkExclusionDecision =
  { action: 'allow' } | { action: 'skip'; skipReason: LinkSkipReason; message: string };

export interface EvaluateLinkOptions {
  link: NormalizedLinkSuccess;
  scope: CrawlScope;
  hasDownloadAttribute: boolean;
  isRobotsDisallowed?: boolean;
  excludedPaths?: readonly string[];
  allowQueryStringsForStart?: boolean;
}

/**
 * Checks whether a pathname matches any user-configured exclusion prefix.
 * Narrow-only: user exclusions can never override SSRF, auth, or safety rules.
 */
export function isUserExcludedPath(
  pathname: string,
  excludedPaths: readonly string[] | undefined,
): string | null {
  if (!excludedPaths || excludedPaths.length === 0) {
    return null;
  }
  const normalizedPath = pathname || '/';
  for (const rawPrefix of excludedPaths) {
    const prefix = rawPrefix.trim();
    if (!prefix || !prefix.startsWith('/')) continue;
    const prefixNoTrailing =
      prefix.length > 1 && prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (
      normalizedPath === prefix ||
      normalizedPath === prefixNoTrailing ||
      normalizedPath.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`)
    ) {
      return prefix;
    }
  }
  return null;
}

/**
 * Conservatively evaluates whether a discovered internal/external link may be crawled or probed.
 * Note: GET links not matching these patterns may still trigger side effects on poorly designed sites.
 */
export function evaluateLinkEligibility(options: EvaluateLinkOptions): LinkExclusionDecision {
  const { link, scope, hasDownloadAttribute, isRobotsDisallowed } = options;

  if (!isWithinCrawlScope(link.url, scope)) {
    return {
      action: 'skip',
      skipReason: 'out_of_scope',
      message: `Outside authorized crawl scope (${scope.origin}${scope.pathPrefix}).`,
    };
  }

  // Flag potentially sensitive tokens/secrets even before query check so they're categorized clearly.
  const decodedQuery = (() => {
    try {
      return decodeURIComponent(link.url.search);
    } catch {
      return link.url.search;
    }
  })();
  if (
    link.redactedUrl !== link.normalizedUrl ||
    SENSITIVE_QUERY_OR_PATH_PATTERN.test(decodedQuery) ||
    /\/(?:token|tokens|reset-password|magic-link|invite)\/[A-Za-z0-9_-]{12,}/i.test(
      link.url.pathname,
    )
  ) {
    return {
      action: 'skip',
      skipReason: 'sensitive_url',
      message:
        'Skipped URL that appears to contain authentication tokens, credentials, or sensitive parameters.',
    };
  }

  if (hasDownloadAttribute) {
    return {
      action: 'skip',
      skipReason: 'download_attribute',
      message: 'Skipped link marked with the HTML download attribute.',
    };
  }

  if (NON_HTML_EXTENSION_PATTERN.test(link.url.pathname)) {
    return {
      action: 'skip',
      skipReason: 'non_html_extension',
      message: 'Skipped downloadable or non-HTML asset URL.',
    };
  }

  const segments = link.url.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of segments) {
    if (EXCLUDED_PATH_SEGMENT_PATTERN.test(seg) || EXCLUDED_ACTION_SEGMENT_PATTERN.test(seg)) {
      return {
        action: 'skip',
        skipReason: 'excluded_auth_or_action',
        message: `Skipped authentication, account, or potentially state-changing path segment ("${seg}").`,
      };
    }
  }

  if (link.hasQuery && !options.allowQueryStringsForStart) {
    return {
      action: 'skip',
      skipReason: 'query_string_skipped',
      message:
        'Skipped query-string link by default to prevent infinite filter/pagination combinations and accidental GET side effects.',
    };
  }

  if (isRobotsDisallowed) {
    return {
      action: 'skip',
      skipReason: 'robots_disallowed',
      message: 'Disallowed by the origin robots.txt policy.',
    };
  }

  const matchedExclusion = isUserExcludedPath(link.url.pathname, options.excludedPaths);
  if (matchedExclusion) {
    return {
      action: 'skip',
      skipReason: 'user_excluded',
      message: `Skipped path matching user-configured exclusion prefix ("${matchedExclusion}").`,
    };
  }

  return { action: 'allow' };
}

export function safeLinkLabel(rawText: string): string {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  return redactSensitiveUrl(cleaned).slice(0, 160);
}
