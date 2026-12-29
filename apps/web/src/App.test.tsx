import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXTERNAL_SCAN_LIMITS, DEMO_TARGETS, type RunRecord } from '@sitelens/shared';
import { App } from './App.js';

const HEALTH_OK = {
  status: 'ok',
  service: 'sitelens-api',
  version: '0.2.0-phase2a',
  timestamp: '2026-12-29T16:00:00.000Z',
  demoSiteOrigin: 'http://127.0.0.1:4174',
  demoSiteAvailable: true,
  externalScanEnabled: true,
  externalScanLimits: {
    ...DEFAULT_EXTERNAL_SCAN_LIMITS,
    allowedMethods: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods],
    allowedPorts: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
  },
  activeRunId: null,
};

const FAULTY_RUN: RunRecord = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  sourceType: 'demo_fixture',
  targetId: 'faulty-demo',
  targetName: 'Faulty Diagnostics Demo',
  targetUrl: 'http://127.0.0.1:4174/faulty',
  isControlledFixture: true,
  authorizationConfirmed: false,
  executionStatus: 'completed',
  siteOutcome: 'issues_found',
  currentStep: 'Scan completed',
  createdAt: '2026-12-29T16:01:00.000Z',
  startedAt: '2026-12-29T16:01:00.100Z',
  completedAt: '2026-12-29T16:01:01.100Z',
  totalDurationMs: 1000,
  page: {
    requestedUrl: 'http://127.0.0.1:4174/faulty',
    finalUrl: 'http://127.0.0.1:4174/faulty',
    navigationSucceeded: true,
    httpStatus: 200,
    pageTitle: 'Harborline Apparel — Faulty Demo',
    loadDurationMs: 250,
    observationDurationMs: 100,
    redirectCount: 0,
  },
  redirectChain: [],
  scanLimits: HEALTH_OK.externalScanLimits,
  limitations: [],
  findings: [
    {
      id: '550e8400-e29b-41d4-a716-446655440011',
      runId: '550e8400-e29b-41d4-a716-446655440001',
      module: 'console-errors',
      category: 'console_error',
      severity: 'medium',
      title: 'Browser console error logged',
      description: 'Demo checkout widget failed to initialize: STORE_ID missing.',
      affectedUrl: 'http://127.0.0.1:4174/assets/faulty.js',
      evidence: { consoleType: 'error' },
      timestamp: '2026-12-29T16:01:00.500Z',
      screenshotArtifactId: '550e8400-e29b-41d4-a716-446655440099',
    },
    {
      id: '550e8400-e29b-41d4-a716-446655440012',
      runId: '550e8400-e29b-41d4-a716-446655440001',
      module: 'network-failures',
      category: 'http_error',
      severity: 'medium',
      title: 'HTTP 404 error on image resource',
      description: 'Request returned HTTP 404 Not Found.',
      affectedUrl: 'http://127.0.0.1:4174/assets/missing-hero-banner.png',
      evidence: { httpStatus: 404 },
      timestamp: '2026-12-29T16:01:00.600Z',
      screenshotArtifactId: '550e8400-e29b-41d4-a716-446655440099',
    },
  ],
  findingCount: 2,
  severityCounts: { critical: 0, high: 0, medium: 2, low: 0, info: 0 },
  artifacts: [
    {
      id: '550e8400-e29b-41d4-a716-446655440099',
      runId: '550e8400-e29b-41d4-a716-446655440001',
      kind: 'screenshot',
      mimeType: 'image/png',
      fileName: '550e8400-e29b-41d4-a716-446655440099.png',
      sizeBytes: 20480,
      width: 1280,
      height: 720,
      capturedAt: '2026-12-29T16:01:01.000Z',
      url: '/api/runs/550e8400-e29b-41d4-a716-446655440001/artifacts/550e8400-e29b-41d4-a716-446655440099',
    },
  ],
  engineError: null,
};

const EXTERNAL_RUN: RunRecord = {
  ...FAULTY_RUN,
  id: '550e8400-e29b-41d4-a716-446655440055',
  sourceType: 'custom_url',
  targetId: null,
  targetName: 'example.com',
  targetUrl: 'https://example.com/',
  isControlledFixture: false,
  authorizationConfirmed: true,
  siteOutcome: 'inconclusive',
  redirectChain: [
    { fromUrl: 'https://example.com/', toUrl: 'https://www.example.com/', statusCode: 301 },
  ],
  limitations: [
    {
      code: 'OBSERVATIONAL_ONLY',
      message: 'Single-page observational inspection only.',
    },
  ],
  findings: [
    {
      id: '550e8400-e29b-41d4-a716-446655440066',
      runId: '550e8400-e29b-41d4-a716-446655440055',
      module: 'policy-guard',
      category: 'policy_blocked',
      severity: 'info',
      title: 'HTTP method blocked by observational policy',
      description: 'Observational scan blocked outgoing HTTP POST request.',
      affectedUrl: 'https://www.example.com/analytics',
      evidence: { reasonCode: 'METHOD_DISALLOWED', isConfirmedSiteDefect: false },
      timestamp: '2026-12-29T16:05:00.000Z',
      screenshotArtifactId: null,
    },
  ],
  findingCount: 1,
  severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 1 },
  artifacts: [],
};

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SiteLens QA Dashboard (App)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows empty state, launches a faulty demo scan, and filters findings by category', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url === '/api/targets') return mockJsonResponse({ targets: DEMO_TARGETS });
      if (url === '/api/runs' && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ runs: [] });
      }
      if (url === '/api/runs' && init?.method === 'POST') {
        return mockJsonResponse(FAULTY_RUN, 202);
      }
      return mockJsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    });

    render(<App />);

    expect(await screen.findByText('Ready to run your first scan')).toBeInTheDocument();
    expect(screen.getByText('Healthy Storefront Demo')).toBeInTheDocument();
    expect(screen.getByText('Faulty Diagnostics Demo')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /Faulty Diagnostics Demo/i }));
    await user.click(screen.getByRole('button', { name: /Run Scan/i }));

    expect(await screen.findByText('Issues Found')).toBeInTheDocument();
    expect(screen.getByText('Browser console error logged')).toBeInTheDocument();
    expect(screen.getByText('HTTP 404 error on image resource')).toBeInTheDocument();
    expect(screen.getByAltText(/Harborline Apparel — Faulty Demo/i)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /HTTP Errors/i }));
    expect(screen.queryByText('Browser console error logged')).not.toBeInTheDocument();
    expect(screen.getByText('HTTP 404 error on image resource')).toBeInTheDocument();
  });

  it('supports Website Scan Mode validation, authorization checkbox, and external result badges', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url === '/api/targets') return mockJsonResponse({ targets: DEMO_TARGETS });
      if (url === '/api/runs' && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ runs: [] });
      }
      if (url === '/api/runs' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({
          mode: 'url',
          url: 'https://example.com',
          authorized: true,
        });
        return mockJsonResponse(EXTERNAL_RUN, 202);
      }
      return mockJsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    });

    render(<App />);
    await screen.findByText('Ready to run your first scan');

    await user.click(screen.getByRole('tab', { name: /Website URL/i }));
    const urlInput = screen.getByLabelText(/Website URL/i);
    const runBtn = screen.getByRole('button', { name: /Run Scan/i });
    const checkbox = screen.getByRole('checkbox');

    expect(runBtn).toBeDisabled();

    // Loopback IP URL rejected immediately in UI
    await user.type(urlInput, 'http://127.0.0.1:4174/healthy');
    expect(
      screen.getByText(/Private, loopback, link-local, and reserved IP addresses are blocked/i),
    ).toBeInTheDocument();
    await user.click(checkbox);
    expect(runBtn).toBeDisabled();

    // Valid external URL enables Run Scan once checkbox is checked
    await user.clear(urlInput);
    await user.type(urlInput, 'https://example.com');
    expect(runBtn).toBeEnabled();

    await user.click(runBtn);

    expect(await screen.findByText('External Website')).toBeInTheDocument();
    expect(screen.getByText(/Redirect Chain \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Coverage Notes & Applied Limits/i)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Policy Blocked/i })).toBeInTheDocument();
    // Authorization checkbox resets after launching a scan
    expect(checkbox).not.toBeChecked();
  });

  it('renders engine_error distinctly from a website pass/fail outcome', async () => {
    const user = userEvent.setup();
    const engineErrorRun: RunRecord = {
      ...FAULTY_RUN,
      id: '550e8400-e29b-41d4-a716-446655440002',
      executionStatus: 'engine_error',
      siteOutcome: null,
      findings: [],
      findingCount: 0,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      engineError: {
        code: 'RUN_TIMEOUT',
        message: 'Scan exceeded max duration.',
        timestamp: '2026-12-29T16:02:00.000Z',
      },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url === '/api/targets') return mockJsonResponse({ targets: DEMO_TARGETS });
      if (url === '/api/runs' && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ runs: [] });
      }
      if (url === '/api/runs' && init?.method === 'POST') {
        return mockJsonResponse(engineErrorRun, 202);
      }
      return mockJsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    });

    render(<App />);
    await screen.findByText('Ready to run your first scan');
    await user.click(screen.getByRole('button', { name: /Run Scan/i }));

    expect(await screen.findByText(/Testing Engine Error/i)).toBeInTheDocument();
    expect(screen.getByText(/RUN_TIMEOUT/i)).toBeInTheDocument();
    expect(screen.queryByText('Passed')).not.toBeInTheDocument();
  });

  it('surfaces backend offline banner and disables scanning when API is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Backend API offline/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Run Scan/i })).toBeDisabled();
  });
});
