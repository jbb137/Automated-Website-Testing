import { randomUUID } from 'node:crypto';
import type { Browser, BrowserContext, Page } from 'playwright';
import {
  CROSS_BROWSER_COLOR_SCHEME,
  CROSS_BROWSER_DEFAULT_TIMEOUT_MS,
  CROSS_BROWSER_LOCALE,
  CROSS_BROWSER_TIMEZONE,
  CROSS_BROWSER_VIEWPORT,
  RESPONSIVE_PRESETS,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type BrowserEngineAvailability,
  type BrowserEngineId,
  type CrossBrowserCellExecutionStatus,
  type CrossBrowserCellOutcome,
  type CrossBrowserEngineMetrics,
  type CrossBrowserPageEngineCell,
  type CrossBrowserRequestRecord,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';
import { createRunContext, mapPolicyReasonToRequestOutcome } from '../context.js';
import { correlateAndClassifyRun } from '../correlation.js';
import { createDefaultCheckModules } from '../modules/index.js';
import { runPageLoadCheck } from '../modules/page-load.js';
import { collectRenderSignals } from '../modules/render-assessment.js';
import type { CapturedScreenshot } from '../modules/screenshot.js';
import {
  collectResponsivePageAnalysis,
  type RawResponsiveObservation,
} from '../responsive/checks.js';
import type { ResponsiveScreenshotBudget } from '../responsive/runner.js';
import type { EngineRunResult, UrlPolicyMode } from '../runner.js';
import { attachBrowserSecurityGuards } from '../security/browser-guard.js';
import type { CrawlBudget } from '../security/crawl-budget.js';
import type { GuardProxyHandle } from '../security/guard-proxy.js';
import type { DnsLookupFn } from '../security/ip-check.js';
import { extractEngineObservations } from './checks.js';

export interface CrossBrowserBaselineSnapshot {
  documentWidth: number | null;
  documentHeight: number | null;
  responsiveObservations: RawResponsiveObservation[];
  requestRecords: CrossBrowserRequestRecord[];
}

export function isExactDesktopBaselineMatch(viewport: { width: number; height: number }): boolean {
  return (
    viewport.width === CROSS_BROWSER_VIEWPORT.width &&
    viewport.height === CROSS_BROWSER_VIEWPORT.height
  );
}

async function readDocumentDimensions(
  page: Page,
): Promise<{ documentWidth: number | null; documentHeight: number | null }> {
  try {
    const dims = (await page.evaluate(
      '(() => ({ w: Math.round(document.documentElement.scrollWidth || 0), h: Math.round(document.documentElement.scrollHeight || 0) }))()',
    )) as { w: number; h: number };
    return {
      documentWidth: Number.isFinite(dims.w) ? dims.w : null,
      documentHeight: Number.isFinite(dims.h) ? dims.h : null,
    };
  } catch {
    return { documentWidth: null, documentHeight: null };
  }
}

export async function collectCrossBrowserBaselineSnapshot(
  page: Page,
  existingResponsiveObs?: readonly RawResponsiveObservation[],
  requestRecords: readonly CrossBrowserRequestRecord[] = [],
): Promise<CrossBrowserBaselineSnapshot> {
  const dims = await readDocumentDimensions(page);
  let responsiveObservations: RawResponsiveObservation[];
  if (existingResponsiveObs) {
    responsiveObservations = [...existingResponsiveObs];
  } else {
    try {
      const analysis = await collectResponsivePageAnalysis(page, RESPONSIVE_PRESETS.desktop);
      responsiveObservations = analysis.observations;
    } catch {
      responsiveObservations = [];
    }
  }
  return {
    documentWidth: dims.documentWidth,
    documentHeight: dims.documentHeight,
    responsiveObservations,
    requestRecords: [...requestRecords],
  };
}

export function createEmptyEngineMetrics(
  engine: BrowserEngineId,
  version: string | null = null,
): CrossBrowserEngineMetrics {
  return {
    engine,
    version,
    topLevelNavigationAttempts: 0,
    routedRequestAttempts: 0,
    browserAllowedRequests: 0,
    browserBlockedBeforeSend: 0,
    observedHttpResponses: 0,
    budgetUnitsConsumed: null,
    bytesTransferred: null,
    screenshotBytesStored: 0,
    durationMs: 0,
    attributionNote:
      'Shared global budget; transfer bytes are reported at the shared proxy layer unless directly measurable per engine.',
  };
}

export function buildReusedChromiumCell(input: {
  runId: string;
  pageUrl: string;
  engineVersion: string;
  primaryResult: EngineRunResult;
  baseline: CrossBrowserBaselineSnapshot | null;
}): CrossBrowserPageEngineCell {
  const redactedUrl = redactSensitiveUrl(input.pageUrl);
  const { primaryResult, baseline } = input;
  const obs = extractEngineObservations(
    primaryResult.findings,
    baseline?.responsiveObservations ?? [],
    {
      httpStatus: primaryResult.page.httpStatus,
      navigationSucceeded: primaryResult.page.navigationSucceeded,
      finalUrl: primaryResult.page.finalUrl,
      requestedUrl: input.pageUrl,
      textLength: primaryResult.renderSignals?.textLength ?? null,
      visibleElementCount: primaryResult.renderSignals?.visibleElementCount ?? null,
      documentWidth: baseline?.documentWidth ?? null,
      documentHeight: baseline?.documentHeight ?? null,
    },
  );

  const confirmedDetected = obs.filter((o) => o.isConfirmedFailure).length;
  const needsVerification = obs.filter(
    (o) => !o.isConfirmedFailure && !o.isPolicyOrBudgetInduced,
  ).length;
  const executionStatus: CrossBrowserCellExecutionStatus =
    primaryResult.executionStatus === 'cancelled'
      ? 'cancelled'
      : primaryResult.executionStatus !== 'completed'
        ? 'failed'
        : primaryResult.inspectionCoverage === 'blocked'
          ? 'blocked'
          : primaryResult.inspectionCoverage === 'partial'
            ? 'partial'
            : 'completed';
  const outcome: CrossBrowserCellOutcome =
    executionStatus === 'cancelled' || executionStatus === 'failed'
      ? 'none'
      : confirmedDetected > 0
        ? 'issues_found'
        : needsVerification > 0
          ? 'needs_verification'
          : 'passed';

  const shotId = primaryResult.screenshot?.id ?? null;
  const shotUrl = shotId ? `/api/runs/${input.runId}/artifacts/${shotId}` : null;

  return {
    pageUrl: redactedUrl,
    engine: 'chromium',
    engineVersion: input.engineVersion,
    executionStatus,
    outcome,
    reusedPrimaryChromium: true,
    durationMs: primaryResult.totalDurationMs,
    viewportWidth: CROSS_BROWSER_VIEWPORT.width,
    viewportHeight: CROSS_BROWSER_VIEWPORT.height,
    deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
    requestedUrl: redactedUrl,
    finalUrl: primaryResult.page.finalUrl ? redactSensitiveUrl(primaryResult.page.finalUrl) : null,
    httpStatus: primaryResult.page.httpStatus,
    pageTitle: primaryResult.page.pageTitle,
    documentWidth: baseline?.documentWidth ?? null,
    documentHeight: baseline?.documentHeight ?? null,
    textLength: primaryResult.renderSignals?.textLength ?? null,
    visibleElementCount: primaryResult.renderSignals?.visibleElementCount ?? null,
    detectedIssueCount: confirmedDetected,
    needsVerificationCount: needsVerification,
    consoleErrorCount: primaryResult.findings.filter((f) => f.category === 'console_error').length,
    uncaughtExceptionCount: primaryResult.findings.filter(
      (f) => f.category === 'uncaught_exception',
    ).length,
    resourceFailureCount: primaryResult.findings.filter(
      (f) => f.category === 'http_error' || f.category === 'network_failure',
    ).length,
    layoutIssueCount: obs.filter((o) => o.checkId === 'layout_issue').length,
    screenshotArtifactId: shotId,
    screenshotUrl: shotUrl,
    screenshotWidth: primaryResult.screenshot?.width ?? null,
    screenshotHeight: primaryResult.screenshot?.height ?? null,
    screenshotSizeBytes: primaryResult.screenshot?.buffer.byteLength ?? null,
    capturedAt: primaryResult.screenshot?.capturedAt ?? null,
    observations: obs,
    requestRecords: baseline?.requestRecords ?? [],
    limitations: primaryResult.limitations.map((l) => l.message),
    errorMessage: primaryResult.engineError?.message ?? null,
  };
}

export interface RunCrossBrowserEnginePageInput {
  runId: string;
  engine: BrowserEngineId;
  browser: Browser;
  targetUrl: string;
  urlPolicy: UrlPolicyMode;
  limits: ScanLimitsSnapshot;
  observationWindowMs: number;
  captureScreenshots: boolean;
  screenshotTimeoutMs: number;
  screenshotBudget: ResponsiveScreenshotBudget;
  guardProxy: GuardProxyHandle | null;
  budget?: CrawlBudget | null;
  scopePredicate?: (candidateUrl: URL) => boolean;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
}

export interface RunCrossBrowserEnginePageOutput {
  cell: CrossBrowserPageEngineCell;
  screenshot: CapturedScreenshot | null;
  bytesUsed: number;
  metricsDelta: Omit<CrossBrowserEngineMetrics, 'engine' | 'version' | 'attributionNote'>;
}

/**
 * Inspects one authorized URL inside a fresh isolated BrowserContext on a real Playwright-managed
 * Chromium, Firefox, or WebKit engine at 1280×720 @1x, preserving all safety guards and budgets.
 */
export async function runCrossBrowserEnginePage(
  input: RunCrossBrowserEnginePageInput,
): Promise<RunCrossBrowserEnginePageOutput> {
  const isStrictPublic = input.urlPolicy === 'strict_public';
  const redactedUrl = redactSensitiveUrl(input.targetUrl);
  const engineVersion = input.browser.version();
  const startMs = Date.now();
  const timeoutMs = input.timeoutMs ?? CROSS_BROWSER_DEFAULT_TIMEOUT_MS;

  let topLevelNavigationAttempts = 0;
  let routedRequestAttempts = 0;
  let browserAllowedRequests = 0;
  let browserBlockedBeforeSend = 0;
  let observedHttpResponses = 0;
  let budgetUnitsConsumed = 0;
  let screenshotBytesStored = 0;

  const emptyDelta = () => ({
    topLevelNavigationAttempts,
    routedRequestAttempts,
    browserAllowedRequests,
    browserBlockedBeforeSend,
    observedHttpResponses,
    budgetUnitsConsumed: isStrictPublic ? budgetUnitsConsumed : null,
    bytesTransferred: null,
    screenshotBytesStored,
    durationMs: Date.now() - startMs,
  });

  if (input.abortSignal?.aborted) {
    return {
      cell: makeUnattemptedXbCell(
        input.targetUrl,
        input.engine,
        engineVersion,
        'Scan was cancelled before this browser check ran.',
        'cancelled',
      ),
      screenshot: null,
      bytesUsed: 0,
      metricsDelta: emptyDelta(),
    };
  }

  let browserContext: BrowserContext | null = null;
  let page: Page | null = null;
  let activeContext: ReturnType<typeof createRunContext> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortListener: (() => void) | null = null;

  const runWork = async (): Promise<RunCrossBrowserEnginePageOutput> => {
    const context = createRunContext(input.runId, input.targetUrl, {
      maxRequests: input.budget?.maxRequests ?? input.limits.maxRequests,
      maxTransferBytes: input.budget?.maxTransferBytes ?? input.limits.maxTransferBytes,
      proxyLimitToken: input.guardProxy?.limitToken ?? null,
      getBudgetUsage: () => ({
        requestsUsed: input.budget?.getStats().requestsUsed ?? budgetUnitsConsumed,
        bytesTransferred:
          input.budget?.getStats().bytesTransferred ??
          input.guardProxy?.getStats().bytesTransferred ??
          0,
      }),
    });
    activeContext = context;

    browserContext = await input.browser.newContext({
      viewport: {
        width: CROSS_BROWSER_VIEWPORT.width,
        height: CROSS_BROWSER_VIEWPORT.height,
      },
      deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
      locale: CROSS_BROWSER_LOCALE,
      timezoneId: CROSS_BROWSER_TIMEZONE,
      colorScheme: CROSS_BROWSER_COLOR_SCHEME,
      ignoreHTTPSErrors: false,
      serviceWorkers: isStrictPublic ? 'block' : 'allow',
      acceptDownloads: false,
    });

    page = await browserContext.newPage();
    page.on('response', (res) => {
      const u = res.url();
      if (u.startsWith('http://') || u.startsWith('https://')) {
        observedHttpResponses += 1;
        input.budget?.recordObservedHttpResponse();
      }
    });

    let guardState = null;
    if (isStrictPublic) {
      guardState = await attachBrowserSecurityGuards({
        context: browserContext,
        page,
        initialUrl: input.targetUrl,
        limits: input.limits,
        budget: input.budget ?? undefined,
        scopePredicate: input.scopePredicate,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
        onBlockedRequest: (info) =>
          context.recordBlockedRequest(info.request, {
            reasonCode: info.reasonCode,
            outcome: mapPolicyReasonToRequestOutcome(info.reasonCode),
            method: info.method,
            resourceType: info.resourceType,
            url: info.url,
            timestampMs: Date.now(),
          }),
        onPolicyBlock: (event) => context.addPolicyBlockEvent(event),
        onTransportFailure: (event) => context.addTransportFailureEvent(event),
        onRedirectHop: (hop) => context.addRedirectHop(hop),
        onRedirectHandoff: (abortedUrl) => context.markRedirectHandoffUrl(abortedUrl),
        onLimitation: (limitation) => context.addLimitation(limitation),
        accountingHooks: {
          onTopLevelNav: () => {
            topLevelNavigationAttempts += 1;
          },
          onRoutedRequest: () => {
            routedRequestAttempts += 1;
          },
          onAllowed: () => {
            browserAllowedRequests += 1;
          },
          onBlocked: () => {
            browserBlockedBeforeSend += 1;
          },
          onBudgetUnitConsumed: () => {
            budgetUnitsConsumed += 1;
          },
        },
      });
    } else {
      page.on('request', (req) => {
        const u = req.url();
        if (u.startsWith('http://') || u.startsWith('https://')) {
          routedRequestAttempts += 1;
          browserAllowedRequests += 1;
          if (req.isNavigationRequest() && req.frame() === page?.mainFrame()) {
            topLevelNavigationAttempts += 1;
          }
        }
      });
    }

    const modules = createDefaultCheckModules();
    for (const m of modules) {
      m.attach(page, context);
    }

    const loadOutcome = await runPageLoadCheck(
      page,
      context,
      input.targetUrl,
      input.limits.navigationTimeoutMs,
      guardState,
    );
    const loadSummary = loadOutcome.summary;

    const skipWaitAfterImmediateNavFailure =
      !loadSummary.navigationSucceeded &&
      loadSummary.httpStatus === null &&
      context.transportFailureUrls.size > 0;
    if (input.observationWindowMs > 0 && !skipWaitAfterImmediateNavFailure) {
      await page.waitForTimeout(input.observationWindowMs).catch(() => undefined);
    }

    for (const m of modules) {
      m.finalize(context);
    }

    let captured: CapturedScreenshot | null = null;
    const extraLimitations: string[] = [];
    if (input.captureScreenshots && !input.abortSignal?.aborted) {
      if (input.screenshotBudget.remainingBytes <= 0) {
        extraLimitations.push('Screenshot storage cap reached; browser screenshot skipped.');
      } else {
        try {
          const buf = await page.screenshot({
            type: 'png',
            fullPage: false,
            animations: 'disabled',
            timeout: input.screenshotTimeoutMs,
          });
          if (buf.byteLength > 0 && buf.byteLength <= input.screenshotBudget.remainingBytes) {
            input.screenshotBudget.remainingBytes -= buf.byteLength;
            screenshotBytesStored = buf.byteLength;
            captured = {
              id: randomUUID(),
              buffer: buf,
              width: CROSS_BROWSER_VIEWPORT.width,
              height: CROSS_BROWSER_VIEWPORT.height,
              capturedAt: new Date().toISOString(),
            };
          } else if (buf.byteLength > input.screenshotBudget.remainingBytes) {
            extraLimitations.push(
              'Browser screenshot exceeded remaining screenshot storage cap and was skipped.',
            );
          }
        } catch {
          extraLimitations.push(
            'Browser screenshot capture failed; diagnostic findings were retained.',
          );
        }
      }
    }

    const renderSignals = await collectRenderSignals(page, captured?.buffer ?? null);
    const dims = await readDocumentDimensions(page);

    let responsiveObs: RawResponsiveObservation[] = [];
    if (loadSummary.navigationSucceeded && loadSummary.httpStatus === 200) {
      try {
        const analysis = await collectResponsivePageAnalysis(page, RESPONSIVE_PRESETS.desktop);
        responsiveObs = analysis.observations;
      } catch {
        extraLimitations.push('Desktop layout measurement could not complete on this engine.');
      }
    }

    const proxyStats = input.guardProxy?.getStats();
    const budgetStats = input.budget?.getStats();
    const correlated = correlateAndClassifyRun({
      findings: context.findings,
      policyEvents: context.policyEvents,
      renderSignals,
      httpStatus: loadSummary.httpStatus,
      navigationSucceeded: loadSummary.navigationSucceeded,
      hasScreenshot: input.captureScreenshots ? captured !== null : true,
      topLevelPolicyBlocked: Boolean(guardState?.hasTopLevelPolicyBlock()),
      requestLimitReached:
        Boolean(proxyStats?.requestLimitReached) ||
        Boolean(budgetStats?.requestLimitReached) ||
        Boolean(guardState?.hasRequestLimitReached()),
      byteLimitReached:
        Boolean(proxyStats?.byteLimitReached) || Boolean(budgetStats?.byteLimitReached),
      restrictedOrRateLimited: context.hasRestrictedOrRateLimited(),
      isStrictPublic,
      initialUrl: loadSummary.finalUrl ?? input.targetUrl,
    });

    const obs = extractEngineObservations(correlated.findings, responsiveObs, {
      httpStatus: loadSummary.httpStatus,
      navigationSucceeded: loadSummary.navigationSucceeded,
      finalUrl: loadSummary.finalUrl,
      requestedUrl: input.targetUrl,
      textLength: renderSignals.textLength,
      visibleElementCount: renderSignals.visibleElementCount,
      documentWidth: dims.documentWidth,
      documentHeight: dims.documentHeight,
    });

    const confirmedDetected = obs.filter((o) => o.isConfirmedFailure).length;
    const needsVerification = obs.filter(
      (o) => !o.isConfirmedFailure && !o.isPolicyOrBudgetInduced,
    ).length;

    const executionStatus: CrossBrowserCellExecutionStatus =
      correlated.inspectionCoverage === 'blocked'
        ? 'blocked'
        : correlated.inspectionCoverage === 'partial'
          ? 'partial'
          : 'completed';
    const outcome: CrossBrowserCellOutcome =
      confirmedDetected > 0
        ? 'issues_found'
        : needsVerification > 0
          ? 'needs_verification'
          : 'passed';

    const shotId = captured?.id ?? null;
    const shotUrl = shotId ? `/api/runs/${input.runId}/artifacts/${shotId}` : null;

    return {
      cell: {
        pageUrl: redactedUrl,
        engine: input.engine,
        engineVersion,
        executionStatus,
        outcome,
        reusedPrimaryChromium: false,
        durationMs: Date.now() - startMs,
        viewportWidth: CROSS_BROWSER_VIEWPORT.width,
        viewportHeight: CROSS_BROWSER_VIEWPORT.height,
        deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
        requestedUrl: redactedUrl,
        finalUrl: loadSummary.finalUrl ? redactSensitiveUrl(loadSummary.finalUrl) : null,
        httpStatus: loadSummary.httpStatus,
        pageTitle: loadSummary.pageTitle,
        documentWidth: dims.documentWidth,
        documentHeight: dims.documentHeight,
        textLength: renderSignals.textLength,
        visibleElementCount: renderSignals.visibleElementCount,
        detectedIssueCount: confirmedDetected,
        needsVerificationCount: needsVerification,
        consoleErrorCount: correlated.findings.filter((f) => f.category === 'console_error').length,
        uncaughtExceptionCount: correlated.findings.filter(
          (f) => f.category === 'uncaught_exception',
        ).length,
        resourceFailureCount: correlated.findings.filter(
          (f) => f.category === 'http_error' || f.category === 'network_failure',
        ).length,
        layoutIssueCount: obs.filter((o) => o.checkId === 'layout_issue').length,
        screenshotArtifactId: shotId,
        screenshotUrl: shotUrl,
        screenshotWidth: captured?.width ?? null,
        screenshotHeight: captured?.height ?? null,
        screenshotSizeBytes: captured?.buffer.byteLength ?? null,
        capturedAt: captured?.capturedAt ?? null,
        observations: obs,
        requestRecords: [...context.requestRecords],
        limitations: [...context.limitations.map((l) => l.message), ...extraLimitations],
        errorMessage: null,
      },
      screenshot: captured,
      bytesUsed: screenshotBytesStored,
      metricsDelta: emptyDelta(),
    };
  };

  try {
    const races: Promise<RunCrossBrowserEnginePageOutput>[] = [
      runWork(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          activeContext?.setTeardownPhase('timeout');
          reject(
            new Error(`Cross-browser ${input.engine} inspection timed out after ${timeoutMs}ms.`),
          );
        }, timeoutMs);
      }),
    ];
    if (input.abortSignal) {
      const sig = input.abortSignal;
      races.push(
        new Promise<never>((_resolve, reject) => {
          abortListener = () => {
            activeContext?.setTeardownPhase('cancelled');
            reject(new Error('Cross-browser inspection cancelled.'));
          };
          if (sig.aborted) {
            activeContext?.setTeardownPhase('cancelled');
            reject(new Error('Cross-browser inspection cancelled.'));
          } else {
            sig.addEventListener('abort', abortListener, { once: true });
          }
        }),
      );
    }
    return await Promise.race(races);
  } catch (error: unknown) {
    const msg = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    const cancelled =
      Boolean(input.abortSignal?.aborted) || msg.toLowerCase().includes('cancelled');
    return {
      cell: {
        pageUrl: redactedUrl,
        engine: input.engine,
        engineVersion,
        executionStatus: cancelled ? 'cancelled' : 'failed',
        outcome: 'none',
        reusedPrimaryChromium: false,
        durationMs: Date.now() - startMs,
        viewportWidth: CROSS_BROWSER_VIEWPORT.width,
        viewportHeight: CROSS_BROWSER_VIEWPORT.height,
        deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
        requestedUrl: redactedUrl,
        finalUrl: null,
        httpStatus: null,
        pageTitle: null,
        documentWidth: null,
        documentHeight: null,
        textLength: null,
        visibleElementCount: null,
        detectedIssueCount: 0,
        needsVerificationCount: 0,
        consoleErrorCount: 0,
        uncaughtExceptionCount: 0,
        resourceFailureCount: 0,
        layoutIssueCount: 0,
        screenshotArtifactId: null,
        screenshotUrl: null,
        screenshotWidth: null,
        screenshotHeight: null,
        screenshotSizeBytes: null,
        capturedAt: null,
        observations: [],
        requestRecords: [],
        limitations: [msg.slice(0, 400)],
        errorMessage: msg.slice(0, 400),
      },
      screenshot: null,
      bytesUsed: 0,
      metricsDelta: emptyDelta(),
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (input.abortSignal && abortListener) {
      input.abortSignal.removeEventListener('abort', abortListener);
    }
    const pageToClose = page as Page | null;
    const contextToClose = browserContext as BrowserContext | null;
    if (pageToClose) await pageToClose.close().catch(() => undefined);
    if (contextToClose) await contextToClose.close().catch(() => undefined);
  }
}

export function makeUnavailableXbCell(
  pageUrl: string,
  engine: BrowserEngineId,
  availability: BrowserEngineAvailability,
  reason?: string,
): CrossBrowserPageEngineCell {
  const redactedUrl = redactSensitiveUrl(pageUrl);
  const msg = reason ?? availability.message;
  return {
    pageUrl: redactedUrl,
    engine,
    engineVersion: availability.version,
    executionStatus: 'unavailable',
    outcome: 'none',
    reusedPrimaryChromium: false,
    durationMs: 0,
    viewportWidth: CROSS_BROWSER_VIEWPORT.width,
    viewportHeight: CROSS_BROWSER_VIEWPORT.height,
    deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
    requestedUrl: redactedUrl,
    finalUrl: null,
    httpStatus: null,
    pageTitle: null,
    documentWidth: null,
    documentHeight: null,
    textLength: null,
    visibleElementCount: null,
    detectedIssueCount: 0,
    needsVerificationCount: 0,
    consoleErrorCount: 0,
    uncaughtExceptionCount: 0,
    resourceFailureCount: 0,
    layoutIssueCount: 0,
    screenshotArtifactId: null,
    screenshotUrl: null,
    screenshotWidth: null,
    screenshotHeight: null,
    screenshotSizeBytes: null,
    capturedAt: null,
    observations: [],
    requestRecords: [],
    limitations: [msg],
    errorMessage: msg,
  };
}

export function makeUnattemptedXbCell(
  pageUrl: string,
  engine: BrowserEngineId,
  version: string | null,
  reason: string,
  status: 'unattempted' | 'skipped' | 'excluded' | 'cancelled' = 'unattempted',
): CrossBrowserPageEngineCell {
  const redactedUrl = redactSensitiveUrl(pageUrl);
  return {
    pageUrl: redactedUrl,
    engine,
    engineVersion: version,
    executionStatus: status,
    outcome: 'none',
    reusedPrimaryChromium: false,
    durationMs: 0,
    viewportWidth: CROSS_BROWSER_VIEWPORT.width,
    viewportHeight: CROSS_BROWSER_VIEWPORT.height,
    deviceScaleFactor: CROSS_BROWSER_VIEWPORT.deviceScaleFactor,
    requestedUrl: redactedUrl,
    finalUrl: null,
    httpStatus: null,
    pageTitle: null,
    documentWidth: null,
    documentHeight: null,
    textLength: null,
    visibleElementCount: null,
    detectedIssueCount: 0,
    needsVerificationCount: 0,
    consoleErrorCount: 0,
    uncaughtExceptionCount: 0,
    resourceFailureCount: 0,
    layoutIssueCount: 0,
    screenshotArtifactId: null,
    screenshotUrl: null,
    screenshotWidth: null,
    screenshotHeight: null,
    screenshotSizeBytes: null,
    capturedAt: null,
    observations: [],
    requestRecords: [],
    limitations: [reason],
    errorMessage: null,
  };
}
