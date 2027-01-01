import {
  AccessibilityRunPayloadSchema,
  ApiErrorResponseSchema,
  BrowsersResponseSchema,
  CrawlGroupsPayloadSchema,
  CrawlLinksPayloadSchema,
  CrawlPageRecordSchema,
  CrossBrowserRunPayloadSchema,
  HealthResponseSchema,
  PerformanceAvailabilitySchema,
  PerformanceRunPayloadSchema,
  ResponsiveRunPayloadSchema,
  RunListResponseSchema,
  RunRecordSchema,
  TargetsResponseSchema,
  type AccessibilityConfig,
  type AccessibilityRunPayload,
  type BrowsersResponse,
  type CrawlConfig,
  type CrawlGroupsPayload,
  type CrawlLinksPayload,
  type CrawlPageRecord,
  type CrossBrowserConfig,
  type CrossBrowserRunPayload,
  type DemoTarget,
  type DemoTargetId,
  type HealthResponse,
  type MultiPageFixtureId,
  type PerformanceAvailability,
  type PerformanceConfig,
  type PerformanceRunPayload,
  type ResponsiveConfig,
  type ResponsiveRunPayload,
  type RunRecord,
  type RunSummary,
  type ScanPlanRequest,
} from '@sitelens/shared';

export class ApiRequestError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const STATUS_REQUEST_TIMEOUT_MS = 8_000;

async function requestJson<T>(
  path: string,
  schema: { parse: (input: unknown) => T },
  init?: RequestInit,
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      signal: init?.signal ?? controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch (error: unknown) {
    if (controller.signal.aborted && !init?.signal?.aborted) {
      throw new ApiRequestError(
        0,
        'REQUEST_TIMEOUT',
        `Local backend API timed out after ${Math.round(timeoutMs / 1000)}s. Verify npm run dev is responsive.`,
      );
    }
    const message = error instanceof Error ? error.message : 'Network error';
    throw new ApiRequestError(
      0,
      'NETWORK_UNREACHABLE',
      `Unable to reach the local backend API (${message}). Verify npm run dev is running.`,
    );
  } finally {
    globalThis.clearTimeout(timeoutId);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const parsedError = ApiErrorResponseSchema.safeParse(body);
    if (parsedError.success) {
      throw new ApiRequestError(
        response.status,
        parsedError.data.error.code,
        parsedError.data.error.message,
        parsedError.data.error.details,
      );
    }
    throw new ApiRequestError(
      response.status,
      'HTTP_ERROR',
      `Request failed with HTTP ${response.status}.`,
    );
  }

  return schema.parse(body);
}

export async function fetchHealth(): Promise<HealthResponse> {
  return requestJson('/api/health', HealthResponseSchema, undefined, STATUS_REQUEST_TIMEOUT_MS);
}

export async function fetchBrowsers(probe = false): Promise<BrowsersResponse> {
  return requestJson(
    `/api/browsers${probe ? '?probe=true' : ''}`,
    BrowsersResponseSchema,
    undefined,
    probe ? DEFAULT_REQUEST_TIMEOUT_MS : STATUS_REQUEST_TIMEOUT_MS,
  );
}

export async function fetchPerformanceStatus(refresh = false): Promise<PerformanceAvailability> {
  return requestJson(
    `/api/performance/status${refresh ? '?refresh=true' : ''}`,
    PerformanceAvailabilitySchema,
    undefined,
    STATUS_REQUEST_TIMEOUT_MS,
  );
}

export async function fetchTargets(): Promise<DemoTarget[]> {
  const data = await requestJson('/api/targets', TargetsResponseSchema);
  return data.targets;
}

export async function fetchRuns(): Promise<RunSummary[]> {
  const data = await requestJson('/api/runs', RunListResponseSchema);
  return data.runs;
}

export async function fetchRun(runId: string): Promise<RunRecord> {
  return requestJson(`/api/runs/${encodeURIComponent(runId)}`, RunRecordSchema);
}

export async function createDemoRun(
  targetId: DemoTargetId,
  accessibility?: AccessibilityConfig,
  responsive?: ResponsiveConfig,
  crossBrowser?: CrossBrowserConfig,
  performance?: PerformanceConfig,
): Promise<RunRecord> {
  return requestJson('/api/runs', RunRecordSchema, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'demo',
      targetId,
      ...(accessibility ? { accessibility } : {}),
      ...(responsive ? { responsive } : {}),
      ...(crossBrowser ? { crossBrowser } : {}),
      ...(performance ? { performance } : {}),
    }),
  });
}

export async function createExternalUrlRun(
  url: string,
  authorized: true,
  accessibility?: AccessibilityConfig,
  responsive?: ResponsiveConfig,
  crossBrowser?: CrossBrowserConfig,
  performance?: PerformanceConfig,
): Promise<RunRecord> {
  return requestJson('/api/runs', RunRecordSchema, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'url',
      url,
      authorized,
      ...(accessibility ? { accessibility } : {}),
      ...(responsive ? { responsive } : {}),
      ...(crossBrowser ? { crossBrowser } : {}),
      ...(performance ? { performance } : {}),
    }),
  });
}

export async function createCrawlExternalRun(
  url: string,
  authorized: true,
  config: CrawlConfig,
  accessibility?: AccessibilityConfig,
  responsive?: ResponsiveConfig,
  scanPlan?: ScanPlanRequest,
  crossBrowser?: CrossBrowserConfig,
  performance?: PerformanceConfig,
): Promise<RunRecord> {
  return requestJson('/api/runs', RunRecordSchema, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'crawl',
      url,
      authorized,
      config,
      ...(accessibility ? { accessibility } : {}),
      ...(responsive ? { responsive } : {}),
      ...(scanPlan ? { scanPlan } : {}),
      ...(crossBrowser ? { crossBrowser } : {}),
      ...(performance ? { performance } : {}),
    }),
  });
}

export async function createCrawlFixtureRun(
  fixtureId: MultiPageFixtureId,
  config: CrawlConfig,
  accessibility?: AccessibilityConfig,
  responsive?: ResponsiveConfig,
  scanPlan?: ScanPlanRequest,
  crossBrowser?: CrossBrowserConfig,
  performance?: PerformanceConfig,
): Promise<RunRecord> {
  return requestJson('/api/runs', RunRecordSchema, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'crawl',
      fixtureId,
      config,
      ...(accessibility ? { accessibility } : {}),
      ...(responsive ? { responsive } : {}),
      ...(scanPlan ? { scanPlan } : {}),
      ...(crossBrowser ? { crossBrowser } : {}),
      ...(performance ? { performance } : {}),
    }),
  });
}

export async function fetchPerformanceReport(
  runId: string,
  filters: {
    profile?: string;
    category?: string;
    classification?: string;
    severity?: string;
    page?: string;
    q?: string;
  } = {},
): Promise<PerformanceRunPayload> {
  const params = new URLSearchParams();
  if (filters.profile && filters.profile !== 'all') params.set('profile', filters.profile);
  if (filters.category && filters.category !== 'all') params.set('category', filters.category);
  if (filters.classification && filters.classification !== 'all') {
    params.set('classification', filters.classification);
  }
  if (filters.severity && filters.severity !== 'all') params.set('severity', filters.severity);
  if (filters.page && filters.page !== 'all') params.set('page', filters.page);
  if (filters.q) params.set('q', filters.q);
  const query = params.toString();
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/performance${query ? `?${query}` : ''}`,
    PerformanceRunPayloadSchema,
  );
}

export async function fetchCrossBrowserReport(
  runId: string,
  filters: {
    engine?: string;
    severity?: string;
    classification?: string;
    checkId?: string;
    page?: string;
    q?: string;
  } = {},
): Promise<CrossBrowserRunPayload> {
  const params = new URLSearchParams();
  if (filters.engine && filters.engine !== 'all') params.set('engine', filters.engine);
  if (filters.severity && filters.severity !== 'all') params.set('severity', filters.severity);
  if (filters.classification && filters.classification !== 'all') {
    params.set('classification', filters.classification);
  }
  if (filters.checkId && filters.checkId !== 'all') params.set('checkId', filters.checkId);
  if (filters.page && filters.page !== 'all') params.set('page', filters.page);
  if (filters.q) params.set('q', filters.q);
  const query = params.toString();
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/cross-browser${query ? `?${query}` : ''}`,
    CrossBrowserRunPayloadSchema,
  );
}

export async function fetchResponsiveReport(
  runId: string,
  filters: {
    viewport?: string;
    severity?: string;
    classification?: string;
    checkId?: string;
    page?: string;
    q?: string;
  } = {},
): Promise<ResponsiveRunPayload> {
  const params = new URLSearchParams();
  if (filters.viewport && filters.viewport !== 'all') params.set('viewport', filters.viewport);
  if (filters.severity && filters.severity !== 'all') params.set('severity', filters.severity);
  if (filters.classification && filters.classification !== 'all') {
    params.set('classification', filters.classification);
  }
  if (filters.checkId && filters.checkId !== 'all') params.set('checkId', filters.checkId);
  if (filters.page && filters.page !== 'all') params.set('page', filters.page);
  if (filters.q) params.set('q', filters.q);
  const query = params.toString();
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/responsive${query ? `?${query}` : ''}`,
    ResponsiveRunPayloadSchema,
  );
}

export async function fetchAccessibilityReport(
  runId: string,
  filters: {
    bucket?: string;
    severity?: string;
    ruleId?: string;
    wcagLevel?: string;
    page?: string;
    q?: string;
  } = {},
): Promise<AccessibilityRunPayload> {
  const params = new URLSearchParams();
  if (filters.bucket && filters.bucket !== 'all') params.set('bucket', filters.bucket);
  if (filters.severity && filters.severity !== 'all') params.set('severity', filters.severity);
  if (filters.ruleId && filters.ruleId !== 'all') params.set('ruleId', filters.ruleId);
  if (filters.wcagLevel && filters.wcagLevel !== 'all') params.set('wcagLevel', filters.wcagLevel);
  if (filters.page && filters.page !== 'all') params.set('page', filters.page);
  if (filters.q) params.set('q', filters.q);
  const query = params.toString();
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/accessibility${query ? `?${query}` : ''}`,
    AccessibilityRunPayloadSchema,
  );
}

export async function cancelRunRequest(runId: string): Promise<RunRecord> {
  return requestJson(`/api/runs/${encodeURIComponent(runId)}/cancel`, RunRecordSchema, {
    method: 'POST',
  });
}

export async function fetchCrawlPage(runId: string, pageId: string): Promise<CrawlPageRecord> {
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/pages/${encodeURIComponent(pageId)}`,
    CrawlPageRecordSchema,
  );
}

export async function fetchCrawlLinks(
  runId: string,
  filters: { status?: string; q?: string } = {},
): Promise<CrawlLinksPayload> {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== 'all') params.set('status', filters.status);
  if (filters.q) params.set('q', filters.q);
  const query = params.toString();
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/links${query ? `?${query}` : ''}`,
    CrawlLinksPayloadSchema,
  );
}

export async function fetchCrawlGroups(
  runId: string,
  filters: {
    classification?: string;
    severity?: string;
    category?: string;
    confidence?: string;
    page?: string;
    q?: string;
  } = {},
): Promise<CrawlGroupsPayload> {
  const params = new URLSearchParams();
  if (filters.classification && filters.classification !== 'all') {
    params.set('classification', filters.classification);
  }
  if (filters.severity && filters.severity !== 'all') params.set('severity', filters.severity);
  if (filters.category && filters.category !== 'all') params.set('category', filters.category);
  if (filters.confidence && filters.confidence !== 'all') {
    params.set('confidence', filters.confidence);
  }
  if (filters.page && filters.page !== 'all') params.set('page', filters.page);
  if (filters.q) params.set('q', filters.q);
  const query = params.toString();
  return requestJson(
    `/api/runs/${encodeURIComponent(runId)}/groups${query ? `?${query}` : ''}`,
    CrawlGroupsPayloadSchema,
  );
}
