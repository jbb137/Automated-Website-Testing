import type { ArtifactMetadata, RunRecord, RunSummary } from '@sitelens/shared';

export interface SaveScreenshotInput {
  runId: string;
  artifactId: string;
  buffer: Buffer;
  width: number;
  height: number;
  capturedAt: string;
}

export interface RunRepository {
  createRun(run: RunRecord): Promise<void>;
  updateRun(run: RunRecord): Promise<void>;
  getRun(runId: string): Promise<RunRecord | null>;
  listRuns(): Promise<RunSummary[]>;
  saveScreenshotArtifact(input: SaveScreenshotInput): Promise<ArtifactMetadata>;
  resolveArtifactFilePath(runId: string, artifactId: string): Promise<string | null>;
}
