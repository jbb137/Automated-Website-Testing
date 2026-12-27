import { randomUUID } from 'node:crypto';
import {
  countSeverities,
  emptySeverityCounts,
  getDemoTargetById,
  resolveDemoTargetUrl,
  type ArtifactMetadata,
  type DemoTargetId,
  type RunRecord,
  type RunSummary,
} from '@sitelens/shared';
import { runWebsiteScan, type EngineRunInput, type EngineRunResult } from '@sitelens/engine';
import { HttpError } from '../middleware/error-handler.js';
import type { RunRepository } from '../storage/repository.js';

export type ScanExecutor = (input: EngineRunInput) => Promise<EngineRunResult>;

export interface RunServiceOptions {
  repository: RunRepository;
  demoSiteOrigin: string;
  navigationTimeoutMs: number;
  screenshotTimeoutMs: number;
  runTimeoutMs: number;
  scanExecutor?: ScanExecutor;
}

export class RunService {
  private readonly repository: RunRepository;
  private readonly demoSiteOrigin: string;
  private readonly navigationTimeoutMs: number;
  private readonly screenshotTimeoutMs: number;
  private readonly runTimeoutMs: number;
  private readonly scanExecutor: ScanExecutor;
  private activeRunId: string | null = null;
  private activeRunPromise: Promise<void> | null = null;

  constructor(options: RunServiceOptions) {
    this.repository = options.repository;
    this.demoSiteOrigin = options.demoSiteOrigin;
    this.navigationTimeoutMs = options.navigationTimeoutMs;
    this.screenshotTimeoutMs = options.screenshotTimeoutMs;
    this.runTimeoutMs = options.runTimeoutMs;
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

  async startDemoRun(targetId: DemoTargetId): Promise<RunRecord> {
    if (this.activeRunId !== null) {
      throw new HttpError(
        409,
        'SCAN_IN_PROGRESS',
        'Another scan is currently executing. Wait for it to finish before starting a new one.',
        { activeRunId: this.activeRunId },
      );
    }

    const target = getDemoTargetById(targetId);
    const targetUrl = resolveDemoTargetUrl(targetId, this.demoSiteOrigin);
    const runId = randomUUID();
    const createdAt = new Date().toISOString();

    const initialRun: RunRecord = {
      id: runId,
      targetId: target.id,
      targetName: target.name,
      targetUrl,
      isControlledFixture: true,
      executionStatus: 'queued',
      siteOutcome: null,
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
      },
      findings: [],
      findingCount: 0,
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

    this.activeRunPromise = this.executeRunInBackground(initialRun);
    return initialRun;
  }

  private async executeRunInBackground(initialRun: RunRecord): Promise<void> {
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
        targetUrl: initialRun.targetUrl,
        navigationTimeoutMs: this.navigationTimeoutMs,
        screenshotTimeoutMs: this.screenshotTimeoutMs,
        runTimeoutMs: this.runTimeoutMs,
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
            severity: 'high',
            title: 'Failed to persist screenshot evidence',
            description: 'Screenshot was captured but could not be written to local storage.',
            affectedUrl: initialRun.targetUrl,
            evidence: { errorMessage: message.slice(0, 500) },
            timestamp: new Date().toISOString(),
            screenshotArtifactId: null,
          });
          if (engineResult.executionStatus === 'completed') {
            siteOutcome = 'inconclusive';
          }
        }
      }

      const finalRun: RunRecord = {
        ...latestRun,
        executionStatus: engineResult.executionStatus,
        siteOutcome,
        currentStep:
          engineResult.executionStatus === 'engine_error'
            ? 'Stopped due to engine error'
            : 'Scan completed',
        startedAt: engineResult.startedAt,
        completedAt: engineResult.completedAt,
        totalDurationMs: engineResult.totalDurationMs,
        page: engineResult.page,
        findings,
        findingCount: findings.length,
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
