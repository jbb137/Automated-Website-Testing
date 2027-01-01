import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import {
  AccessibilityRunPayloadSchema,
  CrawlGroupsPayloadSchema,
  CrawlLinksPayloadSchema,
  CrawlPageRecordSchema,
  CrossBrowserRunPayloadSchema,
  PerformanceRunPayloadSchema,
  ResponsiveRunPayloadSchema,
  RunRecordSchema,
  UuidSchema,
  toRunSummary,
  type AccessibilityRunPayload,
  type ArtifactMetadata,
  type CrawlGroupsPayload,
  type CrawlLinksPayload,
  type CrawlPageRecord,
  type CrossBrowserRunPayload,
  type PerformanceRunPayload,
  type ResponsiveRunPayload,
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
  private readonly crawlPagesDir: string;
  private readonly writeQueues = new Map<string, Promise<void>>();

  constructor(dataDir: string) {
    const rootDir = resolve(dataDir);
    this.runsDir = join(rootDir, 'runs');
    this.artifactsDir = join(rootDir, 'artifacts');
    this.crawlPagesDir = join(rootDir, 'crawl-pages');
  }

  private async ensureDirectories(): Promise<void> {
    await mkdir(this.runsDir, { recursive: true });
    await mkdir(this.artifactsDir, { recursive: true });
    await mkdir(this.crawlPagesDir, { recursive: true });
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

  async listRawRuns(): Promise<RunRecord[]> {
    await this.ensureDirectories();
    const entries = await readdir(this.runsDir);
    const records: RunRecord[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const idCandidate = entry.slice(0, -'.json'.length);
      if (!UuidSchema.safeParse(idCandidate).success) continue;
      try {
        const raw = await readFile(this.resolveSafeChild(this.runsDir, entry), 'utf8');
        records.push(RunRecordSchema.parse(JSON.parse(raw)));
      } catch {
        // Ignore unreadable records during recovery scan.
      }
    }
    return records;
  }

  async saveCrawlPage(page: CrawlPageRecord): Promise<void> {
    assertSafeUuid(page.runId, 'runId');
    assertSafeUuid(page.pageId, 'pageId');
    const validated = CrawlPageRecordSchema.parse(page);
    await this.enqueueWrite(`${validated.runId}:${validated.pageId}`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(
        this.crawlPagesDir,
        validated.runId,
        `${validated.pageId}.json`,
      );
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getCrawlPage(runId: string, pageId: string): Promise<CrawlPageRecord | null> {
    assertSafeUuid(runId, 'runId');
    assertSafeUuid(pageId, 'pageId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, `${pageId}.json`);
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return CrawlPageRecordSchema.parse(JSON.parse(raw));
  }

  async saveCrawlLinks(payload: CrawlLinksPayload): Promise<void> {
    assertSafeUuid(payload.runId, 'runId');
    const validated = CrawlLinksPayloadSchema.parse(payload);
    await this.enqueueWrite(`${validated.runId}:links`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(this.crawlPagesDir, validated.runId, 'links.json');
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getCrawlLinks(runId: string): Promise<CrawlLinksPayload | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, 'links.json');
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return CrawlLinksPayloadSchema.parse(JSON.parse(raw));
  }

  async saveCrawlGroups(payload: CrawlGroupsPayload): Promise<void> {
    assertSafeUuid(payload.runId, 'runId');
    const validated = CrawlGroupsPayloadSchema.parse(payload);
    await this.enqueueWrite(`${validated.runId}:groups`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(this.crawlPagesDir, validated.runId, 'groups.json');
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getCrawlGroups(runId: string): Promise<CrawlGroupsPayload | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, 'groups.json');
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return CrawlGroupsPayloadSchema.parse(JSON.parse(raw));
  }

  async saveAccessibilityReport(payload: AccessibilityRunPayload): Promise<void> {
    assertSafeUuid(payload.runId, 'runId');
    const validated = AccessibilityRunPayloadSchema.parse(payload);
    await this.enqueueWrite(`${validated.runId}:accessibility`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(
        this.crawlPagesDir,
        validated.runId,
        'accessibility.json',
      );
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getAccessibilityReport(runId: string): Promise<AccessibilityRunPayload | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, 'accessibility.json');
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return AccessibilityRunPayloadSchema.parse(JSON.parse(raw));
  }

  async saveResponsiveReport(payload: ResponsiveRunPayload): Promise<void> {
    assertSafeUuid(payload.runId, 'runId');
    const validated = ResponsiveRunPayloadSchema.parse(payload);
    await this.enqueueWrite(`${validated.runId}:responsive`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(
        this.crawlPagesDir,
        validated.runId,
        'responsive.json',
      );
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getResponsiveReport(runId: string): Promise<ResponsiveRunPayload | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, 'responsive.json');
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return ResponsiveRunPayloadSchema.parse(JSON.parse(raw));
  }

  async saveCrossBrowserReport(payload: CrossBrowserRunPayload): Promise<void> {
    assertSafeUuid(payload.runId, 'runId');
    const validated = CrossBrowserRunPayloadSchema.parse(payload);
    await this.enqueueWrite(`${validated.runId}:cross-browser`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(
        this.crawlPagesDir,
        validated.runId,
        'cross-browser.json',
      );
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getCrossBrowserReport(runId: string): Promise<CrossBrowserRunPayload | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, 'cross-browser.json');
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return CrossBrowserRunPayloadSchema.parse(JSON.parse(raw));
  }

  async savePerformanceReport(payload: PerformanceRunPayload): Promise<void> {
    assertSafeUuid(payload.runId, 'runId');
    const validated = PerformanceRunPayloadSchema.parse(payload);
    await this.enqueueWrite(`${validated.runId}:performance`, async () => {
      await this.ensureDirectories();
      const dir = this.resolveSafeChild(this.crawlPagesDir, validated.runId);
      await mkdir(dir, { recursive: true });
      const targetPath = this.resolveSafeChild(
        this.crawlPagesDir,
        validated.runId,
        'performance.json',
      );
      await this.writeJsonAtomic(targetPath, validated);
    });
  }

  async getPerformanceReport(runId: string): Promise<PerformanceRunPayload | null> {
    assertSafeUuid(runId, 'runId');
    await this.ensureDirectories();
    const targetPath = this.resolveSafeChild(this.crawlPagesDir, runId, 'performance.json');
    if (!existsSync(targetPath)) {
      return null;
    }
    const raw = await readFile(targetPath, 'utf8');
    return PerformanceRunPayloadSchema.parse(JSON.parse(raw));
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
