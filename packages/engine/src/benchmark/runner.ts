import { chromium } from 'playwright';
import { crawlWebsite } from '../crawl/crawler.js';
import { buildFindingGroups } from '../diagnostics/fingerprint.js';
import { createRunContext } from '../context.js';
import { correlateAndClassifyRun } from '../correlation.js';
import { inspectPageInBrowser, runWebsiteScan } from '../runner.js';
import { startBenchmarkFixtureServer } from './fixtures.js';

export interface BenchmarkCaseResult {
  group: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
  id: string;
  description: string;
  passed: boolean;
  expectedDetectedDefects: number;
  actualDetectedDefects: number;
  truePositives: number;
  falsePositives: number;
  missedDefects: number;
  classificationMatched: boolean;
  groupingMatched: boolean;
  occurrenceMatched: boolean;
  durationMs: number;
  requestsUsed: number;
  notes: string;
}

export interface RepeatabilityEntry {
  target: string;
  runs: number;
  signaturesIdentical: boolean;
  detectedGroups: number[];
  uniqueBrokenLinks: number[];
  coverages: string[];
  terminationReasons: string[];
  requestsUsed: number[];
  bytesTransferred: number[];
  durationsMs: number[];
  medianDurationMs: number;
}

export interface BenchmarkReport {
  generatedAt: string;
  environment: string;
  cases: BenchmarkCaseResult[];
  summary: {
    totalCases: number;
    passedCases: number;
    failedCases: number;
    totalExpectedDetected: number;
    totalTruePositives: number;
    totalFalsePositives: number;
    totalMissedDefects: number;
    precision: number | null;
    recall: number | null;
    classificationAccuracy: number;
    groupingAccuracy: number;
    occurrenceAccuracy: number;
  };
  repeatability: RepeatabilityEntry[];
  disclaimer: string;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export async function runDiagnosticBenchmark(): Promise<BenchmarkReport> {
  const fixture = await startBenchmarkFixtureServer();
  const cases: BenchmarkCaseResult[] = [];
  const repeatability: RepeatabilityEntry[] = [];

  try {
    // ─── Group A: Healthy websites ────────────────────────────────────────────
    {
      const a1 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-a/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [fixture.port] },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });
      const det = a1.findingGroupCounts.detectedIssueGroups;
      const pot = a1.findingGroupCounts.potentialIssueGroups;
      cases.push({
        group: 'A',
        id: 'A1-healthy-multipage',
        description:
          'Healthy nested multi-page site with redirect, minimal page, and HTTP 404 docs',
        passed: a1.siteOutcome === 'passed' && det === 0 && pot === 0,
        expectedDetectedDefects: 0,
        actualDetectedDefects: det,
        truePositives: 0,
        falsePositives: det,
        missedDefects: 0,
        classificationMatched: a1.siteOutcome === 'passed' && pot === 0,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: a1.totalDurationMs,
        requestsUsed: a1.crawlProgress.requestsUsed,
        notes: `outcome=${a1.siteOutcome}, coverage=${a1.inspectionCoverage}, pages=${a1.crawlProgress.pagesInspected}`,
      });

      const a2 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/head-false-404`,
        urlPolicy: 'allow_demo_origin',
      });
      const a2Soft = a2.findings.filter((f) => f.category === 'soft_404_suspected').length;
      const a2Det = a2.classificationCounts.detectedIssues;
      cases.push({
        group: 'A',
        id: 'A2-head-false-404-healthy',
        description: 'Healthy "HEAD 404 Fallback OK" page emits 0 soft-404 warnings',
        passed: a2.siteOutcome === 'passed' && a2Soft === 0 && a2Det === 0,
        expectedDetectedDefects: 0,
        actualDetectedDefects: a2Det,
        truePositives: 0,
        falsePositives: a2Det,
        missedDefects: 0,
        classificationMatched: a2Soft === 0 && a2.siteOutcome === 'passed',
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: a2.totalDurationMs,
        requestsUsed: 1,
        notes: `soft404=${a2Soft}, outcome=${a2.siteOutcome}`,
      });
    }

    // ─── Group B: Known website defects ───────────────────────────────────────
    {
      const b1 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-b/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [fixture.port] },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });
      // Expected detected_issue groups: missing.png 404, missing.js 404, TypeError, 404 nav, 410 nav, 500 nav = 6
      // Expected potential_issue: soft_404_suspected = 1
      const detGroups = b1.findingGroups.filter((g) => g.classification === 'detected_issue');
      const softGroups = b1.findingGroups.filter((g) => g.category === 'soft_404_suspected');
      const expected = 6;
      const tp = Math.min(detGroups.length, expected);
      const fp = Math.max(0, detGroups.length - expected);
      const fn = Math.max(0, expected - detGroups.length);
      const passed = detGroups.length === expected && softGroups.length === 1;
      cases.push({
        group: 'B',
        id: 'B1-known-defects-and-soft404',
        description:
          '404/410 links, 500 error, missing script & image, JS TypeError, and genuine soft-404',
        passed,
        expectedDetectedDefects: expected,
        actualDetectedDefects: detGroups.length,
        truePositives: tp,
        falsePositives: fp,
        missedDefects: fn,
        classificationMatched:
          softGroups.length === 1 && softGroups[0]?.classification === 'potential_issue',
        groupingMatched: detGroups.length === expected,
        occurrenceMatched: b1.linksPayload.summary.uniqueBrokenDestinations === 2,
        durationMs: b1.totalDurationMs,
        requestsUsed: b1.crawlProgress.requestsUsed,
        notes: `detected=${detGroups.length}/${expected}, soft404=${softGroups.length}, brokenLinks=${b1.linksPayload.summary.uniqueBrokenDestinations}`,
      });
    }

    // ─── Group C: Recurring defects & distinct script separation ──────────────
    {
      const c1 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-c/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [fixture.port] },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });
      const missingJs = c1.findingGroups.find((g) =>
        g.sourceResource?.endsWith('/assets/missing.js'),
      );
      const sharedErr = c1.findingGroups.find((g) => g.title.includes('TypeError'));
      const sharedBroken = c1.linksPayload.groups.find((g) =>
        g.destinationUrl.endsWith('/grp-c/shared-broken'),
      );
      const expected = 3; // missing.js, shared TypeError, shared-broken 404 nav
      const actual = c1.findingGroupCounts.detectedIssueGroups;
      const groupOk =
        actual === expected &&
        missingJs?.occurrenceCount === 3 &&
        missingJs.affectedPageCount === 3 &&
        sharedErr?.occurrenceCount === 3 &&
        sharedErr.affectedPageCount === 3;
      const occOk = sharedBroken?.occurrenceCount === 3 && sharedBroken.sourcePages.length === 3;
      cases.push({
        group: 'C',
        id: 'C1-recurring-grouping',
        description:
          'Recurring missing script, recurring TypeError, and shared broken link across 3 pages',
        passed: groupOk && occOk,
        expectedDetectedDefects: expected,
        actualDetectedDefects: actual,
        truePositives: Math.min(actual, expected),
        falsePositives: Math.max(0, actual - expected),
        missedDefects: Math.max(0, expected - actual),
        classificationMatched: actual === expected,
        groupingMatched: groupOk,
        occurrenceMatched: occOk,
        durationMs: c1.totalDurationMs,
        requestsUsed: c1.crawlProgress.requestsUsed,
        notes: `missing.js=${missingJs?.occurrenceCount}/${missingJs?.affectedPageCount}, typeErr=${sharedErr?.occurrenceCount}/${sharedErr?.affectedPageCount}, brokenOcc=${sharedBroken?.occurrenceCount}`,
      });

      const c2 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-c-distinct`,
        urlPolicy: 'allow_demo_origin',
      });
      const c2Grouped = buildFindingGroups(c2.findings);
      const alphaBetaCount = c2Grouped.groups.filter(
        (g) => g.category === 'uncaught_exception',
      ).length;
      cases.push({
        group: 'C',
        id: 'C2-distinct-scripts-not-merged',
        description: 'Identically worded errors from alpha.js and beta.js remain 2 separate groups',
        passed: alphaBetaCount === 2,
        expectedDetectedDefects: 2,
        actualDetectedDefects: c2Grouped.counts.detectedIssueGroups,
        truePositives: Math.min(alphaBetaCount, 2),
        falsePositives: Math.max(0, alphaBetaCount - 2),
        missedDefects: Math.max(0, 2 - alphaBetaCount),
        classificationMatched: c2Grouped.counts.detectedIssueGroups === 2,
        groupingMatched: alphaBetaCount === 2,
        occurrenceMatched: true,
        durationMs: c2.totalDurationMs,
        requestsUsed: 3,
        notes: `exceptionGroups=${alphaBetaCount}`,
      });
    }

    // ─── Group D: False-positive resistance ───────────────────────────────────
    {
      const d1 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-d-storage`,
        urlPolicy: 'allow_demo_origin',
      });
      const storage = d1.findings.find((f) => f.description.includes('requestStorageAccess'));
      const genuine = d1.findings.find((f) => f.description.includes('Genuine site-owned error'));
      const ok =
        storage?.classification === 'potential_issue' &&
        genuine?.classification === 'detected_issue';
      cases.push({
        group: 'D',
        id: 'D1-storage-plus-genuine',
        description:
          'requestStorageAccess is potential_issue while genuine TypeError stays detected_issue',
        passed: ok,
        expectedDetectedDefects: 1,
        actualDetectedDefects: d1.classificationCounts.detectedIssues,
        truePositives: genuine?.classification === 'detected_issue' ? 1 : 0,
        falsePositives: storage?.classification === 'detected_issue' ? 1 : 0,
        missedDefects: genuine?.classification === 'detected_issue' ? 0 : 1,
        classificationMatched: ok,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: d1.totalDurationMs,
        requestsUsed: 1,
        notes: `storage=${storage?.classification}, genuine=${genuine?.classification}`,
      });

      const d2 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-d-css-ref`,
        urlPolicy: 'allow_demo_origin',
      });
      const refWp = d2.findings.find((f) => f.description.includes('wp is not defined'));
      const ok2 =
        refWp?.classification === 'detected_issue' &&
        refWp.confidence === 'directly_observed' &&
        refWp.relatedEvents.length === 0;
      cases.push({
        group: 'D',
        id: 'D2-css-does-not-blame-referenceerror',
        description:
          'Failed Elementor CSS stylesheet never downgrades or explains ReferenceError: wp is not defined',
        passed: ok2,
        expectedDetectedDefects: 2, // CSS 404 + ReferenceError
        actualDetectedDefects: d2.classificationCounts.detectedIssues,
        truePositives: Math.min(d2.classificationCounts.detectedIssues, 2),
        falsePositives: Math.max(0, d2.classificationCounts.detectedIssues - 2),
        missedDefects: Math.max(0, 2 - d2.classificationCounts.detectedIssues),
        classificationMatched: ok2,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: d2.totalDurationMs,
        requestsUsed: 2,
        notes: `wpClass=${refWp?.classification}, wpConf=${refWp?.confidence}, related=${refWp?.relatedEvents.length}`,
      });

      const d3 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-d-missing-script-ref`,
        urlPolicy: 'allow_demo_origin',
      });
      const missingRef = d3.findings.find((f) =>
        f.description.includes('missingLib is not defined'),
      );
      const missingScript = d3.findings.find((f) => f.category === 'http_error');
      const ok3 =
        missingScript?.classification === 'detected_issue' &&
        missingRef?.classification === 'potential_issue' &&
        missingRef.confidence === 'supported_by_correlation';
      cases.push({
        group: 'D',
        id: 'D3-missing-script-correlates-referenceerror',
        description:
          'Preceding HTTP 404 <script> correlates with ReferenceError (supported_by_correlation)',
        passed: ok3,
        expectedDetectedDefects: 1,
        actualDetectedDefects: d3.classificationCounts.detectedIssues,
        truePositives: missingScript?.classification === 'detected_issue' ? 1 : 0,
        falsePositives: Math.max(0, d3.classificationCounts.detectedIssues - 1),
        missedDefects: missingScript?.classification === 'detected_issue' ? 0 : 1,
        classificationMatched: ok3,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: d3.totalDurationMs,
        requestsUsed: 2,
        notes: `script=${missingScript?.classification}, ref=${missingRef?.classification}/${missingRef?.confidence}`,
      });
    }

    // ─── Group E: Network & scanner failures ──────────────────────────────────
    {
      // Deterministic proxy CONNECT error simulation via context + correlation pipeline
      const ctx = createRunContext('00000000-0000-4000-8000-0000000000e1', 'https://example.test/');
      ctx.addTransportFailureEvent({
        errorKind: 'proxy_error',
        message: 'route.fetch: Proxy connection ended before receiving CONNECT response',
        sourceUrl: 'https://example.test/',
        affectedUrl: 'https://example.test/',
        layer: 'browser_guard',
        timestamp: new Date().toISOString(),
        isTopLevel: true,
        resourceType: 'document',
      });
      ctx.addFinding({
        module: 'network-failures',
        category: 'network_failure',
        severity: 'high',
        title: 'Network request failed (document)',
        description: 'Transport-level request failure: net::ERR_FAILED',
        affectedUrl: 'https://example.test/',
        evidence: { errorKind: 'connection_failure', resourceType: 'document' },
      });
      ctx.addFinding({
        module: 'page-load',
        category: 'navigation',
        severity: 'critical',
        title: 'Page failed to load',
        description: 'Navigation did not complete.',
        affectedUrl: 'https://example.test/',
        evidence: { errorKind: 'connection_failure' },
      });
      const proxyOut = correlateAndClassifyRun({
        findings: ctx.findings,
        policyEvents: ctx.policyEvents,
        renderSignals: null,
        httpStatus: null,
        navigationSucceeded: false,
        hasScreenshot: false,
        topLevelPolicyBlocked: false,
        requestLimitReached: false,
        byteLimitReached: false,
        restrictedOrRateLimited: false,
        isStrictPublic: true,
        initialUrl: 'https://example.test/',
        isStartingPage: true,
      });
      const e1Ok =
        proxyOut.classificationCounts.detectedIssues === 0 &&
        proxyOut.findings.length === 1 &&
        proxyOut.findings[0]?.category === 'proxy_error' &&
        proxyOut.findings[0].classification === 'scan_limitation' &&
        proxyOut.findings[0].relatedEvents.length === 2 &&
        proxyOut.siteOutcome === 'inconclusive';
      cases.push({
        group: 'E',
        id: 'E1-proxy-connect-failure-grouped',
        description:
          'Proxy CONNECT drop consolidates 3 raw events into 1 proxy_error scan_limitation',
        passed: e1Ok,
        expectedDetectedDefects: 0,
        actualDetectedDefects: proxyOut.classificationCounts.detectedIssues,
        truePositives: 0,
        falsePositives: proxyOut.classificationCounts.detectedIssues,
        missedDefects: 0,
        classificationMatched: e1Ok,
        groupingMatched: proxyOut.findings.length === 1,
        occurrenceMatched: proxyOut.findings[0]?.relatedEvents.length === 2,
        durationMs: 0,
        requestsUsed: 0,
        notes: `findings=${proxyOut.findings.length}, related=${proxyOut.findings[0]?.relatedEvents.length ?? 0}, outcome=${proxyOut.siteOutcome}`,
      });

      const e2 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-e-restricted`,
        urlPolicy: 'allow_demo_origin',
      });
      const e3 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-e-ratelimit`,
        urlPolicy: 'allow_demo_origin',
      });
      const e4 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-e-slow`,
        urlPolicy: 'allow_demo_origin',
        navigationTimeoutMs: 250,
      });
      const e5 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/healthy-single`,
        urlPolicy: 'allow_demo_origin',
        captureScreenshot: async () => {
          throw new Error('Simulated screenshot failure');
        },
      });
      const e6 = await runWebsiteScan({
        targetUrl: `${fixture.origin}/grp-e-loop-a`,
        urlPolicy: 'allow_demo_origin',
      });
      const eBatchActual =
        e2.classificationCounts.detectedIssues +
        e3.classificationCounts.detectedIssues +
        e4.classificationCounts.detectedIssues +
        e5.classificationCounts.detectedIssues +
        e6.classificationCounts.detectedIssues;
      const eBatchOk =
        e2.siteOutcome === 'inconclusive' &&
        e2.classificationCounts.detectedIssues === 0 &&
        e3.siteOutcome === 'inconclusive' &&
        e3.classificationCounts.detectedIssues === 0 &&
        e4.siteOutcome === 'inconclusive' &&
        e4.classificationCounts.detectedIssues === 1 &&
        e5.siteOutcome === 'inconclusive' &&
        e5.findings.some((f) => f.category === 'evidence_error') &&
        e6.siteOutcome === 'inconclusive' &&
        e6.classificationCounts.detectedIssues === 1;
      cases.push({
        group: 'E',
        id: 'E2-403-429-timeout-loop-screenshot-fail',
        description:
          'HTTP 403, HTTP 429, timeout, redirect loop, and screenshot failure never falsely pass',
        passed: eBatchOk,
        expectedDetectedDefects: 2, // timeout navigation + redirect loop (no double-count)
        actualDetectedDefects: eBatchActual,
        truePositives:
          (e4.classificationCounts.detectedIssues >= 1 ? 1 : 0) +
          (e6.classificationCounts.detectedIssues >= 1 ? 1 : 0),
        falsePositives:
          e2.classificationCounts.detectedIssues +
          e3.classificationCounts.detectedIssues +
          e5.classificationCounts.detectedIssues +
          Math.max(0, e4.classificationCounts.detectedIssues - 1) +
          Math.max(0, e6.classificationCounts.detectedIssues - 1),
        missedDefects:
          (e4.classificationCounts.detectedIssues >= 1 ? 0 : 1) +
          (e6.classificationCounts.detectedIssues >= 1 ? 0 : 1),
        classificationMatched: eBatchOk,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs:
          e2.totalDurationMs +
          e3.totalDurationMs +
          e4.totalDurationMs +
          e5.totalDurationMs +
          e6.totalDurationMs,
        requestsUsed: 5,
        notes: `403=${e2.siteOutcome}, 429=${e3.siteOutcome}, timeout=${e4.siteOutcome}, loop=${e6.siteOutcome}, shotErr=${e5.siteOutcome}`,
      });
    }

    // ─── Group F: Resource exhaustion & cancellation + follow-up scan ─────────
    {
      const f1 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-f-heavy/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [fixture.port], maxRequests: 3 },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });
      const reqGroups = f1.findingGroups.filter((g) => g.category === 'resource_limit');
      const f1Ok =
        f1.terminationReason === 'request_limit_reached' &&
        reqGroups.length === 1 &&
        f1.findingGroupCounts.scanLimitationGroups === 1 &&
        f1.crawlProgress.budgetExhaustions.some((b) => b.kind === 'request_limit') &&
        f1.siteOutcome !== 'passed';
      cases.push({
        group: 'F',
        id: 'F1-request-budget-aggregated',
        description: 'Request exhaustion produces exactly 1 aggregated resource_limit group',
        passed: f1Ok,
        expectedDetectedDefects: 0,
        actualDetectedDefects: 0,
        truePositives: 0,
        falsePositives: 0,
        missedDefects: 0,
        classificationMatched: f1Ok,
        groupingMatched: reqGroups.length === 1,
        occurrenceMatched: f1.crawlProgress.budgetExhaustions.length >= 1,
        durationMs: f1.totalDurationMs,
        requestsUsed: f1.crawlProgress.requestsUsed,
        notes: `reason=${f1.terminationReason}, resourceLimitGroups=${reqGroups.length}, blockedAttempts=${f1.crawlProgress.budgetExhaustions[0]?.blockedAttempts ?? 0}`,
      });

      const controller = new AbortController();
      const f2 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-a/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        abortSignal: controller.signal,
        limitsOverride: { allowedPorts: [fixture.port] },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: false,
          excludedPaths: [],
        },
        onPageCompleted: () => {
          controller.abort();
        },
      });
      const f3 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-f-bytes`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [fixture.port], maxTransferBytes: 500 },
        config: {
          preset: 'quick',
          maxPages: 5,
          maxDepth: 1,
          checkBrokenLinks: false,
          captureScreenshots: false,
          excludedPaths: [],
        },
      });
      const byteGroups = f3.findingGroups.filter((g) => g.category === 'resource_limit');
      const f3Ok =
        f3.terminationReason === 'byte_limit_reached' &&
        byteGroups.length <= 1 &&
        f3.siteOutcome !== 'passed';
      cases.push({
        group: 'F',
        id: 'F3-byte-limit-enforced',
        description: 'Transfer byte limit stops crawl cleanly without passing or spamming findings',
        passed: f3Ok,
        expectedDetectedDefects: 0,
        actualDetectedDefects: f3.findingGroupCounts.detectedIssueGroups,
        truePositives: 0,
        falsePositives: f3.findingGroupCounts.detectedIssueGroups,
        missedDefects: 0,
        classificationMatched: f3Ok,
        groupingMatched: byteGroups.length <= 1,
        occurrenceMatched: true,
        durationMs: f3.totalDurationMs,
        requestsUsed: f3.crawlProgress.requestsUsed,
        notes: `reason=${f3.terminationReason}, receivedBytes=${f3.crawlProgress.bytesTransferred} (cap=500; bounded 1-chunk overshoot on cutoff), resourceLimitGroups=${byteGroups.length}`,
      });

      const followUp = await runWebsiteScan({
        targetUrl: `${fixture.origin}/healthy-single`,
        urlPolicy: 'allow_demo_origin',
      });
      const f2Ok = f2.executionStatus === 'cancelled' && followUp.siteOutcome === 'passed';
      cases.push({
        group: 'F',
        id: 'F2-cancel-and-followup',
        description: 'Cancelled crawl cleans up cleanly and subsequent healthy scan succeeds',
        passed: f2Ok,
        expectedDetectedDefects: 0,
        actualDetectedDefects: followUp.classificationCounts.detectedIssues,
        truePositives: 0,
        falsePositives: followUp.classificationCounts.detectedIssues,
        missedDefects: 0,
        classificationMatched: f2Ok,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: f2.totalDurationMs + followUp.totalDurationMs,
        requestsUsed: f2.crawlProgress.requestsUsed + 1,
        notes: `cancelStatus=${f2.executionStatus}, followUp=${followUp.siteOutcome}`,
      });
    }

    // ─── Group G: Scope & exclusions ──────────────────────────────────────────
    {
      fixture.resetHits();
      const g1 = await crawlWebsite({
        startUrl: `${fixture.origin}/grp-g/`,
        urlPolicy: 'allow_demo_origin',
        isDemoFixture: true,
        allowPrivateNetworkForTest: true,
        respectRobotsTxt: false,
        limitsOverride: { allowedPorts: [fixture.port] },
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: false,
          excludedPaths: ['/grp-g/private/'],
        },
      });
      const secretHits = fixture.getHits('/grp-g/private/secret');
      const adjacentHits = fixture.getHits('/grp-g/private-notes');
      const gOk = secretHits === 0 && adjacentHits > 0;
      cases.push({
        group: 'G',
        id: 'G1-excluded-path-and-adjacent',
        description:
          'Excluded /grp-g/private/ has 0 hits (even via redirect); adjacent /grp-g/private-notes visited',
        passed: gOk,
        expectedDetectedDefects: 0,
        actualDetectedDefects: g1.findingGroupCounts.detectedIssueGroups,
        truePositives: 0,
        falsePositives: g1.findingGroupCounts.detectedIssueGroups,
        missedDefects: 0,
        classificationMatched: gOk,
        groupingMatched: true,
        occurrenceMatched: true,
        durationMs: g1.totalDurationMs,
        requestsUsed: g1.crawlProgress.requestsUsed,
        notes: `secretHits=${secretHits}, adjacentHits=${adjacentHits}`,
      });
    }

    // ─── Repeatability: 3 independent runs across 5 targets ───────────────────
    const browser = await chromium.launch({ headless: true });
    try {
      const targets: Array<{
        name: string;
        run: () => Promise<{
          det: number;
          broken: number;
          cov: string;
          reason: string;
          req: number;
          bytes: number;
          ms: number;
        }>;
      }> = [
        {
          name: 'healthy-single',
          run: async () => {
            const r = await inspectPageInBrowser({
              runId: '00000000-0000-4000-8000-0000000000a1',
              targetUrl: `${fixture.origin}/healthy-single`,
              urlPolicy: 'allow_demo_origin',
              browser,
              guardProxy: null,
              limits: {
                navigationTimeoutMs: 10_000,
                observationWindowMs: 100,
                runTimeoutMs: 20_000,
                maxRedirects: 5,
                maxRequests: 100,
                maxTransferBytes: 10_000_000,
                allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
                allowedPorts: [fixture.port],
              },
              screenshotTimeoutMs: 10_000,
              captureScreenshotEnabled: true,
            });
            return {
              det: r.classificationCounts.detectedIssues,
              broken: 0,
              cov: r.inspectionCoverage,
              reason: 'single_page',
              req: r.observedRequestCount,
              bytes: r.screenshot?.buffer.byteLength ?? 0,
              ms: r.totalDurationMs,
            };
          },
        },
        {
          name: 'faulty-single',
          run: async () => {
            const r = await inspectPageInBrowser({
              runId: '00000000-0000-4000-8000-0000000000a2',
              targetUrl: `${fixture.origin}/faulty-single`,
              urlPolicy: 'allow_demo_origin',
              browser,
              guardProxy: null,
              limits: {
                navigationTimeoutMs: 10_000,
                observationWindowMs: 100,
                runTimeoutMs: 20_000,
                maxRedirects: 5,
                maxRequests: 100,
                maxTransferBytes: 10_000_000,
                allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
                allowedPorts: [fixture.port],
              },
              screenshotTimeoutMs: 10_000,
              captureScreenshotEnabled: true,
            });
            return {
              det: r.classificationCounts.detectedIssues,
              broken: 0,
              cov: r.inspectionCoverage,
              reason: 'single_page',
              req: r.observedRequestCount,
              bytes: r.screenshot?.buffer.byteLength ?? 0,
              ms: r.totalDurationMs,
            };
          },
        },
        {
          name: 'defects-multipage',
          run: async () => {
            const r = await crawlWebsite({
              startUrl: `${fixture.origin}/grp-b/`,
              urlPolicy: 'allow_demo_origin',
              isDemoFixture: true,
              allowPrivateNetworkForTest: true,
              respectRobotsTxt: false,
              limitsOverride: { allowedPorts: [fixture.port] },
              config: {
                preset: 'quick',
                maxPages: 10,
                maxDepth: 2,
                checkBrokenLinks: true,
                captureScreenshots: true,
                excludedPaths: [],
              },
            });
            return {
              det: r.findingGroupCounts.detectedIssueGroups,
              broken: r.linksPayload.summary.uniqueBrokenDestinations,
              cov: r.inspectionCoverage,
              reason: r.terminationReason,
              req: r.crawlProgress.requestsUsed,
              bytes: r.crawlProgress.bytesTransferred,
              ms: r.totalDurationMs,
            };
          },
        },
        {
          name: 'recurring-3page',
          run: async () => {
            const r = await crawlWebsite({
              startUrl: `${fixture.origin}/grp-c/`,
              urlPolicy: 'allow_demo_origin',
              isDemoFixture: true,
              allowPrivateNetworkForTest: true,
              respectRobotsTxt: false,
              limitsOverride: { allowedPorts: [fixture.port] },
              config: {
                preset: 'quick',
                maxPages: 10,
                maxDepth: 2,
                checkBrokenLinks: true,
                captureScreenshots: false,
                excludedPaths: [],
              },
            });
            return {
              det: r.findingGroupCounts.detectedIssueGroups,
              broken: r.linksPayload.summary.uniqueBrokenDestinations,
              cov: r.inspectionCoverage,
              reason: r.terminationReason,
              req: r.crawlProgress.requestsUsed,
              bytes: r.crawlProgress.bytesTransferred,
              ms: r.totalDurationMs,
            };
          },
        },
        {
          name: 'twelve-page-fixture',
          run: async () => {
            const r = await crawlWebsite({
              startUrl: `${fixture.origin}/twelve/`,
              urlPolicy: 'allow_demo_origin',
              isDemoFixture: true,
              allowPrivateNetworkForTest: true,
              respectRobotsTxt: false,
              limitsOverride: { allowedPorts: [fixture.port] },
              config: {
                preset: 'standard',
                maxPages: 25,
                maxDepth: 2,
                checkBrokenLinks: true,
                captureScreenshots: false,
                excludedPaths: [],
              },
            });
            return {
              det: r.findingGroupCounts.detectedIssueGroups,
              broken: r.linksPayload.summary.uniqueBrokenDestinations,
              cov: r.inspectionCoverage,
              reason: r.terminationReason,
              req: r.crawlProgress.requestsUsed,
              bytes: r.crawlProgress.bytesTransferred,
              ms: r.totalDurationMs,
            };
          },
        },
      ];

      for (const target of targets) {
        const dets: number[] = [];
        const brokens: number[] = [];
        const covs: string[] = [];
        const reasons: string[] = [];
        const reqs: number[] = [];
        const bytes: number[] = [];
        const durs: number[] = [];
        for (let i = 0; i < 3; i += 1) {
          const out = await target.run();
          dets.push(out.det);
          brokens.push(out.broken);
          covs.push(out.cov);
          reasons.push(out.reason);
          reqs.push(out.req);
          bytes.push(out.bytes);
          durs.push(out.ms);
        }
        const sigs = dets.map((d, i) => `${d}|${brokens[i]}|${covs[i]}|${reasons[i]}`);
        repeatability.push({
          target: target.name,
          runs: 3,
          signaturesIdentical: new Set(sigs).size === 1,
          detectedGroups: dets,
          uniqueBrokenLinks: brokens,
          coverages: covs,
          terminationReasons: reasons,
          requestsUsed: reqs,
          bytesTransferred: bytes,
          durationsMs: durs,
          medianDurationMs: median(durs),
        });
      }
    } finally {
      await browser.close();
    }

    const totalExpectedDetected = cases.reduce((s, c) => s + c.expectedDetectedDefects, 0);
    const totalTruePositives = cases.reduce((s, c) => s + c.truePositives, 0);
    const totalFalsePositives = cases.reduce((s, c) => s + c.falsePositives, 0);
    const totalMissedDefects = cases.reduce((s, c) => s + c.missedDefects, 0);
    const precision =
      totalTruePositives + totalFalsePositives > 0
        ? Number((totalTruePositives / (totalTruePositives + totalFalsePositives)).toFixed(4))
        : null;
    const recall =
      totalTruePositives + totalMissedDefects > 0
        ? Number((totalTruePositives / (totalTruePositives + totalMissedDefects)).toFixed(4))
        : null;

    return {
      generatedAt: new Date().toISOString(),
      environment: `node ${process.version} · ${process.platform} ${process.arch}`,
      cases,
      summary: {
        totalCases: cases.length,
        passedCases: cases.filter((c) => c.passed).length,
        failedCases: cases.filter((c) => !c.passed).length,
        totalExpectedDetected,
        totalTruePositives,
        totalFalsePositives,
        totalMissedDefects,
        precision,
        recall,
        classificationAccuracy: Number(
          (cases.filter((c) => c.classificationMatched).length / Math.max(1, cases.length)).toFixed(
            4,
          ),
        ),
        groupingAccuracy: Number(
          (cases.filter((c) => c.groupingMatched).length / Math.max(1, cases.length)).toFixed(4),
        ),
        occurrenceAccuracy: Number(
          (cases.filter((c) => c.occurrenceMatched).length / Math.max(1, cases.length)).toFixed(4),
        ),
      },
      repeatability,
      disclaimer:
        'Metrics reflect deterministic controlled local HTTP fixtures only and do not represent accuracy across arbitrary real-world websites.',
    };
  } finally {
    await fixture.close();
  }
}
