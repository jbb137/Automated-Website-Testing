import type {
  AccessibilityRunPayload,
  ArtifactMetadata,
  CrawlGroupsPayload,
  CrawlLinksPayload,
  CrawlPageRecord,
  CrossBrowserRunPayload,
  PerformanceRunPayload,
  ResponsiveRunPayload,
  RunRecord,
  RunSummary,
} from '@sitelens/shared';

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
  listRawRuns?(): Promise<RunRecord[]>;
  saveCrawlPage(page: CrawlPageRecord): Promise<void>;
  getCrawlPage(runId: string, pageId: string): Promise<CrawlPageRecord | null>;
  saveCrawlLinks(payload: CrawlLinksPayload): Promise<void>;
  getCrawlLinks(runId: string): Promise<CrawlLinksPayload | null>;
  saveCrawlGroups(payload: CrawlGroupsPayload): Promise<void>;
  getCrawlGroups(runId: string): Promise<CrawlGroupsPayload | null>;
  saveAccessibilityReport(payload: AccessibilityRunPayload): Promise<void>;
  getAccessibilityReport(runId: string): Promise<AccessibilityRunPayload | null>;
  saveResponsiveReport(payload: ResponsiveRunPayload): Promise<void>;
  getResponsiveReport(runId: string): Promise<ResponsiveRunPayload | null>;
  saveCrossBrowserReport(payload: CrossBrowserRunPayload): Promise<void>;
  getCrossBrowserReport(runId: string): Promise<CrossBrowserRunPayload | null>;
  savePerformanceReport(payload: PerformanceRunPayload): Promise<void>;
  getPerformanceReport(runId: string): Promise<PerformanceRunPayload | null>;
  saveScreenshotArtifact(input: SaveScreenshotInput): Promise<ArtifactMetadata>;
  resolveArtifactFilePath(runId: string, artifactId: string): Promise<string | null>;
}
