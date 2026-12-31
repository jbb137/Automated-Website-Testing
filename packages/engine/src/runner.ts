import { randomUUID } from 'node:crypto';
import type { AxeResults } from 'axe-core';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import {
  ACCESSIBILITY_DEFAULT_TIMEOUT_MS,
  ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
  DEFAULT_EXTERNAL_SCAN_LIMITS,
  MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT,
  computeUnifiedModuleOutcomes,
  countClassifications,
  emptyAccessibilitySummary,
  emptyResponsiveSummary,
  redactSensitiveUrl,
  resolveResponsiveProfiles,
  sanitizeEvidenceText,
  type AccessibilityConfig,
  type AccessibilityRunPayload,
  type AccessibilitySummary,
  type ClassificationCounts,
  type EngineError,
  type ExecutionStatus,
  type Finding,
  type InspectionCoverage,
  type PageLoadSummary,
  type RedirectHop,
  type RenderSignals,
  type ResponsiveConfig,
  type ResponsiveRunPayload,
  type ResponsiveSummary,
  type ResourceAccounting,
  type ScanLimitation,
  type ScanLimitsSnapshot,
  type SiteOutcome,
  type TestModuleResult,
  type UnifiedModuleOutcomes,
} from '@sitelens/shared';
import {
  accessibilitySummaryToModuleResult,
  buildAccessibilityRunPayload,
  type AccessibilityPageBundle,
} from './accessibility/aggregate.js';
import type { ElementCropBudget } from './accessibility/evidence.js';
import { getBundledAxeInfo, runAccessibilityCheckOnPage } from './accessibility/runner.js';
import {
  buildResponsiveRunPayload,
  responsiveSummaryToModuleResult,
  type ResponsiveCellBundle,
} from './responsive/aggregate.js';
import {
  inspectLivePageResponsive,
  isExactPrimaryDesktopMatch,
  makeUnattemptedCell,
  runSecondaryViewportInspection,
  type ResponsiveScreenshotBudget,
} from './responsive/runner.js';
import { createRunContext } from './context.js';
import { correlateAndClassifyRun } from './correlation.js';
import type { BudgetExhaustionTracker } from './diagnostics/budget-summary.js';
import { collectSoft404Signals, evaluateSoft404Candidate } from './diagnostics/soft-404.js';
import { createDefaultCheckModules, type CheckModule } from './modules/index.js';
import { runPageLoadCheck } from './modules/page-load.js';
import { collectRenderSignals } from './modules/render-assessment.js';
import {
  captureScreenshotEvidence,
  type CapturedScreenshot,
  type ScreenshotCaptureFn,
} from './modules/screenshot.js';
import {
  attachBrowserSecurityGuards,
  buildHardenedChromiumArgs,
  type BrowserGuardState,
} from './security/browser-guard.js';
import { CrawlBudget } from './security/crawl-budget.js';
import { startGuardProxy, type GuardProxyHandle } from './security/guard-proxy.js';
import { validateExternalUrlWithDns, type DnsLookupFn } from './security/ip-check.js';

export const DEFAULT_VIEWPORT = { width: 1280, height: 720 } as const;
export const DEFAULT_NAVIGATION_TIMEOUT_MS = 15_000;
export const DEFAULT_SCREENSHOT_TIMEOUT_MS = 10_000;
export const DEFAULT_RUN_TIMEOUT_MS = 45_000;
export const DEFAULT_DEMO_OBSERVATION_MS = 100;
export const DEFAULT_EXTERNAL_OBSERVATION_MS = DEFAULT_EXTERNAL_SCAN_LIMITS.observationWindowMs;

export type UrlPolicyMode = 'allow_demo_origin' | 'strict_public';

export interface EngineRunInput {
  runId?: string;
  targetUrl: string;
  urlPolicy?: UrlPolicyMode;
  viewport?: { width: number; height: number };
  navigationTimeoutMs?: number;
  screenshotTimeoutMs?: number;
  observationWindowMs?: number;
  runTimeoutMs?: number;
  limits?: Partial<ScanLimitsSnapshot>;
  accessibility?: AccessibilityConfig;
  accessibilityTimeoutMs?: number;
  responsive?: ResponsiveConfig;
  responsiveTimeoutMs?: number;
  responsiveSettleDelayMs?: number;
  abortSignal?: AbortSignal;
  onStep?: (step: string) => void;
  /** Internal testing hooks for verifying engine-error, DNS, and cleanup paths. */
  launchBrowser?: () => Promise<Browser>;
  captureScreenshot?: ScreenshotCaptureFn;
  executeAxeOverride?: () => Promise<AxeResults>;
  modules?: CheckModule[];
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
}

export interface EngineRunResult {
  runId: string;
  executionStatus: ExecutionStatus;
  siteOutcome: SiteOutcome | null;
  inspectionCoverage: InspectionCoverage;
  coverageSummary: string;
  renderSignals: RenderSignals | null;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  page: PageLoadSummary;
  redirectChain: RedirectHop[];
  scanLimits: ScanLimitsSnapshot;
  limitations: ScanLimitation[];
  findings: Finding[];
  classificationCounts: ClassificationCounts;
  /** Count of observed HTTP/HTTPS requests initiated by the page (document + subresources). */
  observedRequestCount: number;
  screenshot: CapturedScreenshot | null;
  accessibilityPayload: AccessibilityRunPayload | null;
  accessibilitySummary: AccessibilitySummary | null;
  accessibilityPageBundle: AccessibilityPageBundle | null;
  elementScreenshots: CapturedScreenshot[];
  responsivePayload: ResponsiveRunPayload | null;
  responsiveSummary: ResponsiveSummary | null;
  responsivePrimaryBundle: ResponsiveCellBundle | null;
  responsiveScreenshots: CapturedScreenshot[];
  overallOutcome: SiteOutcome | null;
  moduleOutcomes: UnifiedModuleOutcomes | null;
  moduleResults: TestModuleResult[];
  resourceAccounting: ResourceAccounting | null;
  engineError: EngineError | null;
}

class RunTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Scan exceeded the maximum allowed duration of ${timeoutMs}ms.`);
    this.name = 'RunTimeoutError';
  }
}

class RunCancelledError extends Error {
  constructor() {
    super('Scan was cancelled before completion.');
    this.name = 'RunCancelledError';
  }
}

async function safeClose(label: string, closeFn: () => Promise<void>): Promise<void> {
  try {
    await closeFn();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[engine] Warning while closing ${label}: ${sanitizeEvidenceText(message)}`);
  }
}

function emptyPageSummary(targetUrl: string): PageLoadSummary {
  return {
    requestedUrl: redactSensitiveUrl(targetUrl),
    finalUrl: null,
    navigationSucceeded: false,
    httpStatus: null,
    pageTitle: null,
    loadDurationMs: null,
    observationDurationMs: 0,
    redirectCount: 0,
  };
}

function resolveScanLimits(input: EngineRunInput, isStrictPublic: boolean): ScanLimitsSnapshot {
  const defaultObservation = isStrictPublic
    ? DEFAULT_EXTERNAL_OBSERVATION_MS
    : DEFAULT_DEMO_OBSERVATION_MS;
  return {
    navigationTimeoutMs:
      input.navigationTimeoutMs ??
      input.limits?.navigationTimeoutMs ??
      DEFAULT_NAVIGATION_TIMEOUT_MS,
    observationWindowMs:
      input.observationWindowMs ?? input.limits?.observationWindowMs ?? defaultObservation,
    runTimeoutMs: input.runTimeoutMs ?? input.limits?.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS,
    maxRedirects: input.limits?.maxRedirects ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxRedirects,
    maxRequests: input.limits?.maxRequests ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxRequests,
    maxTransferBytes:
      input.limits?.maxTransferBytes ?? DEFAULT_EXTERNAL_SCAN_LIMITS.maxTransferBytes,
    allowedMethods: input.limits?.allowedMethods ?? [
      ...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods,
    ],
    allowedPorts: input.limits?.allowedPorts ?? [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
  };
}

export interface SharedBrowserInspectionInput {
  runId: string;
  targetUrl: string;
  urlPolicy: UrlPolicyMode;
  browser: Browser;
  guardProxy: GuardProxyHandle | null;
  budget?: CrawlBudget;
  budgetTracker?: BudgetExhaustionTracker;
  scopePredicate?: (candidateUrl: URL) => boolean;
  pageDepth?: number;
  isStartingPage?: boolean;
  viewport?: { width: number; height: number };
  limits: ScanLimitsSnapshot;
  screenshotTimeoutMs: number;
  captureScreenshotEnabled?: boolean;
  captureScreenshot?: ScreenshotCaptureFn;
  accessibility?: AccessibilityConfig;
  accessibilityTimeoutMs?: number;
  elementCropBudget?: ElementCropBudget;
  skipAccessibility?: boolean;
  skipAccessibilityReason?: string;
  responsive?: ResponsiveConfig;
  responsiveTimeoutMs?: number;
  responsiveSettleDelayMs?: number;
  responsiveScreenshotBudget?: ResponsiveScreenshotBudget;
  executeAxeOverride?: () => Promise<AxeResults>;
  modules?: CheckModule[];
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  abortSignal?: AbortSignal;
  onStep?: (step: string) => void;
  /** Optional hook executed on the live rendered page right before context teardown (used by crawler to extract links). */
  afterRender?: (page: Page) => Promise<void>;
}

export async function inspectPageInBrowser(
  input: SharedBrowserInspectionInput,
): Promise<EngineRunResult> {
  const isStrictPublic = input.urlPolicy === 'strict_public';
  const viewport = input.viewport ?? DEFAULT_VIEWPORT;
  const limits = input.limits;
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const context = createRunContext(input.runId, input.targetUrl, {
    budgetTracker: input.budgetTracker,
    maxRequests: input.budget?.maxRequests ?? limits.maxRequests,
    maxTransferBytes: input.budget?.maxTransferBytes ?? limits.maxTransferBytes,
    proxyLimitToken: input.guardProxy?.limitToken ?? null,
    getBudgetUsage: () => {
      const b = input.budget?.getStats();
      const p = input.guardProxy?.getStats();
      return {
        requestsUsed: b?.requestsUsed ?? resources.browserGuardState?.getRequestCount() ?? 0,
        bytesTransferred: b?.bytesTransferred ?? p?.bytesTransferred ?? 0,
      };
    },
  });
  let observedRequestCount = 0;
  const modules = input.modules ?? createDefaultCheckModules();

  const resources: {
    browserContext: BrowserContext | null;
    page: Page | null;
    browserGuardState: BrowserGuardState | null;
    screenshot: CapturedScreenshot | null;
    accessibilityPageBundle: AccessibilityPageBundle | null;
    elementScreenshots: CapturedScreenshot[];
    responsivePrimaryBundle: ResponsiveCellBundle | null;
  } = {
    browserContext: null,
    page: null,
    browserGuardState: null,
    screenshot: null,
    accessibilityPageBundle: null,
    elementScreenshots: [],
    responsivePrimaryBundle: null,
  };
  let pageSummary = emptyPageSummary(input.targetUrl);
  let renderSignals: RenderSignals | null = null;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let abortListener: (() => void) | null = null;

  const execute = async (): Promise<void> => {
    resources.browserContext = await input.browser.newContext({
      viewport,
      ignoreHTTPSErrors: false,
      serviceWorkers: isStrictPublic ? 'block' : 'allow',
      acceptDownloads: false,
    });

    resources.page = await resources.browserContext.newPage();
    resources.page.on('request', (req) => {
      const u = req.url();
      if (u.startsWith('http://') || u.startsWith('https://')) {
        observedRequestCount += 1;
      }
    });
    resources.page.on('response', (res) => {
      const u = res.url();
      if (u.startsWith('http://') || u.startsWith('https://')) {
        input.budget?.recordObservedHttpResponse();
      }
    });

    if (isStrictPublic) {
      resources.browserGuardState = await attachBrowserSecurityGuards({
        context: resources.browserContext,
        page: resources.page,
        initialUrl: input.targetUrl,
        limits,
        budget: input.budget,
        scopePredicate: input.scopePredicate,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
        onPolicyBlock: (event) => context.addPolicyBlockEvent(event),
        onTransportFailure: (event) => context.addTransportFailureEvent(event),
        onRedirectHop: (hop) => context.addRedirectHop(hop),
        onRedirectHandoff: (abortedUrl) => context.markRedirectHandoffUrl(abortedUrl),
        onLimitation: (limitation) => context.addLimitation(limitation),
      });
      context.addLimitation({
        code: 'OBSERVATIONAL_ONLY',
        message:
          'Observational inspection only: no login, form submission, or state-changing requests. Service workers, downloads, popups, and WebSockets are blocked.',
      });
    }

    // Register listeners BEFORE navigation so early console, exception, and network events are never missed.
    for (const checkModule of modules) {
      checkModule.attach(resources.page, context);
    }

    input.onStep?.(
      isStrictPublic
        ? `Navigating to ${redactSensitiveUrl(input.targetUrl)}`
        : 'Navigating to target demonstration page',
    );
    const loadOutcome = await runPageLoadCheck(
      resources.page,
      context,
      input.targetUrl,
      limits.navigationTimeoutMs,
      resources.browserGuardState,
    );
    pageSummary = loadOutcome.summary;

    const observationStart = Date.now();
    const skipWaitAfterImmediateNavFailure =
      !pageSummary.navigationSucceeded &&
      pageSummary.httpStatus === null &&
      context.transportFailureUrls.size > 0;
    if (limits.observationWindowMs > 0 && !skipWaitAfterImmediateNavFailure) {
      input.onStep?.('Observing delayed JavaScript and network events');
      await resources.page.waitForTimeout(limits.observationWindowMs);
    }
    pageSummary = {
      ...pageSummary,
      observationDurationMs: Date.now() - observationStart,
      redirectCount: context.redirectChain.length,
    };

    input.onStep?.('Collecting and correlating findings');
    for (const checkModule of modules) {
      checkModule.finalize(context);
    }

    if (input.captureScreenshotEnabled !== false) {
      input.onStep?.('Capturing viewport screenshot evidence');
      resources.screenshot = await captureScreenshotEvidence(resources.page, context, {
        width: viewport.width,
        height: viewport.height,
        timeoutMs: input.screenshotTimeoutMs,
        captureFn: input.captureScreenshot,
      });

      if (resources.screenshot) {
        context.attachScreenshotToFindings(resources.screenshot.id);
      }
    }

    renderSignals = await collectRenderSignals(
      resources.page,
      resources.screenshot?.buffer ?? null,
    );

    if (
      pageSummary.navigationSucceeded &&
      pageSummary.httpStatus === 200 &&
      !input.budget?.hasAnyLimitReached()
    ) {
      const soft404Signals = await collectSoft404Signals(resources.page);
      const soft404Finding = evaluateSoft404Candidate(
        soft404Signals,
        pageSummary.httpStatus,
        pageSummary.finalUrl ?? input.targetUrl,
        input.runId,
      );
      if (soft404Finding) {
        context.findings.push(soft404Finding);
      }
    }

    if (
      input.afterRender &&
      pageSummary.navigationSucceeded &&
      !input.budget?.hasAnyLimitReached()
    ) {
      await input.afterRender(resources.page);
    }

    if (input.accessibility?.enabled) {
      input.onStep?.('Running local axe-core accessibility analysis');
      const eligible =
        !input.skipAccessibility &&
        pageSummary.navigationSucceeded &&
        pageSummary.httpStatus === 200 &&
        !context.hasRestrictedOrRateLimited() &&
        !resources.browserGuardState?.hasTopLevelPolicyBlock();
      const skipReason = input.skipAccessibility
        ? (input.skipAccessibilityReason ?? 'Skipped duplicate or ineligible page.')
        : !pageSummary.navigationSucceeded
          ? 'Page navigation did not succeed.'
          : pageSummary.httpStatus !== 200
            ? `Main document returned HTTP ${pageSummary.httpStatus ?? 'unknown'} instead of HTTP 200.`
            : context.hasRestrictedOrRateLimited()
              ? 'Page was access-restricted or rate-limited.'
              : resources.browserGuardState?.hasTopLevelPolicyBlock()
                ? 'Top-level navigation was blocked by safety policy.'
                : null;
      const cropBudget: ElementCropBudget = input.elementCropBudget ?? {
        remainingForCrawl: ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
        remainingBytes: Math.max(
          0,
          MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT - (resources.screenshot?.buffer.byteLength ?? 0),
        ),
      };
      const a11yRes = await runAccessibilityCheckOnPage({
        runId: input.runId,
        page: resources.page,
        pageUrl: pageSummary.finalUrl ?? input.targetUrl,
        config: input.accessibility,
        pageEligible: eligible,
        skipReason,
        partialRenderWarning:
          Boolean(input.budget?.hasAnyLimitReached()) ||
          renderSignals?.screenshotAssessment === 'minimal_or_blank',
        timeoutMs: input.accessibilityTimeoutMs ?? ACCESSIBILITY_DEFAULT_TIMEOUT_MS,
        abortSignal: input.abortSignal,
        elementCropBudget: cropBudget,
        executeAxeOverride: input.executeAxeOverride,
      });
      resources.accessibilityPageBundle = a11yRes.bundle;
      resources.elementScreenshots = a11yRes.elementScreenshots;
    }

    if (
      input.responsive?.enabled &&
      resources.page &&
      pageSummary.navigationSucceeded &&
      pageSummary.httpStatus === 200 &&
      !context.hasRestrictedOrRateLimited() &&
      !resources.browserGuardState?.hasTopLevelPolicyBlock() &&
      !input.abortSignal?.aborted
    ) {
      const profiles = resolveResponsiveProfiles(input.responsive);
      const exactDesktop = profiles.find((p) => isExactPrimaryDesktopMatch(p, viewport));
      if (exactDesktop) {
        const respBudget: ResponsiveScreenshotBudget = input.responsiveScreenshotBudget ?? {
          remainingBytes: Math.max(
            0,
            MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT - (resources.screenshot?.buffer.byteLength ?? 0),
          ),
        };
        const respRes = await inspectLivePageResponsive({
          runId: input.runId,
          page: resources.page,
          pageUrl: pageSummary.finalUrl ?? input.targetUrl,
          profile: exactDesktop,
          browserVersion: input.browser.version(),
          reusedPrimaryContext: true,
          reusedScreenshot: resources.screenshot,
          captureScreenshots: input.responsive.captureScreenshots,
          screenshotTimeoutMs: input.screenshotTimeoutMs,
          screenshotBudget: respBudget,
          timeoutMs: input.responsiveTimeoutMs,
          abortSignal: input.abortSignal,
          settleDelayMs: 0,
        });
        resources.responsivePrimaryBundle = respRes.bundle;
      }
    }
  };

  try {
    const racePromises: Promise<unknown>[] = [execute()];

    const effectiveTimeoutMs = input.budget
      ? Math.max(500, Math.min(limits.runTimeoutMs, input.budget.remainingMs()))
      : limits.runTimeoutMs;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new RunTimeoutError(effectiveTimeoutMs));
      }, effectiveTimeoutMs);
    });
    racePromises.push(timeoutPromise);

    if (input.abortSignal) {
      const signal = input.abortSignal;
      const abortPromise = new Promise<never>((_resolve, reject) => {
        if (signal.aborted) {
          reject(new RunCancelledError());
          return;
        }
        abortListener = () => reject(new RunCancelledError());
        signal.addEventListener('abort', abortListener, { once: true });
      });
      racePromises.push(abortPromise);
    }

    await Promise.race(racePromises);

    const completedAtMs = Date.now();
    const proxyStats = input.guardProxy?.getStats();
    const budgetStats = input.budget?.getStats();
    const correlated = correlateAndClassifyRun({
      findings: context.findings,
      policyEvents: context.policyEvents,
      renderSignals,
      httpStatus: pageSummary.httpStatus,
      navigationSucceeded: pageSummary.navigationSucceeded,
      hasScreenshot:
        input.captureScreenshotEnabled === false ? true : resources.screenshot !== null,
      topLevelPolicyBlocked: Boolean(resources.browserGuardState?.hasTopLevelPolicyBlock()),
      requestLimitReached:
        Boolean(proxyStats?.requestLimitReached) ||
        Boolean(budgetStats?.requestLimitReached) ||
        Boolean(resources.browserGuardState?.hasRequestLimitReached()),
      byteLimitReached:
        Boolean(proxyStats?.byteLimitReached) || Boolean(budgetStats?.byteLimitReached),
      restrictedOrRateLimited: context.hasRestrictedOrRateLimited(),
      isStrictPublic,
      initialUrl: pageSummary.finalUrl ?? input.targetUrl,
      pageDepth: input.pageDepth,
      isStartingPage: input.isStartingPage ?? input.pageDepth === 0,
    });

    if (resources.screenshot) {
      const screenshotId = resources.screenshot.id;
      for (const finding of correlated.findings) {
        if (finding.module !== 'screenshot') {
          finding.screenshotArtifactId = screenshotId;
        }
      }
    }

    for (const extra of correlated.additionalLimitations) {
      context.addLimitation(extra);
    }

    let accessibilityPayload: AccessibilityRunPayload | null = null;
    let accessibilitySummary: AccessibilitySummary | null = null;
    const moduleResults: TestModuleResult[] = [];
    if (input.accessibility?.enabled && resources.accessibilityPageBundle) {
      const { version: axeVersion } = getBundledAxeInfo();
      accessibilityPayload = buildAccessibilityRunPayload(
        input.runId,
        input.accessibility.profile,
        axeVersion,
        [resources.accessibilityPageBundle],
        {
          pagesEligible: resources.accessibilityPageBundle.report.status === 'skipped' ? 0 : 1,
          overallDurationMs: resources.accessibilityPageBundle.report.durationMs,
        },
      );
      accessibilitySummary = accessibilityPayload.summary;
      moduleResults.push(
        accessibilitySummaryToModuleResult(
          accessibilitySummary,
          input.accessibility.profile,
          input.accessibility.captureElementScreenshots,
        ),
      );
    }

    const moduleOutcomes = computeUnifiedModuleOutcomes({
      executionStatus: 'completed',
      coreSiteOutcome: correlated.siteOutcome,
      coreInspectionCoverage: correlated.inspectionCoverage,
      coreDetectedIssues: correlated.classificationCounts.detectedIssues,
      corePotentialIssues: correlated.classificationCounts.potentialIssues,
      accessibility: accessibilitySummary,
      responsive: null,
    });

    return {
      runId: input.runId,
      executionStatus: 'completed',
      siteOutcome: correlated.siteOutcome,
      inspectionCoverage: correlated.inspectionCoverage,
      coverageSummary: correlated.coverageSummary,
      renderSignals,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      page: pageSummary,
      redirectChain: context.redirectChain,
      scanLimits: limits,
      limitations: context.limitations,
      findings: correlated.findings,
      classificationCounts: correlated.classificationCounts,
      observedRequestCount,
      screenshot: resources.screenshot,
      accessibilityPayload,
      accessibilitySummary,
      accessibilityPageBundle: resources.accessibilityPageBundle,
      elementScreenshots: resources.elementScreenshots,
      responsivePayload: null,
      responsiveSummary: null,
      responsivePrimaryBundle: resources.responsivePrimaryBundle,
      responsiveScreenshots: [],
      overallOutcome: moduleOutcomes.overallOutcome,
      moduleOutcomes,
      moduleResults,
      resourceAccounting: null,
      engineError: null,
    };
  } catch (error: unknown) {
    const completedAtMs = Date.now();
    const message = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    const code =
      error instanceof RunTimeoutError
        ? 'RUN_TIMEOUT'
        : error instanceof RunCancelledError
          ? 'RUN_CANCELLED'
          : 'ENGINE_EXECUTION_ERROR';

    // Any findings collected prior to cancellation/timeout remain preserved with conservative classification.
    const partialFindings: Finding[] = context.findings.map((f) => ({
      ...f,
      classification:
        f.category === 'policy_blocked'
          ? 'scan_limitation'
          : f.classification === 'legacy_unclassified'
            ? 'potential_issue'
            : f.classification,
      isConfirmedSiteDefect: false,
    }));

    const cancelledA11ySummary = input.accessibility?.enabled
      ? emptyAccessibilitySummary(
          code === 'RUN_CANCELLED' ? 'cancelled' : 'failed',
          input.accessibility.profile,
        )
      : null;
    if (cancelledA11ySummary) {
      cancelledA11ySummary.limitations = [message.slice(0, 400)];
    }

    return {
      runId: input.runId,
      executionStatus: code === 'RUN_CANCELLED' ? 'cancelled' : 'engine_error',
      siteOutcome: null,
      inspectionCoverage: 'unusable',
      coverageSummary:
        code === 'RUN_CANCELLED'
          ? 'Scan was cancelled before completing inspection.'
          : code === 'RUN_TIMEOUT'
            ? 'Scan timed out before completing inspection.'
            : 'Testing engine stopped due to an internal error.',
      renderSignals,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      page: pageSummary,
      redirectChain: context.redirectChain,
      scanLimits: limits,
      limitations: context.limitations,
      findings: partialFindings,
      classificationCounts: countClassifications(partialFindings),
      observedRequestCount,
      screenshot: null,
      accessibilityPayload: null,
      accessibilitySummary: cancelledA11ySummary,
      accessibilityPageBundle: null,
      elementScreenshots: [],
      responsivePayload: null,
      responsiveSummary: input.responsive?.enabled
        ? emptyResponsiveSummary(
            code === 'RUN_CANCELLED' ? 'cancelled' : 'failed',
            resolveResponsiveProfiles(input.responsive),
          )
        : null,
      responsivePrimaryBundle: null,
      responsiveScreenshots: [],
      overallOutcome: code === 'RUN_CANCELLED' ? 'inconclusive' : null,
      moduleOutcomes: computeUnifiedModuleOutcomes({
        executionStatus: code === 'RUN_CANCELLED' ? 'cancelled' : 'engine_error',
        coreSiteOutcome: null,
        coreInspectionCoverage: 'unusable',
        coreDetectedIssues: 0,
        corePotentialIssues: 0,
        accessibility: cancelledA11ySummary,
        responsive: null,
      }),
      moduleResults:
        cancelledA11ySummary && input.accessibility
          ? [
              accessibilitySummaryToModuleResult(
                cancelledA11ySummary,
                input.accessibility.profile,
                input.accessibility.captureElementScreenshots,
              ),
            ]
          : [],
      resourceAccounting: null,
      engineError: {
        code,
        message: message.slice(0, 1000),
        timestamp: new Date(completedAtMs).toISOString(),
      },
    };
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    if (input.abortSignal && abortListener) {
      input.abortSignal.removeEventListener('abort', abortListener);
    }
    if (resources.page) {
      const p = resources.page;
      await safeClose('page', () => p.close());
    }
    if (resources.browserContext) {
      const ctx = resources.browserContext;
      await safeClose('context', () => ctx.close());
    }
  }
}

export async function runWebsiteScan(input: EngineRunInput): Promise<EngineRunResult> {
  const runId = input.runId ?? randomUUID();
  const urlPolicy: UrlPolicyMode = input.urlPolicy ?? 'allow_demo_origin';
  const isStrictPublic = urlPolicy === 'strict_public';
  const viewport = input.viewport ?? DEFAULT_VIEWPORT;
  const screenshotTimeoutMs = input.screenshotTimeoutMs ?? DEFAULT_SCREENSHOT_TIMEOUT_MS;
  const limits = resolveScanLimits(input, isStrictPublic);
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  // Pre-flight check before launching Chromium when scanning external public URLs.
  if (isStrictPublic) {
    const preflight = await validateExternalUrlWithDns(input.targetUrl, {
      allowedPorts: limits.allowedPorts,
      lookupFn: input.lookupFn,
      allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
    });
    if (!preflight.ok) {
      const context = createRunContext(runId, input.targetUrl);
      context.addPolicyBlockEvent({
        reasonCode: preflight.code,
        message: preflight.reason,
        sourceUrl: input.targetUrl,
        affectedUrl: input.targetUrl,
        layer: 'browser_guard',
        severity: preflight.code.startsWith('DNS_') ? 'medium' : 'high',
        timestamp: new Date().toISOString(),
        isTopLevel: true,
      });
      const correlated = correlateAndClassifyRun({
        findings: context.findings,
        policyEvents: context.policyEvents,
        renderSignals: null,
        httpStatus: null,
        navigationSucceeded: false,
        hasScreenshot: false,
        topLevelPolicyBlocked: true,
        requestLimitReached: false,
        byteLimitReached: false,
        restrictedOrRateLimited: false,
        isStrictPublic: true,
        initialUrl: input.targetUrl,
      });
      const completedAtMs = Date.now();
      return {
        runId,
        executionStatus: 'completed',
        siteOutcome: correlated.siteOutcome,
        inspectionCoverage: correlated.inspectionCoverage,
        coverageSummary: correlated.coverageSummary,
        renderSignals: null,
        startedAt,
        completedAt: new Date(completedAtMs).toISOString(),
        totalDurationMs: completedAtMs - startedAtMs,
        page: emptyPageSummary(input.targetUrl),
        redirectChain: [],
        scanLimits: limits,
        limitations: [...context.limitations, ...correlated.additionalLimitations],
        findings: correlated.findings,
        classificationCounts: correlated.classificationCounts,
        observedRequestCount: 0,
        screenshot: null,
        accessibilityPayload: null,
        accessibilitySummary: null,
        accessibilityPageBundle: null,
        elementScreenshots: [],
        responsivePayload: null,
        responsiveSummary: null,
        responsivePrimaryBundle: null,
        responsiveScreenshots: [],
        overallOutcome: correlated.siteOutcome,
        moduleOutcomes: computeUnifiedModuleOutcomes({
          executionStatus: 'completed',
          coreSiteOutcome: correlated.siteOutcome,
          coreInspectionCoverage: correlated.inspectionCoverage,
          coreDetectedIssues: correlated.classificationCounts.detectedIssues,
          corePotentialIssues: correlated.classificationCounts.potentialIssues,
          accessibility: null,
          responsive: null,
        }),
        moduleResults: [],
        resourceAccounting: null,
        engineError: null,
      };
    }
  }

  const sharedBudget = isStrictPublic
    ? new CrawlBudget({
        maxRequests: limits.maxRequests,
        maxTransferBytes: limits.maxTransferBytes,
        maxDurationMs: limits.runTimeoutMs,
        maxConnections: Math.max(limits.maxRequests * 2, 120),
      })
    : undefined;

  const resources: {
    guardProxy: GuardProxyHandle | null;
    browser: Browser | null;
  } = {
    guardProxy: null,
    browser: null,
  };

  try {
    if (isStrictPublic) {
      input.onStep?.('Starting isolated outbound guard proxy');
      resources.guardProxy = await startGuardProxy({
        allowedPorts: limits.allowedPorts,
        allowedMethods: limits.allowedMethods,
        maxRequests: limits.maxRequests,
        maxTransferBytes: limits.maxTransferBytes,
        budget: sharedBudget,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
      });
    }

    input.onStep?.('Launching isolated Chromium browser');
    resources.browser = await (input.launchBrowser
      ? input.launchBrowser()
      : resources.guardProxy
        ? chromium.launch({
            headless: true,
            args: buildHardenedChromiumArgs(),
            proxy: {
              server: resources.guardProxy.serverUrl,
              username: resources.guardProxy.username,
              password: resources.guardProxy.password,
            },
          })
        : chromium.launch({ headless: true }));

    const primaryResult = await inspectPageInBrowser({
      runId,
      targetUrl: input.targetUrl,
      urlPolicy,
      browser: resources.browser,
      guardProxy: resources.guardProxy,
      budget: sharedBudget,
      pageDepth: 0,
      isStartingPage: true,
      viewport,
      limits,
      screenshotTimeoutMs,
      captureScreenshot: input.captureScreenshot,
      accessibility: input.accessibility,
      accessibilityTimeoutMs: input.accessibilityTimeoutMs,
      responsive: input.responsive,
      responsiveTimeoutMs: input.responsiveTimeoutMs,
      responsiveSettleDelayMs: input.responsiveSettleDelayMs,
      executeAxeOverride: input.executeAxeOverride,
      modules: input.modules,
      lookupFn: input.lookupFn,
      allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
      abortSignal: input.abortSignal,
      onStep: input.onStep,
    });

    const buildSingleAccounting = (extraShotBytes: number): ResourceAccounting | null => {
      if (!sharedBudget) return null;
      const pStats = resources.guardProxy?.getStats();
      return sharedBudget.toResourceAccounting({
        proxyConnectionsAccepted: pStats?.connectionsAccepted ?? 0,
        proxyConnectionsBlocked: pStats?.connectionsBlocked ?? 0,
        bytesForwarded: pStats?.bytesForwarded ?? 0,
        screenshotBytesStored:
          (primaryResult.screenshot?.buffer.byteLength ?? 0) +
          primaryResult.elementScreenshots.reduce((s, x) => s + x.buffer.byteLength, 0) +
          extraShotBytes,
        maxScreenshotBytes: MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT,
      });
    };

    if (!input.responsive?.enabled) {
      return {
        ...primaryResult,
        resourceAccounting: buildSingleAccounting(0),
      };
    }

    const respStartMs = Date.now();
    const profiles = resolveResponsiveProfiles(input.responsive);
    const browserVersion = resources.browser.version();
    const primaryUrl = primaryResult.page.finalUrl ?? input.targetUrl;
    const primaryEligible =
      primaryResult.executionStatus === 'completed' &&
      primaryResult.page.navigationSucceeded &&
      primaryResult.page.httpStatus === 200;

    const respBundles: ResponsiveCellBundle[] = [];
    const responsiveScreenshots: CapturedScreenshot[] = [];
    const usedBytesInitial =
      (primaryResult.screenshot?.buffer.byteLength ?? 0) +
      primaryResult.elementScreenshots.reduce((sum, s) => sum + s.buffer.byteLength, 0);
    const respScreenshotBudget: ResponsiveScreenshotBudget = {
      remainingBytes: Math.max(0, MAX_TOTAL_SCREENSHOT_BYTES_HARD_LIMIT - usedBytesInitial),
    };
    const extraRespLimitations: string[] = [];

    for (const profile of profiles) {
      if (
        primaryResult.responsivePrimaryBundle &&
        primaryResult.responsivePrimaryBundle.cell.profile.id === profile.id
      ) {
        respBundles.push(primaryResult.responsivePrimaryBundle);
        continue;
      }

      if (!primaryEligible) {
        respBundles.push(
          makeUnattemptedCell(
            primaryUrl,
            profile,
            browserVersion,
            'Primary page inspection did not return HTTP 200; responsive check skipped.',
            'skipped',
          ),
        );
        continue;
      }

      if (input.abortSignal?.aborted) {
        respBundles.push(
          makeUnattemptedCell(
            primaryUrl,
            profile,
            browserVersion,
            'Scan was cancelled before this viewport profile ran.',
            'unattempted',
          ),
        );
        continue;
      }

      const proxyStats = resources.guardProxy?.getStats();
      if (proxyStats?.requestLimitReached || proxyStats?.byteLimitReached) {
        extraRespLimitations.push(
          'Shared scan request/transfer budget exhausted before completing all viewport profiles.',
        );
        respBundles.push(
          makeUnattemptedCell(
            primaryUrl,
            profile,
            browserVersion,
            'Skipped because shared request/transfer budget was exhausted.',
            'unattempted',
          ),
        );
        continue;
      }

      input.onStep?.(`Inspecting responsive layout (${profile.label})`);
      const out = await runSecondaryViewportInspection({
        runId,
        browser: resources.browser,
        targetUrl: primaryUrl,
        urlPolicy,
        profile,
        limits,
        captureScreenshots: input.responsive.captureScreenshots,
        screenshotTimeoutMs,
        screenshotBudget: respScreenshotBudget,
        guardProxy: resources.guardProxy,
        budget: sharedBudget,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
        abortSignal: input.abortSignal,
        settleDelayMs: input.responsiveSettleDelayMs,
      });
      respBundles.push(out.bundle);
      if (out.screenshot) responsiveScreenshots.push(out.screenshot);
    }

    const cancelledDuringResp =
      primaryResult.executionStatus === 'cancelled' || Boolean(input.abortSignal?.aborted);
    const responsivePayload = buildResponsiveRunPayload(runId, profiles, respBundles, {
      browserEngine: 'chromium',
      browserVersion,
      uniquePagesDiscovered: 1,
      primaryPagesInspected: primaryResult.page.navigationSucceeded ? 1 : 0,
      plannedCombinations: profiles.length,
      durationMs: Date.now() - respStartMs,
      cancelled: cancelledDuringResp,
      extraLimitations: extraRespLimitations,
    });
    const responsiveSummary = responsivePayload.summary;
    const finalExecutionStatus: ExecutionStatus =
      cancelledDuringResp && primaryResult.executionStatus === 'completed'
        ? 'cancelled'
        : primaryResult.executionStatus;
    const updatedModuleResults = [
      ...primaryResult.moduleResults,
      responsiveSummaryToModuleResult(responsiveSummary, input.responsive.captureScreenshots),
    ];
    const finalModuleOutcomes = computeUnifiedModuleOutcomes({
      executionStatus: finalExecutionStatus,
      coreSiteOutcome: primaryResult.siteOutcome,
      coreInspectionCoverage: primaryResult.inspectionCoverage,
      coreDetectedIssues: primaryResult.classificationCounts.detectedIssues,
      corePotentialIssues: primaryResult.classificationCounts.potentialIssues,
      accessibility: primaryResult.accessibilitySummary,
      responsive: responsiveSummary,
    });

    return {
      ...primaryResult,
      executionStatus: finalExecutionStatus,
      completedAt: new Date().toISOString(),
      totalDurationMs: Date.now() - startedAtMs,
      responsivePayload,
      responsiveSummary,
      responsiveScreenshots,
      overallOutcome: finalModuleOutcomes.overallOutcome,
      moduleOutcomes: finalModuleOutcomes,
      moduleResults: updatedModuleResults,
      resourceAccounting: buildSingleAccounting(
        responsiveScreenshots.reduce((s, x) => s + x.buffer.byteLength, 0),
      ),
    };
  } catch (error: unknown) {
    const completedAtMs = Date.now();
    const message = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    return {
      runId,
      executionStatus: 'engine_error',
      siteOutcome: null,
      inspectionCoverage: 'unusable',
      coverageSummary: 'Testing engine stopped due to an internal error.',
      renderSignals: null,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      page: emptyPageSummary(input.targetUrl),
      redirectChain: [],
      scanLimits: limits,
      limitations: [],
      findings: [],
      classificationCounts: countClassifications([]),
      observedRequestCount: 0,
      screenshot: null,
      accessibilityPayload: null,
      accessibilitySummary: null,
      accessibilityPageBundle: null,
      elementScreenshots: [],
      responsivePayload: null,
      responsiveSummary: null,
      responsivePrimaryBundle: null,
      responsiveScreenshots: [],
      overallOutcome: null,
      moduleOutcomes: null,
      moduleResults: [],
      resourceAccounting: null,
      engineError: {
        code: 'ENGINE_EXECUTION_ERROR',
        message: message.slice(0, 1000),
        timestamp: new Date(completedAtMs).toISOString(),
      },
    };
  } finally {
    if (resources.browser) {
      const b = resources.browser;
      await safeClose('browser', () => b.close());
    }
    if (resources.guardProxy) {
      const proxy = resources.guardProxy;
      await safeClose('guard-proxy', () => proxy.close());
    }
  }
}
