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

function isSameOriginContentFrame(
  candidateUrl: string,
  basePageUrl: string,
): {
  kind: 'same_origin' | 'cross_origin' | 'blank_auxiliary' | 'srcdoc';
} {
  try {
    if (!candidateUrl || candidateUrl === 'about:blank') {
      return { kind: 'blank_auxiliary' };
    }
    if (candidateUrl === 'about:srcdoc') {
      return { kind: 'srcdoc' };
    }
    const base = new URL(basePageUrl);
    const cand = new URL(candidateUrl);
    if (cand.protocol === 'about:' || cand.protocol === 'javascript:') {
      return { kind: 'blank_auxiliary' };
    }
    if (cand.origin.toLowerCase() === base.origin.toLowerCase()) {
      return { kind: 'same_origin' };
    }
    return { kind: 'cross_origin' };
  } catch {
    return { kind: 'cross_origin' };
  }
}

interface FrameProbeResult {
  classification: 'meaningful' | 'empty_auxiliary' | 'loading';
  readyState: string;
  textLength: number;
  meaningfulElementCount: number;
  href: string;
}

async function probeFrameMeaningfulness(frame: Frame): Promise<FrameProbeResult> {
  return (await frame.evaluate(`(() => {
    const readyState = document.readyState || 'unknown';
    const href = String(window.location && window.location.href ? window.location.href : '');
    const body = document.body;
    const textLength = body && typeof body.innerText === 'string' ? body.innerText.trim().length : 0;
    const meaningfulSelector = 'img,svg,video,audio,canvas,input,button,select,textarea,a[href],table,form,h1,h2,h3,h4,h5,h6,p,li,[role]';
    const meaningfulElementCount = body ? body.querySelectorAll(meaningfulSelector).length : 0;
    if (readyState === 'loading') {
      return { classification: 'loading', readyState, textLength, meaningfulElementCount, href };
    }
    if (href === 'about:blank' && textLength === 0 && meaningfulElementCount === 0) {
      return { classification: 'empty_auxiliary', readyState, textLength, meaningfulElementCount, href };
    }
    if (textLength === 0 && meaningfulElementCount === 0) {
      return { classification: 'empty_auxiliary', readyState, textLength, meaningfulElementCount, href };
    }
    return { classification: 'meaningful', readyState, textLength, meaningfulElementCount, href };
  })()`)) as FrameProbeResult;
}

async function getHostingFrameMeta(
  frame: Frame,
  fallbackIndex: number,
): Promise<{
  frameSelector: string;
  frameTitle: string | null;
  hiddenFrame: boolean;
  sandboxBlocksScripts: boolean;
}> {
  try {
    const handle = await frame.frameElement();
    try {
      const [id, name, title, ariaHidden, hiddenAttr, sandboxAttr, visible, box] =
        await Promise.all([
          handle.getAttribute('id'),
          handle.getAttribute('name'),
          handle.getAttribute('title'),
          handle.getAttribute('aria-hidden'),
          handle.getAttribute('hidden'),
          handle.getAttribute('sandbox'),
          handle.isVisible().catch(() => true),
          handle.boundingBox().catch(() => null),
        ]);
      let selector = 'iframe';
      if (id) {
        selector += `#${id}`;
      } else if (name) {
        selector += `[name="${name.replace(/"/g, '\\"')}"]`;
      } else {
        selector += `:nth-of-type(${fallbackIndex + 1})`;
      }
      const zeroSize = box !== null && box.width <= 1 && box.height <= 1;
      const hiddenFrame = ariaHidden === 'true' || hiddenAttr !== null || !visible || zeroSize;
      const sandboxBlocksScripts =
        sandboxAttr !== null &&
        (!sandboxAttr.toLowerCase().includes('allow-scripts') ||
          !sandboxAttr.toLowerCase().includes('allow-same-origin'));
      return {
        frameSelector: selector,
        frameTitle: title || null,
        hiddenFrame,
        sandboxBlocksScripts,
      };
    } finally {
      await handle.dispose().catch(() => undefined);
    }
  } catch {
    return {
      frameSelector: `iframe[${fallbackIndex}]`,
      frameTitle: null,
      hiddenFrame: false,
      sandboxBlocksScripts: false,
    };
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
          emptyFramesSkipped: 0,
          loadingFramesSkipped: 0,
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
          emptyFramesSkipped: 0,
          loadingFramesSkipped: 0,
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
  let emptyFramesSkipped = 0;
  let loadingFramesSkipped = 0;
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

      // Inspect meaningful, accessible same-origin child frames only; skip empty/loading auxiliary frames & cross-origin frames safely.
      const childFrames = input.page.frames().filter((f) => f !== input.page.mainFrame());
      for (let i = 0; i < childFrames.length; i += 1) {
        const frame = childFrames[i]!;
        if (input.abortSignal?.aborted) break;
        const frameUrl = frame.url();
        const originKind = isSameOriginContentFrame(frameUrl, input.pageUrl);
        if (originKind.kind === 'cross_origin') {
          crossOriginFramesSkipped += 1;
          continue;
        }
        const hostMeta = await getHostingFrameMeta(frame, i);
        // Sandboxed iframes without allow-scripts/allow-same-origin cannot be probed safely (avoids hanging evaluate).
        if (hostMeta.sandboxBlocksScripts) {
          inaccessibleFramesSkipped += 1;
          continue;
        }
        // Auxiliary hidden or blank about:blank frames are skipped before running standalone document rules.
        if (originKind.kind === 'blank_auxiliary') {
          try {
            const probe = await probeFrameMeaningfulness(frame);
            if (probe.classification === 'empty_auxiliary' || hostMeta.hiddenFrame) {
              emptyFramesSkipped += 1;
              continue;
            }
            if (probe.classification === 'loading') {
              loadingFramesSkipped += 1;
              continue;
            }
          } catch {
            emptyFramesSkipped += 1;
            continue;
          }
        }
        try {
          const probe = await probeFrameMeaningfulness(frame);
          if (probe.classification === 'loading') {
            loadingFramesSkipped += 1;
            continue;
          }
          if (probe.classification === 'empty_auxiliary' || hostMeta.hiddenFrame) {
            emptyFramesSkipped += 1;
            continue;
          }
          const frameRes = await runAxeInFrame(frame, axeSource, runOptions);
          sameOriginFramesAnalyzed += 1;
          const frameIdentity = {
            frameUrl: originKind.kind === 'srcdoc' ? 'about:srcdoc' : frameUrl,
            frameSelector: hostMeta.frameSelector,
            frameIndex: i,
            frameTitle: hostMeta.frameTitle,
          };
          for (const r of frameRes.violations) {
            allFindings.push(
              mapAxeRuleResult(r, 'violation', redactedUrl, 'iframe_same_origin', frameIdentity),
            );
          }
          for (const r of frameRes.incomplete) {
            allFindings.push(
              mapAxeRuleResult(r, 'incomplete', redactedUrl, 'iframe_same_origin', frameIdentity),
            );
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
          emptyFramesSkipped,
          loadingFramesSkipped,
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

  if (emptyFramesSkipped > 0) {
    limitations.push(
      `Skipped ${emptyFramesSkipped} empty or hidden auxiliary iframe(s) (no meaningful content) before running document-level rules.`,
    );
  }
  if (loadingFramesSkipped > 0) {
    limitations.push(
      `Skipped ${loadingFramesSkipped} iframe(s) still loading when analysis ran; manual review recommended if those frames render content later.`,
    );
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
    input.partialRenderWarning ||
    crossOriginFramesSkipped > 0 ||
    inaccessibleFramesSkipped > 0 ||
    loadingFramesSkipped > 0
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
        emptyFramesSkipped,
        loadingFramesSkipped,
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
