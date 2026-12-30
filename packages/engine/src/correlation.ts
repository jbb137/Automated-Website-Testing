import { randomUUID } from 'node:crypto';
import {
  countClassifications,
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  type ClassificationCounts,
  type Finding,
  type FindingGroup,
  type FindingGroupCounts,
  type InspectionCoverage,
  type RelatedEvent,
  type RenderSignals,
  type ScanLimitation,
  type SiteOutcome,
} from '@sitelens/shared';
import { buildDiagnosticDetails } from './diagnostics/descriptions.js';
import { buildFindingGroups, computeFindingFingerprint } from './diagnostics/fingerprint.js';
import {
  FETCH_FAILURE_PATTERN,
  INIT_DEPENDENCY_ERROR_PATTERN,
  extractOriginSafe,
  extractUndefinedIdentifier,
  isChallengeWidgetMessageOrUrl,
  isDifferentOriginFromPage,
  isPlausibleScriptResource,
  isStorageOrPermissionMessage,
} from './diagnostics/rules.js';
import { assessFindingSeverity } from './diagnostics/severity-rules.js';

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
  resourceType?: string;
  isPolicyBlock?: boolean;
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
  pageDepth?: number;
  isStartingPage?: boolean;
}

export interface CorrelateRunOutput {
  findings: Finding[];
  classificationCounts: ClassificationCounts;
  findingGroups: FindingGroup[];
  findingGroupCounts: FindingGroupCounts;
  inspectionCoverage: InspectionCoverage;
  coverageSummary: string;
  additionalLimitations: ScanLimitation[];
  siteOutcome: SiteOutcome;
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

function isScriptFailureFinding(finding: Finding): boolean {
  const resourceType =
    typeof finding.evidence.resourceType === 'string' ? finding.evidence.resourceType : undefined;
  const sourceCandidate = finding.sourceResource ?? finding.affectedUrl;
  if (!isPlausibleScriptResource(sourceCandidate, resourceType)) return false;
  return finding.category === 'http_error' || finding.category === 'network_failure';
}

function isTopLevelTransportLimitation(finding: Finding): boolean {
  if (finding.category === 'proxy_error') {
    return finding.evidence.isTopLevel === true || finding.evidence.isPolicyBlock === false;
  }
  return (
    finding.category === 'navigation' &&
    finding.classification === 'scan_limitation' &&
    finding.evidence.isPolicyBlock === false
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
    pageUrl: finding.pageUrl ?? (input.initialUrl ? redactSensitiveUrl(input.initialUrl) : null),
    sourceOrigin:
      finding.sourceOrigin ?? extractOriginSafe(finding.sourceResource ?? finding.affectedUrl),
    isThirdPartySource:
      finding.isThirdPartySource ||
      isDifferentOriginFromPage(finding.sourceResource ?? finding.affectedUrl, input.initialUrl),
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

  // First pass: assign baseline classification to primary policy/proxy/budget/restriction/evidence/soft-404 findings.
  const primaryTopLevelBlockFindings: Finding[] = [];
  const primaryTransportLimitations: Finding[] = [];
  for (const finding of workingFindings) {
    if (isTopLevelBlockFinding(finding)) {
      finding.classification = 'scan_limitation';
      finding.confidence = 'directly_observed';
      finding.isConfirmedSiteDefect = false;
      primaryTopLevelBlockFindings.push(finding);
    } else if (isTopLevelTransportLimitation(finding)) {
      finding.classification = 'scan_limitation';
      if (finding.confidence === 'legacy_unknown') {
        finding.confidence =
          finding.category === 'proxy_error' ? 'directly_observed' : 'requires_manual_verification';
      }
      finding.isConfirmedSiteDefect = false;
      primaryTransportLimitations.push(finding);
    } else if (finding.category === 'resource_limit') {
      finding.classification = 'scan_limitation';
      finding.confidence = 'directly_observed';
      finding.isConfirmedSiteDefect = false;
    } else if (
      finding.category === 'access_restricted' ||
      finding.category === 'rate_limited' ||
      finding.category === 'evidence_error'
    ) {
      finding.classification = 'scan_limitation';
      finding.confidence = 'directly_observed';
      finding.isConfirmedSiteDefect = false;
    } else if (finding.category === 'soft_404_suspected') {
      finding.classification = 'potential_issue';
      finding.confidence = 'requires_manual_verification';
      finding.isConfirmedSiteDefect = false;
    } else if (finding.category === 'policy_blocked') {
      const reasonCode = String(finding.evidence.reasonCode ?? '');
      finding.classification =
        reasonCode === 'REQUEST_LIMIT_EXCEEDED' || reasonCode === 'TRANSFER_LIMIT_EXCEEDED'
          ? 'scan_limitation'
          : 'informational';
      finding.confidence = 'directly_observed';
      finding.isConfirmedSiteDefect = false;
    }
  }

  const primaryBlockFallback = primaryTopLevelBlockFindings[0] ?? null;
  const absorbedIds = new Set<string>();
  const correlatedScriptIds = new Set<string>();
  let anyBlockedRequestCausedError = false;

  // Deduplicate secondary document network_failure / page-load findings caused by the SAME
  // proxy or ambiguous top-level transport failure (preserve all raw events in relatedEvents[]).
  for (const primary of primaryTransportLimitations) {
    const primaryUrl = redactSensitiveUrl(primary.affectedUrl);
    const primarySource =
      typeof primary.evidence.sourceUrl === 'string'
        ? redactSensitiveUrl(primary.evidence.sourceUrl)
        : primaryUrl;

    for (const candidate of workingFindings) {
      if (candidate.id === primary.id || absorbedIds.has(candidate.id)) continue;
      if (candidate.classification === 'scan_limitation' && candidate.module === 'policy-guard') {
        continue;
      }
      const candidateUrl = redactSensitiveUrl(candidate.affectedUrl);
      const sameUrl = candidateUrl === primaryUrl || candidateUrl === primarySource;
      if (!sameUrl) continue;

      const isDocumentNetworkFail =
        candidate.category === 'network_failure' &&
        String(candidate.evidence.resourceType ?? '').toLowerCase() === 'document';
      const isSecondaryNavFail =
        (candidate.category === 'navigation' || candidate.category === 'proxy_error') &&
        candidate.module === 'page-load' &&
        candidate.evidence.isPolicyBlock !== false;

      if (isDocumentNetworkFail || isSecondaryNavFail) {
        primary.relatedEvents.push(toRelatedEvent(candidate));
        primary.groupingReason =
          primary.groupingReason ??
          (primary.category === 'proxy_error'
            ? 'Grouped document transport failure and page-load error under the single local proxy connection failure so one scanner-side error is not counted as multiple website defects.'
            : 'Grouped secondary document failure and page-load error under the single ambiguous navigation transport limitation.');
        absorbedIds.add(candidate.id);
      }
    }
  }

  // Deduplicate matching same-URL document transport failure when page-load already recorded
  // the exact primary navigation failure (redirect_loop, dns_failure, tls_error, timeout).
  for (const navFinding of workingFindings) {
    if (absorbedIds.has(navFinding.id)) continue;
    if (navFinding.module !== 'page-load' || navFinding.category !== 'navigation') continue;
    const navKind = String(navFinding.evidence.errorKind ?? '');
    if (!['redirect_loop', 'dns_failure', 'tls_error', 'timeout'].includes(navKind)) continue;
    const navUrl = redactSensitiveUrl(navFinding.affectedUrl);
    for (const candidate of workingFindings) {
      if (candidate.id === navFinding.id || absorbedIds.has(candidate.id)) continue;
      if (
        candidate.category === 'network_failure' &&
        String(candidate.evidence.resourceType ?? '').toLowerCase() === 'document' &&
        String(candidate.evidence.errorKind ?? '') === navKind &&
        (redactSensitiveUrl(candidate.affectedUrl) === navUrl ||
          (candidate.pageUrl !== null &&
            redactSensitiveUrl(candidate.pageUrl) ===
              redactSensitiveUrl(navFinding.pageUrl ?? navUrl)))
      ) {
        navFinding.relatedEvents.push(toRelatedEvent(candidate));
        navFinding.groupingReason =
          navFinding.groupingReason ??
          'Grouped the matching document transport event under the primary navigation failure to avoid double-counting a single failed load.';
        absorbedIds.add(candidate.id);
      }
    }
  }

  // Gather candidate script failures STRICTLY by resource type / script extension.
  // Never match CSS stylesheets, images, fonts, or non-script assets simply because a budget cap triggered!
  const scriptHttpFailures = workingFindings.filter(
    (f) => isScriptFailureFinding(f) && f.category === 'http_error',
  );
  const blockedScriptEvents = input.policyEvents.filter((ev) =>
    isPlausibleScriptResource(ev.affectedUrl, ev.resourceType),
  );
  const blockedScriptFindings = workingFindings.filter((f) => {
    if (f.category !== 'network_failure') return false;
    if (String(f.evidence.errorKind ?? '') !== 'policy_blocked') return false;
    const rt = typeof f.evidence.resourceType === 'string' ? f.evidence.resourceType : undefined;
    return isPlausibleScriptResource(f.sourceResource ?? f.affectedUrl, rt);
  });
  const budgetExhaustedEvents = input.policyEvents.filter(
    (ev) =>
      ev.reasonCode === 'REQUEST_LIMIT_EXCEEDED' || ev.reasonCode === 'TRANSFER_LIMIT_EXCEEDED',
  );
  const earliestBudgetExhaustedMs =
    budgetExhaustedEvents.length > 0
      ? Math.min(...budgetExhaustedEvents.map((ev) => ev.timestampMs))
      : null;

  // Second pass: correlate secondary browser symptoms and classify remaining findings conservatively.
  for (const finding of workingFindings) {
    if (absorbedIds.has(finding.id) || finding.classification !== 'legacy_unclassified') {
      continue;
    }

    const errorKind = String(finding.evidence.errorKind ?? '');
    const findingTsMs = Date.parse(finding.timestamp);
    const combinedText = `${finding.title} ${finding.description}`;

    // 1. Correlate ERR_BLOCKED_BY_CLIENT network/navigation errors directly with the policy block
    //    or scan-wide resource_limit exhaustion that caused them.
    if (
      (finding.category === 'network_failure' || finding.category === 'navigation') &&
      errorKind === 'policy_blocked'
    ) {
      const candidateRedacted = redactSensitiveUrl(finding.affectedUrl);
      const matchingBudgetEvent = budgetExhaustedEvents.find(
        (ev) =>
          redactSensitiveUrl(ev.affectedUrl) === candidateRedacted ||
          redactSensitiveUrl(ev.sourceUrl) === candidateRedacted,
      );
      if (matchingBudgetEvent) {
        const budgetKind =
          matchingBudgetEvent.reasonCode === 'TRANSFER_LIMIT_EXCEEDED'
            ? 'byte_limit'
            : 'request_limit';
        const matchingBudgetFinding = workingFindings.find(
          (f) => f.category === 'resource_limit' && String(f.evidence.kind ?? '') === budgetKind,
        );
        if (matchingBudgetFinding) {
          if (matchingBudgetFinding.relatedEvents.length < 15) {
            matchingBudgetFinding.relatedEvents.push(toRelatedEvent(finding));
          }
          matchingBudgetFinding.groupingReason =
            matchingBudgetFinding.groupingReason ??
            'Blocked network and navigation attempts caused by resource-budget exhaustion are grouped under this single limitation.';
          absorbedIds.add(finding.id);
          continue;
        }
      }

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
      finding.confidence = 'supported_by_correlation';
      finding.isConfirmedSiteDefect = false;
      continue;
    }

    // 2. Correlate ERR_ABORTED requests with a matching HTTP error on the same URL OR a preceding top-level policy block.
    if (finding.category === 'network_failure' && errorKind === 'aborted') {
      const sameUrlHttpError = workingFindings.find(
        (f) =>
          f.id !== finding.id &&
          !absorbedIds.has(f.id) &&
          f.category === 'http_error' &&
          redactSensitiveUrl(f.affectedUrl) === redactSensitiveUrl(finding.affectedUrl),
      );
      if (sameUrlHttpError) {
        sameUrlHttpError.relatedEvents.push(toRelatedEvent(finding));
        sameUrlHttpError.groupingReason =
          sameUrlHttpError.groupingReason ??
          'Chromium subsequently aborted loading/parsing this resource after receiving the HTTP error response.';
        absorbedIds.add(finding.id);
        continue;
      }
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
      finding.classification = 'potential_issue';
      finding.confidence = 'requires_manual_verification';
      finding.isConfirmedSiteDefect = false;
      finding.groupingReason =
        'Request was aborted without a confirmed preceding scanner block; verify manually whether this reflects normal cancellation or a site issue.';
      continue;
    }

    // 3. Correlate "Failed to fetch" / NetworkError exceptions occurring after a blocked POST/fetch.
    if (
      (finding.category === 'uncaught_exception' || finding.category === 'console_error') &&
      FETCH_FAILURE_PATTERN.test(combinedText)
    ) {
      const priorBlock = hasBlockedFetchBefore(finding.timestamp);
      if (priorBlock) {
        anyBlockedRequestCausedError = true;
        finding.classification = 'potential_issue';
        finding.confidence = 'suspected_relationship';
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

    // 4. Browser storage/privacy/permission & challenge-widget diagnostics (generalizable, never vendor blacklists).
    if (finding.category === 'console_error' || finding.category === 'uncaught_exception') {
      const isStorageError = isStorageOrPermissionMessage(combinedText);
      const isChallengeWidget = isChallengeWidgetMessageOrUrl(
        combinedText,
        finding.sourceResource ?? finding.affectedUrl,
      );
      if (isStorageError || isChallengeWidget) {
        const priorBlock = hasBlockedFetchBefore(finding.timestamp);
        if (priorBlock && isChallengeWidget) {
          finding.classification = 'scan_limitation';
          finding.confidence = 'supported_by_correlation';
          finding.isConfirmedSiteDefect = false;
          finding.evidence = {
            ...finding.evidence,
            thirdPartyOrigin: finding.isThirdPartySource,
            isConfirmedSiteDefect: false,
          };
          finding.groupingReason =
            'Challenge-widget activity occurred after SiteLens QA blocked an outgoing request; headless observational scans do not submit or complete anti-bot widgets.';
          finding.relatedEvents.push({
            eventType: 'policy_blocked',
            summary: `${priorBlock.reasonCode}: ${priorBlock.message}`,
            affectedUrl: redactSensitiveUrl(priorBlock.affectedUrl),
            timestamp: priorBlock.timestamp,
            evidence: { reasonCode: priorBlock.reasonCode, layer: priorBlock.layer },
          });
          continue;
        }
        if (isStorageError || finding.isThirdPartySource) {
          finding.classification = 'potential_issue';
          finding.confidence = 'requires_manual_verification';
          finding.isConfirmedSiteDefect = false;
          finding.evidence = {
            ...finding.evidence,
            thirdPartyOrigin: finding.isThirdPartySource,
            isConfirmedSiteDefect: false,
          };
          finding.groupingReason = finding.isThirdPartySource
            ? 'Originated on a third-party resource and matches browser storage/permission restriction or challenge-widget activity without demonstrated page malfunction. Verify in an ordinary browser session.'
            : 'Matches a browser storage, sandbox, or permission restriction that commonly occurs in isolated headless sessions without user activation. Verify manually.';
          continue;
        }
      }
    }

    // 5. Dependency failure -> JS exception correlation (ReferenceError: <ident> is not defined / init TypeError).
    if (finding.category === 'uncaught_exception') {
      const missingIdent = extractUndefinedIdentifier(combinedText);
      const isInitError = missingIdent !== null || INIT_DEPENDENCY_ERROR_PATTERN.test(combinedText);
      if (isInitError && !Number.isNaN(findingTsMs)) {
        // First check scanner-blocked script dependencies (avoid blaming the site for scanner limits).
        const priorBlockedScriptEvent = blockedScriptEvents.find(
          (ev) => ev.timestampMs <= findingTsMs + 250,
        );
        const priorBlockedScriptFinding = blockedScriptFindings.find(
          (f) => Date.parse(f.timestamp) <= findingTsMs + 250,
        );
        if (priorBlockedScriptEvent || priorBlockedScriptFinding) {
          finding.classification = 'potential_issue';
          finding.confidence = 'suspected_relationship';
          finding.isConfirmedSiteDefect = false;
          const refUrl =
            priorBlockedScriptEvent?.affectedUrl ??
            priorBlockedScriptFinding?.affectedUrl ??
            'blocked script';
          finding.groupingReason = missingIdent
            ? `ReferenceError for "${missingIdent}" followed a scanner-blocked script (${refUrl}); verify manually whether this occurs when scripts are unrestricted.`
            : `Initialization error followed a scanner-blocked script (${refUrl}); verify manually.`;
          finding.relatedEvents.push({
            eventType: 'policy_blocked',
            summary: priorBlockedScriptEvent
              ? `${priorBlockedScriptEvent.reasonCode}: ${priorBlockedScriptEvent.message}`
              : 'Script blocked by safety policy',
            affectedUrl: redactSensitiveUrl(refUrl),
            timestamp:
              priorBlockedScriptEvent?.timestamp ??
              priorBlockedScriptFinding?.timestamp ??
              finding.timestamp,
            evidence: {
              reasonCode: priorBlockedScriptEvent?.reasonCode ?? 'policy_blocked',
            },
          });
          continue;
        }

        // Next check genuinely missing/failed HTTP <script> dependencies (HTTP 404/410/5xx).
        const priorMissingScript = scriptHttpFailures.find(
          (f) => Date.parse(f.timestamp) <= findingTsMs + 250,
        );
        if (priorMissingScript) {
          correlatedScriptIds.add(priorMissingScript.id);
          finding.classification = 'potential_issue';
          finding.confidence = 'supported_by_correlation';
          finding.isConfirmedSiteDefect = false;
          finding.groupingReason = missingIdent
            ? `ReferenceError for "${missingIdent}" occurred after a script resource failed to load (${priorMissingScript.affectedUrl}). Fix the missing script first and re-scan.`
            : `Initialization error occurred after a script resource failed to load (${priorMissingScript.affectedUrl}). Fix the missing script first and re-scan.`;
          finding.relatedEvents.push(toRelatedEvent(priorMissingScript));
          continue;
        }

        // If the crawl budget exhausted before this exception WITHOUT a specific script identified,
        // note inspection conditions cautiously — NEVER claim an unrelated CSS/image caused the error.
        if (
          (input.requestLimitReached || input.byteLimitReached) &&
          earliestBudgetExhaustedMs !== null &&
          earliestBudgetExhaustedMs <= findingTsMs + 250
        ) {
          finding.classification = 'potential_issue';
          finding.confidence = 'suspected_relationship';
          finding.isConfirmedSiteDefect = false;
          finding.groupingReason =
            'Inspection conditions (request or transfer budget exhausted) may have prevented scripts from loading; no specific resource is claimed as the cause. Re-scan with a higher budget or narrower scope to verify.';
          continue;
        }
      }
    }

    // 6. Standalone proxy error emitted solely by page-load (e.g. direct error without browser-guard callback).
    if (finding.category === 'proxy_error') {
      finding.classification = 'scan_limitation';
      finding.confidence = 'directly_observed';
      finding.isConfirmedSiteDefect = false;
      continue;
    }

    // 7. Genuine website defect (HTTP 404/5xx, unrelated JS exception, unrelated console error, DNS/TLS/timeout nav failure).
    finding.classification = 'detected_issue';
    finding.confidence = 'directly_observed';
    finding.isConfirmedSiteDefect = true;
  }

  // Upgrade blocked POST to scan_limitation when paired with suspected anti-bot challenge.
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
      severityReason: 'Multiple observable signals indicate a challenge or interstitial page.',
      confidence: 'supported_by_correlation',
      fingerprint: null,
      sourceOrigin: extractOriginSafe(input.initialUrl),
      sourceResource: input.initialUrl ? redactSensitiveUrl(input.initialUrl) : null,
      pageUrl: input.initialUrl ? redactSensitiveUrl(input.initialUrl) : null,
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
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

  const renderBlocked =
    input.renderSignals?.screenshotAssessment === 'minimal_or_blank' &&
    (input.renderSignals.textLength ?? 0) < 40;

  // Apply context-aware severity, deterministic fingerprints, and rule-based diagnostic templates.
  for (const finding of finalFindings) {
    const assessed = assessFindingSeverity(finding, {
      isStartingPage: input.isStartingPage,
      pageDepth: input.pageDepth,
      hasCorrelatedException: correlatedScriptIds.has(finding.id),
      renderBlocked,
    });
    finding.severity = assessed.severity;
    finding.severityReason = assessed.severityReason;
    finding.fingerprint = computeFindingFingerprint(finding);
    finding.diagnostic = buildDiagnosticDetails(finding);
  }

  const { groups: findingGroups, counts: findingGroupCounts } = buildFindingGroups(
    finalFindings,
    input.initialUrl ?? null,
  );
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
    const hasProxyFailure =
      primaryTransportLimitations.some((f) => f.category === 'proxy_error') ||
      finalFindings.some((f) => f.category === 'proxy_error');
    const hasAmbiguousTransport = primaryTransportLimitations.length > 0;
    inspectionCoverage = 'unusable';
    coverageSummary = hasProxyFailure
      ? 'Local guard proxy or transport connection failed before completing navigation; this is a scanner-side limitation, not a confirmed website defect.'
      : hasAmbiguousTransport
        ? 'Navigation ended due to an ambiguous transport failure before receiving an HTTP response; the page could not be meaningfully inspected.'
        : 'Navigation to the requested page did not complete successfully; the page could not be meaningfully inspected.';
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
    findingGroups,
    findingGroupCounts,
    inspectionCoverage,
    coverageSummary,
    additionalLimitations,
    siteOutcome,
  };
}
