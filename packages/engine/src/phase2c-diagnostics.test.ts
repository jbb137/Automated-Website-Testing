import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunRecordSchema, type Finding } from '@sitelens/shared';
import { correlateAndClassifyRun } from './correlation.js';
import { crawlWebsite } from './crawl/crawler.js';
import {
  buildFindingGroups,
  computeFindingFingerprint,
  normalizeMessageForFingerprint,
} from './diagnostics/fingerprint.js';
import { evaluateSoft404Candidate } from './diagnostics/soft-404.js';
import { runWebsiteScan } from './runner.js';

function makeFinding(overrides: Partial<Finding> & { id: string }): Finding {
  return {
    runId: '550e8400-e29b-4141-a716-446655440000',
    module: 'console-errors',
    category: 'console_error',
    classification: 'legacy_unclassified',
    severity: 'medium',
    severityReason: null,
    confidence: 'legacy_unknown',
    fingerprint: null,
    sourceOrigin: 'https://site.example.com',
    sourceResource: 'https://site.example.com/app.js',
    pageUrl: 'https://site.example.com/page-1',
    frameContext: 'main',
    isThirdPartySource: false,
    diagnostic: null,
    title: 'Browser console error logged',
    description: 'Sample error',
    affectedUrl: 'https://site.example.com/app.js',
    evidence: {},
    groupingReason: null,
    relatedEvents: [],
    isConfirmedSiteDefect: false,
    timestamp: '2026-12-29T18:00:01.000Z',
    screenshotArtifactId: null,
    ...overrides,
  };
}

describe('@sitelens/engine Phase 2C unit tests (fingerprinting, Scenario A/B, severity, soft-404)', () => {
  it('groups recurring third-party requestStorageAccess errors across 3 pages into 1 potential_issue group', () => {
    const pages = [
      'https://client.example.com/',
      'https://client.example.com/about',
      'https://client.example.com/contact',
    ];
    const allFindings: Finding[] = [];

    for (let i = 0; i < pages.length; i += 1) {
      const res = correlateAndClassifyRun({
        initialUrl: pages[i],
        findings: [
          makeFinding({
            id: `550e8400-e29b-4141-a716-44665544010${i}`,
            pageUrl: pages[i],
            sourceOrigin: 'https://widgets.thirdparty.example',
            sourceResource: `https://widgets.thirdparty.example/embed/anchor.js?v=${i}&t=2026-12-29T18:0${i}:00.000Z`,
            affectedUrl: `https://widgets.thirdparty.example/embed/anchor.js?v=${i}`,
            frameContext: 'iframe_third_party',
            isThirdPartySource: true,
            description: 'requestStorageAccess: Permission denied.',
            evidence: { consoleType: 'error' },
          }),
        ],
        policyEvents: [],
        renderSignals: {
          textLength: 500,
          visibleElementCount: 20,
          hasBodyContent: true,
          suspectedChallengeSignals: [],
          screenshotAssessment: 'rendered',
        },
        httpStatus: 200,
        navigationSucceeded: true,
        hasScreenshot: true,
        topLevelPolicyBlocked: false,
        requestLimitReached: false,
        byteLimitReached: false,
        restrictedOrRateLimited: false,
        isStrictPublic: true,
      });

      expect(res.classificationCounts.detectedIssues).toBe(0);
      expect(res.classificationCounts.potentialIssues).toBe(1);
      expect(res.findings[0]?.confidence).toBe('requires_manual_verification');
      expect(res.findings[0]?.severity).toBe('low');
      allFindings.push(...res.findings);
    }

    const grouped = buildFindingGroups(allFindings);
    expect(grouped.counts.detectedIssueGroups).toBe(0);
    expect(grouped.counts.potentialIssueGroups).toBe(1);
    expect(grouped.counts.potentialIssueOccurrences).toBe(3);
    expect(grouped.groups[0]?.affectedPageCount).toBe(3);
  });

  it('keeps first-party storage wording separate from third-party and keeps distinct scripts unmerged', () => {
    const firstParty = makeFinding({
      id: '550e8400-e29b-4141-a716-446655440201',
      classification: 'potential_issue',
      sourceOrigin: 'https://client.example.com',
      sourceResource: 'https://client.example.com/static/auth.js',
      isThirdPartySource: false,
      description: 'requestStorageAccess: Permission denied.',
    });
    const thirdParty = makeFinding({
      id: '550e8400-e29b-4141-a716-446655440202',
      classification: 'potential_issue',
      sourceOrigin: 'https://widget.thirdparty.example',
      sourceResource: 'https://widget.thirdparty.example/widget.js',
      frameContext: 'iframe_third_party',
      isThirdPartySource: true,
      description: 'requestStorageAccess: Permission denied.',
    });
    const scriptA = makeFinding({
      id: '550e8400-e29b-4141-a716-446655440203',
      classification: 'detected_issue',
      category: 'uncaught_exception',
      sourceResource: 'https://client.example.com/js/alpha.js',
      description: 'Cannot read properties of undefined (reading "id")',
    });
    const scriptB = makeFinding({
      id: '550e8400-e29b-4141-a716-446655440204',
      classification: 'detected_issue',
      category: 'uncaught_exception',
      sourceResource: 'https://client.example.com/js/beta.js',
      description: 'Cannot read properties of undefined (reading "id")',
    });

    const grouped = buildFindingGroups([firstParty, thirdParty, scriptA, scriptB]);
    expect(grouped.groups).toHaveLength(4);
    expect(computeFindingFingerprint(scriptA)).not.toBe(computeFindingFingerprint(scriptB));
    expect(
      normalizeMessageForFingerprint(
        'Error at 2026-12-29T18:01:02.123Z id=550e8400-e29b-4141-a716-446655440000',
      ),
    ).toBe(
      normalizeMessageForFingerprint(
        'Error at 2027-01-01T00:00:00.000Z id=660e8400-e29b-4141-a716-446655440999',
      ),
    );
  });

  it('correlates ReferenceError: wp is not defined across missing-script, blocked-script, and standalone cases (Scenario B)', () => {
    const baseRender = {
      textLength: 400,
      visibleElementCount: 15,
      hasBodyContent: true,
      suspectedChallengeSignals: [],
      screenshotAssessment: 'rendered' as const,
    };

    // Case 1: Missing HTTP 404 script -> script stays detected_issue (high), ReferenceError becomes correlated potential_issue
    const missingDep = correlateAndClassifyRun({
      initialUrl: 'https://wp.example.com/',
      findings: [
        makeFinding({
          id: '550e8400-e29b-4141-a716-446655440301',
          module: 'network-failures',
          category: 'http_error',
          title: 'HTTP 404 error on script resource',
          description: 'Request returned HTTP 404',
          sourceResource: 'https://wp.example.com/wp-includes/js/wp-core.js',
          affectedUrl: 'https://wp.example.com/wp-includes/js/wp-core.js',
          evidence: { resourceType: 'script', httpStatus: 404 },
          timestamp: '2026-12-29T18:00:01.000Z',
        }),
        makeFinding({
          id: '550e8400-e29b-4141-a716-446655440302',
          module: 'page-errors',
          category: 'uncaught_exception',
          title: 'Uncaught JavaScript exception: ReferenceError',
          description: 'wp is not defined',
          evidence: { errorName: 'ReferenceError' },
          timestamp: '2026-12-29T18:00:01.200Z',
        }),
      ],
      policyEvents: [],
      renderSignals: baseRender,
      httpStatus: 200,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });
    const scriptFind = missingDep.findings.find((f) => f.category === 'http_error');
    const refFind = missingDep.findings.find((f) => f.category === 'uncaught_exception');
    expect(scriptFind?.classification).toBe('detected_issue');
    expect(scriptFind?.severity).toBe('high');
    expect(refFind?.classification).toBe('potential_issue');
    expect(refFind?.confidence).toBe('supported_by_correlation');
    expect(refFind?.relatedEvents).toHaveLength(1);

    // Case 2: Scanner-blocked script -> suspected_relationship potential_issue
    const blockedDep = correlateAndClassifyRun({
      initialUrl: 'https://wp.example.com/',
      findings: [
        makeFinding({
          id: '550e8400-e29b-4141-a716-446655440303',
          module: 'page-errors',
          category: 'uncaught_exception',
          title: 'Uncaught JavaScript exception: ReferenceError',
          description: 'wp is not defined',
          evidence: { errorName: 'ReferenceError' },
          timestamp: '2026-12-29T18:00:01.300Z',
        }),
      ],
      policyEvents: [
        {
          reasonCode: 'REQUEST_LIMIT_EXCEEDED',
          message: 'Exceeded cap',
          sourceUrl: 'https://wp.example.com/wp-includes/js/wp-core.js',
          affectedUrl: 'https://wp.example.com/wp-includes/js/wp-core.js',
          layer: 'browser_guard',
          severity: 'info',
          timestamp: '2026-12-29T18:00:01.000Z',
          timestampMs: Date.parse('2026-12-29T18:00:01.000Z'),
          isTopLevel: false,
        },
      ],
      renderSignals: baseRender,
      httpStatus: 200,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: true,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });
    expect(blockedDep.findings[0]?.classification).toBe('potential_issue');
    expect(blockedDep.findings[0]?.confidence).toBe('suspected_relationship');

    // Case 3: No failed or blocked script -> detected_issue directly_observed
    const standalone = correlateAndClassifyRun({
      initialUrl: 'https://wp.example.com/',
      findings: [
        makeFinding({
          id: '550e8400-e29b-4141-a716-446655440304',
          module: 'page-errors',
          category: 'uncaught_exception',
          title: 'Uncaught JavaScript exception: ReferenceError',
          description: 'wp is not defined',
          evidence: { errorName: 'ReferenceError' },
          timestamp: '2026-12-29T18:00:01.300Z',
        }),
      ],
      policyEvents: [],
      renderSignals: baseRender,
      httpStatus: 200,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });
    expect(standalone.findings[0]?.classification).toBe('detected_issue');
    expect(standalone.findings[0]?.confidence).toBe('directly_observed');
  });

  it('distinguishes critical starting-page 404 from medium secondary-page 404 and detects soft-404 conservatively', () => {
    const start404 = correlateAndClassifyRun({
      initialUrl: 'https://example.com/',
      isStartingPage: true,
      pageDepth: 0,
      findings: [
        makeFinding({
          id: '550e8400-e29b-4141-a716-446655440401',
          module: 'page-load',
          category: 'navigation',
          title: 'Main document returned HTTP 404',
          description: '404 Not Found',
          evidence: { httpStatus: 404 },
        }),
      ],
      policyEvents: [],
      renderSignals: null,
      httpStatus: 404,
      navigationSucceeded: false,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });
    expect(start404.findings[0]?.severity).toBe('critical');

    const secondary404 = correlateAndClassifyRun({
      initialUrl: 'https://example.com/old',
      isStartingPage: false,
      pageDepth: 2,
      findings: [
        makeFinding({
          id: '550e8400-e29b-4141-a716-446655440402',
          module: 'page-load',
          category: 'navigation',
          title: 'Main document returned HTTP 404',
          description: '404 Not Found',
          evidence: { httpStatus: 404 },
        }),
      ],
      policyEvents: [],
      renderSignals: null,
      httpStatus: 404,
      navigationSucceeded: false,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });
    expect(secondary404.findings[0]?.severity).toBe('medium');

    // Soft-404 candidate vs healthy help docs article mentioning "404"
    const soft = evaluateSoft404Candidate(
      {
        title: '404 - Page Not Found',
        headingText: 'Page Not Found',
        bodyTextLength: 120,
        hasArticleElement: false,
      },
      200,
      'https://example.com/gone',
      '550e8400-e29b-4141-a716-446655440000',
    );
    expect(soft?.category).toBe('soft_404_suspected');
    expect(soft?.classification).toBe('potential_issue');
    expect(soft?.confidence).toBe('requires_manual_verification');

    const healthyDocs = evaluateSoft404Candidate(
      {
        title: 'How to Fix HTTP 404 Errors — Guide',
        headingText: 'Understanding 404 Responses',
        bodyTextLength: 2400,
        hasArticleElement: true,
      },
      200,
      'https://example.com/docs/http-404',
      '550e8400-e29b-4141-a716-446655440000',
    );
    expect(healthyDocs).toBeNull();
  });

  it('keeps older pre-2C RunRecords valid with legacy_unknown confidence and null group counts', () => {
    const parsed = RunRecordSchema.parse({
      id: '550e8400-e29b-4141-a716-446655440099',
      targetName: 'Legacy Demo',
      targetUrl: 'http://127.0.0.1:4174/healthy',
      executionStatus: 'completed',
      siteOutcome: 'passed',
      currentStep: 'Scan completed',
      createdAt: '2026-12-27T12:00:00.000Z',
      startedAt: null,
      completedAt: null,
      totalDurationMs: 200,
      page: {
        requestedUrl: 'http://127.0.0.1:4174/healthy',
        finalUrl: 'http://127.0.0.1:4174/healthy',
        navigationSucceeded: true,
        httpStatus: 200,
        pageTitle: 'Legacy',
        loadDurationMs: 20,
      },
      findings: [
        {
          id: '550e8400-e29b-4141-a716-446655440199',
          runId: '550e8400-e29b-4141-a716-446655440099',
          module: 'console-errors',
          category: 'console_error',
          severity: 'medium',
          title: 'Old error',
          description: 'Old',
          affectedUrl: 'http://127.0.0.1:4174/healthy',
          evidence: {},
          timestamp: '2026-12-27T12:00:00.000Z',
          screenshotArtifactId: null,
        },
      ],
      findingCount: 1,
      severityCounts: { critical: 0, high: 0, medium: 1, low: 0, info: 0 },
      artifacts: [],
      engineError: null,
    });
    expect(parsed.findingGroupCounts).toBeNull();
    expect(parsed.findings[0]?.confidence).toBe('legacy_unknown');
  });
});

describe('@sitelens/engine Phase 2C real-Chromium crawl scenarios', () => {
  let server: Server;
  let origin: string;
  let excludedDirHits = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0];

      if (path === '/excluded-dir/' || path === '/excluded-dir/secret') {
        excludedDirHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Excluded</title><p>Must never be hit</p>');
        return;
      }

      if (path === '/' || path === '/page-a') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Page</title><body><main><p>Healthy content here.</p>
          <script src="/shared-missing.js"></script>
          <script>console.error('requestStorageAccess: Permission denied.');</script>
          <ul>
            <li><a href="/page-a">Page A</a></li>
            <li><a href="/soft-404">Soft 404</a></li>
            <li><a href="/docs-404">Docs About 404</a></li>
            <li><a href="/excluded-dir/secret">Excluded</a></li>
          </ul></main></body>`);
        return;
      }

      if (path === '/soft-404') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><title>404 - Page Not Found</title><body><main><h1>Page Not Found</h1><p>Sorry, nothing is here.</p></main></body>',
        );
        return;
      }

      if (path === '/docs-404') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        const longText = 'Explaining HTTP 404 responses and status handling. '.repeat(25);
        res.end(
          `<!doctype html><title>How to Fix HTTP 404 Errors</title><body><article><h1>Understanding 404 Status Codes</h1><p>${longText}</p></article></body>`,
        );
        return;
      }

      if (path === '/shared-missing.js' || path === '/favicon.ico') {
        res.writeHead(path === '/favicon.ico' ? 204 : 404);
        res.end();
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Bind failed');
    origin = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('groups shared missing script (promoted high), suppresses false soft-404 on docs, keeps live counts in sync, and enforces excludedPaths (0 hits)', async () => {
    excludedDirHits = 0;
    const progressSnapshots: Array<{ soFar: number; groupCount: number }> = [];

    const result = await crawlWebsite({
      startUrl: `${origin}/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: false,
        excludedPaths: ['/excluded-dir/'],
      },
      onPageCompleted: (_rec, _ss, progress, liveCounts) => {
        progressSnapshots.push({
          soFar: progress.detectedIssuesSoFar,
          groupCount: liveCounts?.findingGroupCounts.detectedIssueGroups ?? -1,
        });
      },
    });

    expect(excludedDirHits).toBe(0);
    expect(result.linksPayload.skippedLinks.some((s) => s.skipReason === 'user_excluded')).toBe(
      true,
    );

    // Every live progress snapshot stayed 100% synchronized with liveCounts!
    expect(progressSnapshots.length).toBeGreaterThanOrEqual(2);
    for (const snap of progressSnapshots) {
      expect(snap.soFar).toBe(snap.groupCount);
    }

    // Shared missing script grouped into 1 high-severity detected_issue group across 2 pages!
    const missingScriptGroup = result.findingGroups.find(
      (g) => g.category === 'http_error' && (g.sourceResource ?? '').endsWith('/shared-missing.js'),
    );
    expect(missingScriptGroup?.classification).toBe('detected_issue');
    expect(missingScriptGroup?.severity).toBe('high');
    expect(missingScriptGroup?.affectedPageCount).toBe(2);

    // requestStorageAccess grouped conservatively as potential_issue (NOT detected_issue)
    const storageGroup = result.findingGroups.find((g) =>
      g.description.includes('requestStorageAccess'),
    );
    expect(storageGroup?.classification).toBe('potential_issue');
    expect(storageGroup?.confidence).toBe('requires_manual_verification');

    // Soft-404 detected ONLY on /soft-404, NOT on /docs-404!
    const soft404Groups = result.findingGroups.filter((g) => g.category === 'soft_404_suspected');
    expect(soft404Groups).toHaveLength(1);
    expect(soft404Groups[0]?.affectedPages[0]).toBe(`${origin}/soft-404`);
  });

  it('produces actionable diagnostics on single-page soft-404 check without external requests', async () => {
    const scan = await runWebsiteScan({
      targetUrl: `${origin}/soft-404`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
    });
    expect(scan.siteOutcome).toBe('inconclusive');
    const soft = scan.findings.find((f) => f.category === 'soft_404_suspected');
    expect(soft?.diagnostic?.manualVerificationNeeded).toBe(true);
  });
});
