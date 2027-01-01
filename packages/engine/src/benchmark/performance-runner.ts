import { createServer, type Server } from 'node:http';
import { startDemoSiteServer } from '@sitelens/demo-site';
import {
  PERFORMANCE_LAB_DISCLAIMER,
  RunRecordSchema,
  computeUnifiedModuleOutcomes,
  estimateScanWorkload,
} from '@sitelens/shared';
import {
  CrawlBudget,
  computeSessionWindowCls,
  createPerformanceEvidenceBudget,
  detectPerformanceAvailability,
  groupPerformanceOpportunities,
  runGuardedLighthouseAudit,
  runWebsiteScan,
  startGuardProxy,
} from '../index.js';

export interface PerformanceBenchmarkCaseResult {
  id: string;
  category: string;
  description: string;
  passed: boolean;
  durationMs: number;
  summary: string;
}

export interface PerformanceWorkloadRow {
  label: string;
  durationMs: number;
  primaryNavs: number;
  extraPerfNavs: number;
  requestsObservedOrUsed: string;
  score: string;
  evidenceBytes: number;
  status: string;
}

export interface PerformanceBenchmarkReport {
  timestamp: string;
  environment: string;
  lighthouseVersion: string | null;
  passedCount: number;
  totalCount: number;
  cases: PerformanceBenchmarkCaseResult[];
  workloadComparison: PerformanceWorkloadRow[];
}

export async function runPerformanceBenchmarkSuite(): Promise<PerformanceBenchmarkReport> {
  const demoSite = await startDemoSiteServer({ port: 0 });
  const cases: PerformanceBenchmarkCaseResult[] = [];
  const workloadComparison: PerformanceWorkloadRow[] = [];

  let sentinelHits = 0;
  let postHits = 0;
  const sentinel: Server = createServer((_req, res) => {
    sentinelHits += 1;
    res.writeHead(200);
    res.end('SENTINEL');
  });
  sentinel.on('upgrade', (_req, socket) => {
    sentinelHits += 1;
    socket.destroy();
  });
  await new Promise<void>((r) => sentinel.listen(0, '127.0.0.1', () => r()));
  const sentinelPort = (sentinel.address() as { port: number }).port;

  const fixture: Server = createServer((req, res) => {
    const u = req.url ?? '/';
    if (u === '/beacon' && req.method === 'POST') {
      postHits += 1;
      res.writeHead(200);
      res.end('ok');
      return;
    }
    if (u === '/rate-429') {
      res.writeHead(429);
      res.end('429');
      return;
    }
    if (u === '/redir') {
      res.writeHead(302, { Location: `http://127.0.0.1:${sentinelPort}/evil` });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bench Guard</title></head>
      <body><h1>Guarded</h1><script>
        fetch('/beacon',{method:'POST',body:'1'}).catch(()=>{});
        try{new WebSocket('ws://127.0.0.1:${sentinelPort}/ws');}catch{}
      </script></body></html>`);
  });
  fixture.on('upgrade', (_req, socket) => {
    sentinelHits += 1;
    socket.destroy();
  });
  await new Promise<void>((r) => fixture.listen(0, '127.0.0.1', () => r()));
  const fixturePort = (fixture.address() as { port: number }).port;

  const record = async (
    id: string,
    category: string,
    description: string,
    fn: () => Promise<{ ok: boolean; summary: string }>,
  ) => {
    const start = Date.now();
    try {
      const r = await fn();
      cases.push({
        id,
        category,
        description,
        passed: r.ok,
        durationMs: Date.now() - start,
        summary: r.summary,
      });
    } catch (err: unknown) {
      cases.push({
        id,
        category,
        description,
        passed: false,
        durationMs: Date.now() - start,
        summary: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  let lhVersion: string | null;
  try {
    const avail = await detectPerformanceAvailability({ forceRefresh: true });
    lhVersion = avail.lighthouseVersion;

    // A: Core only (disabled)
    const coreOnly = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
    });
    workloadComparison.push({
      label: 'A. Core only (/perf/healthy, perf disabled)',
      durationMs: coreOnly.totalDurationMs,
      primaryNavs: 1,
      extraPerfNavs: 0,
      requestsObservedOrUsed: `${coreOnly.observedRequestCount}`,
      score: 'n/a',
      evidenceBytes: 0,
      status: coreOnly.executionStatus,
    });

    // B: Core + lightweight
    const lwHealthy = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    workloadComparison.push({
      label: 'B. Core + Lightweight (/perf/healthy)',
      durationMs: lwHealthy.totalDurationMs,
      primaryNavs: 1,
      extraPerfNavs: 0,
      requestsObservedOrUsed: `${lwHealthy.observedRequestCount}`,
      score: 'n/a (LW)',
      evidenceBytes: lwHealthy.performanceSummary?.evidenceBytesStored ?? 0,
      status: lwHealthy.performanceSummary?.status ?? 'none',
    });

    await record(
      'P3C-01',
      'lightweight',
      'Lightweight metric collection (TTFB/FCP/LCP/CLS)',
      async () => {
        const m = lwHealthy.performancePayload!.cells[0]!.metrics;
        const ttfb = m.find((x) => x.id === 'ttfb')?.value;
        const ok = ttfb !== null && ttfb !== undefined && ttfb >= 0;
        return { ok, summary: `ttfb=${ttfb}ms, metrics=${m.length}` };
      },
    );

    await record(
      'P3C-02',
      'efficiency',
      'Lightweight reuses primary navigation (0 extra HTTP reqs)',
      async () => {
        const ok =
          lwHealthy.observedRequestCount === coreOnly.observedRequestCount &&
          lwHealthy.performanceSummary?.primaryNavigationsReused === 1 &&
          lwHealthy.performanceSummary?.additionalAuditNavigations === 0;
        return {
          ok,
          summary: `core=${coreOnly.observedRequestCount}, lw=${lwHealthy.observedRequestCount}, extraNavs=${lwHealthy.performanceSummary?.additionalAuditNavigations}`,
        };
      },
    );

    // C: Detailed Desktop
    const detDesktop = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'detailed',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: true,
      },
    });
    const dc = detDesktop.performancePayload!.cells[0]!;
    workloadComparison.push({
      label: 'C. Detailed Desktop LH (/perf/healthy)',
      durationMs: detDesktop.totalDurationMs,
      primaryNavs: 1,
      extraPerfNavs: detDesktop.performanceSummary?.additionalAuditNavigations ?? 0,
      requestsObservedOrUsed: `${dc.requestsConsumed ?? 0} LH`,
      score: String(dc.score ?? dc.scoreStatus),
      evidenceBytes: dc.evidenceBytesStored,
      status: dc.executionStatus,
    });

    await record(
      'P3C-03',
      'lighthouse',
      'Genuine Lighthouse 13 desktop execution & score',
      async () => {
        return {
          ok:
            dc.lighthouseVersion === '13.9.1' &&
            dc.score !== null &&
            dc.score >= 0 &&
            dc.score <= 100,
          summary: `lh=${dc.lighthouseVersion}, score=${dc.score}, status=${dc.scoreStatus}`,
        };
      },
    );

    // D: Detailed Mobile
    const detMobile = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'detailed',
        profiles: ['mobile'],
        repeats: 1,
        captureEvidence: true,
      },
    });
    const mc = detMobile.performancePayload!.cells[0]!;
    workloadComparison.push({
      label: 'D. Detailed Mobile LH (/perf/healthy)',
      durationMs: detMobile.totalDurationMs,
      primaryNavs: 1,
      extraPerfNavs: detMobile.performanceSummary?.additionalAuditNavigations ?? 0,
      requestsObservedOrUsed: `${mc.requestsConsumed ?? 0} LH`,
      score: String(mc.score ?? mc.scoreStatus),
      evidenceBytes: mc.evidenceBytesStored,
      status: mc.executionStatus,
    });

    await record(
      'P3C-04',
      'profiles',
      'Profile metadata distinguishes Desktop vs Mobile emulation',
      async () => {
        const ok =
          dc.profileMeta.isMobile === false &&
          mc.profileMeta.isMobile === true &&
          mc.profileMeta.cpuSlowdownMultiplier === 4 &&
          dc.profileMeta.viewportWidth === 1280 &&
          mc.profileMeta.viewportWidth === 412;
        return {
          ok,
          summary: `desktop=${dc.profileMeta.viewportWidth}x${dc.profileMeta.viewportHeight}, mobile=${mc.profileMeta.viewportWidth}x${mc.profileMeta.viewportHeight} (${mc.profileMeta.cpuSlowdownMultiplier}x CPU)`,
        };
      },
    );

    await record(
      'P3C-05',
      'honesty',
      'Laboratory disclaimer present (never claims field CrUX)',
      async () => {
        return {
          ok: detMobile.performanceSummary?.disclaimer === PERFORMANCE_LAB_DISCLAIMER,
          summary: 'disclaimer verified verbatim',
        };
      },
    );

    await record(
      'P3C-06',
      'honesty',
      'INP remains null (never invented from navigation)',
      async () => {
        const inp = mc.metrics.find((m) => m.id === 'inp')?.value;
        return { ok: inp === null, summary: `inp=${String(inp)}` };
      },
    );

    await record('P3C-07', 'scoring', 'Lightweight never invents Lighthouse score', async () => {
      return {
        ok: lwHealthy.performanceSummary?.singlePageScore === null,
        summary: `lwScore=${String(lwHealthy.performanceSummary?.singlePageScore)}`,
      };
    });

    // Heavy Fixture B
    const lwHeavy = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/heavy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    const hCell = lwHeavy.performancePayload!.cells[0]!;

    await record(
      'P3C-08',
      'resources',
      'Resource-type breakdown captures heavy image/JS/CSS',
      async () => {
        const bd = hCell.resourceBreakdown;
        return {
          ok:
            bd.image.transferBytes > 200 * 1024 &&
            bd.script.transferBytes > 100 * 1024 &&
            bd.stylesheet.transferBytes > 50 * 1024,
          summary: `img=${Math.round(bd.image.transferBytes / 1024)}KB js=${Math.round(bd.script.transferBytes / 1024)}KB css=${Math.round(bd.stylesheet.transferBytes / 1024)}KB`,
        };
      },
    );

    await record(
      'P3C-09',
      'resources',
      'Transfer vs decoded bytes tracked distinctly',
      async () => {
        return {
          ok:
            hCell.resourceBreakdown.totalTransferBytes > 0 &&
            hCell.resourceBreakdown.totalDecodedBytes > 0,
          summary: `transfer=${hCell.resourceBreakdown.totalTransferBytes} decoded=${hCell.resourceBreakdown.totalDecodedBytes}`,
        };
      },
    );

    await record(
      'P3C-10',
      'waterfall',
      'Waterfall entries carry measured start/end/duration',
      async () => {
        const timed = hCell.resources.filter(
          (r) => r.startTimeMs !== null && r.durationMs !== null,
        );
        return {
          ok: timed.length >= 4,
          summary: `timed=${timed.length}/${hCell.resources.length}`,
        };
      },
    );

    // Delayed Fixture C
    const lwDelayed = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/delayed`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    await record('P3C-11', 'loading', 'Controlled ~450ms delay reflected in TTFB', async () => {
      const ttfb =
        lwDelayed.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'ttfb')?.value ?? 0;
      return { ok: ttfb >= 350, summary: `ttfb=${ttfb}ms` };
    });

    // Blocking Fixture D
    const lwBlocking = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/blocking`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    await record(
      'P3C-12',
      'responsiveness',
      'Main-thread ~220ms busy loop observed as longtask',
      async () => {
        const lt =
          lwBlocking.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'long_task_count')
            ?.value ?? 0;
        return { ok: lt >= 1, summary: `longTasks=${lt}` };
      },
    );

    // CLS Fixture E
    const lwCls = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/cls`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 250,
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    await record(
      'P3C-13',
      'stability',
      'Session-window CLS detects post-render layout shift',
      async () => {
        const cls =
          lwCls.performancePayload!.cells[0]!.metrics.find((m) => m.id === 'cls')?.value ?? 0;
        const winCheck = computeSessionWindowCls([
          { value: 0.1, startTime: 0 },
          { value: 0.2, startTime: 3000 },
        ]);
        return {
          ok: cls > 0.05 && winCheck === 0.2,
          summary: `cls=${cls}, windowUnitCheck=${winCheck}`,
        };
      },
    );

    await record(
      'P3C-14',
      'grouping',
      'Shared opportunity grouping uses max (never summed) savings',
      async () => {
        const g = groupPerformanceOpportunities(
          [
            {
              auditId: 'image-delivery-insight',
              title: 'Images',
              description: '',
              group: 'insights',
              score: 0.2,
              displayValue: '',
              savingsBytes: 1000,
              savingsMs: 100,
              sampleResources: ['https://a.test/i.png'],
              evidenceItems: [],
              pageUrl: 'https://a.test/',
              profile: 'mobile',
            },
            {
              auditId: 'image-delivery-insight',
              title: 'Images',
              description: '',
              group: 'insights',
              score: 0.3,
              displayValue: '',
              savingsBytes: 2000,
              savingsMs: 200,
              sampleResources: ['https://a.test/i.png'],
              evidenceItems: [],
              pageUrl: 'https://a.test/p2',
              profile: 'desktop',
            },
          ],
          [],
        );
        return {
          ok: g.length === 1 && g[0]!.maxEstimatedSavingsBytes === 2000,
          summary: `groups=${g.length}, maxBytes=${g[0]?.maxEstimatedSavingsBytes}`,
        };
      },
    );

    // Policy-blocked Fixture H + security guard tests
    const guardProxy = await startGuardProxy({
      allowedPorts: [80, 443, fixturePort, sentinelPort],
      allowPrivateNetworkForTest: true,
    });
    try {
      sentinelHits = 0;
      postHits = 0;
      const guardedOut = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 40,
          maxTransferBytes: 5_000_000,
          maxDurationMs: 20_000,
          maxConnections: 40,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 18_000,
      });

      await record(
        'P3C-15',
        'policy',
        'Policy-blocked POST attributed as scan_limitation',
        async () => {
          const hasPol = guardedOut.rawOpportunities.some((o) => o.group === 'policy_limitation');
          return {
            ok: hasPol && guardedOut.cell.scoreStatus === 'qualified',
            summary: `policyOpp=${hasPol}, scoreStatus=${guardedOut.cell.scoreStatus}`,
          };
        },
      );

      await record(
        'P3C-21',
        'safety',
        'Guard proxy blocks POST and WebSocket upgrade during LH',
        async () => {
          return {
            ok: postHits === 0 && sentinelHits === 0,
            summary: `postHits=${postHits}, sentinelHits=${sentinelHits}`,
          };
        },
      );

      sentinelHits = 0;
      const redirOut = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/redir`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 40,
          maxTransferBytes: 5_000_000,
          maxDurationMs: 20_000,
          maxConnections: 40,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 12_000,
      });
      await record(
        'P3C-22',
        'safety',
        'Out-of-scope redirect blocked in CDP Response stage',
        async () => {
          return {
            ok: sentinelHits === 0 && redirOut.cell.score === null,
            summary: `sentinelHits=${sentinelHits}, score=${String(redirOut.cell.score)}`,
          };
        },
      );

      const rateOut = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/rate-429`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 40,
          maxTransferBytes: 5_000_000,
          maxDurationMs: 20_000,
          maxConnections: 40,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 12_000,
      });
      await record(
        'P3C-20',
        'resilience',
        'HTTP 429 stops audit cleanly without fake score',
        async () => {
          return {
            ok: rateOut.rateLimited && rateOut.cell.score === null,
            summary: `rateLimited=${rateOut.rateLimited}, score=${String(rateOut.cell.score)}`,
          };
        },
      );

      // Budget exhaustion (G)
      const tightBudget = new CrawlBudget({
        maxRequests: 1,
        maxTransferBytes: 5_000_000,
        maxDurationMs: 20_000,
        maxConnections: 20,
      });
      const limOut = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: tightBudget,
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        auditTimeoutMs: 12_000,
      });
      workloadComparison.push({
        label: 'G. Constrained budget (1 req cap)',
        durationMs: limOut.cell.durationMs,
        primaryNavs: 0,
        extraPerfNavs: limOut.cell.additionalAuditNavigations,
        requestsObservedOrUsed: `${tightBudget.getStats().requestsUsed}/1`,
        score: `${limOut.cell.scoreStatus} (${String(limOut.cell.score)})`,
        evidenceBytes: 0,
        status: limOut.cell.executionStatus,
      });

      await record(
        'P3C-16',
        'budget',
        'Shared request budget stops LH audit cleanly (never 0 score)',
        async () => {
          return {
            ok: limOut.cell.score === null && limOut.budgetExhausted,
            summary: `score=${String(limOut.cell.score)}, budgetExhausted=${limOut.budgetExhausted}`,
          };
        },
      );

      await record(
        'P3C-17',
        'budget',
        'Transfer/duration budget cap tracked via CrawlBudget',
        async () => {
          const b = new CrawlBudget({
            maxRequests: 50,
            maxTransferBytes: 100,
            maxDurationMs: 1000,
            maxConnections: 20,
          });
          return {
            ok: b.maxTransferBytes === 100 && b.maxDurationMs === 1000,
            summary: 'CrawlBudget limits wired',
          };
        },
      );

      await record(
        'P3C-18',
        'budget',
        'Evidence budget caps filmstrip storage independently',
        async () => {
          const eb = createPerformanceEvidenceBudget(0);
          const noFilm = await runGuardedLighthouseAudit({
            targetUrl: `http://127.0.0.1:${fixturePort}/`,
            profile: 'desktop',
            repeats: 1,
            captureEvidence: true,
            guardProxy,
            isStrictPublic: true,
            budget: new CrawlBudget({
              maxRequests: 40,
              maxTransferBytes: 5_000_000,
              maxDurationMs: 20_000,
              maxConnections: 40,
            }),
            evidenceBudget: eb,
            allowPrivateNetworkForTest: true,
            auditTimeoutMs: 15_000,
          });
          return {
            ok: noFilm.evidenceBytesStored === 0 && noFilm.cell.filmstrip.length === 0,
            summary: `bytes=${noFilm.evidenceBytesStored}`,
          };
        },
      );

      // Cancellation (P3C-19)
      const ac = new AbortController();
      ac.abort();
      const canc = await runGuardedLighthouseAudit({
        targetUrl: `http://127.0.0.1:${fixturePort}/`,
        profile: 'desktop',
        repeats: 1,
        captureEvidence: false,
        guardProxy,
        isStrictPublic: true,
        budget: new CrawlBudget({
          maxRequests: 40,
          maxTransferBytes: 5_000_000,
          maxDurationMs: 20_000,
          maxConnections: 40,
        }),
        evidenceBudget: createPerformanceEvidenceBudget(),
        allowPrivateNetworkForTest: true,
        abortSignal: ac.signal,
      });
      await record(
        'P3C-19',
        'resilience',
        'Cancellation aborts cleanly with zero lingering score',
        async () => {
          return {
            ok: canc.cell.executionStatus === 'cancelled' && canc.cell.score === null,
            summary: `status=${canc.cell.executionStatus}`,
          };
        },
      );
    } finally {
      await guardProxy.close();
    }

    // E: Repeated measurements (2 repeats desktop)
    const repRun = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/healthy`,
      urlPolicy: 'allow_demo_origin',
      performance: {
        enabled: true,
        mode: 'detailed',
        profiles: ['desktop'],
        repeats: 2,
        captureEvidence: false,
      },
    });
    const rc = repRun.performancePayload!.cells[0]!;
    workloadComparison.push({
      label: 'E. Repeated detailed desktop (×2)',
      durationMs: repRun.totalDurationMs,
      primaryNavs: 1,
      extraPerfNavs: repRun.performanceSummary?.additionalAuditNavigations ?? 0,
      requestsObservedOrUsed: `${rc.requestsConsumed ?? 0} LH`,
      score: rc.scoreRange
        ? `${rc.score} (${rc.scoreRange[0]}–${rc.scoreRange[1]})`
        : String(rc.score),
      evidenceBytes: rc.evidenceBytesStored,
      status: rc.executionStatus,
    });

    await record('P3C-23', 'accounting', 'Per-page completion counts accurate', async () => {
      const s = repRun.performanceSummary!;
      return {
        ok: s.fullyAnalyzedPages === 1 && s.partiallyAnalyzedPages === 0,
        summary: `fully=${s.fullyAnalyzedPages}/${s.selectedPages}`,
      };
    });

    await record('P3C-24', 'repeats', 'Multiple repeats produce median + range', async () => {
      return {
        ok: rc.completedRepeats === 2 && rc.scoreRange !== null,
        summary: `completed=${rc.completedRepeats}/2, range=${JSON.stringify(rc.scoreRange)}`,
      };
    });

    await record(
      'P3C-25',
      'compat',
      'Legacy RunRecord without performance stays null',
      async () => {
        const parsed = RunRecordSchema.parse({
          id: '550e8400-e29b-4141-a716-446655440088',
          targetId: 'healthy-demo',
          targetName: 'Legacy',
          targetUrl: 'http://127.0.0.1:4174/healthy',
          executionStatus: 'completed',
          siteOutcome: 'passed',
          currentStep: 'Done',
          createdAt: '2026-01-01T00:00:00.000Z',
          startedAt: '2026-01-01T00:00:00.100Z',
          completedAt: '2026-01-01T00:00:01.000Z',
          totalDurationMs: 900,
          page: {
            requestedUrl: 'http://127.0.0.1:4174/healthy',
            finalUrl: 'http://127.0.0.1:4174/healthy',
            navigationSucceeded: true,
            httpStatus: 200,
            pageTitle: 'Legacy',
            loadDurationMs: 100,
            observationDurationMs: 50,
          },
          findings: [],
          findingCount: 0,
          severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
          artifacts: [],
          engineError: null,
        });
        return {
          ok: parsed.performanceConfig === null && parsed.performanceSummary === null,
          summary: 'legacy null defaults preserved',
        };
      },
    );

    await record(
      'P3C-26',
      'planning',
      'Workload estimator computes detailed cold navs accurately',
      async () => {
        const est = estimateScanWorkload({
          strategy: 'balanced',
          maxPrimaryPages: 5,
          checkBrokenLinks: false,
          captureScreenshots: false,
          accessibilityEnabled: false,
          performance: {
            enabled: true,
            mode: 'detailed',
            profiles: ['desktop', 'mobile'],
            repeats: 2,
          },
          performanceCoverage: { mode: 'representative', maxSelectedPages: 3, selectedUrls: [] },
          maxRequests: 1200,
          maxTransferBytes: 50_000_000,
          maxCrawlDurationMs: 300_000,
          maxTotalScreenshotBytes: 25_000_000,
        });
        return {
          ok: est.maxPerformanceAuditCombinations === 12,
          summary: `combos=${est.maxPerformanceAuditCombinations}`,
        };
      },
    );

    await record(
      'P3C-27',
      'disabled',
      'Disabled performance module returns null summary',
      async () => {
        return {
          ok: coreOnly.performanceSummary === null && coreOnly.performancePayload === null,
          summary: 'summary=null',
        };
      },
    );

    // F: All 5 modules enabled on /perf/mixed
    const mixed = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/perf/mixed`,
      urlPolicy: 'allow_demo_origin',
      accessibility: { enabled: true, profile: 'wcag22aa', captureElementScreenshots: true },
      responsive: {
        enabled: true,
        profiles: ['desktop', 'mobile'],
        customViewport: null,
        captureScreenshots: true,
      },
      crossBrowser: {
        enabled: true,
        engines: ['chromium', 'firefox', 'webkit'],
        captureScreenshots: true,
      },
      performance: {
        enabled: true,
        mode: 'lightweight',
        profiles: ['desktop'],
        repeats: 1,
        captureEvidence: false,
      },
    });
    workloadComparison.push({
      label: 'F. All 5 modules (/perf/mixed, LW perf)',
      durationMs: mixed.totalDurationMs,
      primaryNavs: 1,
      extraPerfNavs: 0,
      requestsObservedOrUsed: `${mixed.observedRequestCount} core`,
      score: 'LW',
      evidenceBytes: mixed.performanceSummary?.evidenceBytesStored ?? 0,
      status: mixed.overallOutcome ?? mixed.executionStatus,
    });

    await record(
      'P3C-28',
      'integration',
      'Mixed 5-module Fixture F reports all modules independently',
      async () => {
        const m =
          mixed.moduleOutcomes ??
          computeUnifiedModuleOutcomes({
            executionStatus: mixed.executionStatus,
            coreSiteOutcome: mixed.siteOutcome,
            coreInspectionCoverage: mixed.inspectionCoverage,
            coreDetectedIssues: 0,
            corePotentialIssues: 0,
            accessibility: mixed.accessibilitySummary,
            responsive: mixed.responsiveSummary,
            crossBrowser: mixed.crossBrowserSummary,
            performance: mixed.performanceSummary,
          });
        const ok =
          m.coreDiagnostics === 'issues_found' &&
          m.accessibility === 'issues_found' &&
          m.responsive === 'issues_found' &&
          m.crossBrowser === 'issues_found' &&
          m.performance !== 'not_run';
        return {
          ok,
          summary: `core=${m.coreDiagnostics}, a11y=${m.accessibility}, resp=${m.responsive}, xb=${m.crossBrowser}, perf=${m.performance}`,
        };
      },
    );
  } finally {
    fixture.closeAllConnections?.();
    sentinel.closeAllConnections?.();
    await new Promise<void>((r) => fixture.close(() => r()));
    await new Promise<void>((r) => sentinel.close(() => r()));
    await demoSite.close();
  }

  return {
    timestamp: new Date().toISOString(),
    environment: `${process.platform} ${process.arch} · Node ${process.version}`,
    lighthouseVersion: lhVersion,
    passedCount: cases.filter((c) => c.passed).length,
    totalCount: cases.length,
    cases,
    workloadComparison,
  };
}
