import { randomUUID } from 'node:crypto';
import type { Browser, BrowserContext, Page } from 'playwright';
import {
  RESPONSIVE_DEFAULT_TIMEOUT_MS,
  RESPONSIVE_SETTLE_DELAY_MS,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type ResponsiveCellStatus,
  type ResponsiveProfileSpec,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';
import { createRunContext } from '../context.js';
import { runPageLoadCheck } from '../modules/page-load.js';
import type { CapturedScreenshot } from '../modules/screenshot.js';
import type { UrlPolicyMode } from '../runner.js';
import { attachBrowserSecurityGuards } from '../security/browser-guard.js';
import type { CrawlBudget } from '../security/crawl-budget.js';
import type { GuardProxyHandle } from '../security/guard-proxy.js';
import type { DnsLookupFn } from '../security/ip-check.js';
import type { ResponsiveCellBundle } from './aggregate.js';
import { collectResponsivePageAnalysis } from './checks.js';

export interface ResponsiveScreenshotBudget {
  remainingBytes: number;
}

export interface InspectLivePageResponsiveInput {
  runId: string;
  page: Page;
  pageUrl: string;
  profile: ResponsiveProfileSpec;
  browserVersion: string;
  reusedPrimaryContext: boolean;
  reusedScreenshot?: CapturedScreenshot | null;
  captureScreenshots: boolean;
  screenshotTimeoutMs: number;
  screenshotBudget: ResponsiveScreenshotBudget;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  settleDelayMs?: number;
}

export interface InspectResponsiveOutput {
  bundle: ResponsiveCellBundle;
  screenshot: CapturedScreenshot | null;
  bytesUsed: number;
}

export function isExactPrimaryDesktopMatch(
  profile: ResponsiveProfileSpec,
  primaryViewport: { width: number; height: number },
): boolean {
  return (
    profile.width === primaryViewport.width &&
    profile.height === primaryViewport.height &&
    profile.deviceScaleFactor === 1 &&
    !profile.isMobile &&
    !profile.hasTouch
  );
}

async function boundedSettle(page: Page, delayMs: number): Promise<void> {
  if (delayMs > 0) {
    await page.waitForTimeout(delayMs).catch(() => undefined);
  }
  await Promise.race([
    page
      .evaluate(
        'document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true',
      )
      .catch(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 400)),
  ]);
}

export async function inspectLivePageResponsive(
  input: InspectLivePageResponsiveInput,
): Promise<InspectResponsiveOutput> {
  const startMs = Date.now();
  const redactedUrl = redactSensitiveUrl(input.pageUrl);
  const timeoutMs = input.timeoutMs ?? RESPONSIVE_DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortListener: (() => void) | null = null;

  if (input.abortSignal?.aborted) {
    return {
      bundle: {
        cell: {
          pageUrl: redactedUrl,
          profile: input.profile,
          status: 'cancelled',
          reusedPrimaryContext: input.reusedPrimaryContext,
          durationMs: 0,
          browserEngine: 'chromium',
          browserVersion: input.browserVersion,
          geometry: null,
          detectedIssueCount: 0,
          needsVerificationCount: 0,
          informationalCount: 0,
          inspectedNodeCount: 0,
          nodeCapReached: false,
          overlapPairCapReached: false,
          screenshotArtifactId: null,
          screenshotUrl: null,
          screenshotWidth: null,
          screenshotHeight: null,
          overlayBoxes: [],
          limitations: ['Cancelled before responsive inspection ran.'],
          errorMessage: 'Cancelled',
        },
        observations: [],
      },
      screenshot: null,
      bytesUsed: 0,
    };
  }

  try {
    const work = async () => {
      if (!input.reusedPrimaryContext) {
        await boundedSettle(input.page, input.settleDelayMs ?? RESPONSIVE_SETTLE_DELAY_MS);
      } else {
        await boundedSettle(input.page, 0);
      }
      const analysis = await collectResponsivePageAnalysis(input.page, input.profile);

      let captured: CapturedScreenshot | null = input.reusedScreenshot ?? null;
      let bytesUsed = 0;
      const limitations = [...analysis.limitations];

      if (!captured && input.captureScreenshots && !input.abortSignal?.aborted) {
        if (input.screenshotBudget.remainingBytes <= 0) {
          limitations.push('Screenshot storage cap reached; viewport screenshot skipped.');
        } else {
          try {
            const buf = await input.page.screenshot({
              type: 'png',
              fullPage: false,
              animations: 'disabled',
              timeout: input.screenshotTimeoutMs,
            });
            if (buf.byteLength > 0 && buf.byteLength <= input.screenshotBudget.remainingBytes) {
              input.screenshotBudget.remainingBytes -= buf.byteLength;
              bytesUsed = buf.byteLength;
              captured = {
                id: randomUUID(),
                buffer: buf,
                width: Math.round(input.profile.width * input.profile.deviceScaleFactor),
                height: Math.round(input.profile.height * input.profile.deviceScaleFactor),
                capturedAt: new Date().toISOString(),
              };
            } else if (buf.byteLength > input.screenshotBudget.remainingBytes) {
              limitations.push(
                'Viewport screenshot exceeded remaining screenshot storage cap and was skipped.',
              );
            }
          } catch {
            limitations.push(
              'Viewport screenshot capture failed; geometry findings were retained.',
            );
          }
        }
      }

      const detected = analysis.observations.filter(
        (o) => o.classification === 'detected_issue',
      ).length;
      const needsVerify = analysis.observations.filter(
        (o) => o.classification === 'potential_issue',
      ).length;
      const info = analysis.observations.filter((o) => o.classification === 'informational').length;

      const cellStatus: ResponsiveCellStatus =
        analysis.nodeCapReached || analysis.overlapPairCapReached
          ? 'partial'
          : detected > 0
            ? 'issues_found'
            : needsVerify > 0
              ? 'needs_verification'
              : 'passed';

      const artifactId = captured?.id ?? null;
      const artifactUrl = artifactId ? `/api/runs/${input.runId}/artifacts/${artifactId}` : null;

      return {
        bundle: {
          cell: {
            pageUrl: redactedUrl,
            profile: input.profile,
            status: cellStatus,
            reusedPrimaryContext: input.reusedPrimaryContext,
            durationMs: Date.now() - startMs,
            browserEngine: 'chromium',
            browserVersion: input.browserVersion,
            geometry: analysis.geometry,
            detectedIssueCount: detected,
            needsVerificationCount: needsVerify,
            informationalCount: info,
            inspectedNodeCount: analysis.inspectedNodeCount,
            nodeCapReached: analysis.nodeCapReached,
            overlapPairCapReached: analysis.overlapPairCapReached,
            screenshotArtifactId: artifactId,
            screenshotUrl: artifactUrl,
            screenshotWidth: captured?.width ?? null,
            screenshotHeight: captured?.height ?? null,
            overlayBoxes: analysis.overlayBoxes,
            limitations,
            errorMessage: null,
          },
          observations: analysis.observations,
        },
        // Only emit newly captured screenshot buffers so reused primary screenshots aren't double-written.
        screenshot: input.reusedScreenshot ? null : captured,
        bytesUsed,
      };
    };

    const races: Promise<InspectResponsiveOutput>[] = [
      work(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Responsive analysis timed out after ${timeoutMs}ms.`)),
          timeoutMs,
        );
      }),
    ];
    if (input.abortSignal) {
      const sig = input.abortSignal;
      races.push(
        new Promise<never>((_resolve, reject) => {
          abortListener = () => reject(new Error('Responsive analysis cancelled.'));
          if (sig.aborted) reject(new Error('Responsive analysis cancelled.'));
          else sig.addEventListener('abort', abortListener, { once: true });
        }),
      );
    }

    return await Promise.race(races);
  } catch (error: unknown) {
    const msg = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    const cancelled =
      Boolean(input.abortSignal?.aborted) || msg.toLowerCase().includes('cancelled');
    return {
      bundle: {
        cell: {
          pageUrl: redactedUrl,
          profile: input.profile,
          status: cancelled ? 'cancelled' : 'failed',
          reusedPrimaryContext: input.reusedPrimaryContext,
          durationMs: Date.now() - startMs,
          browserEngine: 'chromium',
          browserVersion: input.browserVersion,
          geometry: null,
          detectedIssueCount: 0,
          needsVerificationCount: 0,
          informationalCount: 0,
          inspectedNodeCount: 0,
          nodeCapReached: false,
          overlapPairCapReached: false,
          screenshotArtifactId: null,
          screenshotUrl: null,
          screenshotWidth: null,
          screenshotHeight: null,
          overlayBoxes: [],
          limitations: [msg.slice(0, 400)],
          errorMessage: msg.slice(0, 400),
        },
        observations: [],
      },
      screenshot: null,
      bytesUsed: 0,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (input.abortSignal && abortListener) {
      input.abortSignal.removeEventListener('abort', abortListener);
    }
  }
}

export interface RunSecondaryViewportInput {
  runId: string;
  browser: Browser;
  targetUrl: string;
  urlPolicy: UrlPolicyMode;
  profile: ResponsiveProfileSpec;
  limits: ScanLimitsSnapshot;
  captureScreenshots: boolean;
  screenshotTimeoutMs: number;
  screenshotBudget: ResponsiveScreenshotBudget;
  guardProxy?: GuardProxyHandle | null;
  budget?: CrawlBudget | null;
  lookupFn?: DnsLookupFn;
  allowPrivateNetworkForTest?: boolean;
  abortSignal?: AbortSignal;
  settleDelayMs?: number;
}

/**
 * Navigates an authorized URL in a fresh isolated guarded Chromium BrowserContext configured for
 * the target viewport/emulation profile, preserving all SSRF, TLS, proxy, and budget boundaries.
 */
export async function runSecondaryViewportInspection(
  input: RunSecondaryViewportInput,
): Promise<InspectResponsiveOutput> {
  const isStrictPublic = input.urlPolicy === 'strict_public';
  const redactedUrl = redactSensitiveUrl(input.targetUrl);
  const browserVersion = input.browser.version();
  const startMs = Date.now();

  let browserContext: BrowserContext | null = null;
  let page: Page | null = null;

  try {
    browserContext = await input.browser.newContext({
      viewport: { width: input.profile.width, height: input.profile.height },
      deviceScaleFactor: input.profile.deviceScaleFactor,
      isMobile: input.profile.isMobile,
      hasTouch: input.profile.hasTouch,
      ignoreHTTPSErrors: false,
      serviceWorkers: isStrictPublic ? 'block' : 'allow',
      acceptDownloads: false,
    });
    page = await browserContext.newPage();
    page.on('response', (res) => {
      const u = res.url();
      if (u.startsWith('http://') || u.startsWith('https://')) {
        input.budget?.recordObservedHttpResponse();
      }
    });

    const context = createRunContext(input.runId, input.targetUrl, {
      maxRequests: input.budget?.maxRequests ?? input.limits.maxRequests,
      maxTransferBytes: input.budget?.maxTransferBytes ?? input.limits.maxTransferBytes,
      proxyLimitToken: input.guardProxy?.limitToken ?? null,
    });

    let guardState = null;
    if (isStrictPublic) {
      guardState = await attachBrowserSecurityGuards({
        context: browserContext,
        page,
        initialUrl: input.targetUrl,
        limits: input.limits,
        budget: input.budget ?? undefined,
        lookupFn: input.lookupFn,
        allowPrivateNetworkForTest: input.allowPrivateNetworkForTest,
        onPolicyBlock: (event) => context.addPolicyBlockEvent(event),
        onTransportFailure: (event) => context.addTransportFailureEvent(event),
        onRedirectHop: (hop) => context.addRedirectHop(hop),
        onRedirectHandoff: (abortedUrl) => context.markRedirectHandoffUrl(abortedUrl),
        onLimitation: (limitation) => context.addLimitation(limitation),
      });
    }

    const loadOutcome = await runPageLoadCheck(
      page,
      context,
      input.targetUrl,
      input.limits.navigationTimeoutMs,
      guardState,
    );
    const loadSummary = loadOutcome.summary;

    if (!loadSummary.navigationSucceeded || loadSummary.httpStatus !== 200) {
      return {
        bundle: {
          cell: {
            pageUrl: redactedUrl,
            profile: input.profile,
            status: context.hasRestrictedOrRateLimited() ? 'blocked' : 'failed',
            reusedPrimaryContext: false,
            durationMs: Date.now() - startMs,
            browserEngine: 'chromium',
            browserVersion,
            geometry: null,
            detectedIssueCount: 0,
            needsVerificationCount: 0,
            informationalCount: 0,
            inspectedNodeCount: 0,
            nodeCapReached: false,
            overlapPairCapReached: false,
            screenshotArtifactId: null,
            screenshotUrl: null,
            screenshotWidth: null,
            screenshotHeight: null,
            overlayBoxes: [],
            limitations: [
              `Secondary viewport navigation returned HTTP ${loadSummary.httpStatus ?? 'unknown'} or failed.`,
            ],
            errorMessage: loadSummary.navigationSucceeded
              ? `HTTP ${loadSummary.httpStatus}`
              : 'Navigation failed',
          },
          observations: [],
        },
        screenshot: null,
        bytesUsed: 0,
      };
    }

    return await inspectLivePageResponsive({
      runId: input.runId,
      page,
      pageUrl: loadSummary.finalUrl ?? input.targetUrl,
      profile: input.profile,
      browserVersion,
      reusedPrimaryContext: false,
      captureScreenshots: input.captureScreenshots,
      screenshotTimeoutMs: input.screenshotTimeoutMs,
      screenshotBudget: input.screenshotBudget,
      abortSignal: input.abortSignal,
      settleDelayMs: input.settleDelayMs,
    });
  } catch (error: unknown) {
    const msg = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    const cancelled =
      Boolean(input.abortSignal?.aborted) || msg.toLowerCase().includes('cancelled');
    return {
      bundle: {
        cell: {
          pageUrl: redactedUrl,
          profile: input.profile,
          status: cancelled ? 'cancelled' : 'failed',
          reusedPrimaryContext: false,
          durationMs: Date.now() - startMs,
          browserEngine: 'chromium',
          browserVersion,
          geometry: null,
          detectedIssueCount: 0,
          needsVerificationCount: 0,
          informationalCount: 0,
          inspectedNodeCount: 0,
          nodeCapReached: false,
          overlapPairCapReached: false,
          screenshotArtifactId: null,
          screenshotUrl: null,
          screenshotWidth: null,
          screenshotHeight: null,
          overlayBoxes: [],
          limitations: [msg.slice(0, 400)],
          errorMessage: msg.slice(0, 400),
        },
        observations: [],
      },
      screenshot: null,
      bytesUsed: 0,
    };
  } finally {
    if (page) await page.close().catch(() => undefined);
    if (browserContext) await browserContext.close().catch(() => undefined);
  }
}

export function makeUnattemptedCell(
  pageUrl: string,
  profile: ResponsiveProfileSpec,
  browserVersion: string,
  reason: string,
  status: 'unattempted' | 'skipped' = 'unattempted',
): ResponsiveCellBundle {
  return {
    cell: {
      pageUrl: redactSensitiveUrl(pageUrl),
      profile,
      status,
      reusedPrimaryContext: false,
      durationMs: 0,
      browserEngine: 'chromium',
      browserVersion,
      geometry: null,
      detectedIssueCount: 0,
      needsVerificationCount: 0,
      informationalCount: 0,
      inspectedNodeCount: 0,
      nodeCapReached: false,
      overlapPairCapReached: false,
      screenshotArtifactId: null,
      screenshotUrl: null,
      screenshotWidth: null,
      screenshotHeight: null,
      overlayBoxes: [],
      limitations: [reason],
      errorMessage: null,
    },
    observations: [],
  };
}
