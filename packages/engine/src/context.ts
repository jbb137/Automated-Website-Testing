import { randomUUID } from 'node:crypto';
import {
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  type CrossBrowserRequestRecord,
  type Finding,
  type FindingCategory,
  type FindingClassification,
  type FindingConfidence,
  type FindingModule,
  type FindingSeverity,
  type FrameContext,
  type RedirectHop,
  type RequestOutcomeKind,
  type ScanLimitation,
} from '@sitelens/shared';
import type { PolicyBlockRecord } from './correlation.js';
import {
  BudgetExhaustionTracker,
  budgetExhaustionKindFromReasonCode,
  budgetExhaustionTitle,
} from './diagnostics/budget-summary.js';
import type { TransportFailureEvent } from './security/browser-guard.js';
import type { PolicyBlockEvent } from './security/guard-proxy.js';

export interface PendingFindingInput {
  module: FindingModule;
  category: FindingCategory;
  classification?: FindingClassification;
  severity: FindingSeverity;
  severityReason?: string | null;
  confidence?: FindingConfidence;
  sourceOrigin?: string | null;
  sourceResource?: string | null;
  pageUrl?: string | null;
  frameContext?: FrameContext;
  isThirdPartySource?: boolean;
  title: string;
  description: string;
  affectedUrl: string;
  evidence: Record<string, unknown>;
  isConfirmedSiteDefect?: boolean;
  timestamp?: string;
}

export interface BlockedRequestAttribution {
  reasonCode: string;
  outcome: RequestOutcomeKind;
  method: string;
  resourceType: string;
  url: string;
  timestampMs: number;
}

export function mapPolicyReasonToRequestOutcome(reasonCode: string): RequestOutcomeKind {
  if (reasonCode === 'METHOD_DISALLOWED') return 'blocked_method_policy';
  if (reasonCode === 'REQUEST_LIMIT_EXCEEDED' || reasonCode === 'TRANSFER_LIMIT_EXCEEDED') {
    return 'blocked_budget';
  }
  return 'blocked_security_policy';
}

export interface RunContext {
  readonly runId: string;
  readonly requestedUrl: string;
  readonly findings: Finding[];
  readonly policyEvents: PolicyBlockRecord[];
  readonly networkFailedUrls: Set<string>;
  readonly policyBlockedUrls: Set<string>;
  readonly redirectChain: RedirectHop[];
  readonly limitations: ScanLimitation[];
  readonly budgetTracker: BudgetExhaustionTracker;
  readonly transportFailureUrls: Set<string>;
  readonly proxyLimitToken: string | null;
  readonly requestRecords: CrossBrowserRequestRecord[];
  isInternalProxyLimitHeader(headerValue: string | undefined): boolean;
  recordBlockedRequest(requestObj: object, info: BlockedRequestAttribution): void;
  getBlockedRequest(
    requestObj: object,
    fallback?: { url: string; method?: string; resourceType?: string },
  ): BlockedRequestAttribution | null;
  recordRequestOutcome(requestObj: object | null, record: CrossBrowserRequestRecord): void;
  setTeardownPhase(phase: 'cancelled' | 'timeout' | 'teardown' | null): void;
  getTeardownPhase(): 'cancelled' | 'timeout' | 'teardown' | null;
  addFinding(input: PendingFindingInput): Finding;
  addPolicyBlockEvent(event: PolicyBlockEvent): void;
  addTransportFailureEvent(event: TransportFailureEvent): void;
  addRedirectHop(hop: RedirectHop): void;
  addLimitation(limitation: ScanLimitation): void;
  markNetworkErrorUrl(url: string): void;
  hasNetworkErrorForUrl(url: string): boolean;
  hasPolicyBlockForUrl(url: string): boolean;
  markRedirectHandoffUrl(url: string): void;
  consumeRedirectHandoffUrl(url: string): boolean;
  markRestrictedOrRateLimited(): void;
  hasRestrictedOrRateLimited(): boolean;
  attachScreenshotToFindings(artifactId: string): void;
}

export interface CreateRunContextOptions {
  budgetTracker?: BudgetExhaustionTracker;
  maxRequests?: number;
  maxTransferBytes?: number;
  proxyLimitToken?: string | null;
  getBudgetUsage?: () => { requestsUsed: number; bytesTransferred: number };
}

export function createRunContext(
  runId: string,
  requestedUrl: string,
  options: CreateRunContextOptions = {},
): RunContext {
  const redactedRequested = redactSensitiveUrl(requestedUrl);
  const findings: Finding[] = [];
  const policyEvents: PolicyBlockRecord[] = [];
  const networkFailedUrls = new Set<string>();
  const policyBlockedUrls = new Set<string>();
  const transportFailureUrls = new Set<string>();
  const redirectHandoffCounts = new Map<string, number>();
  const policyBlockKeys = new Set<string>();
  const transportFailureKeys = new Set<string>();
  const blockedRequestsByRef = new WeakMap<object, BlockedRequestAttribution>();
  const blockedRequestsRecent: BlockedRequestAttribution[] = [];
  const requestRecords: CrossBrowserRequestRecord[] = [];
  const requestRecordIndexByRef = new WeakMap<object, number>();
  let teardownPhase: 'cancelled' | 'timeout' | 'teardown' | null = null;
  const budgetFindingByKind = new Map<string, Finding>();
  const budgetTracker = options.budgetTracker ?? new BudgetExhaustionTracker();
  const redirectChain: RedirectHop[] = [];
  const limitationsMap = new Map<string, ScanLimitation>();
  let restrictedOrRateLimited = false;
  let budgetPolicyEventCount = 0;

  const getLimitations = (): ScanLimitation[] => Array.from(limitationsMap.values());

  return {
    runId,
    requestedUrl: redactedRequested,
    findings,
    policyEvents,
    networkFailedUrls,
    policyBlockedUrls,
    transportFailureUrls,
    proxyLimitToken: options.proxyLimitToken ?? null,
    requestRecords,
    redirectChain,
    budgetTracker,
    isInternalProxyLimitHeader(headerValue: string | undefined): boolean {
      const token = options.proxyLimitToken;
      if (!token || !headerValue) return false;
      return headerValue === `${token}:request` || headerValue === `${token}:byte`;
    },
    recordBlockedRequest(requestObj: object, info: BlockedRequestAttribution): void {
      const sanitized: BlockedRequestAttribution = {
        ...info,
        url: redactSensitiveUrl(info.url),
      };
      blockedRequestsByRef.set(requestObj, sanitized);
      blockedRequestsRecent.push(sanitized);
      if (blockedRequestsRecent.length > 200) {
        blockedRequestsRecent.shift();
      }
      // Also record immediately in requestRecords so policy blocks appear even if requestfailed doesn't fire.
      this.recordRequestOutcome(requestObj, {
        url: sanitized.url,
        method: sanitized.method,
        resourceType: sanitized.resourceType,
        isMainFrame: false,
        outcome: sanitized.outcome,
        httpStatus: null,
        policyReasonCode: sanitized.reasonCode,
        originalError: null,
      });
    },
    getBlockedRequest(
      requestObj: object,
      fallback?: { url: string; method?: string; resourceType?: string },
    ): BlockedRequestAttribution | null {
      const exact = blockedRequestsByRef.get(requestObj);
      if (exact) return exact;
      if (!fallback) return null;
      const redactedUrl = redactSensitiveUrl(fallback.url);
      const upperMethod = fallback.method?.toUpperCase();
      const now = Date.now();
      for (let i = blockedRequestsRecent.length - 1; i >= 0; i -= 1) {
        const entry = blockedRequestsRecent[i]!;
        if (now - entry.timestampMs > 5_000) break;
        if (
          entry.url === redactedUrl &&
          (!upperMethod || entry.method.toUpperCase() === upperMethod) &&
          (!fallback.resourceType || entry.resourceType === fallback.resourceType)
        ) {
          return entry;
        }
      }
      return null;
    },
    recordRequestOutcome(requestObj: object | null, record: CrossBrowserRequestRecord): void {
      const sanitized: CrossBrowserRequestRecord = {
        ...record,
        url: redactSensitiveUrl(record.url),
        method: record.method.toUpperCase(),
        originalError: record.originalError ? sanitizeEvidenceText(record.originalError) : null,
      };
      if (requestObj) {
        const existingIdx = requestRecordIndexByRef.get(requestObj);
        if (existingIdx !== undefined && requestRecords[existingIdx]) {
          const prev = requestRecords[existingIdx]!;
          const prevIsBlocked = prev.outcome.startsWith('blocked_');
          if (prevIsBlocked && !sanitized.outcome.startsWith('blocked_')) {
            // Preserve the original browser error string without overriding the policy outcome!
            requestRecords[existingIdx] = {
              ...prev,
              originalError: sanitized.originalError ?? prev.originalError,
            };
            return;
          }
          requestRecords[existingIdx] = sanitized;
          return;
        }
      }
      if (requestRecords.length >= 400) {
        return;
      }
      const idx = requestRecords.push(sanitized) - 1;
      if (requestObj) {
        requestRecordIndexByRef.set(requestObj, idx);
      }
    },
    setTeardownPhase(phase: 'cancelled' | 'timeout' | 'teardown' | null): void {
      teardownPhase = phase;
    },
    getTeardownPhase(): 'cancelled' | 'timeout' | 'teardown' | null {
      return teardownPhase;
    },
    get limitations(): ScanLimitation[] {
      return getLimitations();
    },
    addFinding(input: PendingFindingInput): Finding {
      const finding: Finding = {
        id: randomUUID(),
        runId,
        module: input.module,
        category: input.category,
        classification: input.classification ?? 'legacy_unclassified',
        severity: input.severity,
        severityReason: input.severityReason ?? null,
        confidence: input.confidence ?? 'legacy_unknown',
        fingerprint: null,
        sourceOrigin: input.sourceOrigin ?? null,
        sourceResource: input.sourceResource ? redactSensitiveUrl(input.sourceResource) : null,
        pageUrl: input.pageUrl ? redactSensitiveUrl(input.pageUrl) : redactedRequested,
        frameContext: input.frameContext ?? 'unknown',
        isThirdPartySource: input.isThirdPartySource ?? false,
        diagnostic: null,
        title: sanitizeEvidenceText(input.title),
        description: sanitizeEvidenceText(input.description),
        affectedUrl: redactSensitiveUrl(input.affectedUrl),
        evidence: sanitizeEvidenceRecord(input.evidence),
        groupingReason: null,
        relatedEvents: [],
        isConfirmedSiteDefect: input.isConfirmedSiteDefect ?? false,
        timestamp: input.timestamp ?? new Date().toISOString(),
        screenshotArtifactId: null,
      };
      findings.push(finding);
      return finding;
    },
    addPolicyBlockEvent(event: PolicyBlockEvent): void {
      const redactedTarget = redactSensitiveUrl(event.affectedUrl);
      const redactedSource = redactSensitiveUrl(event.sourceUrl ?? event.affectedUrl);
      // Record BOTH requested source URL and blocked target URL so ERR_BLOCKED_BY_CLIENT correlates cleanly.
      policyBlockedUrls.add(redactedTarget);
      policyBlockedUrls.add(redactedSource);

      const timestampMs = Date.parse(event.timestamp);
      const record: PolicyBlockRecord = {
        reasonCode: event.reasonCode,
        message: sanitizeEvidenceText(event.message),
        sourceUrl: redactedSource,
        affectedUrl: redactedTarget,
        layer: event.layer,
        severity: event.severity,
        timestamp: event.timestamp,
        timestampMs: Number.isNaN(timestampMs) ? Date.now() : timestampMs,
        isTopLevel: Boolean(event.isTopLevel),
        ...(event.method ? { method: event.method } : {}),
        ...(event.resourceType ? { resourceType: event.resourceType } : {}),
        isPolicyBlock: event.isPolicyBlock ?? true,
      };

      const budgetKind = budgetExhaustionKindFromReasonCode(event.reasonCode);
      if (budgetKind) {
        // Bound retained raw budget events in memory while preserving exact blockedAttempts counts.
        if (budgetPolicyEventCount < 40 || event.resourceType === 'script') {
          policyEvents.push(record);
          budgetPolicyEventCount += 1;
        }
        const usage = options.getBudgetUsage?.() ?? { requestsUsed: 0, bytesTransferred: 0 };
        const configuredMax =
          budgetKind === 'request_limit'
            ? (options.maxRequests ?? usage.requestsUsed)
            : (options.maxTransferBytes ?? usage.bytesTransferred);
        const countedUsage =
          budgetKind === 'request_limit' ? usage.requestsUsed : usage.bytesTransferred;
        const summary = budgetTracker.record({
          kind: budgetKind,
          configuredMax,
          countedUsage,
          affectedPageUrl: redactedRequested,
          resourceUrl: redactedTarget,
          timestamp: event.timestamp,
          impactSummary:
            budgetKind === 'request_limit'
              ? `Additional requests were stopped after reaching the configured limit of ${configuredMax} outgoing requests.`
              : `Additional data transfers were stopped after reaching the configured limit of ${configuredMax} bytes.`,
        });
        const existingFinding = budgetFindingByKind.get(budgetKind);
        if (existingFinding) {
          existingFinding.description = `${summary.impactSummary} (${summary.blockedAttempts} blocked attempt(s) across ${summary.affectedPages.length} page(s)).`;
          existingFinding.evidence = sanitizeEvidenceRecord({
            reasonCode: event.reasonCode,
            kind: budgetKind,
            configuredMax: summary.configuredMax,
            countedUsage: summary.countedUsage,
            blockedAttempts: summary.blockedAttempts,
            firstAffectedPage: summary.firstAffectedPage,
            affectedPages: summary.affectedPages,
            sampleResources: summary.sampleResources,
            firstTimestamp: summary.firstTimestamp,
            latestTimestamp: summary.latestTimestamp,
            impactSummary: summary.impactSummary,
            isConfirmedSiteDefect: false,
          });
          return;
        }
        const created = this.addFinding({
          module: 'policy-guard',
          category: 'resource_limit',
          classification: 'scan_limitation',
          severity: 'info',
          confidence: 'directly_observed',
          title: budgetExhaustionTitle(budgetKind),
          description: `${summary.impactSummary} (${summary.blockedAttempts} blocked attempt(s) across ${summary.affectedPages.length} page(s)).`,
          affectedUrl: redactedRequested,
          timestamp: event.timestamp,
          isConfirmedSiteDefect: false,
          evidence: {
            reasonCode: event.reasonCode,
            kind: budgetKind,
            configuredMax: summary.configuredMax,
            countedUsage: summary.countedUsage,
            blockedAttempts: summary.blockedAttempts,
            firstAffectedPage: summary.firstAffectedPage,
            affectedPages: summary.affectedPages,
            sampleResources: summary.sampleResources,
            firstTimestamp: summary.firstTimestamp,
            latestTimestamp: summary.latestTimestamp,
            impactSummary: summary.impactSummary,
            isConfirmedSiteDefect: false,
          },
        });
        budgetFindingByKind.set(budgetKind, created);
        return;
      }

      policyEvents.push(record);

      const dedupeKey = `${event.reasonCode}|${redactedTarget}`;
      if (policyBlockKeys.has(dedupeKey)) {
        return;
      }
      policyBlockKeys.add(dedupeKey);

      const titleMap: Record<string, string> = {
        METHOD_DISALLOWED: 'HTTP method blocked by observational policy',
        WEBSOCKET_BLOCKED: 'WebSocket connection blocked by scan policy',
        REDIRECT_OUT_OF_SCOPE: 'Redirect outside authorized host scope blocked',
        REDIRECT_LOOP: 'Redirect loop stopped by safety policy',
        REDIRECT_LIMIT_EXCEEDED: 'Maximum redirect count exceeded',
        URL_PRIVATE_IP_DISALLOWED: 'Non-public IP destination blocked by safety policy',
        URL_LOCAL_HOST_DISALLOWED: 'Localhost destination blocked by safety policy',
        URL_PORT_DISALLOWED: 'Disallowed port blocked by safety policy',
        URL_SCHEME_DISALLOWED: 'Disallowed URL scheme blocked by safety policy',
      };

      this.addFinding({
        module: 'policy-guard',
        category: 'policy_blocked',
        classification: record.isTopLevel ? 'scan_limitation' : 'informational',
        severity: event.severity,
        title: titleMap[event.reasonCode] ?? `Blocked by safety policy (${event.reasonCode})`,
        description: record.message,
        affectedUrl: redactedTarget,
        timestamp: event.timestamp,
        isConfirmedSiteDefect: false,
        evidence: {
          reasonCode: event.reasonCode,
          layer: event.layer,
          sourceUrl: redactedSource,
          isTopLevel: record.isTopLevel,
          ...(event.method ? { method: event.method } : {}),
          ...(event.resourceType ? { resourceType: event.resourceType } : {}),
          isConfirmedSiteDefect: false,
        },
      });
    },
    addTransportFailureEvent(event: TransportFailureEvent): void {
      const redactedTarget = redactSensitiveUrl(event.affectedUrl);
      const redactedSource = redactSensitiveUrl(event.sourceUrl);
      transportFailureUrls.add(redactedTarget);
      transportFailureUrls.add(redactedSource);

      const dedupeKey = `${event.errorKind}|${redactedTarget}`;
      if (transportFailureKeys.has(dedupeKey)) {
        return;
      }
      transportFailureKeys.add(dedupeKey);

      const isProxy = event.errorKind === 'proxy_error';
      const titleMap: Record<TransportFailureEvent['errorKind'], string> = {
        proxy_error: 'Proxy connection failed during navigation',
        timeout: 'Navigation request timed out',
        dns_failure: 'Domain DNS resolution failed',
        tls_error: 'TLS certificate verification failed',
        connection_failure: 'Navigation connection failed before response',
      };
      const descPrefix = isProxy
        ? 'SiteLens QA local guard proxy connection ended before receiving an upstream response. This is a scanner/transport limitation, not a confirmed website defect.'
        : event.errorKind === 'timeout'
          ? 'The navigation request timed out before receiving a response.'
          : event.errorKind === 'dns_failure'
            ? 'DNS lookup failed before connecting to the target host.'
            : event.errorKind === 'tls_error'
              ? 'TLS certificate verification failed. SiteLens QA does not bypass invalid certificates.'
              : 'The connection ended before a complete HTTP response was received; cause is ambiguous and not confirmed as a website defect.';

      this.addFinding({
        module: 'page-load',
        category: isProxy ? 'proxy_error' : 'navigation',
        classification: 'scan_limitation',
        severity: 'info',
        confidence: isProxy ? 'directly_observed' : 'requires_manual_verification',
        title: titleMap[event.errorKind],
        description: `${descPrefix} Detail: ${sanitizeEvidenceText(event.message)}`,
        affectedUrl: redactedTarget,
        timestamp: event.timestamp,
        isConfirmedSiteDefect: false,
        evidence: {
          errorKind: event.errorKind,
          layer: event.layer,
          sourceUrl: redactedSource,
          isTopLevel: event.isTopLevel,
          isPolicyBlock: false,
          ...(event.resourceType ? { resourceType: event.resourceType } : {}),
          transportMessage: sanitizeEvidenceText(event.message),
          isConfirmedSiteDefect: false,
        },
      });
    },
    addRedirectHop(hop: RedirectHop): void {
      redirectChain.push({
        fromUrl: redactSensitiveUrl(hop.fromUrl),
        toUrl: redactSensitiveUrl(hop.toUrl),
        statusCode: hop.statusCode,
      });
    },
    addLimitation(limitation: ScanLimitation): void {
      limitationsMap.set(limitation.code, {
        ...limitation,
        message: sanitizeEvidenceText(limitation.message),
      });
    },
    markNetworkErrorUrl(url: string): void {
      networkFailedUrls.add(redactSensitiveUrl(url));
    },
    hasNetworkErrorForUrl(url: string): boolean {
      return networkFailedUrls.has(redactSensitiveUrl(url));
    },
    hasPolicyBlockForUrl(url: string): boolean {
      return policyBlockedUrls.has(redactSensitiveUrl(url));
    },
    markRedirectHandoffUrl(url: string): void {
      const key = redactSensitiveUrl(url);
      redirectHandoffCounts.set(key, (redirectHandoffCounts.get(key) ?? 0) + 1);
    },
    consumeRedirectHandoffUrl(url: string): boolean {
      const key = redactSensitiveUrl(url);
      const count = redirectHandoffCounts.get(key) ?? 0;
      if (count <= 0) {
        return false;
      }
      if (count === 1) redirectHandoffCounts.delete(key);
      else redirectHandoffCounts.set(key, count - 1);
      return true;
    },
    markRestrictedOrRateLimited(): void {
      restrictedOrRateLimited = true;
    },
    hasRestrictedOrRateLimited(): boolean {
      return restrictedOrRateLimited;
    },
    attachScreenshotToFindings(artifactId: string): void {
      for (const finding of findings) {
        if (finding.module !== 'screenshot') {
          finding.screenshotArtifactId = artifactId;
        }
      }
    },
  };
}
