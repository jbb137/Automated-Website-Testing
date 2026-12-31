import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import {
  ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP,
  type AccessibilityBoundingBox,
  type AccessibilityElementOccurrence,
} from '@sitelens/shared';
import type { CapturedScreenshot } from '../modules/screenshot.js';

export interface ElementCropBudget {
  remainingForCrawl: number;
  remainingBytes: number;
}

export interface ElementEvidenceResult {
  screenshots: CapturedScreenshot[];
  capturedCount: number;
  bytesUsed: number;
}

interface RawRectResult {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

const CROP_PADDING_PX = 8;
const MAX_CROP_WIDTH = 1280;
const MAX_CROP_HEIGHT = 720;

/**
 * Captures bounded, non-invasive element crop screenshots using read-only getBoundingClientRect()
 * + page.screenshot({ clip }) — NEVER mutates the target page DOM, attributes, or styles.
 */
export async function captureElementEvidence(
  page: Page,
  runId: string,
  candidates: AccessibilityElementOccurrence[],
  options: {
    pageCap?: number;
    budget: ElementCropBudget;
    abortSignal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<ElementEvidenceResult> {
  const pageCap = options.pageCap ?? ACCESSIBILITY_ELEMENT_SCREENSHOT_PAGE_CAP;
  const screenshots: CapturedScreenshot[] = [];
  let bytesUsed = 0;
  let capturedCount = 0;
  const seenSelectors = new Set<string>();
  const timeoutMs = options.timeoutMs ?? 2_500;

  for (const el of candidates) {
    if (options.abortSignal?.aborted) break;
    if (capturedCount >= pageCap) break;
    if (options.budget.remainingForCrawl <= 0) break;
    if (options.budget.remainingBytes <= 0) break;
    // Skip nested frames and shadow DOM targets conservatively to avoid misleading boxes.
    if (el.frameContext !== 'main' || el.shadowDom) continue;
    const selector = el.selector.trim();
    if (!selector || selector === 'document' || selector === 'html') continue;
    if (seenSelectors.has(selector)) continue;
    seenSelectors.add(selector);

    let rect: RawRectResult | null;
    try {
      const serializedSelector = JSON.stringify(selector);
      rect = (await page.evaluate(
        `(() => {
          const matches = document.querySelectorAll(${serializedSelector});
          if (matches.length !== 1) return null;
          const node = matches[0];
          if (!(node instanceof Element)) return null;
          const r = node.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return null;
          return {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
          };
        })()`,
      )) as RawRectResult | null;
    } catch {
      continue;
    }

    if (!rect) continue;

    // Only capture elements intersecting the current viewport (no invasive scrolling/layout jumps).
    const clipX = Math.max(0, Math.floor(rect.x - CROP_PADDING_PX));
    const clipY = Math.max(0, Math.floor(rect.y - CROP_PADDING_PX));
    const clipRight = Math.min(
      rect.viewportWidth,
      Math.ceil(rect.x + rect.width + CROP_PADDING_PX),
    );
    const clipBottom = Math.min(
      rect.viewportHeight,
      Math.ceil(rect.y + rect.height + CROP_PADDING_PX),
    );
    const clipWidth = Math.min(MAX_CROP_WIDTH, clipRight - clipX);
    const clipHeight = Math.min(MAX_CROP_HEIGHT, clipBottom - clipY);

    if (clipWidth < 8 || clipHeight < 8) {
      continue;
    }

    const bbox: AccessibilityBoundingBox = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    el.boundingBox = bbox;

    try {
      const buffer = await page.screenshot({
        type: 'png',
        clip: { x: clipX, y: clipY, width: clipWidth, height: clipHeight },
        animations: 'disabled',
        timeout: timeoutMs,
      });
      if (buffer.byteLength > options.budget.remainingBytes) {
        break;
      }
      const artifactId = randomUUID();
      screenshots.push({
        id: artifactId,
        buffer,
        width: clipWidth,
        height: clipHeight,
        capturedAt: new Date().toISOString(),
      });
      el.elementArtifactId = artifactId;
      el.elementScreenshotUrl = `/api/runs/${runId}/artifacts/${artifactId}`;
      capturedCount += 1;
      bytesUsed += buffer.byteLength;
      options.budget.remainingForCrawl -= 1;
      options.budget.remainingBytes -= buffer.byteLength;
    } catch {
      // Evidence capture failure must never erase a valid accessibility finding or fail the scan.
      continue;
    }
  }

  return { screenshots, capturedCount, bytesUsed };
}
