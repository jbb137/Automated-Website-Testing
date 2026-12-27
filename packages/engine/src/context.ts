import { randomUUID } from 'node:crypto';
import type { Finding, FindingCategory, FindingModule, FindingSeverity } from '@sitelens/shared';

export interface PendingFindingInput {
  module: FindingModule;
  category: FindingCategory;
  severity: FindingSeverity;
  title: string;
  description: string;
  affectedUrl: string;
  evidence: Record<string, unknown>;
  timestamp?: string;
}

export interface RunContext {
  readonly runId: string;
  readonly requestedUrl: string;
  readonly findings: Finding[];
  readonly networkFailedUrls: Set<string>;
  addFinding(input: PendingFindingInput): Finding;
  markNetworkErrorUrl(url: string): void;
  hasNetworkErrorForUrl(url: string): boolean;
  attachScreenshotToFindings(artifactId: string): void;
}

export function createRunContext(runId: string, requestedUrl: string): RunContext {
  const findings: Finding[] = [];
  const networkFailedUrls = new Set<string>();

  return {
    runId,
    requestedUrl,
    findings,
    networkFailedUrls,
    addFinding(input: PendingFindingInput): Finding {
      const finding: Finding = {
        id: randomUUID(),
        runId,
        module: input.module,
        category: input.category,
        severity: input.severity,
        title: input.title,
        description: input.description,
        affectedUrl: input.affectedUrl,
        evidence: input.evidence,
        timestamp: input.timestamp ?? new Date().toISOString(),
        screenshotArtifactId: null,
      };
      findings.push(finding);
      return finding;
    },
    markNetworkErrorUrl(url: string): void {
      networkFailedUrls.add(url);
    },
    hasNetworkErrorForUrl(url: string): boolean {
      return networkFailedUrls.has(url);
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
