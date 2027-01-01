import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXTERNAL_SCAN_LIMITS,
  DEMO_TARGETS,
  emptyCrawlProgress,
  emptyFindingGroupCounts,
  emptyLinkCheckSummary,
  resolveCrawlLimitsSnapshot,
  toRunSummary,
  type CrawlGroupsPayload,
  type CrawlLinksPayload,
  type CrawlPageRecord,
  type RunRecord,
} from '@sitelens/shared';
import { App } from './App.js';

const HEALTH_OK = {
  status: 'ok',
  service: 'sitelens-api',
  version: '0.2.2-phase2b',
  timestamp: '2026-12-29T16:30:00.000Z',
  demoSiteOrigin: 'http://127.0.0.1:4174',
  demoSiteAvailable: true,
  externalScanEnabled: true,
  siteCrawlEnabled: true,
  externalScanLimits: {
    ...DEFAULT_EXTERNAL_SCAN_LIMITS,
    allowedMethods: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods],
    allowedPorts: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
  },
  activeRunId: null,
};

const FAULTY_RUN: RunRecord = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  scanKind: 'single_page',
  sourceType: 'demo_fixture',
  targetId: 'faulty-demo',
  crawlFixtureId: null,
  targetName: 'Faulty Diagnostics Demo',
  targetUrl: 'http://127.0.0.1:4174/faulty',
  isControlledFixture: true,
  authorizationConfirmed: false,
  executionStatus: 'completed',
  siteOutcome: 'issues_found',
  inspectionCoverage: 'full',
  coverageSummary:
    'Configured demonstration checks completed with rendered content and screenshot evidence.',
  terminationReason: 'queue_exhausted',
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
  crawlConfig: null,
  crawlLimits: null,
  crawlProgress: null,
  crawlPages: [],
  linkSummary: null,
  limitations: [],
  findings: [
    {
      id: '550e8400-e29b-41d4-a716-446655440011',
      runId: '550e8400-e29b-41d4-a716-446655440001',
      module: 'console-errors',
      category: 'console_error',
      classification: 'detected_issue',
      severity: 'medium',
      severityReason: null,
      confidence: 'directly_observed',
      fingerprint: null,
      sourceOrigin: null,
      sourceResource: null,
      pageUrl: null,
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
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
      severityReason: null,
      confidence: 'directly_observed',
      fingerprint: null,
      sourceOrigin: null,
      sourceResource: null,
      pageUrl: null,
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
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
  findingGroupCounts: null,
  accessibilityConfig: null,
  accessibilitySummary: null,
  responsiveConfig: null,
  responsiveSummary: null,
  crossBrowserConfig: null,
  crossBrowserSummary: null,
  performanceConfig: null,
  performanceSummary: null,
  overallOutcome: 'issues_found',
  moduleOutcomes: null,
  moduleResults: [],
  scanPlanRequested: null,
  moduleCoverageSummaries: [],
  resourceAccounting: null,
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
      severityReason: null,
      confidence: 'directly_observed',
      fingerprint: null,
      sourceOrigin: null,
      sourceResource: null,
      pageUrl: null,
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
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
      severityReason: null,
      confidence: 'suspected_relationship',
      fingerprint: null,
      sourceOrigin: null,
      sourceResource: null,
      pageUrl: null,
      frameContext: 'main',
      isThirdPartySource: false,
      diagnostic: null,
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
      if (url.startsWith('/api/browsers')) {
        return mockJsonResponse({
          browsers: [
            {
              engine: 'chromium',
              label: 'Chromium',
              status: 'available',
              version: '161.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install chromium',
              scopeNote: 'Chromium engine',
            },
            {
              engine: 'firefox',
              label: 'Firefox',
              status: 'available',
              version: '162.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install firefox',
              scopeNote: 'Firefox engine',
            },
            {
              engine: 'webkit',
              label: 'WebKit',
              status: 'available',
              version: '27.2',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install webkit',
              scopeNote: 'WebKit engine',
            },
          ],
          checkedAt: '2026-12-31T16:00:00.000Z',
        });
      }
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
    expect(screen.getByText('Configured Checks Completed')).toBeInTheDocument();
    expect(screen.getByText('Core Diagnostic Issues')).toBeInTheDocument();
    expect(screen.getByText('Browser console error logged')).toBeInTheDocument();
    expect(screen.getByText('HTTP 404 error on image resource')).toBeInTheDocument();
    expect(screen.getByAltText(/Harborline Apparel — Faulty Demo/i)).toBeInTheDocument();
  });

  it('supports Website Scan Mode validation, grouped findings expansion, and privacy advisory', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url.startsWith('/api/browsers')) {
        return mockJsonResponse({
          browsers: [
            {
              engine: 'chromium',
              label: 'Chromium',
              status: 'available',
              version: '161.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install chromium',
              scopeNote: 'Chromium engine',
            },
            {
              engine: 'firefox',
              label: 'Firefox',
              status: 'available',
              version: '162.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install firefox',
              scopeNote: 'Firefox engine',
            },
            {
              engine: 'webkit',
              label: 'WebKit',
              status: 'available',
              version: '27.2',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install webkit',
              scopeNote: 'WebKit engine',
            },
          ],
          checkedAt: '2026-12-31T16:00:00.000Z',
        });
      }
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
    const checkbox = screen.getByRole('checkbox', { name: /I own this website/i });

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
      if (url.startsWith('/api/browsers')) {
        return mockJsonResponse({
          browsers: [
            {
              engine: 'chromium',
              label: 'Chromium',
              status: 'available',
              version: '161.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install chromium',
              scopeNote: 'Chromium engine',
            },
            {
              engine: 'firefox',
              label: 'Firefox',
              status: 'available',
              version: '162.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install firefox',
              scopeNote: 'Firefox engine',
            },
            {
              engine: 'webkit',
              label: 'WebKit',
              status: 'available',
              version: '27.2',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install webkit',
              scopeNote: 'WebKit engine',
            },
          ],
          checkedAt: '2026-12-31T16:00:00.000Z',
        });
      }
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

  it('supports Site Crawl mode: launches fixture crawl, shows pages & grouped broken links, and opens individual page inspection', async () => {
    const user = userEvent.setup();
    const crawlConfig = {
      preset: 'quick' as const,
      maxPages: 10,
      maxDepth: 2,
      checkBrokenLinks: true,
      captureScreenshots: false,
      excludedPaths: ['/archive/'],
    };
    const crawlPageId = '550e8400-e29b-41d4-a716-446655440201';
    const crawlRunId = '550e8400-e29b-41d4-a716-446655440200';
    const crawlRun: RunRecord = {
      ...FAULTY_RUN,
      id: crawlRunId,
      scanKind: 'site_crawl',
      targetId: null,
      crawlFixtureId: 'multipage-demo',
      targetName: 'Multi-Page Diagnostics Site (Controlled Fixture)',
      targetUrl: 'http://127.0.0.1:4174/multipage/',
      terminationReason: 'depth_limit_reached',
      inspectionCoverage: 'partial',
      coverageSummary: 'Inspected 3 of 3 discovered page(s) (depth limit reached).',
      crawlConfig,
      crawlLimits: resolveCrawlLimitsSnapshot(crawlConfig, { isDemoFixture: true }),
      crawlProgress: {
        ...emptyCrawlProgress(),
        pagesDiscovered: 3,
        pagesAttempted: 3,
        pagesInspected: 3,
        linksChecked: 4,
        totalUniqueLinks: 4,
        uniqueBrokenLinksSoFar: 1,
      },
      crawlPages: [
        {
          pageId: crawlPageId,
          requestedUrl: 'http://127.0.0.1:4174/multipage/about',
          finalUrl: 'http://127.0.0.1:4174/multipage/about',
          depth: 1,
          sourceUrls: ['http://127.0.0.1:4174/multipage/'],
          pageTitle: 'About Northwind Sandbox',
          httpStatus: 200,
          executionStatus: 'completed',
          siteOutcome: 'passed',
          inspectionCoverage: 'full',
          detectedIssues: 0,
          potentialIssues: 0,
          scanLimitations: 0,
          informational: 0,
          brokenLinksOnPage: 1,
          loadDurationMs: 50,
          totalDurationMs: 180,
          redirectCount: 0,
          hasScreenshot: false,
          screenshotArtifactId: null,
          errorMessage: null,
        },
      ],
      linkSummary: {
        ...emptyLinkCheckSummary(),
        uniqueCheckedDestinations: 4,
        uniqueBrokenDestinations: 1,
        brokenLinkOccurrences: 2,
      },
      artifacts: [],
    };
    const crawlPageDetail: CrawlPageRecord = {
      ...crawlRun.crawlPages[0]!,
      runId: crawlRunId,
      baseUri: 'http://127.0.0.1:4174/multipage/about',
      discoveredLinkCount: 3,
      coverageSummary: 'Configured demonstration checks completed.',
      renderSignals: null,
      redirectChain: [],
      limitations: [],
      findings: [],
      classificationCounts: {
        detectedIssues: 0,
        potentialIssues: 0,
        scanLimitations: 0,
        informational: 0,
      },
      accessibilityReport: null,
      severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      artifacts: [],
      startedAt: '2026-12-29T16:10:00.000Z',
      completedAt: '2026-12-29T16:10:00.180Z',
      engineError: null,
    };
    const linksPayload: CrawlLinksPayload = {
      runId: crawlRunId,
      summary: crawlRun.linkSummary!,
      groups: [
        {
          destinationUrl: 'http://127.0.0.1:4174/multipage/missing-404',
          status: 'broken',
          skipReason: null,
          httpStatus: 404,
          methodUsed: 'page_inspection',
          reusedFromPageInspection: true,
          redirectChain: [],
          sourcePages: [
            { sourcePageUrl: 'http://127.0.0.1:4174/multipage/about', linkText: 'Broken Handbook' },
            {
              sourcePageUrl: 'http://127.0.0.1:4174/multipage/faulty-page',
              linkText: 'Missing Copy',
            },
          ],
          occurrenceCount: 2,
          message: 'Confirmed broken link (HTTP 404).',
          timestamp: '2026-12-29T16:10:01.000Z',
          diagnostic: {},
        },
      ],
      skippedLinks: [],
      outOfScopeLinks: [],
    };

    const groupsPayload: CrawlGroupsPayload = {
      runId: crawlRunId,
      counts: {
        ...emptyFindingGroupCounts(),
        totalGroups: 1,
        potentialIssueGroups: 1,
        potentialIssueOccurrences: 3,
        uniqueAffectedPages: 3,
      },
      groups: [
        {
          groupId: 'grp_0123456789abcdef',
          fingerprint: '0123456789abcdef',
          module: 'console-errors',
          category: 'console_error',
          classification: 'potential_issue',
          severity: 'low',
          severityReason: 'Third-party storage restriction without confirmed failure.',
          confidence: 'requires_manual_verification',
          title: 'Browser console error logged',
          description: 'requestStorageAccess: Permission denied.',
          sourceOrigin: 'https://widget.example',
          sourceResource: 'https://widget.example/embed.js',
          isThirdPartyOrigin: true,
          frameContext: 'iframe_third_party',
          occurrenceCount: 3,
          affectedPageCount: 3,
          affectedPages: [
            'http://127.0.0.1:4174/multipage/',
            'http://127.0.0.1:4174/multipage/about',
            'http://127.0.0.1:4174/multipage/docs/guide',
          ],
          occurrenceTimestamps: ['2026-12-29T16:10:01.000Z'],
          findingIds: ['f1', 'f2', 'f3'],
          representativeEvidence: { consoleType: 'error' },
          diagnostic: {
            observed: 'requestStorageAccess: Permission denied.',
            where: 'https://widget.example/embed.js',
            whyItMayMatter: 'Browser privacy restriction in isolated sessions.',
            investigation: 'Compare in a normal browser session.',
            manualVerificationNeeded: true,
            scannerLimitationsNote: 'Isolated headless session.',
          },
          relatedEvents: [],
          groupingReason: 'Grouped 3 recurring occurrences across 3 pages.',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url.startsWith('/api/browsers')) {
        return mockJsonResponse({
          browsers: [
            {
              engine: 'chromium',
              label: 'Chromium',
              status: 'available',
              version: '161.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install chromium',
              scopeNote: 'Chromium engine',
            },
            {
              engine: 'firefox',
              label: 'Firefox',
              status: 'available',
              version: '162.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install firefox',
              scopeNote: 'Firefox engine',
            },
            {
              engine: 'webkit',
              label: 'WebKit',
              status: 'available',
              version: '27.2',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install webkit',
              scopeNote: 'WebKit engine',
            },
          ],
          checkedAt: '2026-12-31T16:00:00.000Z',
        });
      }
      if (url === '/api/targets') return mockJsonResponse({ targets: DEMO_TARGETS });
      if (url === '/api/runs' && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({ runs: [] });
      }
      if (url === '/api/runs' && init?.method === 'POST') {
        return mockJsonResponse(crawlRun, 202);
      }
      if (url === `/api/runs/${crawlRunId}/pages/${crawlPageId}`) {
        return mockJsonResponse(crawlPageDetail);
      }
      if (url.startsWith(`/api/runs/${crawlRunId}/links`)) {
        return mockJsonResponse(linksPayload);
      }
      if (url.startsWith(`/api/runs/${crawlRunId}/groups`)) {
        return mockJsonResponse(groupsPayload);
      }
      return mockJsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    });

    render(<App />);
    await screen.findByText('Ready to run your first scan');
    await user.click(screen.getByRole('tab', { name: /Site Crawl/i }));
    await user.click(screen.getByRole('button', { name: /Run Scan/i }));

    expect(await screen.findByText('About Northwind Sandbox')).toBeInTheDocument();
    expect(screen.getByText(/Completed to Depth Limit/i)).toBeInTheDocument();

    // Open Aggregated Findings grouped view & expand group
    await user.click(screen.getByRole('tab', { name: /Aggregated Findings/i }));
    expect(await screen.findByText(/3 occurrences · 3 pages/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /requestStorageAccess/i }));
    expect(screen.getByText(/Suggested Investigation/i)).toBeInTheDocument();
    expect(screen.getByText(/Affected Pages \(3\)/i)).toBeInTheDocument();

    // Switch back to Pages tab & open individual crawled page modal
    await user.click(screen.getByRole('tab', { name: /^Pages \(/i }));

    // Open individual crawled page modal
    await user.click(screen.getByRole('button', { name: /Inspect Page/i }));
    expect(
      await screen.findByRole('dialog', { name: /Individual crawled page inspection/i }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close page inspection/i }));

    // Inspect Broken Links & Inventory grouped by unique destination
    await user.click(screen.getByRole('tab', { name: /Broken Links & Inventory/i }));
    expect(
      await screen.findByText('http://127.0.0.1:4174/multipage/missing-404'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /missing-404/i }));
    expect(screen.getByText(/Source Pages \(2\)/i)).toBeInTheDocument();
  });

  it('activates Accessibility sidebar route, shows legacy "not performed" wording, and toggles accessibility analysis on launcher', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/health') return mockJsonResponse(HEALTH_OK);
      if (url.startsWith('/api/browsers')) {
        return mockJsonResponse({
          browsers: [
            {
              engine: 'chromium',
              label: 'Chromium',
              status: 'available',
              version: '161.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install chromium',
              scopeNote: 'Chromium engine',
            },
            {
              engine: 'firefox',
              label: 'Firefox',
              status: 'available',
              version: '162.0',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install firefox',
              scopeNote: 'Firefox engine',
            },
            {
              engine: 'webkit',
              label: 'WebKit',
              status: 'available',
              version: '27.2',
              executableExists: true,
              message: 'Ready',
              installCommand: 'npx playwright install webkit',
              scopeNote: 'WebKit engine',
            },
          ],
          checkedAt: '2026-12-31T16:00:00.000Z',
        });
      }
      if (url === '/api/targets') return mockJsonResponse({ targets: DEMO_TARGETS });
      if (url === '/api/runs' && (!init?.method || init.method === 'GET')) {
        return mockJsonResponse({
          runs: [toRunSummary(FAULTY_RUN)],
        });
      }
      if (url === `/api/runs/${FAULTY_RUN.id}`) return mockJsonResponse(FAULTY_RUN);
      return mockJsonResponse({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404);
    });

    render(<App />);
    await screen.findByText('Ready to run your first scan');

    // Toggle accessibility analysis opt-in on launcher
    const a11yToggle = screen.getByRole('checkbox', { name: /Include Accessibility Analysis/i });
    expect(a11yToggle).not.toBeChecked();
    await user.click(a11yToggle);
    expect(screen.getByLabelText(/Accessibility rule profile/i)).toBeInTheDocument();

    // All 4 single-page accessibility fixtures (A, B, D, E) appear in Demo Fixtures
    expect(
      screen.getByRole('radio', { name: /Accessible Page Demo \(Fixture A\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: /Accessibility Faults Demo \(Fixture B\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: /Ambiguous Accessibility Demo \(Fixture D\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: /Mixed Diagnostic & A11y Demo \(Fixture E\)/i }),
    ).toBeInTheDocument();

    // Run History shows muted "No A11y", "No Resp", and "No XB" pills for legacy run (never "0")
    await user.click(screen.getByRole('button', { name: /Run History/i }));
    expect(await screen.findByText('No A11y')).toBeInTheDocument();
    expect(screen.getByText('No Resp')).toBeInTheDocument();
    expect(screen.getByText('No XB')).toBeInTheDocument();

    // Dedicated Accessibility route lists Fixture C as well and renders honest empty state
    await user.click(screen.getByRole('button', { name: /^Accessibility$/i }));
    expect(await screen.findByText('Accessibility Analysis')).toBeInTheDocument();
    expect(screen.getByText(/Multi-Page Accessibility Site \(Fixture C\)/i)).toBeInTheDocument();
    expect(screen.getByText('No accessibility scan selected yet')).toBeInTheDocument();

    // Dedicated Responsive route lists Fixture E and renders honest empty state
    await user.click(screen.getByRole('button', { name: /^Responsive$/i }));
    expect(await screen.findByText(/Responsive & Multi-Viewport Analysis/i)).toBeInTheDocument();
    expect(screen.getByText(/Multi-Page Responsive Site \(Fixture E\)/i)).toBeInTheDocument();
    expect(screen.getByText('No responsive scan selected yet')).toBeInTheDocument();

    // Dedicated Cross-Browser route lists Fixture F and renders honest empty state
    await user.click(screen.getByRole('button', { name: /^Cross-Browser$/i }));
    expect(
      await screen.findByRole('heading', { name: 'Cross-Browser Compatibility Analysis' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Multi-Page Cross-Browser Site \(Fixture F\)/i)).toBeInTheDocument();
    expect(screen.getByText('No cross-browser scan selected yet')).toBeInTheDocument();
  });
});
