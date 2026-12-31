import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AxeResults, RunOptions } from 'axe-core';
import type { Frame, Page } from 'playwright';
import {
  ACCESSIBILITY_DEFAULT_TIMEOUT_MS,
  WCAG_22_AA_BEST_PRACTICE_TAGS,
  WCAG_22_AA_TAGS,
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type AccessibilityConfig,
  type AccessibilityPageReport,
} from '@sitelens/shared';
import type { CapturedScreenshot } from '../modules/screenshot.js';
import type { AccessibilityPageBundle } from './aggregate.js';
import { captureElementEvidence, type ElementCropBudget } from './evidence.js';
import { mapAxeRuleResult, type MappedRuleFinding } from './mapper.js';

const require = createRequire(import.meta.url);

let cachedAxeSource: string | null = null;
let cachedAxeVersion: string | null = null;

export function getBundledAxeInfo(): { source: string; version: string } {
  if (cachedAxeSource && cachedAxeVersion) {
    return { source: cachedAxeSource, version: cachedAxeVersion };
  }
  const axePkgPath = require.resolve('axe-core/package.json');
  const axePkg = JSON.parse(readFileSync(axePkgPath, 'utf8')) as { version?: string };
  const axeMinPath = require.resolve('axe-core/axe.min.js');
  cachedAxeSource = readFileSync(axeMinPath, 'utf8');
  cachedAxeVersion = axePkg.version ?? '4.14.1';
  return { source: cachedAxeSource, version: cachedAxeVersion };
}

export function getAxeTagsForProfile(profile: AccessibilityConfig['profile']): string[] {
  return profile === 'wcag22aa_best_practice'
    ? [...WCAG_22_AA_BEST_PRACTICE_TAGS]
    : [...WCAG_22_AA_TAGS];
}

export interface RunAccessibilityInput {
  runId: string;
  page: Page;
  pageUrl: string;
  config: AccessibilityConfig;
  pageEligible: boolean;
  skipReason?: string | null;
  partialRenderWarning?: boolean;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  elementCropBudget: ElementCropBudget;
  /** Internal test hook to simulate module failure/timeout deterministically. */
  executeAxeOverride?: () => Promise<AxeResults>;
}

export interface RunAccessibilityPageOutput {
  bundle: AccessibilityPageBundle;
  elementScreenshots: CapturedScreenshot[];
  bytesUsed: number;
}

function isSameOriginSafe(candidateUrl: string, basePageUrl: string): boolean {
  try {
    const base = new URL(basePageUrl);
    const cand = new URL(candidateUrl);
    if (cand.protocol === 'about:' && cand.href === 'about:blank') return true;
    return cand.origin.toLowerCase() === base.origin.toLowerCase();
  } catch {
    return false;
  }
}

async function runAxeInFrame(
  frame: Frame,
  axeSource: string,
  runOptions: RunOptions,
): Promise<AxeResults> {
  // Inject local axe-core directly inside the frame — zero CDN calls, zero extra popups/windows.
  await frame.evaluate(`(() => {
    if (!window.axe) {
      ${axeSource}
    }
  })()`);
  const serializedOptions = JSON.stringify(runOptions);
  return (await frame.evaluate(`window.axe.run(document, ${serializedOptions})`)) as AxeResults;
}

/**
 * Executes local axe-core accessibility analysis against the already-loaded guarded page.
 * - Never opens extra windows/popups (preserves SiteLens QA's popup blocker completely).
 * - Never sends data externally or loads scripts from a CDN.
 * - Analyzes main frame + accessible same-origin iframes only; explicitly counts skipped frames.
 */
export async function runAccessibilityCheckOnPage(
  input: RunAccessibilityInput,
): Promise<RunAccessibilityPageOutput> {
  const startMs = Date.now();
  const redactedUrl = redactSensitiveUrl(input.pageUrl);
  const { source: axeSource } = getBundledAxeInfo();

  if (!input.pageEligible) {
    return {
      bundle: {
        report: {
          pageUrl: redactedUrl,
          status: 'skipped',
          durationMs: 0,
          violationRuleCount: 0,
          violationElementCount: 0,
          incompleteRuleCount: 0,
          incompleteElementCount: 0,
          bestPracticeRuleCount: 0,
          bestPracticeElementCount: 0,
          passRuleCount: 0,
          inapplicableRuleCount: 0,
          sameOriginFramesAnalyzed: 0,
          crossOriginFramesSkipped: 0,
          inaccessibleFramesSkipped: 0,
          elementScreenshotsCaptured: 0,
          limitations: [],
          skipReason: input.skipReason ?? 'Page was not eligible for accessibility inspection.',
          partialRenderWarning: Boolean(input.partialRenderWarning),
        },
        findings: [],
        passedRuleIds: [],
        inapplicableRuleIds: [],
      },
      elementScreenshots: [],
      bytesUsed: 0,
    };
  }

  if (input.abortSignal?.aborted) {
    return {
      bundle: {
        report: {
          pageUrl: redactedUrl,
          status: 'cancelled',
          durationMs: Date.now() - startMs,
          violationRuleCount: 0,
          violationElementCount: 0,
          incompleteRuleCount: 0,
          incompleteElementCount: 0,
          bestPracticeRuleCount: 0,
          bestPracticeElementCount: 0,
          passRuleCount: 0,
          inapplicableRuleCount: 0,
          sameOriginFramesAnalyzed: 0,
          crossOriginFramesSkipped: 0,
          inaccessibleFramesSkipped: 0,
          elementScreenshotsCaptured: 0,
          limitations: ['Accessibility analysis was cancelled before execution.'],
          skipReason: 'Cancelled',
          partialRenderWarning: Boolean(input.partialRenderWarning),
        },
        findings: [],
        passedRuleIds: [],
        inapplicableRuleIds: [],
      },
      elementScreenshots: [],
      bytesUsed: 0,
    };
  }

  const tags = getAxeTagsForProfile(input.config.profile);
  const runOptions: RunOptions = {
    runOnly: { type: 'tag', values: tags },
    iframes: false, // Handle same-origin frames explicitly below without opening temp popup pages.
    resultTypes: ['violations', 'incomplete', 'passes', 'inapplicable'],
  };

  const timeoutMs = input.timeoutMs ?? ACCESSIBILITY_DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortHandler: (() => void) | null = null;

  const limitations: string[] = [];
  if (input.partialRenderWarning) {
    limitations.push(
      'Page rendered partially due to scan limitations; accessibility findings on this page may be incomplete.',
    );
  }

  let sameOriginFramesAnalyzed = 0;
  let crossOriginFramesSkipped = 0;
  let inaccessibleFramesSkipped = 0;
  const allFindings: MappedRuleFinding[] = [];
  const passedRuleIds = new Set<string>();
  const inapplicableRuleIds = new Set<string>();

  try {
    const workPromise = (async () => {
      const mainResults = input.executeAxeOverride
        ? await input.executeAxeOverride()
        : await runAxeInFrame(input.page.mainFrame(), axeSource, runOptions);

      for (const r of mainResults.violations) {
        allFindings.push(mapAxeRuleResult(r, 'violation', redactedUrl, 'main'));
      }
      for (const r of mainResults.incomplete) {
        allFindings.push(mapAxeRuleResult(r, 'incomplete', redactedUrl, 'main'));
      }
      for (const r of mainResults.passes) passedRuleIds.add(r.id);
      for (const r of mainResults.inapplicable) inapplicableRuleIds.add(r.id);

      // Inspect same-origin accessible child frames only; never probe cross-origin frames or open popups.
      const childFrames = input.page.frames().filter((f) => f !== input.page.mainFrame());
      for (const frame of childFrames) {
        if (input.abortSignal?.aborted) break;
        const frameUrl = frame.url();
        if (!isSameOriginSafe(frameUrl, input.pageUrl)) {
          crossOriginFramesSkipped += 1;
          continue;
        }
        try {
          const frameRes = await runAxeInFrame(frame, axeSource, runOptions);
          sameOriginFramesAnalyzed += 1;
          for (const r of frameRes.violations) {
            allFindings.push(mapAxeRuleResult(r, 'violation', redactedUrl, 'iframe_same_origin'));
          }
          for (const r of frameRes.incomplete) {
            allFindings.push(mapAxeRuleResult(r, 'incomplete', redactedUrl, 'iframe_same_origin'));
          }
          for (const r of frameRes.passes) passedRuleIds.add(r.id);
          for (const r of frameRes.inapplicable) inapplicableRuleIds.add(r.id);
        } catch {
          inaccessibleFramesSkipped += 1;
        }
      }
    })();

    const raceList: Promise<unknown>[] = [
      workPromise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Accessibility analysis timed out after ${timeoutMs}ms.`)),
          timeoutMs,
        );
      }),
    ];

    if (input.abortSignal) {
      const signal = input.abortSignal;
      raceList.push(
        new Promise<never>((_resolve, reject) => {
          abortHandler = () => reject(new Error('Accessibility analysis cancelled.'));
          if (signal.aborted) {
            reject(new Error('Accessibility analysis cancelled.'));
            return;
          }
          signal.addEventListener('abort', abortHandler, { once: true });
        }),
      );
    }

    await Promise.race(raceList);
  } catch (error: unknown) {
    const message = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
    const cancelled =
      Boolean(input.abortSignal?.aborted) || message.toLowerCase().includes('cancelled');
    return {
      bundle: {
        report: {
          pageUrl: redactedUrl,
          status: cancelled ? 'cancelled' : 'failed',
          durationMs: Date.now() - startMs,
          violationRuleCount: 0,
          violationElementCount: 0,
          incompleteRuleCount: 0,
          incompleteElementCount: 0,
          bestPracticeRuleCount: 0,
          bestPracticeElementCount: 0,
          passRuleCount: 0,
          inapplicableRuleCount: 0,
          sameOriginFramesAnalyzed,
          crossOriginFramesSkipped,
          inaccessibleFramesSkipped,
          elementScreenshotsCaptured: 0,
          limitations: [...limitations, message.slice(0, 400)],
          skipReason: null,
          partialRenderWarning: Boolean(input.partialRenderWarning),
        },
        findings: [],
        passedRuleIds: [],
        inapplicableRuleIds: [],
      },
      elementScreenshots: [],
      bytesUsed: 0,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (input.abortSignal && abortHandler) {
      input.abortSignal.removeEventListener('abort', abortHandler);
    }
  }

  if (crossOriginFramesSkipped > 0) {
    limitations.push(
      `Skipped ${crossOriginFramesSkipped} cross-origin iframe(s) to preserve network and popup safety boundaries.`,
    );
  }
  if (inaccessibleFramesSkipped > 0) {
    limitations.push(
      `Skipped ${inaccessibleFramesSkipped} inaccessible or sandboxed same-origin iframe(s).`,
    );
  }

  // Capture non-invasive bounding-box element crop screenshots (never mutating target DOM).
  let elementScreenshots: CapturedScreenshot[] = [];
  let bytesUsed = 0;
  let capturedCount = 0;
  if (input.config.captureElementScreenshots && !input.abortSignal?.aborted) {
    const cropCandidates = allFindings
      .filter((f) => f.bucket === 'violation' || f.bucket === 'incomplete')
      .flatMap((f) => f.elements);
    if (cropCandidates.length > 0) {
      const evidenceRes = await captureElementEvidence(input.page, input.runId, cropCandidates, {
        budget: input.elementCropBudget,
        abortSignal: input.abortSignal,
      });
      elementScreenshots = evidenceRes.screenshots;
      bytesUsed = evidenceRes.bytesUsed;
      capturedCount = evidenceRes.capturedCount;
    }
  }

  // Count distinct rule IDs & element occurrences per bucket (best-practice never inflates WCAG counts).
  const violationRules = new Set<string>();
  const incompleteRules = new Set<string>();
  const bestPracticeRules = new Set<string>();
  let violationElementCount = 0;
  let incompleteElementCount = 0;
  let bestPracticeElementCount = 0;

  for (const f of allFindings) {
    if (f.bucket === 'violation') {
      violationRules.add(f.ruleId);
      violationElementCount += f.elements.length;
    } else if (f.bucket === 'incomplete') {
      incompleteRules.add(f.ruleId);
      incompleteElementCount += f.elements.length;
    } else {
      bestPracticeRules.add(f.ruleId);
      bestPracticeElementCount += f.elements.length;
    }
  }

  const pageStatus: AccessibilityPageReport['status'] =
    input.partialRenderWarning || crossOriginFramesSkipped > 0 || inaccessibleFramesSkipped > 0
      ? 'partial'
      : 'completed';

  return {
    bundle: {
      report: {
        pageUrl: redactedUrl,
        status: pageStatus,
        durationMs: Date.now() - startMs,
        violationRuleCount: violationRules.size,
        violationElementCount,
        incompleteRuleCount: incompleteRules.size,
        incompleteElementCount,
        bestPracticeRuleCount: bestPracticeRules.size,
        bestPracticeElementCount,
        passRuleCount: passedRuleIds.size,
        inapplicableRuleCount: inapplicableRuleIds.size,
        sameOriginFramesAnalyzed,
        crossOriginFramesSkipped,
        inaccessibleFramesSkipped,
        elementScreenshotsCaptured: capturedCount,
        limitations,
        skipReason: null,
        partialRenderWarning: Boolean(input.partialRenderWarning),
      },
      findings: allFindings,
      passedRuleIds: Array.from(passedRuleIds),
      inapplicableRuleIds: Array.from(inapplicableRuleIds),
    },
    elementScreenshots,
    bytesUsed,
  };
}
