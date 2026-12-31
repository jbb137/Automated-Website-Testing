import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AxeResults } from 'axe-core';
import { startDemoSiteServer } from '@sitelens/demo-site';
import {
  ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
  RunRecordSchema,
  defaultAccessibilityConfig,
  toRunSummary,
} from '@sitelens/shared';
import { crawlWebsite } from '../crawl/crawler.js';
import { runWebsiteScan } from '../runner.js';

export interface A11yBenchmarkCaseResult {
  id: string;
  description: string;
  passed: boolean;
  durationMs: number;
  expectedSummary: string;
  actualSummary: string;
}

export interface A11yOverheadEntry {
  target: string;
  disabledDurationsMs: number[];
  enabledDurationsMs: number[];
  disabledMedianMs: number;
  enabledMedianMs: number;
  overheadMs: number;
  overheadPct: number | null;
}

export interface A11yBenchmarkReport {
  timestamp: string;
  environment: string;
  engineVersion: string;
  summary: {
    totalCases: number;
    passedCases: number;
    failedCases: number;
  };
  cases: A11yBenchmarkCaseResult[];
  overhead: A11yOverheadEntry[];
  disclaimer: string;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 100) / 100
    : sorted[mid]!;
}

function startLocalServer(
  handler: (reqUrl: string) => { status: number; html: string },
): Promise<{ origin: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server: Server = createServer((req, res) => {
      const r = handler(req.url ?? '/');
      const buf = Buffer.from(r.html, 'utf8');
      res.writeHead(r.status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.byteLength,
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        origin: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((ok, fail) => server.close((err) => (err ? fail(err) : ok()))),
      });
    });
  });
}

export async function runAccessibilityBenchmark(): Promise<A11yBenchmarkReport> {
  const demoSite = await startDemoSiteServer({ port: 0 });
  const customSrv = await startLocalServer((u) => {
    if (u === '/bp') {
      return {
        status: 200,
        html: '<!doctype html><html lang="en"><head><title>BP</title></head><body><h1>One</h1><h3>Three</h3><img src="x.png" /></body></html>',
      };
    }
    if (u === '/many') {
      const btns = Array.from(
        { length: 14 },
        (_, i) => `<button id="b${i}" type="button"></button>`,
      ).join('');
      return {
        status: 200,
        html: `<!doctype html><html lang="en"><head><title>Many</title></head><body><main><h1>Many</h1>${btns}</main></body></html>`,
      };
    }
    return {
      status: 403,
      html: '<!doctype html><html lang="en"><head><title>403</title></head><body>Forbidden</body></html>',
    };
  });

  const cases: A11yBenchmarkCaseResult[] = [];
  const runCase = async (
    id: string,
    description: string,
    expectedSummary: string,
    fn: () => Promise<{ passed: boolean; actualSummary: string }>,
  ) => {
    const t0 = Date.now();
    try {
      const res = await fn();
      cases.push({
        id,
        description,
        passed: res.passed,
        durationMs: Date.now() - t0,
        expectedSummary,
        actualSummary: res.actualSummary,
      });
    } catch (error: unknown) {
      cases.push({
        id,
        description,
        passed: false,
        durationMs: Date.now() - t0,
        expectedSummary,
        actualSummary: `ERROR: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  try {
    // 1. Healthy fixture (also covers 3 & 4 healthy half)
    const healthyRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true }),
    });
    await runCase('A01', 'Healthy accessible page (Fixture A)', '0 WCAG violations', async () => ({
      passed:
        healthyRes.accessibilitySummary?.status === 'completed' &&
        healthyRes.accessibilitySummary.uniqueViolationRuleGroups === 0,
      actualSummary: `status=${healthyRes.accessibilitySummary?.status}, violations=${healthyRes.accessibilitySummary?.uniqueViolationRuleGroups}`,
    }));

    // 2. Known violations (Fixture B)
    const faultyRes = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/a11y/faulty`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      accessibility: defaultAccessibilityConfig({ enabled: true, captureElementScreenshots: true }),
    });
    const faultyRules = (faultyRes.accessibilityPayload?.groups ?? [])
      .filter((g) => g.bucket === 'violation')
      .map((g) => g.ruleId)
      .sort();
    await runCase('A02', 'Known violations page (Fixture B)', '7 exact WCAG rules', async () => ({
      passed:
        faultyRules.join(',') ===
        'aria-valid-attr,button-name,color-contrast,html-has-lang,image-alt,label,link-name',
      actualSummary: faultyRules.join(','),
    }));

    // 3. Labeled vs unlabeled form controls
    await runCase(
      'A03',
      'Labeled vs unlabeled inputs',
      'A: no label violation; B: label violation',
      async () => {
        const aHasLabel = (healthyRes.accessibilityPayload?.groups ?? []).some(
          (g) => g.ruleId === 'label',
        );
        const bHasLabel = faultyRules.includes('label');
        return { passed: !aHasLabel && bHasLabel, actualSummary: `A=${aHasLabel}, B=${bHasLabel}` };
      },
    );

    // 4. Decorative alt="" vs missing alt
    await runCase(
      'A04',
      'Decorative alt="" vs missing alt',
      'A: no image-alt; B: image-alt',
      async () => {
        const aHasAlt = (healthyRes.accessibilityPayload?.groups ?? []).some(
          (g) => g.ruleId === 'image-alt',
        );
        const bHasAlt = faultyRules.includes('image-alt');
        return { passed: !aHasAlt && bHasAlt, actualSummary: `A=${aHasAlt}, B=${bHasAlt}` };
      },
    );

    // 5. Color contrast measured data
    await runCase(
      'A05',
      'Color contrast rule with measured ratio',
      'contrastRatio is a number',
      async () => {
        const cg = faultyRes.accessibilityPayload?.groups.find(
          (g) => g.ruleId === 'color-contrast',
        );
        const ratio = cg?.elements[0]?.contrastData?.contrastRatio ?? null;
        return { passed: typeof ratio === 'number', actualSummary: `ratio=${ratio}` };
      },
    );

    // 6. Ambiguous/incomplete & skipped iframe (Fixture D)
    await runCase(
      'A06',
      'Ambiguous contrast & skipped sandbox iframe (Fixture D)',
      'status=partial, incomplete color-contrast, >=1 frame skipped',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/ambiguous`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
        });
        const inc = (r.accessibilityPayload?.groups ?? []).some(
          (g) => g.ruleId === 'color-contrast' && g.bucket === 'incomplete',
        );
        const skipped =
          (r.accessibilitySummary?.crossOriginFramesSkipped ?? 0) +
          (r.accessibilitySummary?.inaccessibleFramesSkipped ?? 0);
        return {
          passed: r.accessibilitySummary?.status === 'partial' && inc && skipped >= 1,
          actualSummary: `status=${r.accessibilitySummary?.status}, incomplete=${inc}, framesSkipped=${skipped}`,
        };
      },
    );

    // 7. Best-practice vs WCAG separation
    await runCase(
      'A07',
      'Best-practice findings separate from WCAG violations',
      'heading-order in best_practice, image-alt in violation',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${customSrv.origin}/bp`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({
            enabled: true,
            profile: 'wcag22aa_best_practice',
          }),
        });
        const gs = r.accessibilityPayload?.groups ?? [];
        const bpOk = gs.some((g) => g.ruleId === 'heading-order' && g.bucket === 'best_practice');
        const vOk = gs.some((g) => g.ruleId === 'image-alt' && g.bucket === 'violation');
        const vCountMatch =
          r.accessibilitySummary?.uniqueViolationRuleGroups ===
          gs.filter((g) => g.bucket === 'violation').length;
        return {
          passed: bpOk && vOk && vCountMatch,
          actualSummary: `bp=${bpOk}, v=${vOk}, countMatch=${vCountMatch}`,
        };
      },
    );

    // 8, 9, 10: Multi-page Fixture C
    const cRes = await crawlWebsite({
      runId: '550e8400-e29b-41d4-a716-446655440920',
      startUrl: `${demoSite.origin}/a11y/multipage/`,
      urlPolicy: 'allow_demo_origin',
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: true,
        excludedPaths: [],
      },
      isDemoFixture: true,
      accessibility: defaultAccessibilityConfig({ enabled: true, captureElementScreenshots: true }),
    });
    const cGroups = cRes.accessibilityPayload?.groups ?? [];

    await runCase(
      'A08',
      'Multiple same-rule elements on one page',
      'button-name: 1 group, 2 occ, 1 page',
      async () => {
        const g = cGroups.find((x) => x.ruleId === 'button-name' && x.bucket === 'violation');
        return {
          passed: Boolean(g && g.occurrenceCount === 2 && g.affectedPageCount === 1),
          actualSummary: `occ=${g?.occurrenceCount}, pages=${g?.affectedPageCount}`,
        };
      },
    );

    await runCase(
      'A09',
      'Recurring shared nav violation across 3 pages',
      'link-name: 1 group, 3 occ, 3 pages',
      async () => {
        const g = cGroups.find((x) => x.ruleId === 'link-name' && x.bucket === 'violation');
        return {
          passed: Boolean(g && g.occurrenceCount === 3 && g.affectedPageCount === 3),
          actualSummary: `occ=${g?.occurrenceCount}, pages=${g?.affectedPageCount}`,
        };
      },
    );

    await runCase(
      'A10',
      'Distinct elements remain separate in elementSubgroups',
      'button-name has 2 subgroups (#home-btn-1, #home-btn-2)',
      async () => {
        const g = cGroups.find((x) => x.ruleId === 'button-name' && x.bucket === 'violation');
        const count = g?.elementSubgroups.length ?? 0;
        return { passed: count === 2, actualSummary: `subgroups=${count}` };
      },
    );

    // 11. Blocked / HTTP 403 page skipped
    await runCase(
      'A11',
      'Restricted HTTP 403 page skips accessibility safely',
      'status=skipped, pagesAnalyzed=0',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${customSrv.origin}/forbidden`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
        });
        return {
          passed:
            r.accessibilitySummary?.status === 'skipped' &&
            r.accessibilitySummary.pagesAnalyzed === 0,
          actualSummary: `status=${r.accessibilitySummary?.status}, analyzed=${r.accessibilitySummary?.pagesAnalyzed}`,
        };
      },
    );

    // 12. Accessibility timeout
    await runCase(
      'A12',
      'Accessibility timeout preserves core diagnostics',
      'core=completed, a11y=failed',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/healthy`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
          accessibilityTimeoutMs: 25,
          executeAxeOverride: async () =>
            new Promise<AxeResults>((resolve) => setTimeout(() => resolve({} as AxeResults), 400)),
        });
        return {
          passed:
            r.executionStatus === 'completed' &&
            r.page.httpStatus === 200 &&
            r.accessibilitySummary?.status === 'failed',
          actualSummary: `core=${r.executionStatus}, a11y=${r.accessibilitySummary?.status}`,
        };
      },
    );

    // 13. Module failure
    await runCase(
      'A13',
      'Accessibility module crash preserves core diagnostics',
      'core=completed, a11y=failed',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/healthy`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
          executeAxeOverride: async () => {
            throw new Error('Injected benchmark failure');
          },
        });
        return {
          passed:
            r.executionStatus === 'completed' &&
            r.screenshot !== null &&
            r.accessibilitySummary?.status === 'failed',
          actualSummary: `core=${r.executionStatus}, a11y=${r.accessibilitySummary?.status}`,
        };
      },
    );

    // 14. Mid-analysis cancellation
    await runCase(
      'A14',
      'Mid-analysis cancellation terminates cleanly',
      'core=cancelled, a11y=cancelled',
      async () => {
        const ac = new AbortController();
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/healthy`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          abortSignal: ac.signal,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
          executeAxeOverride: async () =>
            new Promise<AxeResults>((resolve) => {
              setTimeout(() => ac.abort(), 20);
              setTimeout(() => resolve({} as AxeResults), 400);
            }),
        });
        return {
          passed:
            r.executionStatus === 'cancelled' && r.accessibilitySummary?.status === 'cancelled',
          actualSummary: `core=${r.executionStatus}, a11y=${r.accessibilitySummary?.status}`,
        };
      },
    );

    // 15. Element screenshot cap preserves all findings
    await runCase(
      'A15',
      'Element screenshot cap retains all 14 findings',
      'crops<=10, occ=14',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${customSrv.origin}/many`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({
            enabled: true,
            captureElementScreenshots: true,
          }),
        });
        const g = r.accessibilityPayload?.groups.find((x) => x.ruleId === 'button-name');
        return {
          passed:
            r.elementScreenshots.length <= ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP &&
            g?.occurrenceCount === 14,
          actualSummary: `crops=${r.elementScreenshots.length}, occ=${g?.occurrenceCount}`,
        };
      },
    );

    // 16. Follow-up scan after cancellation
    await runCase(
      'A16',
      'Follow-up healthy scan succeeds after failure/cancel',
      'completed, 0 violations',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/healthy`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
        });
        return {
          passed:
            r.executionStatus === 'completed' &&
            r.accessibilitySummary?.status === 'completed' &&
            r.accessibilitySummary.uniqueViolationRuleGroups === 0,
          actualSummary: `core=${r.executionStatus}, a11y=${r.accessibilitySummary?.status}, v=${r.accessibilitySummary?.uniqueViolationRuleGroups}`,
        };
      },
    );

    // 17. Legacy record compatibility
    await runCase(
      'A17',
      'Legacy run record without a11y fields stays null (not 0)',
      'accessibilitySummary=null',
      async () => {
        const rec = RunRecordSchema.parse({
          id: '550e8400-e29b-41d4-a716-446655440999',
          targetId: 'healthy-demo',
          targetName: 'Legacy Demo',
          targetUrl: 'http://127.0.0.1:4174/healthy',
          isControlledFixture: true,
          executionStatus: 'completed',
          siteOutcome: 'passed',
          currentStep: 'Scan completed',
          createdAt: '2026-12-27T12:00:00.000Z',
          startedAt: '2026-12-27T12:00:00.000Z',
          completedAt: '2026-12-27T12:00:00.500Z',
          totalDurationMs: 500,
          page: {
            requestedUrl: 'http://127.0.0.1:4174/healthy',
            finalUrl: 'http://127.0.0.1:4174/healthy',
            navigationSucceeded: true,
            httpStatus: 200,
            pageTitle: 'Legacy',
            loadDurationMs: 40,
          },
          findings: [],
          findingCount: 0,
          severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
          artifacts: [],
          engineError: null,
        });
        const sum = toRunSummary(rec);
        return {
          passed: rec.accessibilitySummary === null && sum.accessibilitySummary === null,
          actualSummary: `record=${String(rec.accessibilitySummary)}, summary=${String(sum.accessibilitySummary)}`,
        };
      },
    );

    // 18. Accessibility disabled
    await runCase(
      'A18',
      'Accessibility disabled produces null summary and 0 modules',
      'accessibilitySummary=null, moduleResults=0',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/faulty`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          accessibility: defaultAccessibilityConfig({ enabled: false }),
        });
        return {
          passed: r.accessibilitySummary === null && r.moduleResults.length === 0,
          actualSummary: `summary=${String(r.accessibilitySummary)}, modules=${r.moduleResults.length}`,
        };
      },
    );

    // 19. Mixed diagnostics + accessibility (Fixture E)
    await runCase(
      'A19',
      'Mixed diagnostic and accessibility defects (Fixture E)',
      'both core faults and a11y violations without inflation',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/mixed`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 120,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
        });
        const cats = new Set(r.findings.map((f) => f.category));
        const hasCore =
          cats.has('console_error') && cats.has('uncaught_exception') && cats.has('http_error');
        const rules = (r.accessibilityPayload?.groups ?? [])
          .filter((g) => g.bucket === 'violation')
          .map((g) => g.ruleId);
        const hasA11y = rules.includes('image-alt') && rules.includes('button-name');
        return {
          passed: hasCore && hasA11y,
          actualSummary: `core=${hasCore} (${r.findings.length}), a11y=${hasA11y} (${rules.join(',')})`,
        };
      },
    );

    // Overhead measurement (disabled vs enabled, 3 runs each)
    const overheadTargets: Array<{
      label: string;
      run: (enabled: boolean) => Promise<number>;
    }> = [
      {
        label: 'healthy-single',
        run: async (enabled) => {
          const r = await runWebsiteScan({
            targetUrl: `${demoSite.origin}/a11y/healthy`,
            urlPolicy: 'allow_demo_origin',
            observationWindowMs: 50,
            accessibility: defaultAccessibilityConfig({ enabled, captureElementScreenshots: true }),
          });
          return r.totalDurationMs;
        },
      },
      {
        label: 'faulty-single',
        run: async (enabled) => {
          const r = await runWebsiteScan({
            targetUrl: `${demoSite.origin}/a11y/faulty`,
            urlPolicy: 'allow_demo_origin',
            observationWindowMs: 50,
            accessibility: defaultAccessibilityConfig({ enabled, captureElementScreenshots: true }),
          });
          return r.totalDurationMs;
        },
      },
      {
        label: 'multipage-a11y (3 pages)',
        run: async (enabled) => {
          const r = await crawlWebsite({
            startUrl: `${demoSite.origin}/a11y/multipage/`,
            urlPolicy: 'allow_demo_origin',
            config: {
              preset: 'quick',
              maxPages: 10,
              maxDepth: 2,
              checkBrokenLinks: false,
              captureScreenshots: true,
              excludedPaths: [],
            },
            isDemoFixture: true,
            accessibility: defaultAccessibilityConfig({ enabled, captureElementScreenshots: true }),
          });
          return r.totalDurationMs;
        },
      },
      {
        label: 'multipage-fixture (depth 2)',
        run: async (enabled) => {
          const r = await crawlWebsite({
            startUrl: `${demoSite.origin}/multipage/`,
            urlPolicy: 'allow_demo_origin',
            config: {
              preset: 'standard',
              maxPages: 25,
              maxDepth: 2,
              checkBrokenLinks: true,
              captureScreenshots: true,
              excludedPaths: [],
            },
            isDemoFixture: true,
            accessibility: defaultAccessibilityConfig({ enabled, captureElementScreenshots: true }),
          });
          return r.totalDurationMs;
        },
      },
    ];

    const overhead: A11yOverheadEntry[] = [];
    for (const target of overheadTargets) {
      const disabledDurationsMs: number[] = [];
      const enabledDurationsMs: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        disabledDurationsMs.push(await target.run(false));
        enabledDurationsMs.push(await target.run(true));
      }
      const dMed = median(disabledDurationsMs);
      const eMed = median(enabledDurationsMs);
      const diff = Math.round((eMed - dMed) * 100) / 100;
      overhead.push({
        target: target.label,
        disabledDurationsMs,
        enabledDurationsMs,
        disabledMedianMs: dMed,
        enabledMedianMs: eMed,
        overheadMs: diff,
        overheadPct: dMed > 0 ? Math.round((diff / dMed) * 1000) / 10 : null,
      });
    }

    const passedCases = cases.filter((c) => c.passed).length;
    return {
      timestamp: new Date().toISOString(),
      environment: `node ${process.version} / ${process.platform} ${process.arch}`,
      engineVersion: 'axe-core 4.14.1',
      summary: {
        totalCases: cases.length,
        passedCases,
        failedCases: cases.length - passedCases,
      },
      cases,
      overhead,
      disclaimer:
        'Controlled local fixture results only — not a WCAG compliance guarantee or benchmark on arbitrary public websites.',
    };
  } finally {
    await customSrv.close();
    await demoSite.close();
  }
}
