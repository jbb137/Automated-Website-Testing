import type { DiagnosticDetails, Finding } from '@sitelens/shared';
import { isStorageOrPermissionMessage } from './rules.js';

/**
 * Rule-based deterministic diagnostic templates (zero AI-generated prose).
 * Provides actionable, honest guidance without speculative revenue/business claims.
 */
export function buildDiagnosticDetails(finding: Finding): DiagnosticDetails {
  const resourceType = String(finding.evidence.resourceType ?? '').toLowerCase();
  const httpStatus =
    typeof finding.evidence.httpStatus === 'number' ? finding.evidence.httpStatus : null;
  const where = finding.sourceResource ?? finding.affectedUrl;
  const combined = `${finding.title} ${finding.description}`;

  if (finding.category === 'soft_404_suspected') {
    return {
      observed:
        'Page returned HTTP 200 OK while title, heading, and/or missing-page body wording resemble a missing-page notice.',
      where,
      whyItMayMatter:
        'Automated link checkers and search crawlers interpret HTTP 200 as a valid page, so genuinely missing content returned with status 200 may be harder to detect.',
      investigation:
        'Open the URL in a normal browser to confirm whether the intended content is missing. If so, configure the server to return HTTP 404 or 410 instead of 200.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        'Heuristic check only — requires manual verification before treating as a defect.',
    };
  }

  if (finding.category === 'proxy_error') {
    return {
      observed: finding.description,
      where,
      whyItMayMatter:
        'This failure occurred in the local scan proxy or transport connection before receiving a complete HTTP response, so the page could not be inspected.',
      investigation:
        'Re-run the scan to check whether the connection issue was transient. If it persists, verify local network stability and whether the target closed connections unexpectedly.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        'Scanner-side or ambiguous transport limitation — not confirmed as a website defect.',
    };
  }

  if (finding.category === 'resource_limit') {
    const configuredMax = finding.evidence.configuredMax ?? 'configured limit';
    const countedUsage = finding.evidence.countedUsage ?? 'unknown';
    const blockedAttempts = finding.evidence.blockedAttempts ?? 1;
    return {
      observed: `Scan-wide budget limit reached (${String(countedUsage)} / ${String(configuredMax)}; ${String(blockedAttempts)} blocked attempt(s)).`,
      where,
      whyItMayMatter:
        'Additional requests, pages, or evidence beyond the configured cap were stopped to keep local scans bounded, leaving inspection coverage partial.',
      investigation:
        'Exclude low-value sections via Optional Excluded Path Prefixes, disable broken-link checks, or select a larger crawl preset if additional coverage is needed.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        'Resource-budget exhaustion is a scan limitation, not a website defect. Related blocked attempts are aggregated into this single finding.',
    };
  }

  if (finding.category === 'http_error' && resourceType === 'script') {
    return {
      observed: `JavaScript resource returned HTTP ${httpStatus ?? 'error'}.`,
      where,
      whyItMayMatter:
        'Functionality depending on this script may fail to initialize or throw ReferenceError/TypeError exceptions.',
      investigation:
        'Verify the deployed file path, build output, CDN cache, and HTML <script> references pointing to this URL.',
      manualVerificationNeeded: false,
      scannerLimitationsNote: null,
    };
  }

  if (finding.category === 'http_error' && resourceType === 'stylesheet') {
    return {
      observed: `Stylesheet resource returned HTTP ${httpStatus ?? 'error'}.`,
      where,
      whyItMayMatter: 'Missing CSS can cause incomplete layout or visual formatting defects.',
      investigation:
        'Verify the stylesheet path in the build output and confirm the asset is deployed and readable.',
      manualVerificationNeeded: false,
      scannerLimitationsNote: null,
    };
  }

  if (finding.category === 'http_error' && resourceType === 'image') {
    return {
      observed: `Image resource returned HTTP ${httpStatus ?? 'error'}.`,
      where,
      whyItMayMatter: 'Broken image placeholders degrade page polish and visual clarity.',
      investigation: 'Verify the image filename, CDN path, and HTML/CSS references for this asset.',
      manualVerificationNeeded: false,
      scannerLimitationsNote: null,
    };
  }

  if (finding.category === 'broken_link') {
    return {
      observed: `Internal hyperlink returned confirmed HTTP ${httpStatus ?? '404/410'} after verification.`,
      where,
      whyItMayMatter:
        'Visitors following this link may land on an unavailable page unless redirected or updated.',
      investigation:
        'Verify the source link destination, check whether the intended page still exists or moved, inspect applicable redirects, and update or remove the link on the listed source pages.',
      manualVerificationNeeded: false,
      scannerLimitationsNote: null,
    };
  }

  if (isStorageOrPermissionMessage(combined)) {
    return {
      observed: finding.description,
      where,
      whyItMayMatter:
        'Embedded or scripted content was denied browser storage/permission access. This often occurs naturally in isolated, automated, or privacy-restricted contexts without breaking core page rendering.',
      investigation:
        'Compare the page in a normal desktop browser session with standard cookies enabled to check whether the embedded feature works as intended.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        'SiteLens QA runs isolated headless browser sessions without user activation or persistent cookies and does not relax browser privacy permissions.',
    };
  }

  if (finding.category === 'uncaught_exception') {
    const isCorrelated = finding.confidence === 'supported_by_correlation';
    const isSuspected = finding.confidence === 'suspected_relationship';
    return {
      observed: `Uncaught JavaScript exception: ${finding.description}`,
      where,
      whyItMayMatter: isSuspected
        ? 'The exception occurred after a scanner-blocked request or script and may be scanner-induced.'
        : isCorrelated
          ? 'The exception appears linked to a preceding missing or failed JavaScript dependency.'
          : 'Uncaught exceptions can interrupt client-side scripts and interactive controls.',
      investigation: isSuspected
        ? 'Re-check the affected page manually in an ordinary browser session to see if the error occurs when requests are not restricted.'
        : isCorrelated
          ? 'Resolve the linked missing/failed script resource first, then re-run the scan to confirm whether this exception clears.'
          : 'Inspect the stack trace, script load order, and global dependency definitions around the failing line.',
      manualVerificationNeeded: isSuspected || finding.classification === 'potential_issue',
      scannerLimitationsNote: isSuspected
        ? 'Observational scans block POST/PUT/PATCH/DELETE, WebSockets, and service workers.'
        : null,
    };
  }

  if (finding.category === 'navigation') {
    const errorKind = String(finding.evidence.errorKind ?? '');
    if (httpStatus === 404 || httpStatus === 410) {
      return {
        observed: `Main document returned HTTP ${httpStatus}.`,
        where,
        whyItMayMatter:
          'This URL does not currently serve an active page (missing or permanently removed).',
        investigation:
          'Verify the source link destination, check whether the intended page still exists, inspect applicable routing and redirects, and update or remove references pointing here.',
        manualVerificationNeeded: false,
        scannerLimitationsNote: null,
      };
    }
    if (httpStatus !== null && httpStatus >= 500) {
      return {
        observed: `Main document returned server error HTTP ${httpStatus}.`,
        where,
        whyItMayMatter:
          'The server encountered an error while generating this page, preventing normal inspection.',
        investigation:
          'Check server/application logs and recent deployments for this route, then re-scan to confirm whether the failure persists.',
        manualVerificationNeeded: true,
        scannerLimitationsNote: null,
      };
    }
    if (errorKind === 'dns_failure') {
      return {
        observed: finding.description,
        where,
        whyItMayMatter: 'The hostname could not be resolved, preventing navigation.',
        investigation:
          'Verify domain spelling and confirm DNS A/AAAA/CNAME records resolve correctly.',
        manualVerificationNeeded: true,
        scannerLimitationsNote: null,
      };
    }
    if (errorKind === 'tls_error') {
      return {
        observed: finding.description,
        where,
        whyItMayMatter:
          'TLS certificate verification failed, so the scanner refused to load the page.',
        investigation:
          'Inspect certificate expiration, hostname coverage, and intermediate chain configuration.',
        manualVerificationNeeded: true,
        scannerLimitationsNote:
          'SiteLens QA enforces strict TLS validation and never bypasses certificate errors.',
      };
    }
    if (errorKind === 'redirect_loop') {
      return {
        observed: finding.description,
        where,
        whyItMayMatter: 'Circular redirects prevent browsers from reaching a final page.',
        investigation:
          'Inspect HTTP Location headers and server rewrite/redirect rules for this URL path.',
        manualVerificationNeeded: false,
        scannerLimitationsNote: null,
      };
    }
    if (errorKind === 'timeout') {
      return {
        observed: finding.description,
        where,
        whyItMayMatter: 'The page did not finish loading within the configured navigation timeout.',
        investigation:
          'Check server response latency and whether large or stalled subresources delay the load event.',
        manualVerificationNeeded: true,
        scannerLimitationsNote: null,
      };
    }
    return {
      observed: finding.description,
      where,
      whyItMayMatter:
        'The target document did not load cleanly, preventing inspection of its intended content.',
      investigation:
        'Re-run the scan and open the URL in a normal browser to determine whether the connection failure is reproducible.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        finding.classification === 'scan_limitation'
          ? 'Cause of this transport failure is ambiguous and not confirmed as a website defect.'
          : null,
    };
  }

  if (
    finding.category === 'policy_blocked' ||
    finding.category === 'access_restricted' ||
    finding.category === 'rate_limited'
  ) {
    return {
      observed: finding.description,
      where,
      whyItMayMatter:
        'This condition limited scan coverage rather than confirming a website defect.',
      investigation:
        'If this is an authorized site you control, verify whether access controls, anti-bot challenges, or observational method blocks intentionally prevented loading.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        'SiteLens QA enforces observational read-only limits and never bypasses authentication, CAPTCHAs, or rate limits.',
    };
  }

  return {
    observed: finding.description,
    where,
    whyItMayMatter:
      finding.classification === 'detected_issue'
        ? 'Directly observed browser or HTTP error that may affect page behavior.'
        : 'Observed event with uncertain impact or causation.',
    investigation:
      'Review the sanitized technical evidence and reproduce in a normal browser session to confirm scope and impact.',
    manualVerificationNeeded: finding.classification !== 'detected_issue',
    scannerLimitationsNote: finding.isThirdPartySource
      ? 'Originated on a third-party resource outside the inspected website origin.'
      : null,
  };
}
