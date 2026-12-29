import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  RunListResponseSchema,
  RunRecordSchema,
  TargetsResponseSchema,
  type DemoTarget,
  type DemoTargetId,
  type HealthResponse,
  type RunRecord,
  type RunSummary,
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

async function requestJson<T>(
  path: string,
  schema: { parse: (input: unknown) => T },
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Network error';
    throw new ApiRequestError(
      0,
      'NETWORK_UNREACHABLE',
      `Unable to reach the local backend API (${message}). Verify npm run dev is running.`,
    );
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
  return requestJson('/api/health', HealthResponseSchema);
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

export async function createDemoRun(targetId: DemoTargetId): Promise<RunRecord> {
  return requestJson('/api/runs', RunRecordSchema, {
    method: 'POST',
    body: JSON.stringify({ mode: 'demo', targetId }),
  });
}

export async function createExternalUrlRun(url: string, authorized: true): Promise<RunRecord> {
  return requestJson('/api/runs', RunRecordSchema, {
    method: 'POST',
    body: JSON.stringify({ mode: 'url', url, authorized }),
  });
}
