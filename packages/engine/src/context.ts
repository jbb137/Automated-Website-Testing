import { randomUUID } from 'node:crypto';
import {
  redactSensitiveUrl,
  sanitizeEvidenceRecord,
  sanitizeEvidenceText,
  type Finding,
  type FindingCategory,
  type FindingClassification,
  type FindingConfidence,
  type FindingModule,
  type FindingSeverity,
  type FrameContext,
  type RedirectHop,
  type ScanLimitation,
} from '@sitelens/shared';
import type { PolicyBlockRecord } from './correlation.js';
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

export interface RunContext {
  readonly runId: string;
  readonly requestedUrl: string;
  readonly findings: Finding[];
  readonly policyEvents: PolicyBlockRecord[];
  readonly networkFailedUrls: Set<string>;
  readonly policyBlockedUrls: Set<string>;
  readonly redirectChain: RedirectHop[];
  readonly limitations: ScanLimitation[];
  addFinding(input: PendingFindingInput): Finding;
  addPolicyBlockEvent(event: PolicyBlockEvent): void;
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

export function createRunContext(runId: string, requestedUrl: string): RunContext {
  const redactedRequested = redactSensitiveUrl(requestedUrl);
  const findings: Finding[] = [];
  const policyEvents: PolicyBlockRecord[] = [];
  const networkFailedUrls = new Set<string>();
  const policyBlockedUrls = new Set<string>();
  const redirectHandoffCounts = new Map<string, number>();
  const policyBlockKeys = new Set<string>();
  const redirectChain: RedirectHop[] = [];
  const limitationsMap = new Map<string, ScanLimitation>();
  let restrictedOrRateLimited = false;

  const getLimitations = (): ScanLimitation[] => Array.from(limitationsMap.values());

  return {
    runId,
    requestedUrl: redactedRequested,
    findings,
    policyEvents,
    networkFailedUrls,
    policyBlockedUrls,
    redirectChain,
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
      };
      policyEvents.push(record);

      const dedupeKey = `${event.reasonCode}|${redactedTarget}`;
      if (policyBlockKeys.has(dedupeKey)) {
        return;
      }
      policyBlockKeys.add(dedupeKey);

      const titleMap: Record<string, string> = {
        METHOD_DISALLOWED: 'HTTP method blocked by observational policy',
        WEBSOCKET_BLOCKED: 'WebSocket connection blocked by scan policy',
        REQUEST_LIMIT_EXCEEDED: 'Outgoing request limit reached',
        TRANSFER_LIMIT_EXCEEDED: 'Total transfer byte limit reached',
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
