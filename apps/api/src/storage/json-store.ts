import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import {
  RunRecordSchema,
  UuidSchema,
  toRunSummary,
  type ArtifactMetadata,
  type RunRecord,
  type RunSummary,
} from '@sitelens/shared';
import type { RunRepository, SaveScreenshotInput } from './repository.js';

function assertSafeUuid(value: string, label: string): void {
  const parsed = UuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid ${label}: must be a UUID.`);
  }
}

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

async function renameWithWindowsRetry(tempPath: string, targetPath: string): Promise<void> {
  const maxAttempts = 8;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await rename(tempPath, targetPath);
      return;
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (attempt < maxAttempts && code !== undefined && TRANSIENT_RENAME_CODES.has(code)) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 15));
        continue;
      }
      throw error;
    }
  }
}

export class JsonRunRepository implements RunRepository {
  private readonly runsDir: string;
  private readonly artifactsDir: string;
  private readonly writeQueues = new Map<string, Promise<void>>();

  constructor(dataDir: string) {
    const rootDir = resolve(dataDir);
    this.runsDir = join(rootDir, 'runs');
    this.artifactsDir = join(rootDir, 'artifacts');
  }

  private async ensureDirectories(): Promise<void> {
    await mkdir(this.runsDir, { recursive: true });
    await mkdir(this.artifactsDir, { recursive: true });
  }

  private resolveSafeChild(baseDir: string, ...segments: string[]): string {
    const resolvedBase = resolve(baseDir);
    const target = resolve(resolvedBase, ...segments);
    if (!target.startsWith(`${resolvedBase}${sep}`)) {
      throw new Error('Resolved path escapes allowed storage directory.');
    }
    return target;
  }

  private async enqueueWrite(runId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.writeQueues.get(runId) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.writeQueues.set(runId, next);
    try {
      await next;
    } finally {
      if (this.writeQueues.get(runId) === next) {
        this.writeQueues.delete(runId);
      }
    }
  }

  private async writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    const serialized = JSON.stringify(data, null, 2);
    try {
      await writeFile(tempPath, serialized, 'utf8');
      await renameWithWindowsRetry(tempPath, filePath);
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }

  async createRun(run: RunRecord): Promise<void> {
    await this.updateRun(run);
  }

  async updateRun(run: RunRecord): Promise<void> {
    assertSafeUuid(run.id, 'runId');
    const validated = RunRecordSchema.parse(run);
    await this.enqueueWrite(validated.id, async () => {
      await this.ensureDirectories();
      const targetPath = this.resolveSafeChild(this.runsDir, `${validated.id}.json`);
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getRun(runId: string): Promise<RunRecord | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.runsDir, `${runId}.json`);
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return RunRecordSchema.parse(JSON.parse(raw));
  }

  async listRuns(): Promise<RunSummary[]> {
    await this.ensureDirectories();
    const entries = await readdir(this.runsDir);
    const records: RunRecord[] = [];

    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const idCandidate = entry.slice(0, -'.json'.length);
      if (!UuidSchema.safeParse(idCandidate).success) {
        continue;
      }
      try {
        const raw = await readFile(this.resolveSafeChild(this.runsDir, entry), 'utf8');
        records.push(RunRecordSchema.parse(JSON.parse(raw)));
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[storage] Skipping unreadable run record ${entry}: ${message}`);
      }
    }

    records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return records.map(toRunSummary);
  }

  async saveScreenshotArtifact(input: SaveScreenshotInput): Promise<ArtifactMetadata> {
    assertSafeUuid(input.runId, 'runId');
    assertSafeUuid(input.artifactId, 'artifactId');
    await this.ensureDirectories();

    const runArtifactDir = this.resolveSafeChild(this.artifactsDir, input.runId);
    await mkdir(runArtifactDir, { recursive: true });

    const fileName = `${input.artifactId}.png`;
    const filePath = this.resolveSafeChild(this.artifactsDir, input.runId, fileName);
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, input.buffer);
      await renameWithWindowsRetry(tempPath, filePath);
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }

    return {
      id: input.artifactId,
      runId: input.runId,
      kind: 'screenshot',
      mimeType: 'image/png',
      fileName,
      sizeBytes: input.buffer.byteLength,
      width: input.width,
      height: input.height,
      capturedAt: input.capturedAt,
      url: `/api/runs/${input.runId}/artifacts/${input.artifactId}`,
    };
  }

  async resolveArtifactFilePath(runId: string, artifactId: string): Promise<string | null> {
    assertSafeUuid(runId, 'runId');
    assertSafeUuid(artifactId, 'artifactId');
    const filePath = this.resolveSafeChild(this.artifactsDir, runId, `${artifactId}.png`);
    if (!existsSync(filePath)) {
      return null;
    }
    return filePath;
  }
}
