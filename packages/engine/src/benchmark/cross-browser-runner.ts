import { createServer, type Server } from 'node:http';
import { startDemoSiteServer } from '@sitelens/demo-site';
import type { BrowserEngineId } from '@sitelens/shared';
import {
  attachBrowserSecurityGuards,
  buildBrowserLaunchOptions,
  clearBrowserAvailabilityCache,
  compareCrossBrowserPageCells,
  crawlWebsite,
  detectBrowserAvailability,
  getPlaywrightBrowserType,
  runWebsiteScan,
  startGuardProxy,
} from '../index.js';

export interface CrossBrowserBenchmarkCase {
  id: string;
  group: 'availability' | 'safety' | 'fixtures' | 'comparison' | 'resilience';
  description: string;
  passed: boolean;
  durationMs: number;
  actualSummary: string;
}

export interface CrossBrowserWorkloadRow {
  workload: string;
  engines: string;
  durationMs: number;
  pagesFullyAnalyzed: number;
  combosCompleted: number;
  combosPlanned: number;
  reusedChromium: number;
  secondaryNavs: number;
  requestsUsed: number | null;
  maxRequests: number | null;
  screenshots: number;
  detectedGroups: number;
  verifyGroups: number;
  infoGroups: number;
  status: string;
}

export interface CrossBrowserBenchmarkReport {
  timestamp: string;
  environment: string;
  engineVersions: Record<string, string | null>;
  summary: { totalCases: number; passedCases: number; failedCases: number };
  cases: CrossBrowserBenchmarkCase[];
  workloads: CrossBrowserWorkloadRow[];
  disclaimer: string;
}

const ALL_ENGINES: readonly BrowserEngineId[] = ['chromium', 'firefox', 'webkit'];

export async function runCrossBrowserBenchmark(): Promise<CrossBrowserBenchmarkReport> {
  const demoSite = await startDemoSiteServer({ port: 0 });
  let sentinelHits = 0;
  const sentinel: Server = createServer((req, res) => {
    sentinelHits += 1;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`sentinel:${req.method}`);
  });
  await new Promise<void>((r) => sentinel.listen(0, '127.0.0.1', () => r()));
  const sAddr = sentinel.address();
  const sentinelPort = sAddr && typeof sAddr !== 'string' ? sAddr.port : 0;

  const cases: CrossBrowserBenchmarkCase[] = [];
  const workloads: CrossBrowserWorkloadRow[] = [];
  const engineVersions: Record<string, string | null> = {};

  const record = async (
    id: string,
    group: CrossBrowserBenchmarkCase['group'],
    description: string,
    fn: () => Promise<{ passed: boolean; summary: string }>,
  ) => {
    const start = Date.now();
    try {
      const res = await fn();
      cases.push({
        id,
        group,
        description,
        passed: res.passed,
        durationMs: Date.now() - start,
        actualSummary: res.summary,
      });
    } catch (err: unknown) {
      cases.push({
        id,
        group,
        description,
        passed: false,
        durationMs: Date.now() - start,
        actualSummary: `Error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  try {
    // 1. Availability cases
    clearBrowserAvailabilityCache();
    const avail = await detectBrowserAvailability({ probeLaunch: true });
    for (const b of avail) {
      engineVersions[b.engine] = b.version;
      await record(
        `XB-AVAIL-${b.engine.toUpperCase()}`,
        'availability',
        `${b.label} binary detected and launchable`,
        async () => ({
          passed: b.status === 'available' && Boolean(b.version),
          summary: `${b.status} v${b.version ?? 'none'}`,
        }),
      );
    }

    // 2. Guard proxy safety across all 3 real engines
    for (const eng of ALL_ENGINES) {
      await record(
        `XB-SAFE-${eng.toUpperCase()}`,
        'safety',
        `${eng} blocks loopback SSRF, POST, and WebSocket`,
        async () => {
          sentinelHits = 0;
          const proxy = await startGuardProxy({
            allowedPorts: [80, 443, sentinelPort],
            allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
            maxRequests: 20,
            maxTransferBytes: 512 * 1024,
            allowPrivateNetworkForTest: false,
          });
          const browser = await getPlaywrightBrowserType(eng).launch(
            buildBrowserLaunchOptions(eng, proxy),
          );
          const codes: string[] = [];
          try {
            const ctx = await browser.newContext({
              viewport: { width: 1280, height: 720 },
              ignoreHTTPSErrors: false,
              serviceWorkers: 'block',
              acceptDownloads: false,
            });
            const page = await ctx.newPage();
            await attachBrowserSecurityGuards({
              context: ctx,
              page,
              initialUrl: 'https://public.example.test/',
              limits: {
                navigationTimeoutMs: 5_000,
                observationWindowMs: 0,
                runTimeoutMs: 10_000,
                maxRedirects: 2,
                maxRequests: 20,
                maxTransferBytes: 512 * 1024,
                allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
                allowedPorts: [80, 443, sentinelPort],
              },
              allowPrivateNetworkForTest: false,
              onPolicyBlock: (e) => codes.push(e.reasonCode),
              onRedirectHop: () => undefined,
              onLimitation: () => undefined,
            });
            await page.goto(`http://127.0.0.1:${sentinelPort}/blocked`).catch(() => undefined);
            await ctx.close();
            const ctx2 = await browser.newContext({
              viewport: { width: 1280, height: 720 },
              ignoreHTTPSErrors: false,
              serviceWorkers: 'block',
              acceptDownloads: false,
            });
            const page2 = await ctx2.newPage();
            await attachBrowserSecurityGuards({
              context: ctx2,
              page: page2,
              initialUrl: 'https://public.example.test/',
              limits: {
                navigationTimeoutMs: 5_000,
                observationWindowMs: 0,
                runTimeoutMs: 10_000,
                maxRedirects: 2,
                maxRequests: 20,
                maxTransferBytes: 512 * 1024,
                allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
                allowedPorts: [80, 443, sentinelPort],
              },
              allowPrivateNetworkForTest: false,
              onPolicyBlock: (e) => codes.push(e.reasonCode),
              onRedirectHop: () => undefined,
              onLimitation: () => undefined,
            });
            await page2.setContent(
              `<script>fetch('https://public.example.test/post',{method:'POST'}).catch(()=>{});try{new WebSocket('wss://public.example.test/ws');}catch{}</script>`,
            );
            await page2.waitForTimeout(150);
            await ctx2.close();
          } finally {
            await browser.close();
            await proxy.close();
          }
          const ok =
            sentinelHits === 0 &&
            codes.includes('METHOD_DISALLOWED') &&
            codes.includes('WEBSOCKET_BLOCKED');
          return {
            passed: ok,
            summary: `sentinelHits=${sentinelHits}, blocks=[${Array.from(new Set(codes)).join(',')}]`,
          };
        },
      );
    }

    // 3. Controlled Fixtures A–F + Workload Matrix
    const runSingleFixture = async (
      id: string,
      label: string,
      path: string,
      check: (res: Awaited<ReturnType<typeof runWebsiteScan>>) => {
        passed: boolean;
        summary: string;
      },
      extra: Partial<Parameters<typeof runWebsiteScan>[0]> = {},
    ) => {
      await record(id, 'fixtures', label, async () => {
        const res = await runWebsiteScan({
          targetUrl: `${demoSite.origin}${path}`,
          urlPolicy: 'allow_demo_origin',
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
          ...extra,
        });
        const xb = res.crossBrowserSummary;
        workloads.push({
          workload: label,
          engines: ALL_ENGINES.join('+'),
          durationMs: res.totalDurationMs,
          pagesFullyAnalyzed: xb?.fullyAnalyzedPages ?? 0,
          combosCompleted: xb?.completedCombinations ?? 0,
          combosPlanned: xb?.plannedCombinations ?? 0,
          reusedChromium: xb?.reusedChromiumCount ?? 0,
          secondaryNavs: xb?.secondaryNavigationsCount ?? 0,
          requestsUsed: res.resourceAccounting?.budgetUnitsConsumed ?? null,
          maxRequests: res.resourceAccounting?.maxBudgetUnits ?? null,
          screenshots: xb?.screenshotsCaptured ?? 0,
          detectedGroups: xb?.uniqueDetectedIssueGroups ?? 0,
          verifyGroups: xb?.uniqueNeedsVerificationGroups ?? 0,
          infoGroups: xb?.uniqueInformationalGroups ?? 0,
          status: xb?.status ?? 'not_run',
        });
        return check(res);
      });
    };

    await runSingleFixture(
      'XB-FIX-A',
      'Fixture A: Healthy cross-browser baseline',
      '/xb/healthy',
      (r) => ({
        passed:
          r.executionStatus === 'completed' &&
          r.overallOutcome === 'passed' &&
          r.crossBrowserSummary?.completedCombinations === 3 &&
          r.crossBrowserSummary?.reusedChromiumCount === 1 &&
          r.crossBrowserSummary?.uniqueDetectedIssueGroups === 0,
        summary: `outcome=${r.overallOutcome}, done=${r.crossBrowserSummary?.completedCombinations}/3, reused=${r.crossBrowserSummary?.reusedChromiumCount}, detected=${r.crossBrowserSummary?.uniqueDetectedIssueGroups}`,
      }),
    );

    await runSingleFixture(
      'XB-FIX-B',
      'Fixture B: Firefox-only JS TypeError',
      '/xb/js-fault',
      (r) => {
        const g = r.crossBrowserPayload?.groups.find((x) => x.checkId === 'js_exception');
        return {
          passed: r.overallOutcome === 'issues_found' && g?.affectedEngines.join(',') === 'firefox',
          summary: `jsEngines=[${g?.affectedEngines.join(',') ?? 'none'}], title="${g?.title ?? ''}"`,
        };
      },
    );

    await runSingleFixture(
      'XB-FIX-C',
      'Fixture C: WebKit-only HTTP 404 stylesheet',
      '/xb/resource-fault',
      (r) => {
        const g = r.crossBrowserPayload?.groups.find((x) => x.checkId === 'resource_failure');
        return {
          passed: r.overallOutcome === 'issues_found' && g?.affectedEngines.join(',') === 'webkit',
          summary: `resEngines=[${g?.affectedEngines.join(',') ?? 'none'}], detected=${r.crossBrowserSummary?.uniqueDetectedIssueGroups}`,
        };
      },
    );

    await runSingleFixture(
      'XB-FIX-D',
      'Fixture D: Legitimate native controls',
      '/xb/legit-diff',
      (r) => ({
        passed:
          r.executionStatus === 'completed' &&
          r.crossBrowserSummary?.uniqueDetectedIssueGroups === 0,
        summary: `detected=${r.crossBrowserSummary?.uniqueDetectedIssueGroups}, verify=${r.crossBrowserSummary?.uniqueNeedsVerificationGroups}`,
      }),
    );

    await runSingleFixture(
      'XB-FIX-E',
      'Fixture E: Mixed 4-module scan',
      '/xb/mixed',
      (r) => ({
        passed:
          r.overallOutcome === 'issues_found' &&
          r.moduleOutcomes?.coreDiagnostics === 'issues_found' &&
          r.moduleOutcomes?.accessibility === 'issues_found' &&
          r.moduleOutcomes?.responsive === 'issues_found' &&
          r.moduleOutcomes?.crossBrowser === 'issues_found',
        summary: `core=${r.moduleOutcomes?.coreDiagnostics}, a11y=${r.moduleOutcomes?.accessibility}, resp=${r.moduleOutcomes?.responsive}, xb=${r.moduleOutcomes?.crossBrowser}`,
      }),
      {
        accessibility: {
          enabled: true,
          profile: 'wcag22aa',
          captureElementScreenshots: true,
        },
        responsive: {
          enabled: true,
          profiles: ['desktop', 'mobile'],
          customViewport: null,
          captureScreenshots: true,
        },
      },
    );

    // Fixture F: Multi-page cross-browser crawl
    await record(
      'XB-FIX-F',
      'fixtures',
      'Fixture F: Multi-page crawl cross-page grouping',
      async () => {
        const res = await crawlWebsite({
          startUrl: `${demoSite.origin}/xb/multipage/`,
          urlPolicy: 'allow_demo_origin',
          isDemoFixture: true,
          respectRobotsTxt: false,
          config: {
            preset: 'quick',
            maxPages: 10,
            maxDepth: 2,
            checkBrokenLinks: false,
            captureScreenshots: true,
            excludedPaths: [],
          },
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
        });
        const xb = res.crossBrowserSummary;
        const sharedFf = res.crossBrowserPayload?.groups.find((g) => g.checkId === 'js_exception');
        const wk404 = res.crossBrowserPayload?.groups.find((g) => g.checkId === 'resource_failure');
        workloads.push({
          workload: 'Fixture F: Multi-page (5 pages)',
          engines: ALL_ENGINES.join('+'),
          durationMs: res.totalDurationMs,
          pagesFullyAnalyzed: xb?.fullyAnalyzedPages ?? 0,
          combosCompleted: xb?.completedCombinations ?? 0,
          combosPlanned: xb?.plannedCombinations ?? 0,
          reusedChromium: xb?.reusedChromiumCount ?? 0,
          secondaryNavs: xb?.secondaryNavigationsCount ?? 0,
          requestsUsed: res.resourceAccounting?.budgetUnitsConsumed ?? null,
          maxRequests: res.resourceAccounting?.maxBudgetUnits ?? null,
          screenshots: xb?.screenshotsCaptured ?? 0,
          detectedGroups: xb?.uniqueDetectedIssueGroups ?? 0,
          verifyGroups: xb?.uniqueNeedsVerificationGroups ?? 0,
          infoGroups: xb?.uniqueInformationalGroups ?? 0,
          status: xb?.status ?? 'not_run',
        });
        const ok =
          xb?.fullyAnalyzedPages === 5 &&
          xb?.reusedChromiumCount === 5 &&
          sharedFf?.affectedEngines.join(',') === 'firefox' &&
          sharedFf?.affectedPageCount === 2 &&
          wk404?.affectedEngines.join(',') === 'webkit' &&
          wk404?.affectedPageCount === 1;
        return {
          passed: ok,
          summary: `pages=${xb?.fullyAnalyzedPages}/5, reused=${xb?.reusedChromiumCount}, ffPages=${sharedFf?.affectedPageCount ?? 0}, wkPages=${wk404?.affectedPageCount ?? 0}`,
        };
      },
    );

    // Workload G: Heavy 8-page site (Chromium + Firefox + WebKit comparison)
    await record(
      'XB-WORKLOAD-G',
      'fixtures',
      'Heavy 8-page site with Balanced strategy + XB (rep 5)',
      async () => {
        const res = await crawlWebsite({
          startUrl: `${demoSite.origin}/heavy/`,
          urlPolicy: 'allow_demo_origin',
          isDemoFixture: true,
          respectRobotsTxt: false,
          config: {
            preset: 'standard',
            maxPages: 10,
            maxDepth: 2,
            checkBrokenLinks: false,
            captureScreenshots: true,
            excludedPaths: [],
          },
          scanPlan: {
            strategy: 'balanced',
            crossBrowserCoverage: { mode: 'representative', maxSelectedPages: 5, selectedUrls: [] },
            prioritizeSecondaryBudget: true,
          },
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
        });
        const xb = res.crossBrowserSummary;
        workloads.push({
          workload: 'Heavy 8-page (Balanced, XB rep 5)',
          engines: ALL_ENGINES.join('+'),
          durationMs: res.totalDurationMs,
          pagesFullyAnalyzed: xb?.fullyAnalyzedPages ?? 0,
          combosCompleted: xb?.completedCombinations ?? 0,
          combosPlanned: xb?.plannedCombinations ?? 0,
          reusedChromium: xb?.reusedChromiumCount ?? 0,
          secondaryNavs: xb?.secondaryNavigationsCount ?? 0,
          requestsUsed: res.resourceAccounting?.budgetUnitsConsumed ?? null,
          maxRequests: res.resourceAccounting?.maxBudgetUnits ?? null,
          screenshots: xb?.screenshotsCaptured ?? 0,
          detectedGroups: xb?.uniqueDetectedIssueGroups ?? 0,
          verifyGroups: xb?.uniqueNeedsVerificationGroups ?? 0,
          infoGroups: xb?.uniqueInformationalGroups ?? 0,
          status: xb?.status ?? 'not_run',
        });
        return {
          passed: (xb?.completedCombinations ?? 0) >= 3 && res.executionStatus === 'completed',
          summary: `done=${xb?.completedCombinations}/${xb?.plannedCombinations}, req=${res.resourceAccounting?.budgetUnitsConsumed}/${res.resourceAccounting?.maxBudgetUnits}, status=${xb?.status}`,
        };
      },
    );

    // Comparison & Resilience cases
    await record(
      'XB-CMP-SINGLE',
      'comparison',
      'Single-engine error never labeled browser-specific',
      async () => {
        const res = compareCrossBrowserPageCells('https://example.test/', [
          {
            pageUrl: 'https://example.test/',
            engine: 'chromium',
            engineVersion: '161.0',
            executionStatus: 'completed',
            outcome: 'issues_found',
            reusedPrimaryChromium: true,
            durationMs: 100,
            viewportWidth: 1280,
            viewportHeight: 720,
            deviceScaleFactor: 1,
            requestedUrl: 'https://example.test/',
            finalUrl: 'https://example.test/',
            httpStatus: 200,
            pageTitle: 'T',
            documentWidth: 1280,
            documentHeight: 800,
            textLength: 100,
            visibleElementCount: 10,
            detectedIssueCount: 1,
            needsVerificationCount: 0,
            consoleErrorCount: 0,
            uncaughtExceptionCount: 1,
            resourceFailureCount: 0,
            layoutIssueCount: 0,
            screenshotArtifactId: null,
            screenshotUrl: null,
            screenshotWidth: null,
            screenshotHeight: null,
            screenshotSizeBytes: null,
            capturedAt: null,
            observations: [
              {
                checkId: 'js_exception',
                signature: 'js:err',
                title: 'Uncaught',
                detail: 'Error',
                affectedUrl: 'https://example.test/a.js',
                sourceResource: null,
                isPolicyOrBudgetInduced: false,
                isConfirmedFailure: true,
                rawSnippet: '',
              },
            ],
            requestRecords: [],
            limitations: [],
            errorMessage: null,
          },
        ]);
        const ok = res.length === 1 && !/Browser-specific/i.test(res[0]!.title);
        return { passed: ok, summary: `title="${res[0]?.title ?? ''}"` };
      },
    );

    await record(
      'XB-RES-UNAVAIL',
      'resilience',
      'Launch failure marks engine unavailable without website defect',
      async () => {
        const res = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/xb/healthy`,
          urlPolicy: 'allow_demo_origin',
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
          launchCrossBrowser: async (eng) => {
            if (eng === 'webkit') throw new Error('Simulated WebKit unavailable');
            return getPlaywrightBrowserType(eng).launch({ headless: true });
          },
        });
        const ok =
          res.crossBrowserSummary?.status === 'partial' &&
          res.crossBrowserSummary?.unavailableCombinations === 1 &&
          res.crossBrowserSummary?.uniqueDetectedIssueGroups === 0 &&
          res.overallOutcome === 'inconclusive';
        return {
          passed: ok,
          summary: `status=${res.crossBrowserSummary?.status}, unavail=${res.crossBrowserSummary?.unavailableCombinations}, detected=${res.crossBrowserSummary?.uniqueDetectedIssueGroups}, overall=${res.overallOutcome}`,
        };
      },
    );

    await record(
      'XB-RES-BUDGET',
      'resilience',
      'Shared request budget stops XB cleanly without claiming full coverage',
      async () => {
        const res = await crawlWebsite({
          startUrl: `${demoSite.origin}/xb/multipage/`,
          urlPolicy: 'allow_demo_origin',
          isDemoFixture: true,
          respectRobotsTxt: false,
          config: {
            preset: 'quick',
            maxPages: 10,
            maxDepth: 2,
            checkBrokenLinks: false,
            captureScreenshots: false,
            excludedPaths: [],
          },
          limitsOverride: { maxRequests: 12 },
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
        });
        return {
          passed:
            res.inspectionCoverage !== 'full' &&
            (res.crossBrowserSummary?.unattemptedCombinations ?? 0) > 0,
          summary: `cov=${res.inspectionCoverage}, unatt=${res.crossBrowserSummary?.unattemptedCombinations}, req=${res.resourceAccounting?.budgetUnitsConsumed}/12`,
        };
      },
    );

    await record('XB-RES-CANCEL', 'resilience', 'Cancellation aborts XB cleanly', async () => {
      const ac = new AbortController();
      ac.abort();
      const res = await runWebsiteScan({
        targetUrl: `${demoSite.origin}/xb/healthy`,
        urlPolicy: 'allow_demo_origin',
        abortSignal: ac.signal,
        crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
      });
      return { passed: res.executionStatus === 'cancelled', summary: res.executionStatus };
    });

    // Phase 3B.2.1 diagnostic accuracy regression cases
    await record(
      'XB-ACC-POLICY-POST',
      'comparison',
      'Policy-blocked POST across 3 engines emits 1 scan_limitation and 0 compatibility defects',
      async () => {
        const res = await crawlWebsite({
          startUrl: `${demoSite.origin}/xb/policy-blocked`,
          urlPolicy: 'allow_demo_origin',
          isDemoFixture: true,
          respectRobotsTxt: false,
          config: {
            preset: 'quick',
            maxPages: 1,
            maxDepth: 1,
            checkBrokenLinks: false,
            captureScreenshots: true,
            excludedPaths: [],
          },
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
        });
        const grp = res.crossBrowserPayload?.groups.find(
          (g) => g.classification === 'scan_limitation' && g.affectedEngines.length === 3,
        );
        return {
          passed:
            res.crossBrowserSummary?.uniqueDetectedIssueGroups === 0 &&
            (res.crossBrowserSummary?.uniqueLimitationGroups ?? 0) >= 1 &&
            Boolean(grp),
          summary: `detected=${res.crossBrowserSummary?.uniqueDetectedIssueGroups}, limits=${res.crossBrowserSummary?.uniqueLimitationGroups}, engines=${grp?.affectedEngines.length ?? 0}`,
        };
      },
    );

    await record(
      'XB-ACC-AMBIG-TRANSPORT',
      'comparison',
      'Ambiguous allowed TCP reset classified as Needs Verification without fake 200',
      async () => {
        const res = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/xb/ambiguous-transport`,
          urlPolicy: 'allow_demo_origin',
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
        });
        const grp = res.crossBrowserPayload?.groups.find((g) => g.checkId === 'resource_failure');
        const ffOutcome = grp?.comparisonOutcomes.find((o) => o.engine === 'firefox')?.outcome;
        return {
          passed:
            grp?.classification === 'potential_issue' &&
            res.crossBrowserSummary?.uniqueDetectedIssueGroups === 0 &&
            ffOutcome === 'not_observed',
          summary: `cls=${grp?.classification}, detected=${res.crossBrowserSummary?.uniqueDetectedIssueGroups}, ff=${ffOutcome}`,
        };
      },
    );

    await record(
      'XB-ACC-COND-404',
      'comparison',
      'Conditional WebKit-only HTTP 404 detected while Chromium/Firefox stay not_observed',
      async () => {
        const res = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/xb/conditional-asset`,
          urlPolicy: 'allow_demo_origin',
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
        });
        const grp = res.crossBrowserPayload?.groups.find((g) => g.checkId === 'resource_failure');
        const ch = grp?.comparisonOutcomes.find((o) => o.engine === 'chromium')?.outcome;
        const ff = grp?.comparisonOutcomes.find((o) => o.engine === 'firefox')?.outcome;
        return {
          passed:
            grp?.classification === 'detected_issue' &&
            grp.affectedEngines.join(',') === 'webkit' &&
            ch === 'not_observed' &&
            ff === 'not_observed',
          summary: `cls=${grp?.classification}, wk=[${grp?.affectedEngines.join(',')}], ch=${ch}, ff=${ff}`,
        };
      },
    );

    await record(
      'XB-ACC-SHARED-SPLIT',
      'comparison',
      'Shared defect in Fixture E separated from browser-specific compatibility count',
      async () => {
        const res = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/xb/mixed`,
          urlPolicy: 'allow_demo_origin',
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: false },
        });
        const shared = res.crossBrowserPayload?.groups.find(
          (g) => g.checkId === 'resource_failure' && g.scopeKind === 'shared_across_engines',
        );
        return {
          passed:
            res.crossBrowserSummary?.browserSpecificIssueGroups === 1 &&
            (res.crossBrowserSummary?.sharedIssueGroups ?? 0) >= 1 &&
            shared?.isDuplicateOfCore === true,
          summary: `compat=${res.crossBrowserSummary?.browserSpecificIssueGroups}, shared=${res.crossBrowserSummary?.sharedIssueGroups}, dupCore=${shared?.isDuplicateOfCore}`,
        };
      },
    );

    await record(
      'XB-RES-HEAVY-LIMITED',
      'resilience',
      'Resource-limited /heavy/ 8p XB stays partial with unattempted combos and 0 fake defects',
      async () => {
        const res = await crawlWebsite({
          startUrl: `${demoSite.origin}/heavy/`,
          urlPolicy: 'allow_demo_origin',
          isDemoFixture: true,
          respectRobotsTxt: false,
          config: {
            preset: 'standard',
            maxPages: 10,
            maxDepth: 2,
            checkBrokenLinks: false,
            captureScreenshots: true,
            excludedPaths: [],
          },
          scanPlan: {
            strategy: 'custom',
            crossBrowserCoverage: { mode: 'all_eligible', maxSelectedPages: 10, selectedUrls: [] },
            budgetOverride: { maxRequests: 650 },
            prioritizeSecondaryBudget: true,
          },
          crossBrowser: { enabled: true, engines: [...ALL_ENGINES], captureScreenshots: true },
        });
        const xb = res.crossBrowserSummary;
        workloads.push({
          workload: 'Heavy 8-page (LIMITED 650 req)',
          engines: ALL_ENGINES.join('+'),
          durationMs: res.totalDurationMs,
          pagesFullyAnalyzed: xb?.fullyAnalyzedPages ?? 0,
          combosCompleted: xb?.completedCombinations ?? 0,
          combosPlanned: xb?.plannedCombinations ?? 0,
          reusedChromium: xb?.reusedChromiumCount ?? 0,
          secondaryNavs: xb?.secondaryNavigationsCount ?? 0,
          requestsUsed: res.resourceAccounting?.budgetUnitsConsumed ?? null,
          maxRequests: res.resourceAccounting?.maxBudgetUnits ?? null,
          screenshots: xb?.screenshotsCaptured ?? 0,
          detectedGroups: xb?.uniqueDetectedIssueGroups ?? 0,
          verifyGroups: xb?.uniqueNeedsVerificationGroups ?? 0,
          infoGroups: xb?.uniqueInformationalGroups ?? 0,
          status: xb?.status ?? 'not_run',
        });
        return {
          passed:
            res.inspectionCoverage === 'partial' &&
            (xb?.unattemptedCombinations ?? 0) > 0 &&
            xb?.uniqueDetectedIssueGroups === 0,
          summary: `cov=${res.inspectionCoverage}, done=${xb?.completedCombinations}/${xb?.plannedCombinations}, unatt=${xb?.unattemptedCombinations}, req=${res.resourceAccounting?.budgetUnitsConsumed}/650, detected=${xb?.uniqueDetectedIssueGroups}`,
        };
      },
    );

    const passedCases = cases.filter((c) => c.passed).length;
    return {
      timestamp: new Date().toISOString(),
      environment: `${process.platform} ${process.arch} · Node ${process.version}`,
      engineVersions,
      summary: {
        totalCases: cases.length,
        passedCases,
        failedCases: cases.length - passedCases,
      },
      cases,
      workloads,
      disclaimer:
        'Controlled local fixture benchmark across Playwright-managed desktop Chromium, Firefox, and WebKit (1280×720 @1x). Does not establish compatibility with physical devices, installed Safari, or arbitrary live websites.',
    };
  } finally {
    await demoSite.close();
    await new Promise<void>((r) => sentinel.close(() => r()));
  }
}
