import { randomUUID } from 'node:crypto';
import {
  countClassifications,
  isSameAuthorizedScope,
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  type ClassificationCounts,
  type Finding,
  type InspectionCoverage,
  type RelatedEvent,
  type RenderSignals,
  type ScanLimitation,
  type SiteOutcome,
} from '@sitelens/shared';

export interface PolicyBlockRecord {
  reasonCode: string;
  message: string;
  sourceUrl: string;
  affectedUrl: string;
  layer: 'proxy' | 'browser_guard';
  severity: 'info' | 'medium' | 'high';
  timestamp: string;
  timestampMs: number;
  isTopLevel: boolean;
  method?: string;
}

export interface CorrelateRunInput {
  findings: Finding[];
  policyEvents: PolicyBlockRecord[];
  renderSignals: RenderSignals | null;
  httpStatus: number | null;
  navigationSucceeded: boolean;
  hasScreenshot: boolean;
  topLevelPolicyBlocked: boolean;
  requestLimitReached: boolean;
  byteLimitReached: boolean;
  restrictedOrRateLimited: boolean;
  isStrictPublic: boolean;
  initialUrl?: string;
}

export interface CorrelateRunOutput {
  findings: Finding[];
  classificationCounts: ClassificationCounts;
  inspectionCoverage: InspectionCoverage;
  coverageSummary: string;
  additionalLimitations: ScanLimitation[];
  siteOutcome: SiteOutcome;
}

const FETCH_FAILURE_PATTERN = /failed to fetch|networkerror|load failed|err_blocked_by_client/i;
const STORAGE_PERMISSION_PATTERN =
  /access to storage is not allowed|storage access.*denied|securityerror.*(?:localstorage|sessionstorage|cookie|indexeddb)|permissions? policy violation|blocked a frame with origin .* from accessing|failed to read the '(?:localstorage|sessionstorage|cookie)' property/i;
const CHALLENGE_WIDGET_PATTERN = /recaptcha|hcaptcha|turnstile|challenge-platform|bot.?check/i;

function isThirdPartyOrigin(candidateUrl: string, initialUrl: string | undefined): boolean {
  if (!initialUrl) return false;
  try {
    const initial = new URL(initialUrl);
    const candidate = new URL(candidateUrl);
    return !isSameAuthorizedScope(initial.hostname, candidate.hostname);
  } catch {
    return false;
  }
}

function isNonCriticalTelemetryUrl(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase();
  return /\/(?:collect|telemetry|analytics|beacon|metrics|events|pixel|track|report|g\/collect|rum)(?:[/?#]|$)/.test(
    lower,
  );
}

function toRelatedEvent(finding: Finding): RelatedEvent {
  return {
    eventType: finding.category,
    summary: sanitizeEvidenceText(finding.title),
    affectedUrl: redactSensitiveUrl(finding.affectedUrl),
    timestamp: finding.timestamp,
    evidence: sanitizeEvidenceRecord({
      description: finding.description,
      ...finding.evidence,
    }),
  };
}

function isTopLevelBlockFinding(finding: Finding): boolean {
  if (finding.category !== 'policy_blocked') return false;
  const code = String(finding.evidence.reasonCode ?? '');
  return (
    code === 'REDIRECT_OUT_OF_SCOPE' ||
    code === 'REDIRECT_LOOP' ||
    code === 'REDIRECT_LIMIT_EXCEEDED' ||
    code === 'REDIRECT_INVALID' ||
    code === 'URL_PRIVATE_IP_DISALLOWED' ||
    code === 'URL_LOCAL_HOST_DISALLOWED' ||
    code === 'URL_PORT_DISALLOWED' ||
    code === 'URL_SCHEME_DISALLOWED' ||
    finding.evidence.isTopLevel === true
  );
}

function isBlockedPostOrFetchEvent(event: PolicyBlockRecord): boolean {
  return (
    event.reasonCode === 'METHOD_DISALLOWED' ||
    event.reasonCode === 'WEBSOCKET_BLOCKED' ||
    event.reasonCode === 'REQUEST_LIMIT_EXCEEDED' ||
    event.reasonCode === 'TRANSFER_LIMIT_EXCEEDED'
  );
}

function findMatchingTopLevelBlock(
  candidateUrl: string,
  topLevelEvents: readonly PolicyBlockRecord[],
  primaryFindings: readonly Finding[],
): Finding | null {
  const redactedCandidate = redactSensitiveUrl(candidateUrl);
  const matchingEvent = topLevelEvents.find(
    (ev) =>
      redactSensitiveUrl(ev.sourceUrl) === redactedCandidate ||
      redactSensitiveUrl(ev.affectedUrl) === redactedCandidate,
  );
  if (matchingEvent) {
    return (
      primaryFindings.find(
        (f) =>
          f.category === 'policy_blocked' &&
          String(f.evidence.reasonCode ?? '') === matchingEvent.reasonCode &&
          redactSensitiveUrl(f.affectedUrl) === redactSensitiveUrl(matchingEvent.affectedUrl),
      ) ?? null
    );
  }
  return null;
}

export function correlateAndClassifyRun(input: CorrelateRunInput): CorrelateRunOutput {
  const workingFindings: Finding[] = input.findings.map((finding) => ({
    ...finding,
    relatedEvents: [...(finding.relatedEvents ?? [])],
  }));

  const additionalLimitations: ScanLimitation[] = [];
  const topLevelEvents = input.policyEvents.filter((ev) => ev.isTopLevel);
  const earliestTopLevelBlockMs =
    topLevelEvents.length > 0 ? Math.min(...topLevelEvents.map((ev) => ev.timestampMs)) : null;

  const hasBlockedFetchBefore = (timestampIso: string): PolicyBlockRecord | null => {
    const ts = Date.parse(timestampIso);
    if (Number.isNaN(ts)) return null;
    return (
      input.policyEvents.find(
        (ev) => isBlockedPostOrFetchEvent(ev) && ev.timestampMs <= ts + 250,
      ) ?? null
    );
  };

  // Multi-signal suspected challenge detection (never domain-based, never HTTP 202 alone).
  const challengeSignals: string[] = [];
  const hasRestrictiveStatus =
    input.httpStatus === 202 || input.httpStatus === 403 || input.httpStatus === 503;
  const hasChallengeMarkers = (input.renderSignals?.suspectedChallengeSignals.length ?? 0) > 0;
  const isBlankOrMinimal = input.renderSignals?.screenshotAssessment === 'minimal_or_blank';
  const lowText = (input.renderSignals?.textLength ?? 0) < 40;
  const hasBlockedPost = input.policyEvents.some((ev) => ev.reasonCode === 'METHOD_DISALLOWED');

  if (hasRestrictiveStatus) challengeSignals.push(`http_${input.httpStatus}`);
  if (hasChallengeMarkers) {
    challengeSignals.push(...(input.renderSignals?.suspectedChallengeSignals ?? []));
  }
  if (isBlankOrMinimal && lowText) challengeSignals.push('minimal_or_blank_render');
  if (hasBlockedPost) challengeSignals.push('blocked_post_request');

  const isSuspectedChallenge =
    (hasChallengeMarkers && (hasRestrictiveStatus || isBlankOrMinimal)) ||
    (input.httpStatus === 202 && isBlankOrMinimal && lowText && hasBlockedPost);

  if (isSuspectedChallenge) {
    additionalLimitations.push({
      code: 'SUSPECTED_ANTI_BOT_CHALLENGE',
      message:
        'Multiple observable signals suggest an anti-bot challenge or interstitial page (not confirmed as a website defect; manual verification required).',
    });
  } else if (input.httpStatus === 202) {
    additionalLimitations.push({
      code: 'HTTP_202_NON_FINAL',
      message:
        'Main document returned HTTP 202 Accepted rather than HTTP 200 OK; the response may represent deferred processing or an interstitial page.',
    });
  }

  // First pass: assign baseline classification to primary policy/restriction/evidence findings.
  const primaryTopLevelBlockFindings: Finding[] = [];
  for (const finding of workingFindings) {
    if (isTopLevelBlockFinding(finding)) {
      finding.classification = 'scan_limitation';
      finding.isConfirmedSiteDefect = false;
      primaryTopLevelBlockFindings.push(finding);
    } else if (
      finding.category === 'access_restricted' ||
      finding.category === 'rate_limited' ||
      finding.category === 'evidence_error'
    ) {
      finding.classification = 'scan_limitation';
      finding.isConfirmedSiteDefect = false;
    } else if (finding.category === 'policy_blocked') {
      const reasonCode = String(finding.evidence.reasonCode ?? '');
      if (reasonCode === 'REQUEST_LIMIT_EXCEEDED' || reasonCode === 'TRANSFER_LIMIT_EXCEEDED') {
        finding.classification = 'scan_limitation';
      } else {
        // Default non-top-level method/WS blocks to informational; upgraded to limitation if paired with JS failure/challenge below.
        finding.classification = 'informational';
      }
      finding.isConfirmedSiteDefect = false;
    }
  }

  const primaryBlockFallback = primaryTopLevelBlockFindings[0] ?? null;
  const absorbedIds = new Set<string>();
  let anyBlockedRequestCausedError = false;

  // Second pass: correlate secondary browser symptoms and classify remaining findings conservatively.
  for (const finding of workingFindings) {
    if (absorbedIds.has(finding.id) || finding.classification !== 'legacy_unclassified') {
      continue;
    }

    const errorKind = String(finding.evidence.errorKind ?? '');
    const findingTsMs = Date.parse(finding.timestamp);

    // 1. Correlate ERR_BLOCKED_BY_CLIENT network/navigation errors directly with the policy block that caused them.
    if (
      (finding.category === 'network_failure' || finding.category === 'navigation') &&
      errorKind === 'policy_blocked'
    ) {
      const matched =
        findMatchingTopLevelBlock(
          finding.affectedUrl,
          topLevelEvents,
          primaryTopLevelBlockFindings,
        ) ??
        findMatchingTopLevelBlock(finding.affectedUrl, input.policyEvents, workingFindings) ??
        primaryBlockFallback;
      if (matched && matched.id !== finding.id) {
        matched.relatedEvents.push(toRelatedEvent(finding));
        matched.groupingReason =
          matched.groupingReason ??
          'Chromium aborted the navigation or resource request because SiteLens QA blocked the request under the active safety policy.';
        absorbedIds.add(finding.id);
        continue;
      }
      finding.classification = 'scan_limitation';
      finding.isConfirmedSiteDefect = false;
      continue;
    }

    // 2. Correlate ERR_ABORTED requests with a preceding top-level policy block.
    if (finding.category === 'network_failure' && errorKind === 'aborted') {
      if (
        primaryBlockFallback &&
        earliestTopLevelBlockMs !== null &&
        !Number.isNaN(findingTsMs) &&
        findingTsMs >= earliestTopLevelBlockMs - 250
      ) {
        primaryBlockFallback.relatedEvents.push(toRelatedEvent(finding));
        primaryBlockFallback.groupingReason =
          primaryBlockFallback.groupingReason ??
          'Related in-flight requests were aborted after SiteLens QA blocked top-level navigation.';
        absorbedIds.add(finding.id);
        continue;
      }
      // Standalone ERR_ABORTED without a known block is uncertain — keep visible for manual verification.
      finding.classification = 'potential_issue';
      finding.severity = finding.severity === 'high' ? 'medium' : finding.severity;
      finding.isConfirmedSiteDefect = false;
      finding.groupingReason =
        'Request was aborted without a confirmed preceding scanner block; verify manually whether this reflects normal cancellation or a site issue.';
      continue;
    }

    // 3. Correlate "Failed to fetch" / NetworkError exceptions occurring after a blocked POST/fetch.
    if (
      (finding.category === 'uncaught_exception' || finding.category === 'console_error') &&
      FETCH_FAILURE_PATTERN.test(`${finding.title} ${finding.description}`)
    ) {
      const priorBlock = hasBlockedFetchBefore(finding.timestamp);
      if (priorBlock) {
        anyBlockedRequestCausedError = true;
        finding.classification = 'potential_issue';
        finding.severity = 'low';
        finding.isConfirmedSiteDefect = false;
        finding.groupingReason =
          'This fetch/network error occurred after SiteLens QA blocked an outgoing request and may be scanner-induced rather than a website defect. Verify manually.';
        finding.relatedEvents.push({
          eventType: 'policy_blocked',
          summary: `${priorBlock.reasonCode}: ${priorBlock.message}`,
          affectedUrl: redactSensitiveUrl(priorBlock.affectedUrl),
          timestamp: priorBlock.timestamp,
          evidence: {
            reasonCode: priorBlock.reasonCode,
            layer: priorBlock.layer,
          },
        });
        // Promote the linked non-critical policy event to scan_limitation since it likely impacted inspection.
        const matchingPolicyFinding = workingFindings.find(
          (f) =>
            f.category === 'policy_blocked' &&
            String(f.evidence.reasonCode ?? '') === priorBlock.reasonCode &&
            redactSensitiveUrl(f.affectedUrl) === redactSensitiveUrl(priorBlock.affectedUrl),
        );
        if (matchingPolicyFinding && matchingPolicyFinding.classification === 'informational') {
          matchingPolicyFinding.classification = 'scan_limitation';
        }
        continue;
      }
    }

    // 4. Third-party / browser-storage-permission / challenge-widget errors (evidence-based, never blind suppression).
    if (
      (finding.category === 'console_error' || finding.category === 'uncaught_exception') &&
      (STORAGE_PERMISSION_PATTERN.test(`${finding.title} ${finding.description}`) ||
        CHALLENGE_WIDGET_PATTERN.test(`${finding.title} ${finding.description}`))
    ) {
      const combinedText = `${finding.title} ${finding.description}`;
      const isChallengeWidget = CHALLENGE_WIDGET_PATTERN.test(combinedText);
      const isStorageError = STORAGE_PERMISSION_PATTERN.test(combinedText);
      const priorBlock = hasBlockedFetchBefore(finding.timestamp);
      const thirdParty = isThirdPartyOrigin(finding.affectedUrl, input.initialUrl);

      if (priorBlock) {
        finding.classification = isChallengeWidget ? 'scan_limitation' : 'potential_issue';
        finding.severity = 'low';
        finding.isConfirmedSiteDefect = false;
        finding.evidence = {
          ...finding.evidence,
          thirdPartyOrigin: thirdParty,
          isConfirmedSiteDefect: false,
        };
        finding.groupingReason = isChallengeWidget
          ? 'Challenge-widget activity occurred after SiteLens QA blocked an outgoing request; headless observational scans do not submit or complete anti-bot widgets.'
          : 'Browser storage/permission error occurred after a scanner policy block and may be environment-induced. Verify manually.';
        finding.relatedEvents.push({
          eventType: 'policy_blocked',
          summary: `${priorBlock.reasonCode}: ${priorBlock.message}`,
          affectedUrl: redactSensitiveUrl(priorBlock.affectedUrl),
          timestamp: priorBlock.timestamp,
          evidence: {
            reasonCode: priorBlock.reasonCode,
            layer: priorBlock.layer,
          },
        });
        continue;
      }

      if (thirdParty || isStorageError) {
        finding.classification = 'potential_issue';
        finding.severity = thirdParty ? 'low' : 'medium';
        finding.isConfirmedSiteDefect = false;
        finding.evidence = {
          ...finding.evidence,
          thirdPartyOrigin: thirdParty,
          isConfirmedSiteDefect: false,
        };
        finding.groupingReason = thirdParty
          ? 'Originated from a third-party integration and matches browser storage/frame restriction or challenge-widget activity. Verify manually whether this affects real users.'
          : 'Matches a browser storage or frame-permission restriction that can occur in isolated headless contexts. Verify manually.';
        continue;
      }
    }

    // 5. Genuine website defect (HTTP 404/5xx, unrelated JS exception, unrelated console error, DNS/TLS/timeout nav failure).
    finding.classification = 'detected_issue';
    finding.isConfirmedSiteDefect = true;
  }

  // Upgrade blocked POST to scan_limitation when paired with suspected anti-bot challenge or blank render.
  if (isSuspectedChallenge) {
    for (const finding of workingFindings) {
      if (
        finding.category === 'policy_blocked' &&
        String(finding.evidence.reasonCode ?? '') === 'METHOD_DISALLOWED'
      ) {
        finding.classification = 'scan_limitation';
      }
    }
  }

  const finalFindings = workingFindings.filter((finding) => !absorbedIds.has(finding.id));

  if (isSuspectedChallenge) {
    finalFindings.unshift({
      id: randomUUID(),
      runId: workingFindings[0]?.runId ?? '00000000-0000-4000-8000-000000000000',
      module: 'policy-guard',
      category: 'access_restricted',
      classification: 'scan_limitation',
      severity: 'info',
      title: 'Suspected anti-bot challenge or interstitial page',
      description:
        'Multiple observable signals suggest an automated-access challenge or interstitial rather than the intended page. SiteLens QA does not bypass anti-bot protections.',
      affectedUrl: workingFindings[0]?.affectedUrl ?? 'about:blank',
      evidence: {
        signals: challengeSignals,
        httpStatus: input.httpStatus,
        isConfirmedSiteDefect: false,
      },
      groupingReason: null,
      relatedEvents: [],
      isConfirmedSiteDefect: false,
      timestamp: new Date().toISOString(),
      screenshotArtifactId: workingFindings[0]?.screenshotArtifactId ?? null,
    });
  }

  const classificationCounts = countClassifications(finalFindings);

  // Determine honest page inspection coverage (never relying on HTTP 200 alone or screenshot blankness alone).
  const hasSignificantBlock =
    input.topLevelPolicyBlocked ||
    primaryTopLevelBlockFindings.length > 0 ||
    input.restrictedOrRateLimited ||
    isSuspectedChallenge;

  const hasResourceLimit = input.requestLimitReached || input.byteLimitReached;
  const hasNonCriticalOnlyBlocks =
    input.policyEvents.length > 0 &&
    !hasSignificantBlock &&
    !anyBlockedRequestCausedError &&
    !hasResourceLimit &&
    input.policyEvents.every(
      (ev) =>
        ev.reasonCode === 'WEBSOCKET_BLOCKED' ||
        (ev.reasonCode === 'METHOD_DISALLOWED' &&
          (isNonCriticalTelemetryUrl(ev.affectedUrl) ||
            (input.renderSignals?.hasBodyContent === true &&
              (input.renderSignals.textLength >= 20 ||
                input.renderSignals.visibleElementCount >= 2)))),
    );

  const blankWithSignals =
    input.renderSignals?.screenshotAssessment === 'minimal_or_blank' &&
    (input.renderSignals.textLength === 0 || hasSignificantBlock || anyBlockedRequestCausedError);

  let inspectionCoverage: InspectionCoverage;
  let coverageSummary: string;

  if (!input.hasScreenshot) {
    inspectionCoverage = input.navigationSucceeded ? 'partial' : 'unusable';
    coverageSummary =
      'Required screenshot evidence was unavailable; inspection coverage is incomplete.';
  } else if (primaryTopLevelBlockFindings.length > 0 || input.topLevelPolicyBlocked) {
    inspectionCoverage = 'blocked';
    const isAuthHint = primaryTopLevelBlockFindings.some((f) =>
      /login|signin|account|auth|oauth/i.test(f.affectedUrl),
    );
    coverageSummary = isAuthHint
      ? 'Navigation redirected toward an authentication host outside the authorized scope and was blocked; the intended page could not be inspected.'
      : 'Top-level navigation or redirect was blocked by the safety policy; the intended page could not be inspected.';
  } else if (input.restrictedOrRateLimited || isSuspectedChallenge) {
    inspectionCoverage = 'blocked';
    coverageSummary = isSuspectedChallenge
      ? 'Suspected anti-bot challenge or interstitial prevented inspecting the intended page.'
      : 'Access restriction (HTTP 401/403) or rate limiting (HTTP 429) prevented inspecting the intended page.';
  } else if (!input.navigationSucceeded) {
    inspectionCoverage = 'unusable';
    coverageSummary =
      'Navigation to the requested page did not complete successfully; the page could not be meaningfully inspected.';
  } else if (hasResourceLimit || anyBlockedRequestCausedError || blankWithSignals) {
    inspectionCoverage = 'partial';
    coverageSummary = hasResourceLimit
      ? 'Scan reached configured request or transfer byte limits; inspection coverage is partial.'
      : anyBlockedRequestCausedError
        ? 'One or more blocked requests may have triggered script errors or incomplete rendering; manual verification is recommended.'
        : 'Rendered page content and screenshot appear blank or incomplete; verify manually.';
  } else if (input.httpStatus === 202) {
    inspectionCoverage = 'partial';
    coverageSummary =
      'Main document returned HTTP 202 Accepted rather than HTTP 200 OK; verify whether the intended page rendered completely.';
  } else {
    inspectionCoverage = 'full';
    coverageSummary = hasNonCriticalOnlyBlocks
      ? 'Configured checks completed with rendered content and screenshot evidence; non-critical outgoing requests were blocked by the observational policy. Does not guarantee comprehensive testing of all website functionality.'
      : input.isStrictPublic
        ? 'Configured single-page observational checks completed with rendered content and screenshot evidence. Does not guarantee comprehensive testing of all website functionality.'
        : 'Configured demonstration checks completed with rendered content and screenshot evidence.';
  }

  let siteOutcome: SiteOutcome;
  if (
    inspectionCoverage === 'unusable' ||
    (!input.navigationSucceeded && input.httpStatus === null)
  ) {
    siteOutcome = 'inconclusive';
  } else if (classificationCounts.detectedIssues > 0) {
    siteOutcome = 'issues_found';
  } else if (
    classificationCounts.potentialIssues > 0 ||
    inspectionCoverage === 'blocked' ||
    inspectionCoverage === 'partial'
  ) {
    siteOutcome = 'inconclusive';
  } else {
    siteOutcome = 'passed';
  }

  return {
    findings: finalFindings,
    classificationCounts,
    inspectionCoverage,
    coverageSummary,
    additionalLimitations,
    siteOutcome,
  };
}
