import { randomUUID } from 'node:crypto';
import {
  DEFAULT_EXTERNAL_SCAN_LIMITS,
  countClassifications,
  countSeverities,
  emptyClassificationCounts,
  emptySeverityCounts,
  getDemoTargetById,
  redactSensitiveUrl,
  resolveDemoTargetUrl,
  type ArtifactMetadata,
  type DemoTargetId,
  type RunRecord,
  type RunSummary,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';
import {
  DEFAULT_DEMO_OBSERVATION_MS,
  runWebsiteScan,
  validateExternalUrlWithDns,
  type DnsLookupFn,
  type EngineRunInput,
  type EngineRunResult,
  type UrlPolicyMode,
} from '@sitelens/engine';
import { HttpError } from '../middleware/error-handler.js';
import type { RunRepository } from '../storage/repository.js';

export type ScanExecutor = (input: EngineRunInput) => Promise<EngineRunResult>;

export interface RunServiceOptions {
  repository: RunRepository;
  demoSiteOrigin: string;
  navigationTimeoutMs: number;
  screenshotTimeoutMs: number;
  runTimeoutMs: number;
  externalScanEnabled?: boolean;
  externalScanLimits?: ScanLimitsSnapshot;
  lookupFn?: DnsLookupFn;
  scanExecutor?: ScanExecutor;
}

export class RunService {
  private readonly repository: RunRepository;
  private readonly demoSiteOrigin: string;
  private readonly navigationTimeoutMs: number;
  private readonly screenshotTimeoutMs: number;
  private readonly runTimeoutMs: number;
  private readonly externalScanEnabled: boolean;
  private readonly externalScanLimits: ScanLimitsSnapshot;
  private readonly lookupFn: DnsLookupFn | undefined;
  private readonly scanExecutor: ScanExecutor;
  private activeRunId: string | null = null;
  private activeRunPromise: Promise<void> | null = null;

  constructor(options: RunServiceOptions) {
    this.repository = options.repository;
    this.demoSiteOrigin = options.demoSiteOrigin;
    this.navigationTimeoutMs = options.navigationTimeoutMs;
    this.screenshotTimeoutMs = options.screenshotTimeoutMs;
    this.runTimeoutMs = options.runTimeoutMs;
    this.externalScanEnabled = options.externalScanEnabled ?? true;
    this.externalScanLimits = options.externalScanLimits ?? {
      navigationTimeoutMs: DEFAULT_EXTERNAL_SCAN_LIMITS.navigationTimeoutMs,
      observationWindowMs: DEFAULT_EXTERNAL_SCAN_LIMITS.observationWindowMs,
      runTimeoutMs: DEFAULT_EXTERNAL_SCAN_LIMITS.runTimeoutMs,
      maxRedirects: DEFAULT_EXTERNAL_SCAN_LIMITS.maxRedirects,
      maxRequests: DEFAULT_EXTERNAL_SCAN_LIMITS.maxRequests,
      maxTransferBytes: DEFAULT_EXTERNAL_SCAN_LIMITS.maxTransferBytes,
      allowedMethods: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods],
      allowedPorts: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
    };
    this.lookupFn = options.lookupFn;
    this.scanExecutor = options.scanExecutor ?? runWebsiteScan;
  }

  getActiveRunId(): string | null {
    return this.activeRunId;
  }

  async waitForIdle(): Promise<void> {
    if (this.activeRunPromise) {
      await this.activeRunPromise;
    }
  }

  private assertNoActiveRun(): void {
    if (this.activeRunId !== null) {
      throw new HttpError(
        409,
        'SCAN_IN_PROGRESS',
        'Another scan is currently executing. Wait for it to finish before starting a new one.',
        { activeRunId: this.activeRunId },
      );
    }
  }

  async startDemoRun(targetId: DemoTargetId): Promise<RunRecord> {
    this.assertNoActiveRun();

    const target = getDemoTargetById(targetId);
    const targetUrl = resolveDemoTargetUrl(targetId, this.demoSiteOrigin);
    const runId = randomUUID();
    const createdAt = new Date().toISOString();
    const demoLimits: ScanLimitsSnapshot = {
      ...this.externalScanLimits,
      navigationTimeoutMs: this.navigationTimeoutMs,
      observationWindowMs: DEFAULT_DEMO_OBSERVATION_MS,
      runTimeoutMs: this.runTimeoutMs,
    };

    const initialRun: RunRecord = {
      id: runId,
      sourceType: 'demo_fixture',
      targetId: target.id,
      targetName: target.name,
      targetUrl,
      isControlledFixture: true,
      authorizationConfirmed: false,
      executionStatus: 'queued',
      siteOutcome: null,
      inspectionCoverage: 'legacy_unknown',
      coverageSummary: null,
      renderSignals: null,
      currentStep: 'Queued for browser execution',
      createdAt,
      startedAt: null,
      completedAt: null,
      totalDurationMs: null,
      page: {
        requestedUrl: targetUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs: null,
        observationDurationMs: 0,
        redirectCount: 0,
      },
      redirectChain: [],
      scanLimits: demoLimits,
      limitations: [],
      findings: [],
      findingCount: 0,
      classificationCounts: emptyClassificationCounts(),
      severityCounts: emptySeverityCounts(),
      artifacts: [],
      engineError: null,
    };

    // Reserve the lock before the first await so concurrent requests cannot race past it.
    this.activeRunId = runId;
    try {
      await this.repository.createRun(initialRun);
    } catch (error) {
      this.activeRunId = null;
      throw error;
    }

    this.activeRunPromise = this.executeRunInBackground(
      initialRun,
      targetUrl,
      'allow_demo_origin',
      demoLimits,
    );
    return initialRun;
  }

  async startExternalUrlRun(rawUrl: string, authorized: boolean): Promise<RunRecord> {
    if (!this.externalScanEnabled) {
      throw new HttpError(
        503,
        'EXTERNAL_SCANS_DISABLED',
        'External website scanning is currently disabled by server configuration.',
      );
    }

    if (!authorized) {
      throw new HttpError(
        400,
        'AUTHORIZATION_REQUIRED',
        'You must confirm that you own or have explicit permission to scan this website.',
      );
    }

    this.assertNoActiveRun();

    // Synchronous pre-flight validation + DNS check before queueing or launching Chromium.
    const validation = await validateExternalUrlWithDns(rawUrl, {
      allowedPorts: this.externalScanLimits.allowedPorts,
      lookupFn: this.lookupFn,
    });

    if (!validation.ok) {
      throw new HttpError(400, 'URL_POLICY_REJECTED', validation.reason, {
        reasonCode: validation.code,
      });
    }

    // Re-check lock after DNS await so two simultaneous external requests cannot race.
    this.assertNoActiveRun();

    const runId = randomUUID();
    const createdAt = new Date().toISOString();
    const redactedTargetUrl = redactSensitiveUrl(validation.url.toString());

    const initialRun: RunRecord = {
      id: runId,
      sourceType: 'custom_url',
      targetId: null,
      targetName: validation.hostname,
      targetUrl: redactedTargetUrl,
      isControlledFixture: false,
      authorizationConfirmed: true,
      executionStatus: 'queued',
      siteOutcome: null,
      inspectionCoverage: 'legacy_unknown',
      coverageSummary: null,
      renderSignals: null,
      currentStep: 'Queued for guarded external browser scan',
      createdAt,
      startedAt: null,
      completedAt: null,
      totalDurationMs: null,
      page: {
        requestedUrl: redactedTargetUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs: null,
        observationDurationMs: 0,
        redirectCount: 0,
      },
      redirectChain: [],
      scanLimits: this.externalScanLimits,
      limitations: [],
      findings: [],
      findingCount: 0,
      classificationCounts: emptyClassificationCounts(),
      severityCounts: emptySeverityCounts(),
      artifacts: [],
      engineError: null,
    };

    this.activeRunId = runId;
    try {
      await this.repository.createRun(initialRun);
    } catch (error) {
      this.activeRunId = null;
      throw error;
    }

    this.activeRunPromise = this.executeRunInBackground(
      initialRun,
      validation.url.toString(),
      'strict_public',
      this.externalScanLimits,
    );
    return initialRun;
  }

  private async executeRunInBackground(
    initialRun: RunRecord,
    executionUrl: string,
    urlPolicy: UrlPolicyMode,
    limits: ScanLimitsSnapshot,
  ): Promise<void> {
    const startedAt = new Date().toISOString();
    let latestRun: RunRecord = {
      ...initialRun,
      executionStatus: 'running',
      startedAt,
      currentStep: 'Starting testing engine',
    };

    let finished = false;
    const persistStep = (step: string) => {
      if (finished) {
        return;
      }
      latestRun = { ...latestRun, currentStep: step };
      void this.repository.updateRun(latestRun).catch((err: unknown) => {
        console.warn('[api] Failed to persist step update:', err);
      });
    };

    try {
      await this.repository.updateRun(latestRun);

      const engineResult = await this.scanExecutor({
        runId: initialRun.id,
        targetUrl: executionUrl,
        urlPolicy,
        navigationTimeoutMs: limits.navigationTimeoutMs,
        observationWindowMs: limits.observationWindowMs,
        screenshotTimeoutMs: this.screenshotTimeoutMs,
        runTimeoutMs: limits.runTimeoutMs,
        limits,
        lookupFn: this.lookupFn,
        onStep: persistStep,
      });

      finished = true;

      const artifacts: ArtifactMetadata[] = [];
      const findings = [...engineResult.findings];
      let siteOutcome = engineResult.siteOutcome;

      if (engineResult.screenshot) {
        try {
          const savedArtifact = await this.repository.saveScreenshotArtifact({
            runId: initialRun.id,
            artifactId: engineResult.screenshot.id,
            buffer: engineResult.screenshot.buffer,
            width: engineResult.screenshot.width,
            height: engineResult.screenshot.height,
            capturedAt: engineResult.screenshot.capturedAt,
          });
          artifacts.push(savedArtifact);
        } catch (storageError: unknown) {
          const message =
            storageError instanceof Error ? storageError.message : String(storageError);
          findings.push({
            id: randomUUID(),
            runId: initialRun.id,
            module: 'screenshot',
            category: 'evidence_error',
            classification: 'scan_limitation',
            severity: 'high',
            title: 'Failed to persist screenshot evidence',
            description: 'Screenshot was captured but could not be written to local storage.',
            affectedUrl: initialRun.targetUrl,
            evidence: { errorMessage: message.slice(0, 500) },
            groupingReason: null,
            relatedEvents: [],
            isConfirmedSiteDefect: false,
            timestamp: new Date().toISOString(),
            screenshotArtifactId: null,
          });
          if (engineResult.executionStatus === 'completed') {
            siteOutcome = findings.some((f) => f.classification === 'detected_issue')
              ? 'issues_found'
              : 'inconclusive';
          }
        }
      }

      const finalRun: RunRecord = {
        ...latestRun,
        executionStatus: engineResult.executionStatus,
        siteOutcome,
        inspectionCoverage: engineResult.inspectionCoverage,
        coverageSummary: engineResult.coverageSummary,
        renderSignals: engineResult.renderSignals,
        currentStep:
          engineResult.executionStatus === 'engine_error'
            ? 'Stopped due to engine error'
            : 'Scan completed',
        startedAt: engineResult.startedAt,
        completedAt: engineResult.completedAt,
        totalDurationMs: engineResult.totalDurationMs,
        page: engineResult.page,
        redirectChain: engineResult.redirectChain,
        scanLimits: engineResult.scanLimits,
        limitations: engineResult.limitations,
        findings,
        findingCount: findings.length,
        classificationCounts: countClassifications(findings),
        severityCounts: countSeverities(findings),
        artifacts,
        engineError: engineResult.engineError,
      };

      await this.repository.updateRun(finalRun);
    } catch (error: unknown) {
      finished = true;
      const completedAt = new Date().toISOString();
      const message = error instanceof Error ? error.message : String(error);
      const failedRun: RunRecord = {
        ...latestRun,
        executionStatus: 'engine_error',
        siteOutcome: null,
        inspectionCoverage: 'unusable',
        coverageSummary: 'Testing engine orchestration stopped due to an unexpected API error.',
        currentStep: 'Stopped due to unexpected API error',
        completedAt,
        totalDurationMs: Date.now() - Date.parse(startedAt),
        engineError: {
          code: 'API_ORCHESTRATION_ERROR',
          message: message.slice(0, 1000),
          timestamp: completedAt,
        },
      };
      await this.repository.updateRun(failedRun).catch((persistErr: unknown) => {
        console.error('[api] Failed to persist engine_error record:', persistErr);
      });
    } finally {
      this.activeRunId = null;
      this.activeRunPromise = null;
    }
  }

  async listRuns(): Promise<RunSummary[]> {
    return this.repository.listRuns();
  }

  async getRun(runId: string): Promise<RunRecord | null> {
    return this.repository.getRun(runId);
  }

  async getArtifactFilePath(runId: string, artifactId: string): Promise<string | null> {
    const run = await this.repository.getRun(runId);
    if (!run) {
      return null;
    }
    const hasArtifact = run.artifacts.some((artifact) => artifact.id === artifactId);
    if (!hasArtifact) {
      return null;
    }
    return this.repository.resolveArtifactFilePath(runId, artifactId);
  }
}
