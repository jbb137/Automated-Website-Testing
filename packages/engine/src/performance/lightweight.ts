import type { Page } from 'playwright';
import {
  LIGHTWEIGHT_PROFILE_META,
  PERFORMANCE_INP_NOTE,
  PERFORMANCE_LAB_DISCLAIMER,
  PERFORMANCE_MAX_RESOURCES_PER_PAGE,
  emptyResourceBreakdown,
  rateLabMetric,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type CrossBrowserRequestRecord,
  type PerformanceMetricValue,
  type PerformancePageProfileCell,
  type PerformanceResourceBreakdown,
  type PerformanceResourceCategory,
  type PerformanceResourceEntry,
  type PerformanceResourceOutcome,
  type PerformanceShiftObservation,
} from '@sitelens/shared';
import { sanitizeHtmlExcerpt } from '../accessibility/mapper.js';

export const LIGHTWEIGHT_PERF_INIT_SCRIPT = `(() => {
  if (globalThis.__sitelensPerfInit) return;
  globalThis.__sitelensPerfInit = true;
  const store = {
    fcpMs: null,
    lcpMs: null,
    lcpSnippet: null,
    longTasks: [],
    layoutShifts: [],
  };
  globalThis.__sitelensPerfStore = store;
  try {
    if (typeof PerformanceObserver === 'function') {
      try {
        const paintObs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.name === 'first-contentful-paint') {
              store.fcpMs = e.startTime;
            }
          }
        });
        paintObs.observe({ type: 'paint', buffered: true });
      } catch {}
      try {
        const lcpObs = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          if (entries.length > 0) {
            const last = entries[entries.length - 1];
            store.lcpMs = last.startTime;
            const el = last.element;
            if (el && typeof el.outerHTML === 'string') {
              store.lcpSnippet = el.outerHTML.slice(0, 400);
            }
          }
        });
        lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
      } catch {}
      try {
        const ltObs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (store.longTasks.length < 100) {
              store.longTasks.push({ startTime: e.startTime, duration: e.duration });
            }
          }
        });
        ltObs.observe({ type: 'longtask', buffered: true });
      } catch {}
      try {
        const lsObs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.hadRecentInput) continue;
            if (store.layoutShifts.length < 100) {
              const firstSrc = Array.isArray(e.sources) && e.sources.length > 0 ? e.sources[0] : null;
              const node = firstSrc && firstSrc.node ? firstSrc.node : null;
              let selector = null;
              let html = null;
              if (node && node.tagName) {
                const tag = String(node.tagName).toLowerCase();
                const id = node.id ? '#' + String(node.id).slice(0, 40) : '';
                const cls =
                  typeof node.className === 'string' && node.className.trim()
                    ? '.' + node.className.trim().split(/\\s+/)[0].slice(0, 40)
                    : '';
                selector = tag + id + cls;
                if (typeof node.outerHTML === 'string') {
                  html = node.outerHTML.slice(0, 260);
                }
              }
              store.layoutShifts.push({
                value: Number(e.value) || 0,
                startTime: Number(e.startTime) || 0,
                selector,
                html,
              });
            }
          }
        });
        lsObs.observe({ type: 'layout-shift', buffered: true });
      } catch {}
    }
  } catch {}
})();`;

/**
 * Exact web.dev session-window CLS computation (max 5s window, max 1s gap between shifts).
 */
export function computeSessionWindowCls(
  shifts: ReadonlyArray<{ value: number; startTime: number }>,
): number {
  if (shifts.length === 0) return 0;
  const sorted = [...shifts].sort((a, b) => a.startTime - b.startTime);
  let maxSession = 0;
  let sessionValue = 0;
  let windowStart = sorted[0]!.startTime;
  let prevTime = sorted[0]!.startTime;

  for (const s of sorted) {
    const gap = s.startTime - prevTime;
    const span = s.startTime - windowStart;
    if (gap <= 1000 && span <= 5000) {
      sessionValue += s.value;
    } else {
      sessionValue = s.value;
      windowStart = s.startTime;
    }
    prevTime = s.startTime;
    if (sessionValue > maxSession) {
      maxSession = sessionValue;
    }
  }
  return Math.round(maxSession * 10_000) / 10_000;
}

export function classifyResourceCategory(
  initiatorType: string,
  url: string,
): PerformanceResourceCategory {
  const lower = initiatorType.toLowerCase();
  const cleanUrl = url.split('?')[0]!.split('#')[0]!.toLowerCase();
  if (lower === 'navigation' || lower === 'document') return 'document';
  if (lower === 'script' || /\.(?:m?js|cjs)$/.test(cleanUrl)) return 'script';
  if (lower === 'css' || lower === 'stylesheet' || /\.css$/.test(cleanUrl)) return 'stylesheet';
  if (
    lower === 'img' ||
    lower === 'image' ||
    /\.(?:png|jpe?g|gif|webp|avif|svg|ico)$/.test(cleanUrl)
  ) {
    return 'image';
  }
  if (lower === 'font' || /\.(?:woff2?|ttf|otf|eot)$/.test(cleanUrl)) return 'font';
  return 'other';
}

export function computeResourceBreakdown(
  resources: readonly PerformanceResourceEntry[],
): PerformanceResourceBreakdown {
  const bd = emptyResourceBreakdown();
  for (const r of resources) {
    const bucket = bd[r.resourceType];
    const t = r.transferSizeBytes ?? 0;
    const enc = r.encodedBodySizeBytes ?? 0;
    const dec = r.decodedBodySizeBytes ?? 0;
    bucket.requests += 1;
    bucket.transferBytes += t;
    bucket.encodedBytes += enc;
    bucket.decodedBytes += dec;
    bd.totalRequests += 1;
    bd.totalTransferBytes += t;
    bd.totalEncodedBytes += enc;
    bd.totalDecodedBytes += dec;
    if (r.sizeUnavailable) bd.unavailableSizeCount += 1;
    if (!r.isFirstParty) {
      bd.thirdParty.requests += 1;
      bd.thirdParty.transferBytes += t;
      bd.thirdParty.encodedBytes += enc;
      bd.thirdParty.decodedBytes += dec;
    }
  }
  return bd;
}

interface RawBrowserPerfSnapshot {
  fcpMs: number | null;
  lcpMs: number | null;
  lcpSnippet: string | null;
  longTasks: Array<{ startTime: number; duration: number }>;
  layoutShifts: Array<{
    value: number;
    startTime: number;
    selector: string | null;
    html: string | null;
  }>;
  navigation: {
    ttfbMs: number | null;
    domContentLoadedMs: number | null;
    loadMs: number | null;
    docResponseMs: number | null;
    transferSize: number;
    encodedBodySize: number;
    decodedBodySize: number;
    durationMs: number;
  } | null;
  resources: Array<{
    name: string;
    initiatorType: string;
    startTime: number;
    responseEnd: number;
    duration: number;
    transferSize: number;
    encodedBodySize: number;
    decodedBodySize: number;
    responseStatus: number | null;
  }>;
}

function roundMs(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val) || val < 0) return null;
  return Math.round(val * 10) / 10;
}

/**
 * Collects zero-extra-HTTP-request lightweight performance measurements from an already-loaded
 * guarded Playwright Chromium page, correlated with Phase 3B.2.1 requestRecords.
 */
export async function collectLightweightPerformanceCell(input: {
  page: Page;
  pageUrl: string;
  pageOrigin: string;
  requestRecords: readonly CrossBrowserRequestRecord[];
  chromiumVersion: string | null;
  durationMs: number;
  policyBlockedCount: number;
}): Promise<PerformancePageProfileCell> {
  const safePageUrl = redactSensitiveUrl(input.pageUrl);
  const raw = await input.page
    .evaluate((): RawBrowserPerfSnapshot => {
      const store = (
        globalThis as unknown as {
          __sitelensPerfStore?: {
            fcpMs: number | null;
            lcpMs: number | null;
            lcpSnippet: string | null;
            longTasks: Array<{ startTime: number; duration: number }>;
            layoutShifts: Array<{
              value: number;
              startTime: number;
              selector: string | null;
              html: string | null;
            }>;
          };
        }
      ).__sitelensPerfStore;

      const perfApi = performance as unknown as {
        getEntriesByType: (type: string) => Array<Record<string, unknown>>;
      };
      const navEntry = perfApi.getEntriesByType('navigation')[0] as
        | {
            responseStart: number;
            responseEnd: number;
            domContentLoadedEventEnd: number;
            loadEventEnd: number;
            transferSize?: number;
            encodedBodySize?: number;
            decodedBodySize?: number;
            duration: number;
          }
        | undefined;
      const resEntries = perfApi.getEntriesByType('resource') as Array<{
        name: string;
        initiatorType?: string;
        startTime: number;
        responseEnd: number;
        duration: number;
        transferSize?: number;
        encodedBodySize?: number;
        decodedBodySize?: number;
        responseStatus?: number;
      }>;

      return {
        fcpMs: store?.fcpMs ?? null,
        lcpMs: store?.lcpMs ?? null,
        lcpSnippet: store?.lcpSnippet ?? null,
        longTasks: store?.longTasks ?? [],
        layoutShifts: store?.layoutShifts ?? [],
        navigation: navEntry
          ? {
              ttfbMs: navEntry.responseStart >= 0 ? navEntry.responseStart : null,
              domContentLoadedMs:
                navEntry.domContentLoadedEventEnd > 0 ? navEntry.domContentLoadedEventEnd : null,
              loadMs: navEntry.loadEventEnd > 0 ? navEntry.loadEventEnd : null,
              docResponseMs:
                navEntry.responseEnd >= navEntry.responseStart
                  ? navEntry.responseEnd - navEntry.responseStart
                  : null,
              transferSize: navEntry.transferSize || 0,
              encodedBodySize: navEntry.encodedBodySize || 0,
              decodedBodySize: navEntry.decodedBodySize || 0,
              durationMs: navEntry.duration || 0,
            }
          : null,
        resources: resEntries.slice(0, 300).map((r) => ({
          name: r.name,
          initiatorType: r.initiatorType || 'other',
          startTime: r.startTime || 0,
          responseEnd: r.responseEnd || r.startTime || 0,
          duration: r.duration || 0,
          transferSize: r.transferSize || 0,
          encodedBodySize: r.encodedBodySize || 0,
          decodedBodySize: r.decodedBodySize || 0,
          responseStatus:
            typeof (r as unknown as { responseStatus?: number }).responseStatus === 'number' &&
            (r as unknown as { responseStatus: number }).responseStatus > 0
              ? (r as unknown as { responseStatus: number }).responseStatus
              : null,
        })),
      };
    })
    .catch(() => null);

  const policyInfluenced = input.policyBlockedCount > 0;
  const provBase = policyInfluenced ? 'policy_influenced' : 'guarded_browser_observed';

  if (!raw) {
    return {
      pageUrl: safePageUrl,
      profile: 'desktop',
      mode: 'lightweight',
      executionStatus: 'failed',
      score: null,
      scoreStatus: 'unavailable',
      scoreNote: 'Lightweight mode does not compute a Lighthouse performance score.',
      scoreRange: null,
      lighthouseVersion: null,
      chromiumVersion: input.chromiumVersion,
      auditedAt: new Date().toISOString(),
      profileMeta: LIGHTWEIGHT_PROFILE_META,
      durationMs: input.durationMs,
      metrics: [],
      resourceBreakdown: emptyResourceBreakdown(),
      resources: [],
      resourcesTruncated: false,
      waterfallTimelineSource: 'none',
      lcpElementSnippet: null,
      layoutShiftWindowMs: null,
      layoutShifts: [],
      filmstrip: [],
      repeats: [],
      completedRepeats: 0,
      plannedRepeats: 1,
      primaryNavigationReused: true,
      additionalAuditNavigations: 0,
      requestsConsumed: 0,
      evidenceBytesStored: 0,
      policyBlockedCount: input.policyBlockedCount,
      limitations: ['Could not evaluate browser Performance APIs on this page.'],
      provenanceNote: PERFORMANCE_LAB_DISCLAIMER,
      errorMessage: 'Performance API evaluation failed.',
    };
  }

  // Correlate Resource Timing entries with Phase 3B.2.1 requestRecords for exact outcome attribution.
  const recordByUrl = new Map<string, CrossBrowserRequestRecord>();
  for (const rec of input.requestRecords) {
    recordByUrl.set(rec.url, rec);
  }

  const resources: PerformanceResourceEntry[] = [];
  const seenUrls = new Set<string>();
  const isSameOrigin = (u: string): boolean => {
    try {
      return new URL(u).origin === input.pageOrigin;
    } catch {
      return false;
    }
  };

  if (raw.navigation) {
    seenUrls.add(safePageUrl);
    const navRec = recordByUrl.get(safePageUrl);
    resources.push({
      url: safePageUrl,
      resourceType: 'document',
      initiatorType: 'navigation',
      isFirstParty: true,
      outcome:
        navRec?.outcome === 'http_error'
          ? 'http_error'
          : navRec?.outcome?.startsWith('blocked_')
            ? 'blocked'
            : 'loaded',
      httpStatus: navRec?.httpStatus ?? 200,
      startTimeMs: 0,
      endTimeMs: roundMs(raw.navigation.durationMs),
      durationMs: roundMs(raw.navigation.durationMs),
      transferSizeBytes: raw.navigation.transferSize,
      encodedBodySizeBytes: raw.navigation.encodedBodySize,
      decodedBodySizeBytes: raw.navigation.decodedBodySize,
      sizeUnavailable: false,
      policyReasonCode: navRec?.policyReasonCode ?? null,
      limitationNote: null,
      provenance: 'observed_resource_timing',
    });
  }

  let resourcesTruncated = false;
  for (const entry of raw.resources) {
    if (!entry.name.startsWith('http://') && !entry.name.startsWith('https://')) continue;
    if (resources.length >= PERFORMANCE_MAX_RESOURCES_PER_PAGE) {
      resourcesTruncated = true;
      break;
    }
    const safeUrl = redactSensitiveUrl(entry.name);
    seenUrls.add(safeUrl);
    const firstParty = isSameOrigin(entry.name);
    const matched = recordByUrl.get(safeUrl);
    const httpStatus = entry.responseStatus ?? matched?.httpStatus ?? null;
    const isCrossOriginOpaque =
      !firstParty &&
      entry.transferSize === 0 &&
      entry.encodedBodySize === 0 &&
      entry.decodedBodySize === 0;
    const outcome: PerformanceResourceOutcome =
      matched?.outcome === 'blocked_method_policy' ||
      matched?.outcome === 'blocked_security_policy' ||
      matched?.outcome === 'blocked_budget'
        ? 'blocked'
        : matched?.outcome === 'http_error' || (httpStatus !== null && httpStatus >= 400)
          ? 'http_error'
          : matched?.outcome === 'transport_failure' || matched?.outcome?.startsWith('aborted_')
            ? 'failed'
            : 'loaded';

    resources.push({
      url: safeUrl,
      resourceType: classifyResourceCategory(entry.initiatorType, entry.name),
      initiatorType: entry.initiatorType,
      isFirstParty: firstParty,
      outcome,
      httpStatus,
      startTimeMs: roundMs(entry.startTime),
      endTimeMs: roundMs(entry.responseEnd),
      durationMs: roundMs(entry.duration),
      transferSizeBytes: isCrossOriginOpaque ? null : entry.transferSize,
      encodedBodySizeBytes: isCrossOriginOpaque ? null : entry.encodedBodySize,
      decodedBodySizeBytes: isCrossOriginOpaque ? null : entry.decodedBodySize,
      sizeUnavailable: isCrossOriginOpaque,
      policyReasonCode: matched?.policyReasonCode ?? null,
      limitationNote: isCrossOriginOpaque
        ? 'Cross-origin Timing-Allow-Origin not granted; size reported unavailable rather than 0 B.'
        : outcome === 'blocked'
          ? 'Blocked by SiteLens observational/safety policy.'
          : null,
      provenance: outcome === 'blocked' ? 'policy_influenced' : 'observed_resource_timing',
    });
  }

  // Append blocked/failed requests from requestRecords that never emitted a Resource Timing entry.
  for (const rec of input.requestRecords) {
    if (seenUrls.has(rec.url)) continue;
    if (resources.length >= PERFORMANCE_MAX_RESOURCES_PER_PAGE) {
      resourcesTruncated = true;
      break;
    }
    if (
      rec.outcome === 'blocked_method_policy' ||
      rec.outcome === 'blocked_security_policy' ||
      rec.outcome === 'blocked_budget' ||
      rec.outcome === 'http_error' ||
      rec.outcome === 'transport_failure'
    ) {
      resources.push({
        url: rec.url,
        resourceType: classifyResourceCategory(rec.resourceType, rec.url),
        initiatorType: rec.resourceType,
        isFirstParty: isSameOrigin(rec.url),
        outcome: rec.outcome.startsWith('blocked_')
          ? 'blocked'
          : rec.outcome === 'http_error'
            ? 'http_error'
            : 'failed',
        httpStatus: rec.httpStatus,
        startTimeMs: null,
        endTimeMs: null,
        durationMs: null,
        transferSizeBytes: null,
        encodedBodySizeBytes: null,
        decodedBodySizeBytes: null,
        sizeUnavailable: true,
        policyReasonCode: rec.policyReasonCode,
        limitationNote: rec.outcome.startsWith('blocked_')
          ? `Blocked by SiteLens policy (${rec.policyReasonCode ?? rec.outcome}).`
          : sanitizeEvidenceText(rec.originalError ?? 'Request failed.'),
        provenance: rec.outcome.startsWith('blocked_')
          ? 'policy_influenced'
          : 'guarded_browser_observed',
      });
    }
  }

  const clsValue = computeSessionWindowCls(raw.layoutShifts);
  const longTaskCount = raw.longTasks.length;
  const longTaskDurationMs =
    roundMs(
      raw.longTasks.reduce((sum, t) => sum + (Number.isFinite(t.duration) ? t.duration : 0), 0),
    ) ?? 0;

  const shiftObservations: PerformanceShiftObservation[] = raw.layoutShifts
    .filter((s) => s.value > 0)
    .slice(0, 20)
    .map((s) => ({
      value: Math.round(s.value * 10_000) / 10_000,
      startTimeMs: roundMs(s.startTime) ?? 0,
      targetSelector: s.selector ? sanitizeEvidenceText(s.selector).slice(0, 120) : null,
      htmlExcerpt: s.html ? sanitizeHtmlExcerpt(s.html) : null,
    }));

  const makeMetric = (
    id: PerformanceMetricValue['id'],
    label: string,
    value: number | null,
    unit: PerformanceMetricValue['unit'],
    source: string,
    note: string | null = null,
  ): PerformanceMetricValue => {
    const rated = rateLabMetric(id, value);
    return {
      id,
      label,
      value,
      unit,
      rating: rated.rating,
      provenance: provBase,
      source,
      ratingBasis: rated.basis,
      note,
    };
  };

  const metrics: PerformanceMetricValue[] = [
    makeMetric(
      'ttfb',
      'TTFB',
      roundMs(raw.navigation?.ttfbMs),
      'ms',
      'PerformanceNavigationTiming.responseStart',
      'Includes local guard proxy forwarding when strict_public is active.',
    ),
    makeMetric('fcp', 'FCP', roundMs(raw.fcpMs), 'ms', 'PerformanceObserver(paint)'),
    makeMetric(
      'lcp',
      'LCP',
      roundMs(raw.lcpMs),
      'ms',
      'PerformanceObserver(largest-contentful-paint)',
      'Observed up to inspection end (unthrottled primary navigation).',
    ),
    makeMetric(
      'dom_content_loaded',
      'DOMContentLoaded',
      roundMs(raw.navigation?.domContentLoadedMs),
      'ms',
      'PerformanceNavigationTiming.domContentLoadedEventEnd',
      'Does not guarantee visual completeness or interactivity.',
    ),
    makeMetric(
      'load',
      'Load Event',
      roundMs(raw.navigation?.loadMs),
      'ms',
      'PerformanceNavigationTiming.loadEventEnd',
    ),
    makeMetric(
      'document_response',
      'Document Response',
      roundMs(raw.navigation?.docResponseMs),
      'ms',
      'PerformanceNavigationTiming.responseEnd - responseStart',
    ),
    makeMetric(
      'cls',
      'CLS (Session Window)',
      clsValue,
      'score',
      'PerformanceObserver(layout-shift) session window',
      'Measured only during initial page-load observation window; excludes user-session shifts.',
    ),
    makeMetric(
      'long_task_count',
      'Long Tasks (>50ms)',
      longTaskCount,
      'count',
      'PerformanceObserver(longtask)',
    ),
    makeMetric(
      'long_task_duration',
      'Long Task Total',
      longTaskDurationMs,
      'ms',
      'PerformanceObserver(longtask)',
    ),
    {
      id: 'tbt',
      label: 'TBT',
      value: null,
      unit: 'ms',
      rating: 'unavailable',
      provenance: 'guarded_browser_observed',
      source: 'Detailed Lighthouse audit required',
      ratingBasis: null,
      note: 'Run Detailed Performance Audit for laboratory TBT.',
    },
    {
      id: 'speed_index',
      label: 'Speed Index',
      value: null,
      unit: 'ms',
      rating: 'unavailable',
      provenance: 'guarded_browser_observed',
      source: 'Detailed Lighthouse audit required',
      ratingBasis: null,
      note: 'Run Detailed Performance Audit for Speed Index.',
    },
    {
      id: 'inp',
      label: 'INP',
      value: null,
      unit: 'ms',
      rating: 'unavailable',
      provenance: 'guarded_browser_observed',
      source: 'Not measured',
      ratingBasis: null,
      note: PERFORMANCE_INP_NOTE,
    },
  ];

  const limitations: string[] = [];
  if (policyInfluenced) {
    limitations.push(
      `${input.policyBlockedCount} outgoing request(s) blocked by SiteLens safety/observational policy; timings reflect policy-influenced conditions.`,
    );
  }
  if (resourcesTruncated) {
    limitations.push(
      `Resource inventory capped at ${PERFORMANCE_MAX_RESOURCES_PER_PAGE} entries; summarized waterfall omits additional requests.`,
    );
  }
  const breakdown = computeResourceBreakdown(resources);
  if (breakdown.unavailableSizeCount > 0) {
    limitations.push(
      `${breakdown.unavailableSizeCount} cross-origin or blocked resource(s) had unavailable Resource Timing sizes (not treated as 0 B).`,
    );
  }

  return {
    pageUrl: safePageUrl,
    profile: 'desktop',
    mode: 'lightweight',
    executionStatus: 'completed',
    score: null,
    scoreStatus: 'unavailable',
    scoreNote:
      'Lightweight mode collects zero-extra-request browser timings only; no Lighthouse score is computed or invented.',
    scoreRange: null,
    lighthouseVersion: null,
    chromiumVersion: input.chromiumVersion,
    auditedAt: new Date().toISOString(),
    profileMeta: LIGHTWEIGHT_PROFILE_META,
    durationMs: input.durationMs,
    metrics,
    resourceBreakdown: breakdown,
    resources,
    resourcesTruncated,
    waterfallTimelineSource: 'observed_resource_timing',
    lcpElementSnippet: raw.lcpSnippet ? sanitizeHtmlExcerpt(raw.lcpSnippet) : null,
    layoutShiftWindowMs: roundMs(raw.navigation?.loadMs ?? raw.navigation?.durationMs),
    layoutShifts: shiftObservations,
    filmstrip: [],
    repeats: [],
    completedRepeats: 1,
    plannedRepeats: 1,
    primaryNavigationReused: true,
    additionalAuditNavigations: 0,
    requestsConsumed: 0,
    evidenceBytesStored: 0,
    policyBlockedCount: input.policyBlockedCount,
    limitations,
    provenanceNote: policyInfluenced
      ? 'Policy-influenced guarded browser timing (one or more requests blocked by SiteLens policy).'
      : PERFORMANCE_LAB_DISCLAIMER,
    errorMessage: null,
  };
}
