import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type {
  EngineError,
  ExecutionStatus,
  Finding,
  PageLoadSummary,
  SiteOutcome,
} from '@sitelens/shared';
import { createRunContext } from './context.js';
import { createDefaultCheckModules, type CheckModule } from './modules/index.js';
import { runPageLoadCheck } from './modules/page-load.js';
import {
  captureScreenshotEvidence,
  type CapturedScreenshot,
  type ScreenshotCaptureFn,
} from './modules/screenshot.js';

export const DEFAULT_VIEWPORT = { width: 1280, height: 720 } as const;
export const DEFAULT_NAVIGATION_TIMEOUT_MS = 15_000;
export const DEFAULT_SCREENSHOT_TIMEOUT_MS = 10_000;
export const DEFAULT_RUN_TIMEOUT_MS = 45_000;

export interface EngineRunInput {
  runId?: string;
  targetUrl: string;
  viewport?: { width: number; height: number };
  navigationTimeoutMs?: number;
  screenshotTimeoutMs?: number;
  runTimeoutMs?: number;
  onStep?: (step: string) => void;
  /** Internal testing hooks for verifying engine-error and cleanup paths. */
  launchBrowser?: () => Promise<Browser>;
  captureScreenshot?: ScreenshotCaptureFn;
  modules?: CheckModule[];
}

export interface EngineRunResult {
  runId: string;
  executionStatus: ExecutionStatus;
  siteOutcome: SiteOutcome | null;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  page: PageLoadSummary;
  findings: Finding[];
  screenshot: CapturedScreenshot | null;
  engineError: EngineError | null;
}

class RunTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Scan exceeded the maximum allowed duration of ${timeoutMs}ms.`);
    this.name = 'RunTimeoutError';
  }
}

async function safeClose(label: string, closeFn: () => Promise<void>): Promise<void> {
  try {
    await closeFn();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[engine] Warning while closing ${label}: ${message}`);
  }
}

function emptyPageSummary(targetUrl: string): PageLoadSummary {
  return {
    requestedUrl: targetUrl,
    finalUrl: null,
    navigationSucceeded: false,
    httpStatus: null,
    pageTitle: null,
    loadDurationMs: null,
  };
}

export async function runWebsiteScan(input: EngineRunInput): Promise<EngineRunResult> {
  const runId = input.runId ?? randomUUID();
  const viewport = input.viewport ?? DEFAULT_VIEWPORT;
  const navigationTimeoutMs = input.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
  const screenshotTimeoutMs = input.screenshotTimeoutMs ?? DEFAULT_SCREENSHOT_TIMEOUT_MS;
  const runTimeoutMs = input.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  const context = createRunContext(runId, input.targetUrl);
  const modules = input.modules ?? createDefaultCheckModules();

  const resources: {
    browser: Browser | null;
    browserContext: BrowserContext | null;
    page: Page | null;
  } = {
    browser: null,
    browserContext: null,
    page: null,
  };
  let pageSummary = emptyPageSummary(input.targetUrl);
  let screenshot: CapturedScreenshot | null = null;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  const execute = async (): Promise<void> => {
    input.onStep?.('Launching isolated Chromium browser');
    resources.browser = await (input.launchBrowser
      ? input.launchBrowser()
      : chromium.launch({ headless: true }));

    resources.browserContext = await resources.browser.newContext({
      viewport,
      ignoreHTTPSErrors: false,
    });

    resources.page = await resources.browserContext.newPage();

    // Register listeners BEFORE navigation so early console, exception, and network events are never missed.
    for (const checkModule of modules) {
      checkModule.attach(resources.page, context);
    }

    input.onStep?.('Navigating to target demonstration page');
    const loadOutcome = await runPageLoadCheck(resources.page, context, navigationTimeoutMs);
    pageSummary = loadOutcome.summary;

    // Brief settle tick lets synchronously queued network/error callbacks flush into Playwright.
    await resources.page.waitForTimeout(100);

    input.onStep?.('Collecting check findings');
    for (const checkModule of modules) {
      checkModule.finalize(context);
    }

    input.onStep?.('Capturing viewport screenshot evidence');
    screenshot = await captureScreenshotEvidence(resources.page, context, {
      width: viewport.width,
      height: viewport.height,
      timeoutMs: screenshotTimeoutMs,
      captureFn: input.captureScreenshot,
    });

    if (screenshot) {
      context.attachScreenshotToFindings(screenshot.id);
    }
  };

  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new RunTimeoutError(runTimeoutMs));
      }, runTimeoutMs);
    });

    await Promise.race([execute(), timeoutPromise]);

    const completedAtMs = Date.now();
    const hasScreenshotEvidence = screenshot !== null;
    let siteOutcome: SiteOutcome;

    if (!pageSummary.navigationSucceeded || !hasScreenshotEvidence) {
      siteOutcome = 'inconclusive';
    } else if (context.findings.length > 0) {
      siteOutcome = 'issues_found';
    } else {
      siteOutcome = 'passed';
    }

    return {
      runId,
      executionStatus: 'completed',
      siteOutcome,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      page: pageSummary,
      findings: context.findings,
      screenshot,
      engineError: null,
    };
  } catch (error: unknown) {
    const completedAtMs = Date.now();
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof RunTimeoutError ? 'RUN_TIMEOUT' : 'ENGINE_EXECUTION_ERROR';

    return {
      runId,
      executionStatus: 'engine_error',
      siteOutcome: null,
      startedAt,
      completedAt: new Date(completedAtMs).toISOString(),
      totalDurationMs: completedAtMs - startedAtMs,
      page: pageSummary,
      findings: context.findings,
      screenshot: null,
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
    if (resources.page) {
      const p = resources.page;
      await safeClose('page', () => p.close());
    }
    if (resources.browserContext) {
      const ctx = resources.browserContext;
      await safeClose('context', () => ctx.close());
    }
    if (resources.browser) {
      const b = resources.browser;
      await safeClose('browser', () => b.close());
    }
  }
}
