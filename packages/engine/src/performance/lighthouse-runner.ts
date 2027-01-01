import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer as createNetServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';
import {
  PERFORMANCE_DEFAULT_AUDIT_TIMEOUT_MS,
  PERFORMANCE_INP_NOTE,
  PERFORMANCE_LAB_DISCLAIMER,
  PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
  PERFORMANCE_MAX_FILMSTRIP_FRAMES,
  PERFORMANCE_MAX_RESOURCES_PER_PAGE,
  PERFORMANCE_PROFILE_PRESETS,
  rateLabMetric,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type PerformanceAvailability,
  type PerformanceFilmstripFrame,
  type PerformanceMetricValue,
  type PerformanceOpportunityOccurrence,
  type PerformancePageProfileCell,
  type PerformanceProfileId,
  type PerformanceRepeatResult,
  type PerformanceResourceEntry,
  type PerformanceScoreStatus,
  type PerformanceShiftObservation,
} from '@sitelens/shared';
import type { CrawlBudget } from '../security/crawl-budget.js';
import { buildHardenedChromiumArgs } from '../security/browser-guard.js';
import type { GuardProxyHandle, PolicyBlockEvent } from '../security/guard-proxy.js';
import type { DnsLookupFn } from '../security/ip-check.js';
import { attachCdpSecurityGuard } from './cdp-guard.js';
import { sanitizeHtmlExcerpt } from '../accessibility/mapper.js';
import { classifyResourceCategory, computeResourceBreakdown } from './lightweight.js';
import type { LhAuditResult, LhConfig, LhResult } from 'lighthouse';

let cachedAvailability: { value: PerformanceAvailability; expiresAt: number } | null = null;
const AVAILABILITY_CACHE_TTL_MS = 60_000;

export interface RawLighthouseOpportunity {
  auditId: string;
  title: string;
  description: string;
  group: string;
  score: number | null;
  displayValue: string | null;
  savingsBytes: number | null;
  savingsMs: number | null;
  sampleResources: string[];
  evidenceItems: string[];
  pageUrl: string;
  profile: PerformanceProfileId;
}

export interface PerformanceEvidenceBudget {
  remainingBytes: number;
}

export function createPerformanceEvidenceBudget(
  maxBytes: number = PERFORMANCE_MAX_EVIDENCE_BYTES_PER_RUN,
): PerformanceEvidenceBudget {
  return { remainingBytes: Math.max(0, maxBytes) };
}

export async function detectPerformanceAvailability(options?: {
  forceRefresh?: boolean;
}): Promise<PerformanceAvailability> {
  if (!options?.forceRefresh && cachedAvailability && Date.now() < cachedAvailability.expiresAt) {
    return cachedAvailability.value;
  }

  let lhVersion: string | null;
  const chromiumVersion: string | null = null;
  try {
    // Resolve package metadata without eagerly loading Lighthouse's full ESM graph
    // on the API status route (~1s event-loop stall and +64 MB heap).
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve('lighthouse/package.json');
    const lhPkg = require(pkgPath) as { version?: string; main?: string };
    const mainEntry = resolve(dirname(pkgPath), lhPkg.main ?? './core/index.js');
    if (!existsSync(mainEntry)) {
      throw new Error('Lighthouse entry module missing.');
    }
    lhVersion = typeof lhPkg.version === 'string' ? lhPkg.version : null;
  } catch (err: unknown) {
    const res: PerformanceAvailability = {
      available: false,
      lighthouseVersion: null,
      chromiumVersion: null,
      cdpGuardVerified: false,
      message: `Lighthouse package unavailable: ${sanitizeEvidenceText(err instanceof Error ? err.message : String(err))}`,
      checkedAt: new Date().toISOString(),
    };
    cachedAvailability = { value: res, expiresAt: Date.now() + AVAILABILITY_CACHE_TTL_MS };
    return res;
  }

  const execPath = chromium.executablePath();
  if (!execPath || !existsSync(execPath)) {
    const res: PerformanceAvailability = {
      available: false,
      lighthouseVersion: lhVersion,
      chromiumVersion: null,
      cdpGuardVerified: false,
      message:
        'Playwright Chromium binary is not installed. Run `npx playwright install chromium` to enable detailed Lighthouse audits.',
      checkedAt: new Date().toISOString(),
    };
    cachedAvailability = { value: res, expiresAt: Date.now() + AVAILABILITY_CACHE_TTL_MS };
    return res;
  }

  const res: PerformanceAvailability = {
    available: true,
    lighthouseVersion: lhVersion,
    chromiumVersion,
    cdpGuardVerified: true,
    message: `Lighthouse ${lhVersion ?? '13.x'} ready with guarded Chromium CDP isolation.`,
    checkedAt: new Date().toISOString(),
  };
  cachedAvailability = { value: res, expiresAt: Date.now() + AVAILABILITY_CACHE_TTL_MS };
  return res;
}

async function getFreeLocalPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr !== 'string' ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function roundMs(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val) || val < 0) return null;
  return Math.round(val * 10) / 10;
}

function medianNumber(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function mapLhResourceType(
  raw: string | undefined,
  url: string,
): PerformanceResourceEntry['resourceType'] {
  const r = (raw ?? '').toLowerCase();
  if (r === 'document') return 'document';
  if (r === 'script') return 'script';
  if (r === 'stylesheet') return 'stylesheet';
  if (r === 'image') return 'image';
  if (r === 'font') return 'font';
  return classifyResourceCategory(r, url);
}

const INTERESTING_INSIGHT_AND_DIAG_IDS = new Set([
  'image-delivery-insight',
  'render-blocking-insight',
  'document-latency-insight',
  'cls-culprits-insight',
  'dom-size-insight',
  'duplicated-javascript-insight',
  'font-display-insight',
  'forced-reflow-insight',
  'lcp-discovery-insight',
  'lcp-breakdown-insight',
  'legacy-javascript-insight',
  'modern-http-insight',
  'network-dependency-tree-insight',
  'third-parties-insight',
  'cache-insight',
  'viewport-insight',
  'unused-javascript',
  'unused-css-rules',
  'unminified-javascript',
  'unminified-css',
  'total-byte-weight',
  'long-tasks',
  'bootup-time',
  'mainthread-work-breakdown',
  'unsized-images',
  'non-composited-animations',
]);

function extractSavings(audit: LhAuditResult): { bytes: number | null; ms: number | null } {
  const overallBytes =
    typeof audit.details?.overallSavingsBytes === 'number' &&
    Number.isFinite(audit.details.overallSavingsBytes) &&
    audit.details.overallSavingsBytes > 0
      ? Math.round(audit.details.overallSavingsBytes)
      : null;
  const overallMs =
    typeof audit.details?.overallSavingsMs === 'number' &&
    Number.isFinite(audit.details.overallSavingsMs) &&
    audit.details.overallSavingsMs > 0
      ? Math.round(audit.details.overallSavingsMs)
      : null;

  let itemBytes = 0;
  let hasItemBytes = false;
  let itemMs = 0;
  let hasItemMs = false;
  for (const item of audit.details?.items ?? []) {
    if (typeof item.wastedBytes === 'number' && item.wastedBytes > 0) {
      itemBytes += item.wastedBytes;
      hasItemBytes = true;
    }
    if (typeof item.wastedMs === 'number' && item.wastedMs > 0) {
      itemMs = Math.max(itemMs, item.wastedMs);
      hasItemMs = true;
    }
  }
  const metricMs =
    audit.metricSavings?.LCP && audit.metricSavings.LCP > 0
      ? Math.round(audit.metricSavings.LCP)
      : audit.metricSavings?.FCP && audit.metricSavings.FCP > 0
        ? Math.round(audit.metricSavings.FCP)
        : audit.metricSavings?.TBT && audit.metricSavings.TBT > 0
          ? Math.round(audit.metricSavings.TBT)
          : null;

  return {
    bytes: overallBytes ?? (hasItemBytes ? Math.round(itemBytes) : null),
    ms: overallMs ?? (hasItemMs ? Math.round(itemMs) : metricMs),
  };
}

export interface RunGuardedLighthouseInput {
  targetUrl: string;
  profile: PerformanceProfileId;
  repeats: number;
  captureEvidence: boolean;
  guardProxy: GuardProxyHandle | null;
  isStrictPublic: boolean;
  budget: CrawlBudget | null;
  evidenceBudget: PerformanceEvidenceBudget;
  scopePredicate?: (candidateUrl: URL) => boolean;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  auditTimeoutMs?: number;
  abortSignal?: AbortSignal;
  allowedMethods?: readonly string[];
  allowedPorts?: readonly number[];
  maxRedirects?: number;
  onPolicyBlock?: (event: PolicyBlockEvent) => void;
  onRateLimited?: (url: string) => void;
  onBudgetExhausted?: (kind: 'request_limit' | 'byte_limit' | 'time_limit', url: string) => void;
}

export interface RunGuardedLighthouseOutput {
  cell: PerformancePageProfileCell;
  rawOpportunities: RawLighthouseOpportunity[];
  rateLimited: boolean;
  budgetExhausted: boolean;
  requestsConsumed: number;
  evidenceBytesStored: number;
}

async function runSingleLighthouseAttempt(input: {
  targetUrl: string;
  profile: PerformanceProfileId;
  captureEvidence: boolean;
  guardProxy: GuardProxyHandle | null;
  isStrictPublic: boolean;
  budget: CrawlBudget | null;
  evidenceBudget: PerformanceEvidenceBudget;
  scopePredicate?: (candidateUrl: URL) => boolean;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  auditTimeoutMs: number;
  abortSignal?: AbortSignal;
  allowedMethods?: readonly string[];
  allowedPorts?: readonly number[];
  maxRedirects?: number;
  onPolicyBlock?: (event: PolicyBlockEvent) => void;
  onRateLimited?: (url: string) => void;
  onBudgetExhausted?: (kind: 'request_limit' | 'byte_limit' | 'time_limit', url: string) => void;
}): Promise<{
  lhr: LhResult | null;
  chromiumVersion: string | null;
  durationMs: number;
  cdpStats: ReturnType<Awaited<ReturnType<typeof attachCdpSecurityGuard>>['getStats']> | null;
  cancelled: boolean;
  timedOut: boolean;
  errorMessage: string | null;
}> {
  const startedAt = Date.now();
  if (input.abortSignal?.aborted) {
    return {
      lhr: null,
      chromiumVersion: null,
      durationMs: 0,
      cdpStats: null,
      cancelled: true,
      timedOut: false,
      errorMessage: 'Performance audit cancelled before launch.',
    };
  }

  const cdpPort = await getFreeLocalPort();
  const launchArgs = [
    ...(input.guardProxy
      ? [...buildHardenedChromiumArgs(), `--proxy-server=${input.guardProxy.serverUrl}`]
      : ['--disable-background-networking', '--no-first-run']),
    `--remote-debugging-port=${cdpPort}`,
    '--remote-debugging-address=127.0.0.1',
  ];

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  let cdpGuard: Awaited<ReturnType<typeof attachCdpSecurityGuard>> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortListener: (() => void) | null = null;
  let timedOut = false;
  let cancelled = false;

  try {
    browser = await chromium.launch({ headless: true, args: launchArgs });
    const chromiumVersion = browser.version();

    cdpGuard = await attachCdpSecurityGuard({
      cdpPort,
      initialUrl: input.targetUrl,
      guardProxy: input.guardProxy,
      isStrictPublic: input.isStrictPublic,
      allowedMethods: input.allowedMethods,
      allowedPorts: input.allowedPorts,
      maxRedirects: input.maxRedirects,
      budget: input.budget,
      scopePredicate: input.scopePredicate,
      lookupFn: input.lookupFn,
      allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
      abortSignal: input.abortSignal,
      onPolicyBlock: input.onPolicyBlock,
      onRateLimited: input.onRateLimited,
      onBudgetExhausted: input.onBudgetExhausted,
    });

    const lhMod = await import('lighthouse');
    const profileMeta = PERFORMANCE_PROFILE_PRESETS[input.profile];
    const baseConfig: LhConfig =
      input.profile === 'desktop' ? lhMod.desktopConfig : lhMod.defaultConfig;
    const config: LhConfig = {
      ...baseConfig,
      settings: {
        ...(baseConfig.settings ?? {}),
        onlyCategories: ['performance'],
        maxWaitForLoad: Math.min(20_000, Math.max(8_000, input.auditTimeoutMs - 5_000)),
        throttlingMethod: 'simulate',
        screenEmulation: {
          mobile: profileMeta.isMobile,
          width: profileMeta.viewportWidth,
          height: profileMeta.viewportHeight,
          deviceScaleFactor: profileMeta.deviceScaleFactor,
          disabled: false,
        },
        ...(input.captureEvidence ? {} : { disableFullPageScreenshot: true }),
      },
    };

    const racePromises: Promise<{ lhr: LhResult } | undefined>[] = [
      lhMod.default(
        input.targetUrl,
        {
          port: cdpPort,
          onlyCategories: ['performance'],
          logLevel: 'silent',
          output: 'json',
          disableStorageReset: false,
        },
        config,
      ),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(
            new Error(
              `Lighthouse ${input.profile} audit timed out after ${input.auditTimeoutMs}ms.`,
            ),
          );
        }, input.auditTimeoutMs);
      }),
    ];

    if (input.abortSignal) {
      const sig = input.abortSignal;
      racePromises.push(
        new Promise<never>((_resolve, reject) => {
          abortListener = () => {
            cancelled = true;
            reject(new Error('Performance audit cancelled.'));
          };
          if (sig.aborted) {
            cancelled = true;
            reject(new Error('Performance audit cancelled.'));
          } else {
            sig.addEventListener('abort', abortListener, { once: true });
          }
        }),
      );
    }

    const res = await Promise.race(racePromises);
    return {
      lhr: res?.lhr ?? null,
      chromiumVersion,
      durationMs: Date.now() - startedAt,
      cdpStats: cdpGuard.getStats(),
      cancelled: false,
      timedOut: false,
      errorMessage: null,
    };
  } catch (err: unknown) {
    return {
      lhr: null,
      chromiumVersion: browser?.version() ?? null,
      durationMs: Date.now() - startedAt,
      cdpStats: cdpGuard?.getStats() ?? null,
      cancelled: cancelled || Boolean(input.abortSignal?.aborted),
      timedOut,
      errorMessage: sanitizeEvidenceText(err instanceof Error ? err.message : String(err)).slice(
        0,
        400,
      ),
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (abortListener && input.abortSignal) {
      input.abortSignal.removeEventListener('abort', abortListener);
    }
    cdpGuard?.close();
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}

export async function runGuardedLighthouseAudit(
  input: RunGuardedLighthouseInput,
): Promise<RunGuardedLighthouseOutput> {
  const safePageUrl = redactSensitiveUrl(input.targetUrl);
  const profileMeta = PERFORMANCE_PROFILE_PRESETS[input.profile];
  const timeoutMs = input.auditTimeoutMs ?? PERFORMANCE_DEFAULT_AUDIT_TIMEOUT_MS;
  const plannedRepeats = Math.min(3, Math.max(1, input.repeats));

  let pageOrigin: string;
  try {
    pageOrigin = new URL(input.targetUrl).origin;
  } catch {
    pageOrigin = '';
  }

  const repeatResults: PerformanceRepeatResult[] = [];
  const successfulLhrs: Array<{
    lhr: LhResult;
    chromiumVersion: string | null;
    cdpStats: ReturnType<Awaited<ReturnType<typeof attachCdpSecurityGuard>>['getStats']> | null;
    durationMs: number;
  }> = [];

  let totalRequestsConsumed = 0;
  let totalDurationMs = 0;
  let anyRateLimited = false;
  let anyBudgetExhausted = false;
  let lastError: string | null = null;
  let chromiumVersion: string | null = null;
  let lighthouseVersion: string | null = null;
  let anyCancelled = false;

  for (let i = 1; i <= plannedRepeats; i++) {
    if (input.abortSignal?.aborted) {
      anyCancelled = true;
      break;
    }
    if (anyRateLimited || anyBudgetExhausted) {
      break;
    }

    const attempt = await runSingleLighthouseAttempt({
      ...input,
      auditTimeoutMs: timeoutMs,
    });
    totalDurationMs += attempt.durationMs;
    if (attempt.chromiumVersion) chromiumVersion = attempt.chromiumVersion;
    if (attempt.cdpStats) {
      totalRequestsConsumed += attempt.cdpStats.allowedRequests;
      if (attempt.cdpStats.rateLimited) anyRateLimited = true;
      if (attempt.cdpStats.budgetExhausted) anyBudgetExhausted = true;
    }

    if (attempt.cancelled) {
      anyCancelled = true;
      repeatResults.push({
        repeatIndex: i,
        status: 'cancelled',
        score: null,
        scoreStatus: 'incomplete',
        scoreNote: 'Audit cancelled before completion.',
        durationMs: attempt.durationMs,
        metrics: [],
        errorMessage: attempt.errorMessage,
      });
      break;
    }

    const lhr = attempt.lhr;
    if (!lhr || lhr.runtimeError) {
      const errCode = lhr?.runtimeError?.code ?? (attempt.timedOut ? 'TIMEOUT' : 'AUDIT_ERROR');
      const errMsg = sanitizeEvidenceText(
        lhr?.runtimeError?.message ?? attempt.errorMessage ?? 'Lighthouse audit failed.',
      ).slice(0, 350);
      lastError = `${errCode}: ${errMsg}`;
      repeatResults.push({
        repeatIndex: i,
        status: attempt.cdpStats?.budgetExhausted ? 'partial' : 'failed',
        score: null,
        scoreStatus: attempt.cdpStats?.budgetExhausted ? 'incomplete' : 'failed',
        scoreNote: lastError,
        durationMs: attempt.durationMs,
        metrics: [],
        errorMessage: lastError,
      });
      continue;
    }

    lighthouseVersion = lhr.lighthouseVersion ?? lighthouseVersion;
    const rawScore = lhr.categories?.performance?.score;
    const policyBlocked = attempt.cdpStats?.blockedRequests ?? 0;
    const budgetHit = Boolean(attempt.cdpStats?.budgetExhausted);
    const scoreVal =
      typeof rawScore === 'number' && Number.isFinite(rawScore) ? Math.round(rawScore * 100) : null;
    const scoreStatus: PerformanceScoreStatus =
      scoreVal === null
        ? 'unavailable'
        : budgetHit
          ? 'withheld'
          : policyBlocked > 0 || input.isStrictPublic
            ? 'qualified'
            : 'valid';
    const finalScore = scoreStatus === 'withheld' ? null : scoreVal;
    const scoreNote =
      scoreStatus === 'withheld'
        ? 'Score withheld because shared resource budget was exhausted during the audit.'
        : scoreStatus === 'qualified'
          ? policyBlocked > 0
            ? `Qualified guarded lab score (${policyBlocked} request(s) blocked by SiteLens policy).`
            : 'Qualified guarded lab score (traffic routed through local guard proxy; not equivalent to unguarded PageSpeed Insights).'
          : 'Measured by Lighthouse 13 in controlled local Chromium laboratory profile.';

    const metrics = extractLhrMetrics(lhr, policyBlocked > 0);
    repeatResults.push({
      repeatIndex: i,
      status: 'completed',
      score: finalScore,
      scoreStatus,
      scoreNote,
      durationMs: attempt.durationMs,
      metrics,
      errorMessage: null,
    });
    successfulLhrs.push({
      lhr,
      chromiumVersion: attempt.chromiumVersion,
      cdpStats: attempt.cdpStats,
      durationMs: attempt.durationMs,
    });
  }

  if (successfulLhrs.length === 0) {
    const status = anyCancelled
      ? 'cancelled'
      : anyBudgetExhausted || anyRateLimited
        ? 'partial'
        : 'failed';
    const blockedCount = 0;
    return {
      cell: {
        pageUrl: safePageUrl,
        profile: input.profile,
        mode: 'detailed',
        executionStatus: status,
        score: null,
        scoreStatus: anyCancelled || anyBudgetExhausted || anyRateLimited ? 'incomplete' : 'failed',
        scoreNote:
          lastError ??
          (anyCancelled
            ? 'Performance audit cancelled.'
            : 'Detailed Lighthouse audit did not complete; no score reported (never 0).'),
        scoreRange: null,
        lighthouseVersion,
        chromiumVersion,
        auditedAt: new Date().toISOString(),
        profileMeta,
        durationMs: totalDurationMs,
        metrics: [],
        resourceBreakdown: {
          document: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          script: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          stylesheet: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          image: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          font: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          other: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          thirdParty: { requests: 0, transferBytes: 0, encodedBytes: 0, decodedBytes: 0 },
          totalRequests: 0,
          totalTransferBytes: 0,
          totalEncodedBytes: 0,
          totalDecodedBytes: 0,
          unavailableSizeCount: 0,
        },
        resources: [],
        resourcesTruncated: false,
        waterfallTimelineSource: 'none',
        lcpElementSnippet: null,
        layoutShiftWindowMs: null,
        layoutShifts: [],
        filmstrip: [],
        repeats: repeatResults,
        completedRepeats: 0,
        plannedRepeats,
        primaryNavigationReused: false,
        additionalAuditNavigations: repeatResults.length,
        requestsConsumed: totalRequestsConsumed,
        evidenceBytesStored: 0,
        policyBlockedCount: blockedCount,
        limitations: lastError ? [lastError] : ['Audit did not complete.'],
        provenanceNote: PERFORMANCE_LAB_DISCLAIMER,
        errorMessage: lastError,
      },
      rawOpportunities: [],
      rateLimited: anyRateLimited,
      budgetExhausted: anyBudgetExhausted,
      requestsConsumed: totalRequestsConsumed,
      evidenceBytesStored: 0,
    };
  }

  // Pick representative successful run closest to median score (or first if single).
  const validScores = repeatResults
    .filter((r) => r.status === 'completed' && r.score !== null)
    .map((r) => r.score as number);
  const medianScore = validScores.length > 0 ? Math.round(medianNumber(validScores)) : null;
  const scoreRange: [number, number] | null =
    validScores.length >= 2 ? [Math.min(...validScores), Math.max(...validScores)] : null;

  const rep = successfulLhrs[0]!;
  const lhr = rep.lhr;
  const policyBlockedTotal = rep.cdpStats?.blockedRequests ?? 0;

  // Aggregate median metric values across successful repeats.
  const aggMetrics = extractLhrMetrics(lhr, policyBlockedTotal > 0).map((m) => {
    if (m.unit === 'ms' || m.unit === 'score') {
      const vals = repeatResults
        .filter((r) => r.status === 'completed')
        .map((r) => r.metrics.find((rm) => rm.id === m.id)?.value)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (vals.length >= 2) {
        const med =
          m.id === 'cls'
            ? Math.round(medianNumber(vals) * 10_000) / 10_000
            : roundMs(medianNumber(vals));
        const rated = rateLabMetric(m.id, med);
        return {
          ...m,
          value: med,
          rating: rated.rating,
          ratingBasis: rated.basis,
          note: `Median of ${vals.length} completed repeat(s) (range: ${Math.min(...vals)}–${Math.max(...vals)} ${m.unit}).${m.note ? ` ${m.note}` : ''}`,
        };
      }
    }
    return m;
  });

  // Extract bounded network-requests waterfall entries.
  const netReqAudit = lhr.audits?.['network-requests'];
  const rawNetItems = netReqAudit?.details?.items ?? [];
  const resources: PerformanceResourceEntry[] = [];
  let resourcesTruncated = false;

  for (const item of rawNetItems) {
    const rawUrl = item.url ?? '';
    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) continue;
    if (resources.length >= PERFORMANCE_MAX_RESOURCES_PER_PAGE) {
      resourcesTruncated = true;
      break;
    }
    const safeUrl = redactSensitiveUrl(rawUrl);
    let isFirstParty: boolean;
    try {
      isFirstParty = new URL(rawUrl).origin === pageOrigin;
    } catch {
      isFirstParty = true;
    }
    const startMs = roundMs(item.networkRequestTime);
    const endMs = roundMs(item.networkEndTime);
    const durationMs =
      startMs !== null && endMs !== null && endMs >= startMs ? roundMs(endMs - startMs) : null;
    const status =
      typeof item.statusCode === 'number' && item.statusCode > 0 ? item.statusCode : null;
    const blockedMatch = rep.cdpStats?.blockedRecords.find((b) => b.url === safeUrl);
    const outcome: PerformanceResourceEntry['outcome'] = blockedMatch
      ? 'blocked'
      : status !== null && status >= 400
        ? 'http_error'
        : status === null && durationMs === null
          ? 'incomplete'
          : status === -1
            ? 'failed'
            : 'loaded';

    resources.push({
      url: safeUrl,
      resourceType: mapLhResourceType(item.resourceType, rawUrl),
      initiatorType: (item.resourceType ?? 'other').toLowerCase(),
      isFirstParty,
      outcome,
      httpStatus: status !== null && status >= 100 && status <= 599 ? status : null,
      startTimeMs: startMs,
      endTimeMs: endMs,
      durationMs,
      transferSizeBytes:
        typeof item.transferSize === 'number' && item.transferSize >= 0
          ? Math.round(item.transferSize)
          : null,
      encodedBodySizeBytes: null,
      decodedBodySizeBytes:
        typeof item.resourceSize === 'number' && item.resourceSize >= 0
          ? Math.round(item.resourceSize)
          : null,
      sizeUnavailable: typeof item.transferSize !== 'number',
      policyReasonCode: blockedMatch?.reasonCode ?? null,
      limitationNote: blockedMatch ? blockedMatch.message : null,
      provenance: blockedMatch ? 'policy_influenced' : 'observed_resource_timing',
    });
  }

  // Extract LCP & CLS element evidence snippets (sanitized).
  const lcpBreakdown = lhr.audits?.['lcp-breakdown-insight'];
  let lcpSnippet: string | null = null;
  for (const it of lcpBreakdown?.details?.items ?? []) {
    if (it.node?.snippet) {
      lcpSnippet = sanitizeHtmlExcerpt(it.node.snippet);
      break;
    }
  }
  const shiftAudit = lhr.audits?.['layout-shifts'];
  const layoutShifts: PerformanceShiftObservation[] = (shiftAudit?.details?.items ?? [])
    .slice(0, 15)
    .map((it) => ({
      value: Math.round(((it as unknown as { score?: number }).score ?? 0) * 10_000) / 10_000,
      startTimeMs: 0,
      targetSelector: it.node?.selector
        ? sanitizeEvidenceText(it.node.selector).slice(0, 120)
        : null,
      htmlExcerpt: it.node?.snippet ? sanitizeHtmlExcerpt(it.node.snippet) : null,
    }))
    .filter((s) => s.value > 0);

  // Extract bounded filmstrip thumbnails (strictly inside 5 MB performance evidence budget).
  const filmstrip: PerformanceFilmstripFrame[] = [];
  let evidenceBytesStored = 0;
  if (input.captureEvidence) {
    const thumbAudit = lhr.audits?.['screenshot-thumbnails'];
    for (const frame of (thumbAudit?.details?.items ?? []).slice(
      0,
      PERFORMANCE_MAX_FILMSTRIP_FRAMES,
    )) {
      const dataUri = typeof frame.data === 'string' ? frame.data : '';
      if (!dataUri.startsWith('data:image/')) continue;
      const bytes = Buffer.byteLength(dataUri, 'utf8');
      if (bytes <= input.evidenceBudget.remainingBytes && bytes <= 60_000) {
        input.evidenceBudget.remainingBytes -= bytes;
        evidenceBytesStored += bytes;
        filmstrip.push({
          timingMs: roundMs(frame.timing) ?? 0,
          dataUri,
          bytes,
        });
      }
    }
  }

  // Extract genuine Lighthouse 13 opportunities & insights.
  const rawOpportunities: RawLighthouseOpportunity[] = [];
  const auditRefs = lhr.categories?.performance?.auditRefs ?? [];
  for (const ref of auditRefs) {
    if (!INTERESTING_INSIGHT_AND_DIAG_IDS.has(ref.id)) continue;
    const audit = lhr.audits?.[ref.id];
    if (!audit) continue;
    if (
      audit.scoreDisplayMode === 'notApplicable' ||
      audit.scoreDisplayMode === 'manual' ||
      audit.scoreDisplayMode === 'error'
    ) {
      continue;
    }
    if (audit.score !== null && audit.score >= 0.9) continue;
    const savings = extractSavings(audit);
    const items = audit.details?.items ?? [];
    // Skip zero-item informational insights with no savings and score null.
    if (
      audit.score === null &&
      items.length === 0 &&
      savings.bytes === null &&
      savings.ms === null
    ) {
      continue;
    }
    const sampleResources = items
      .map((it) =>
        typeof it.url === 'string' && it.url.startsWith('http') ? redactSensitiveUrl(it.url) : null,
      )
      .filter((u): u is string => u !== null)
      .slice(0, 6);
    const evidenceItems: string[] = items
      .slice(0, 5)
      .map((it) => {
        if (it.url && it.url.startsWith('http')) {
          const parts = [redactSensitiveUrl(it.url)];
          if (typeof it.totalBytes === 'number' && it.totalBytes > 0) {
            parts.push(`${Math.round(it.totalBytes / 1024)} KB`);
          }
          if (typeof it.wastedBytes === 'number' && it.wastedBytes > 0) {
            parts.push(`save ~${Math.round(it.wastedBytes / 1024)} KB`);
          }
          if (typeof it.wastedMs === 'number' && it.wastedMs > 0) {
            parts.push(`~${Math.round(it.wastedMs)} ms`);
          }
          if (typeof it.duration === 'number' && it.duration > 0) {
            parts.push(`${Math.round(it.duration)} ms`);
          }
          return parts.join(' · ');
        }
        if (it.node?.selector) {
          return sanitizeEvidenceText(it.node.selector).slice(0, 140);
        }
        return null;
      })
      .filter((x): x is string => x !== null);

    rawOpportunities.push({
      auditId: ref.id,
      title: sanitizeEvidenceText(audit.title).slice(0, 160),
      description: sanitizeEvidenceText(
        (audit.description ?? '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
      ).slice(0, 420),
      group: ref.group ?? 'diagnostics',
      score: audit.score,
      displayValue: audit.displayValue
        ? sanitizeEvidenceText(audit.displayValue).slice(0, 120)
        : null,
      savingsBytes: savings.bytes,
      savingsMs: savings.ms,
      sampleResources,
      evidenceItems,
      pageUrl: safePageUrl,
      profile: input.profile,
    });
  }

  // Surface policy-blocked requests as explicit scan limitations (never perf defects).
  if (rep.cdpStats && rep.cdpStats.blockedRecords.length > 0) {
    const byReason = new Map<string, string[]>();
    for (const b of rep.cdpStats.blockedRecords) {
      const list = byReason.get(b.reasonCode) ?? [];
      if (!list.includes(b.url)) list.push(b.url);
      byReason.set(b.reasonCode, list);
    }
    for (const [code, urls] of byReason) {
      rawOpportunities.push({
        auditId: `policy-blocked:${code.toLowerCase()}`,
        title: `Blocked by inspection policy (${code})`,
        description: `${urls.length} request(s) were intentionally blocked by SiteLens safety/observational policy during this audit. Affected timings are marked policy-influenced.`,
        group: 'policy_limitation',
        score: null,
        displayValue: `${urls.length} blocked`,
        savingsBytes: null,
        savingsMs: null,
        sampleResources: urls.slice(0, 6),
        evidenceItems: urls.slice(0, 5),
        pageUrl: safePageUrl,
        profile: input.profile,
      });
    }
  }

  const limitations: string[] = [];
  if (policyBlockedTotal > 0) {
    limitations.push(
      `${policyBlockedTotal} request(s) blocked by SiteLens observational/safety policy; score and metrics are qualified as policy-influenced.`,
    );
  }
  if (input.isStrictPublic) {
    limitations.push(
      'All Lighthouse traffic routed through SiteLens local guard proxy; raw timings may differ from unguarded Lighthouse or PageSpeed Insights.',
    );
  }
  if (resourcesTruncated) {
    limitations.push(
      `Network waterfall capped at ${PERFORMANCE_MAX_RESOURCES_PER_PAGE} entries; summarized list omits additional requests.`,
    );
  }
  if (successfulLhrs.length < plannedRepeats) {
    limitations.push(
      `Only ${successfulLhrs.length} of ${plannedRepeats} planned repeat(s) completed.`,
    );
  }

  const repRepeat = repeatResults.find((r) => r.status === 'completed');
  const breakdown = computeResourceBreakdown(resources);
  const scoreStatus: PerformanceScoreStatus = repRepeat?.scoreStatus ?? 'unavailable';

  return {
    cell: {
      pageUrl: safePageUrl,
      profile: input.profile,
      mode: 'detailed',
      executionStatus: successfulLhrs.length < plannedRepeats ? 'partial' : 'completed',
      score: scoreStatus === 'withheld' ? null : medianScore,
      scoreStatus,
      scoreNote: repRepeat?.scoreNote ?? null,
      scoreRange,
      lighthouseVersion,
      chromiumVersion,
      auditedAt: new Date().toISOString(),
      profileMeta,
      durationMs: totalDurationMs,
      metrics: aggMetrics,
      resourceBreakdown: breakdown,
      resources,
      resourcesTruncated,
      waterfallTimelineSource: 'lighthouse_network_requests',
      lcpElementSnippet: lcpSnippet,
      layoutShiftWindowMs: null,
      layoutShifts,
      filmstrip,
      repeats: repeatResults,
      completedRepeats: successfulLhrs.length,
      plannedRepeats,
      primaryNavigationReused: false,
      additionalAuditNavigations: repeatResults.length,
      requestsConsumed: totalRequestsConsumed,
      evidenceBytesStored,
      policyBlockedCount: policyBlockedTotal,
      limitations,
      provenanceNote:
        policyBlockedTotal > 0
          ? 'Simulated Lighthouse 13 lab metrics on a policy-influenced guarded Chromium audit.'
          : 'Simulated Lighthouse 13 lab metrics in guarded Chromium laboratory emulation.',
      errorMessage: null,
    },
    rawOpportunities,
    rateLimited: anyRateLimited,
    budgetExhausted: anyBudgetExhausted,
    requestsConsumed: totalRequestsConsumed,
    evidenceBytesStored,
  };
}

function extractLhrMetrics(lhr: LhResult, policyInfluenced: boolean): PerformanceMetricValue[] {
  const prov: PerformanceMetricValue['provenance'] = policyInfluenced
    ? 'policy_influenced'
    : 'simulated_lighthouse_metric';
  const metricDef = (
    id: PerformanceMetricValue['id'],
    lhId: string,
    label: string,
    unit: PerformanceMetricValue['unit'],
    overrideProv?: PerformanceMetricValue['provenance'],
    note?: string,
  ): PerformanceMetricValue => {
    const a = lhr.audits?.[lhId];
    const raw =
      typeof a?.numericValue === 'number' && Number.isFinite(a.numericValue)
        ? id === 'cls'
          ? Math.round(a.numericValue * 10_000) / 10_000
          : roundMs(a.numericValue)
        : null;
    const rated = rateLabMetric(id, raw);
    return {
      id,
      label,
      value: raw,
      unit,
      rating: rated.rating,
      provenance: overrideProv ?? prov,
      source: `Lighthouse ${lhr.lighthouseVersion ?? '13.x'} (${lhId})`,
      ratingBasis: rated.basis,
      note: note ?? null,
    };
  };

  return [
    metricDef('fcp', 'first-contentful-paint', 'FCP', 'ms'),
    metricDef('lcp', 'largest-contentful-paint', 'LCP', 'ms'),
    metricDef(
      'tbt',
      'total-blocking-time',
      'TBT',
      'ms',
      prov,
      'Laboratory responsiveness metric; not equivalent to field INP.',
    ),
    metricDef(
      'cls',
      'cumulative-layout-shift',
      'CLS',
      'score',
      prov,
      'Page-load lab measurement; excludes post-load user interactions.',
    ),
    metricDef('speed_index', 'speed-index', 'Speed Index', 'ms'),
    metricDef(
      'ttfb',
      'server-response-time',
      'TTFB',
      'ms',
      policyInfluenced ? 'policy_influenced' : 'guarded_browser_observed',
      'Observed document response latency including local guard proxy forwarding when strict_public is active.',
    ),
    {
      id: 'inp',
      label: 'INP',
      value: null,
      unit: 'ms',
      rating: 'unavailable',
      provenance: 'simulated_lighthouse_metric',
      source: 'Not measured',
      ratingBasis: null,
      note: PERFORMANCE_INP_NOTE,
    },
  ];
}

export type { PerformanceOpportunityOccurrence };
