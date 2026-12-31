import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startDemoSiteServer } from '@sitelens/demo-site';
import {
  RunRecordSchema,
  defaultAccessibilityConfig,
  defaultResponsiveConfig,
  toRunSummary,
} from '@sitelens/shared';
import { crawlWebsite } from '../crawl/crawler.js';
import { runWebsiteScan } from '../runner.js';

export interface ResponsiveBenchmarkCaseResult {
  id: string;
  description: string;
  passed: boolean;
  durationMs: number;
  expectedSummary: string;
  actualSummary: string;
}

export interface ResponsiveOverheadEntry {
  configuration: string;
  target: string;
  durationsMs: number[];
  medianMs: number;
  responsiveModuleMs: number;
  navigations: number;
  screenshots: number;
}

export interface ResponsiveBenchmarkReport {
  timestamp: string;
  environment: string;
  summary: {
    totalCases: number;
    passedCases: number;
    failedCases: number;
  };
  cases: ResponsiveBenchmarkCaseResult[];
  overhead: ResponsiveOverheadEntry[];
  viewportComparison: ResponsiveOverheadEntry[];
  disclaimer: string;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Math.round(((s[m - 1]! + s[m]!) / 2) * 100) / 100 : s[m]!;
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

export async function runResponsiveBenchmark(): Promise<ResponsiveBenchmarkReport> {
  const demoSite = await startDemoSiteServer({ port: 0 });
  const customSrv = await startLocalServer((u) => {
    if (u === '/rtl') {
      return {
        status: 200,
        html: '<!doctype html><html lang="ar" dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>RTL</title></head><body style="margin:0"><div style="width:600px;background:#fee2e2">RTL wide box</div></body></html>',
      };
    }
    if (u === '/unbroken') {
      return {
        status: 200,
        html:
          '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Token</title></head><body style="margin:0"><p style="margin:0">' +
          'A'.repeat(120) +
          '</p></body></html>',
      };
    }
    if (u === '/fixed-btn') {
      return {
        status: 200,
        html: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fixed</title></head><body style="margin:0"><button id="oob" style="position:fixed;right:-80px;top:20px;width:160px;height:40px">CTA</button></body></html>',
      };
    }
    return {
      status: 200,
      html: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clean</title></head><body><main><h1>Clean</h1></main></body></html>',
    };
  });

  const cases: ResponsiveBenchmarkCaseResult[] = [];
  const runCase = async (
    id: string,
    description: string,
    expectedSummary: string,
    fn: () => Promise<{ passed: boolean; actualSummary: string }>,
  ) => {
    const t0 = Date.now();
    try {
      const r = await fn();
      cases.push({
        id,
        description,
        passed: r.passed,
        durationMs: Date.now() - t0,
        expectedSummary,
        actualSummary: r.actualSummary,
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
    const healthy = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/healthy`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 40,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile', 'small_mobile'],
        captureScreenshots: true,
      }),
    });
    await runCase(
      'R01',
      'Healthy layout across all 4 default viewports',
      '4/4 completed, 0 issues',
      async () => ({
        passed:
          healthy.responsiveSummary?.completedCombinations === 4 &&
          healthy.responsiveSummary.uniqueDetectedIssueGroups === 0,
        actualSummary: `completed=${healthy.responsiveSummary?.completedCombinations}/4, issues=${healthy.responsiveSummary?.uniqueDetectedIssueGroups}`,
      }),
    );

    await runCase(
      'R02',
      'Primary desktop context & screenshot reused',
      'reused=1, secondary=3, shots=3',
      async () => ({
        passed:
          healthy.responsiveSummary?.primaryContextReusedCount === 1 &&
          healthy.responsiveSummary.secondaryNavigationsCount === 3 &&
          healthy.responsiveScreenshots.length === 3,
        actualSummary: `reused=${healthy.responsiveSummary?.primaryContextReusedCount}, secondary=${healthy.responsiveSummary?.secondaryNavigationsCount}, newShots=${healthy.responsiveScreenshots.length}`,
      }),
    );

    const faulty = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/faulty`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 40,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: true,
      }),
    });
    const faultyChecks = new Set(
      (faulty.responsivePayload?.groups ?? []).flatMap((g) => [
        g.checkId,
        ...g.relatedObservations.map((r) => r.checkId),
      ]),
    );
    await runCase(
      'R03',
      'Desktop clean vs mobile overflow detected',
      'desktop=0, mobile>=1',
      async () => {
        const d = faulty.responsivePayload?.cells.find((c) => c.profile.id === 'desktop');
        const m = faulty.responsivePayload?.cells.find((c) => c.profile.id === 'mobile');
        return {
          passed: d?.detectedIssueCount === 0 && (m?.detectedIssueCount ?? 0) >= 1,
          actualSummary: `desktop=${d?.detectedIssueCount}, mobile=${m?.detectedIssueCount}`,
        };
      },
    );
    await runCase(
      'R04',
      'Oversized element detected on faulty page',
      'oversized_element present',
      async () => ({
        passed: faultyChecks.has('oversized_element'),
        actualSummary: Array.from(faultyChecks).join(','),
      }),
    );
    await runCase(
      'R05',
      'Clipped content flagged conservatively',
      'clipped_content potential_issue',
      async () => {
        const g = faulty.responsivePayload?.groups.find((x) => x.checkId === 'clipped_content');
        return {
          passed: g?.classification === 'potential_issue',
          actualSummary: `cls=${g?.classification}`,
        };
      },
    );
    await runCase(
      'R06',
      'Potential unintended overlap requires manual verification',
      'potential_overlap potential_issue',
      async () => {
        const g = faulty.responsivePayload?.groups.find((x) => x.checkId === 'potential_overlap');
        return {
          passed: g?.classification === 'potential_issue' && g.manualVerificationNeeded,
          actualSummary: `cls=${g?.classification}, manual=${g?.manualVerificationNeeded}`,
        };
      },
    );
    await runCase(
      'R07',
      'Non-invasive SVG overlay coordinates fit viewport bounds',
      'mobile overlays >= 1',
      async () => {
        const m = faulty.responsivePayload?.cells.find((c) => c.profile.id === 'mobile');
        const valid = (m?.overlayBoxes ?? []).every(
          (b) => b.width > 0 && b.height > 0 && b.x < 390 && b.y < 844,
        );
        return {
          passed: (m?.overlayBoxes.length ?? 0) >= 1 && valid,
          actualSummary: `count=${m?.overlayBoxes.length}, valid=${valid}`,
        };
      },
    );
    await runCase(
      'R08',
      'Unified outcome flags issues when core passed & resp failed',
      'site=passed, overall=issues_found',
      async () => ({
        passed: faulty.siteOutcome === 'passed' && faulty.overallOutcome === 'issues_found',
        actualSummary: `core=${faulty.siteOutcome}, overall=${faulty.overallOutcome}`,
      }),
    );

    const amb = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/ambiguous`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 40,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: false,
      }),
    });
    await runCase(
      'R09',
      'Intentional patterns (scroll table, ellipsis, sticky, off-canvas, subpixel) yield 0 confirmed defects',
      '0 detected issues',
      async () => ({
        passed: amb.responsiveSummary?.uniqueDetectedIssueGroups === 0,
        actualSummary: `detected=${amb.responsiveSummary?.uniqueDetectedIssueGroups}`,
      }),
    );

    const meta = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/responsive/viewport-meta`,
      urlPolicy: 'allow_demo_origin',
      observationWindowMs: 50,
      responsiveSettleDelayMs: 40,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'mobile'],
        captureScreenshots: false,
      }),
    });
    await runCase(
      'R10',
      'Missing viewport meta reported conservatively',
      'viewport_meta potential_issue, 0 detected',
      async () => {
        const g = meta.responsivePayload?.groups.find((x) => x.checkId === 'viewport_meta');
        return {
          passed:
            g?.classification === 'potential_issue' &&
            meta.responsiveSummary?.uniqueDetectedIssueGroups === 0,
          actualSummary: `meta=${g?.classification}, detected=${meta.responsiveSummary?.uniqueDetectedIssueGroups}`,
        };
      },
    );

    await runCase(
      'R11',
      'RTL horizontal overflow measured accurately',
      'horizontal_overflow on mobile',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${customSrv.origin}/rtl`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 30,
          responsiveSettleDelayMs: 30,
          responsive: defaultResponsiveConfig({
            enabled: true,
            profiles: ['mobile'],
            captureScreenshots: false,
          }),
        });
        return {
          passed: (r.responsivePayload?.groups ?? []).some(
            (g) => g.checkId === 'horizontal_overflow',
          ),
          actualSummary: (r.responsivePayload?.groups ?? []).map((g) => g.checkId).join(','),
        };
      },
    );

    await runCase(
      'R12',
      'Long unbroken token overflow classified accurately',
      'unbroken_text_overflow present',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${customSrv.origin}/unbroken`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 30,
          responsiveSettleDelayMs: 30,
          responsive: defaultResponsiveConfig({
            enabled: true,
            profiles: ['mobile'],
            captureScreenshots: false,
          }),
        });
        const allIds = (r.responsivePayload?.groups ?? []).flatMap((g) => [
          g.checkId,
          ...g.relatedObservations.map((rel) => rel.checkId),
        ]);
        return {
          passed: allIds.includes('unbroken_text_overflow'),
          actualSummary: allIds.join(','),
        };
      },
    );

    await runCase(
      'R13',
      'Fixed-position out-of-bounds control detected',
      'fixed_control_overflow present',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${customSrv.origin}/fixed-btn`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 30,
          responsiveSettleDelayMs: 30,
          responsive: defaultResponsiveConfig({
            enabled: true,
            profiles: ['mobile'],
            captureScreenshots: false,
          }),
        });
        return {
          passed: (r.responsivePayload?.groups ?? []).some(
            (g) => g.checkId === 'fixed_control_overflow',
          ),
          actualSummary: (r.responsivePayload?.groups ?? []).map((g) => g.checkId).join(','),
        };
      },
    );

    const multi = await crawlWebsite({
      startUrl: `${demoSite.origin}/responsive/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: true,
        excludedPaths: [],
      },
      responsiveSettleDelayMs: 30,
      responsive: defaultResponsiveConfig({
        enabled: true,
        profiles: ['desktop', 'tablet', 'mobile'],
        captureScreenshots: true,
      }),
    });
    await runCase(
      'R14',
      'Multi-page baseline-first matrix 3×3 completed',
      '9/9 completed, 3 reused',
      async () => ({
        passed:
          multi.responsiveSummary?.completedCombinations === 9 &&
          multi.responsiveSummary.primaryContextReusedCount === 3,
        actualSummary: `completed=${multi.responsiveSummary?.completedCombinations}/9, reused=${multi.responsiveSummary?.primaryContextReusedCount}`,
      }),
    );
    await runCase(
      'R15',
      'Recurring nav overflow grouped across multipage fixture',
      '3/3 pages hit horizontal_overflow; shared-wide-nav recurring',
      async () => {
        const gs = multi.responsivePayload?.groups ?? [];
        const pagesWithOverflow = new Set(
          gs.filter((x) => x.checkId === 'horizontal_overflow').flatMap((x) => x.affectedPages),
        );
        const nav = gs.find((x) => x.selectorSignature.includes('shared-wide-nav'));
        return {
          passed: pagesWithOverflow.size === 3 && (nav?.affectedPageCount ?? 0) >= 2,
          actualSummary: `overflowPages=${pagesWithOverflow.size}, navPages=${nav?.affectedPageCount}, navOcc=${nav?.occurrenceCount}`,
        };
      },
    );

    await runCase(
      'R16',
      'Shared budget exhaustion marks matrix cells unattempted',
      'status=partial, unattempted>=1',
      async () => {
        const r = await crawlWebsite({
          startUrl: `${customSrv.origin}/clean`,
          urlPolicy: 'allow_demo_origin',
          isDemoFixture: true,
          config: {
            preset: 'quick',
            maxPages: 5,
            maxDepth: 1,
            checkBrokenLinks: false,
            captureScreenshots: false,
            excludedPaths: [],
          },
          limitsOverride: { maxRequests: 2 },
          responsiveSettleDelayMs: 20,
          responsive: defaultResponsiveConfig({
            enabled: true,
            profiles: ['desktop', 'tablet', 'mobile'],
            captureScreenshots: false,
          }),
        });
        return {
          passed:
            r.responsiveSummary?.status === 'partial' &&
            (r.responsiveSummary.unattemptedCombinations ?? 0) >= 1,
          actualSummary: `status=${r.responsiveSummary?.status}, unattempted=${r.responsiveSummary?.unattemptedCombinations}`,
        };
      },
    );

    await runCase(
      'R17',
      'Cancel + follow-up scan recovery',
      'cancelled then completed',
      async () => {
        const ac = new AbortController();
        ac.abort();
        const c = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/responsive/healthy`,
          urlPolicy: 'allow_demo_origin',
          abortSignal: ac.signal,
          responsive: defaultResponsiveConfig({ enabled: true, profiles: ['desktop', 'mobile'] }),
        });
        const f = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/responsive/healthy`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 30,
          responsiveSettleDelayMs: 30,
          responsive: defaultResponsiveConfig({ enabled: true, profiles: ['desktop', 'mobile'] }),
        });
        return {
          passed: c.executionStatus === 'cancelled' && f.executionStatus === 'completed',
          actualSummary: `cancel=${c.executionStatus}, followup=${f.executionStatus}`,
        };
      },
    );

    await runCase(
      'R18',
      'Disabled responsive module returns null summary',
      'responsiveSummary=null',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/responsive/faulty`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 30,
          responsive: defaultResponsiveConfig({ enabled: false }),
        });
        return {
          passed: r.responsiveSummary === null,
          actualSummary: `summary=${String(r.responsiveSummary)}`,
        };
      },
    );

    await runCase(
      'R19',
      'Legacy JSON lacking responsive data stays null',
      'record=null, summary=null',
      async () => {
        const rec = RunRecordSchema.parse({
          id: '550e8400-e29b-41d4-a716-446655440978',
          targetId: 'healthy-demo',
          targetName: 'Legacy',
          targetUrl: `${demoSite.origin}/healthy`,
          isControlledFixture: true,
          executionStatus: 'completed',
          siteOutcome: 'passed',
          currentStep: 'Done',
          createdAt: '2026-12-27T12:00:00.000Z',
          startedAt: '2026-12-27T12:00:00.000Z',
          completedAt: '2026-12-27T12:00:00.500Z',
          totalDurationMs: 500,
          page: {
            requestedUrl: `${demoSite.origin}/healthy`,
            finalUrl: `${demoSite.origin}/healthy`,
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
        return {
          passed: rec.responsiveSummary === null && toRunSummary(rec).responsiveSummary === null,
          actualSummary: `record=${String(rec.responsiveSummary)}`,
        };
      },
    );

    await runCase(
      'R20',
      'Mixed 3-module Fixture F detects all 3 independently',
      'core=issues, a11y=issues, resp=issues',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/responsive/mixed`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 120,
          responsiveSettleDelayMs: 40,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
          responsive: defaultResponsiveConfig({
            enabled: true,
            profiles: ['desktop', 'mobile'],
            captureScreenshots: true,
          }),
        });
        const ok =
          r.moduleOutcomes?.coreDiagnostics === 'issues_found' &&
          r.moduleOutcomes.accessibility === 'issues_found' &&
          r.moduleOutcomes.responsive === 'issues_found';
        return {
          passed: ok,
          actualSummary: `core=${r.moduleOutcomes?.coreDiagnostics}, a11y=${r.moduleOutcomes?.accessibility}, resp=${r.moduleOutcomes?.responsive}`,
        };
      },
    );

    await runCase(
      'R21',
      'Phase 3A empty iframe regression verified in benchmark',
      'empty>=2, no document-title/html-has-lang',
      async () => {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/a11y/iframes`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 60,
          accessibility: defaultAccessibilityConfig({ enabled: true }),
        });
        const rules = (r.accessibilityPayload?.groups ?? [])
          .filter((g) => g.bucket === 'violation')
          .map((g) => g.ruleId);
        const ok =
          (r.accessibilitySummary?.emptyFramesSkipped ?? 0) >= 2 &&
          !rules.includes('document-title') &&
          !rules.includes('html-has-lang') &&
          rules.includes('image-alt');
        return {
          passed: ok,
          actualSummary: `empty=${r.accessibilitySummary?.emptyFramesSkipped}, rules=${rules.join(',')}`,
        };
      },
    );

    // 4-way overhead comparison on single healthy page (3 runs each)
    const measureSingle = async (
      label: string,
      a11yOn: boolean,
      respOn: boolean,
      profiles: ('desktop' | 'tablet' | 'mobile')[],
    ): Promise<ResponsiveOverheadEntry> => {
      const durationsMs: number[] = [];
      let respMs = 0;
      let navs = 1;
      let shots = 0;
      for (let i = 0; i < 3; i += 1) {
        const r = await runWebsiteScan({
          targetUrl: `${demoSite.origin}/responsive/healthy`,
          urlPolicy: 'allow_demo_origin',
          observationWindowMs: 50,
          responsiveSettleDelayMs: 40,
          accessibility: defaultAccessibilityConfig({ enabled: a11yOn }),
          responsive: defaultResponsiveConfig({
            enabled: respOn,
            profiles,
            captureScreenshots: true,
          }),
        });
        durationsMs.push(r.totalDurationMs);
        respMs = r.responsiveSummary?.durationMs ?? 0;
        navs = 1 + (r.responsiveSummary?.secondaryNavigationsCount ?? 0);
        shots = (r.screenshot ? 1 : 0) + r.responsiveScreenshots.length;
      }
      return {
        configuration: label,
        target: 'responsive-healthy-single',
        durationsMs,
        medianMs: median(durationsMs),
        responsiveModuleMs: respMs,
        navigations: navs,
        screenshots: shots,
      };
    };

    const overhead: ResponsiveOverheadEntry[] = [
      await measureSingle('Core only', false, false, ['desktop']),
      await measureSingle('Core + Accessibility', true, false, ['desktop']),
      await measureSingle('Core + Responsive (3 vp)', false, true, ['desktop', 'tablet', 'mobile']),
      await measureSingle('Core + A11y + Responsive (3 vp)', true, true, [
        'desktop',
        'tablet',
        'mobile',
      ]),
    ];

    const viewportComparison: ResponsiveOverheadEntry[] = [
      await measureSingle('Responsive 1 viewport (desktop reused)', false, true, ['desktop']),
      await measureSingle('Responsive 3 viewports (desktop+tablet+mobile)', false, true, [
        'desktop',
        'tablet',
        'mobile',
      ]),
    ];

    const passedCases = cases.filter((c) => c.passed).length;
    return {
      timestamp: new Date().toISOString(),
      environment: `node ${process.version} / ${process.platform} ${process.arch}`,
      summary: {
        totalCases: cases.length,
        passedCases,
        failedCases: cases.length - passedCases,
      },
      cases,
      overhead,
      viewportComparison,
      disclaimer:
        'Controlled local Chromium fixture metrics only — not a physical-device or arbitrary public-website guarantee.',
    };
  } finally {
    await customSrv.close();
    await demoSite.close();
  }
}
