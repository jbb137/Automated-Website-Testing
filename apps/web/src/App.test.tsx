import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXTERNAL_SCAN_LIMITS, DEMO_TARGETS, type RunRecord } from '@sitelens/shared';
import { App } from './App.js';

const HEALTH_OK = {
  status: 'ok',
  service: 'sitelens-api',
  version: '0.2.1-phase2a1',
  timestamp: '2026-12-29T16:30:00.000Z',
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
  inspectionCoverage: 'full',
  coverageSummary:
    'All executed demonstration checks completed with rendered content and screenshot evidence.',
  renderSignals: {
    textLength: 300,
    visibleElementCount: 15,
    hasBodyContent: true,
    suspectedChallengeSignals: [],
    screenshotAssessment: 'rendered',
  },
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
      classification: 'detected_issue',
      severity: 'medium',
      title: 'Browser console error logged',
      description: 'Demo checkout widget failed to initialize: STORE_ID missing.',
      affectedUrl: 'http://127.0.0.1:4174/assets/faulty.js',
      evidence: { consoleType: 'error' },
      groupingReason: null,
      relatedEvents: [],
      isConfirmedSiteDefect: true,
      timestamp: '2026-12-29T16:01:00.500Z',
      screenshotArtifactId: '550e8400-e29b-41d4-a716-446655440099',
    },
    {
      id: '550e8400-e29b-41d4-a716-446655440012',
      runId: '550e8400-e29b-41d4-a716-446655440001',
      module: 'network-failures',
      category: 'http_error',
      classification: 'detected_issue',
      severity: 'medium',
      title: 'HTTP 404 error on image resource',
      description: 'Request returned HTTP 404 Not Found.',
      affectedUrl: 'http://127.0.0.1:4174/assets/missing-hero-banner.png',
      evidence: { httpStatus: 404 },
      groupingReason: null,
      relatedEvents: [],
      isConfirmedSiteDefect: true,
      timestamp: '2026-12-29T16:01:00.600Z',
      screenshotArtifactId: '550e8400-e29b-41d4-a716-446655440099',
    },
  ],
  findingCount: 2,
  classificationCounts: {
    detectedIssues: 2,
    potentialIssues: 0,
    scanLimitations: 0,
    informational: 0,
  },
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
  inspectionCoverage: 'blocked',
  coverageSummary:
    'Navigation redirected toward an authentication host outside the authorized scope and was blocked.',
  redirectChain: [
    { fromUrl: 'https://example.com/', toUrl: 'https://accounts.example.org/', statusCode: 302 },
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
      classification: 'scan_limitation',
      severity: 'medium',
      title: 'Redirect outside authorized host scope blocked',
      description: 'Blocked redirect to accounts.example.org.',
      affectedUrl: 'https://accounts.example.org/',
      evidence: { reasonCode: 'REDIRECT_OUT_OF_SCOPE', isConfirmedSiteDefect: false },
      groupingReason: 'Chromium aborted navigation after the redirect target was blocked.',
      relatedEvents: [
        {
          eventType: 'network_failure',
          summary: 'Network request failed (document)',
          affectedUrl: 'https://example.com/',
          timestamp: '2026-12-29T16:05:00.100Z',
          evidence: { errorText: 'net::ERR_BLOCKED_BY_CLIENT' },
        },
      ],
      isConfirmedSiteDefect: false,
      timestamp: '2026-12-29T16:05:00.000Z',
      screenshotArtifactId: null,
    },
    {
      id: '550e8400-e29b-41d4-a716-446655440067',
      runId: '550e8400-e29b-41d4-a716-446655440055',
      module: 'page-errors',
      category: 'uncaught_exception',
      classification: 'potential_issue',
      severity: 'low',
      title: 'Uncaught JavaScript exception: TypeError',
      description: 'Failed to fetch',
      affectedUrl: 'https://example.com/',
      evidence: { errorName: 'TypeError' },
      groupingReason: 'Occurred after a blocked POST request; verify manually.',
      relatedEvents: [],
      isConfirmedSiteDefect: false,
      timestamp: '2026-12-29T16:05:00.200Z',
      screenshotArtifactId: null,
    },
  ],
  findingCount: 2,
  classificationCounts: {
    detectedIssues: 0,
    potentialIssues: 1,
    scanLimitations: 1,
    informational: 0,
  },
  severityCounts: { critical: 0, high: 0, medium: 1, low: 1, info: 0 },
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

  it('shows empty state, launches a faulty demo scan, and filters findings by classification', async () => {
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
    await user.click(screen.getByRole('radio', { name: /Faulty Diagnostics Demo/i }));
    await user.click(screen.getByRole('button', { name: /Run Scan/i }));

    expect(await screen.findByText('Issues Found')).toBeInTheDocument();
    expect(screen.getByText('Full Coverage')).toBeInTheDocument();
    expect(screen.getByText('Detected Website Issues')).toBeInTheDocument();
    expect(screen.getByText('Browser console error logged')).toBeInTheDocument();
    expect(screen.getByText('HTTP 404 error on image resource')).toBeInTheDocument();
    expect(screen.getByAltText(/Harborline Apparel — Faulty Demo/i)).toBeInTheDocument();
  });

  it('supports Website Scan Mode validation, grouped findings expansion, and privacy advisory', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url === '/api/targets') return mockJsonResponse({ targets: DEMO_TARGETS });
      if (url === '/api/runs' && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ runs: [] });
      }
      if (url === '/api/runs' && init?.method === 'POST') {
        return mockJsonResponse(EXTERNAL_RUN, 202);
      }
      return mockJsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    });

    render(<App />);
    await screen.findByText('Ready to run your first scan');

    await user.click(screen.getByRole('tab', { name: /Website URL/i }));
    expect(screen.getByText(/Privacy note:/i)).toBeInTheDocument();

    const urlInput = screen.getByLabelText(/Website URL/i);
    const runBtn = screen.getByRole('button', { name: /Run Scan/i });
    const checkbox = screen.getByRole('checkbox');

    await user.type(urlInput, 'http://127.0.0.1:4174/healthy');
    expect(
      screen.getByText(/Private, loopback, link-local, and reserved IP addresses are blocked/i),
    ).toBeInTheDocument();
    await user.click(checkbox);
    expect(runBtn).toBeDisabled();

    await user.clear(urlInput);
    await user.type(urlInput, 'https://example.com');
    expect(runBtn).toBeEnabled();

    await user.click(runBtn);

    expect(await screen.findByText('External Website')).toBeInTheDocument();
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Needs Verification/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Limitations/i })).toBeInTheDocument();
    expect(screen.getByText('+1 grouped')).toBeInTheDocument();

    // Expand grouped redirect finding to inspect related events and correlation note
    await user.click(
      screen.getByRole('button', { name: /Redirect outside authorized host scope/i }),
    );
    expect(screen.getByText(/Correlation note:/i)).toBeInTheDocument();
    expect(screen.getByText(/Related Grouped Events \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/ERR_BLOCKED_BY_CLIENT/i)).toBeInTheDocument();
    expect(checkbox).not.toBeChecked();
  });

  it('renders engine_error distinctly from a website pass/fail outcome', async () => {
    const user = userEvent.setup();
    const engineErrorRun: RunRecord = {
      ...FAULTY_RUN,
      id: '550e8400-e29b-41d4-a716-446655440002',
      executionStatus: 'engine_error',
      siteOutcome: null,
      inspectionCoverage: 'unusable',
      findings: [],
      findingCount: 0,
      classificationCounts: {
        detectedIssues: 0,
        potentialIssues: 0,
        scanLimitations: 0,
        informational: 0,
      },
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
