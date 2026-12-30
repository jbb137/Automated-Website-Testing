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
        'Page returned HTTP 200 OK while title/heading and short body text resemble a missing-page notice.',
      where,
      whyItMayMatter:
        'Search engines and automated link checkers treat HTTP 200 responses as valid pages, which can hide dead destinations.',
      investigation:
        'Open the URL in a browser to confirm whether the content is genuinely missing. If so, return HTTP 404 or 410 instead of 200.',
      manualVerificationNeeded: true,
      scannerLimitationsNote:
        'Heuristic detection only — never confirmed automatically as a broken page.',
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
      whyItMayMatter: 'Visitors following this link land on an unavailable page.',
      investigation:
        'Update or remove the link on all listed source pages, or add an appropriate redirect if the destination moved.',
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
    return {
      observed: finding.description,
      where,
      whyItMayMatter:
        'The target document did not load cleanly, preventing inspection of its intended content.',
      investigation:
        'Check server response status, DNS records, TLS certificate validity, redirect configuration, and firewall rules for this URL.',
      manualVerificationNeeded: finding.classification !== 'detected_issue',
      scannerLimitationsNote: null,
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
