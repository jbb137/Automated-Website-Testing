import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import type { RunContext } from '../context.js';

export interface CapturedScreenshot {
  id: string;
  buffer: Buffer;
  width: number;
  height: number;
  capturedAt: string;
}

export type ScreenshotCaptureFn = (page: Page, timeoutMs: number) => Promise<Buffer>;

export async function defaultCaptureScreenshot(page: Page, timeoutMs: number): Promise<Buffer> {
  return page.screenshot({
    type: 'png',
    fullPage: false,
    timeout: timeoutMs,
    animations: 'disabled',
  });
}

export async function captureScreenshotEvidence(
  page: Page,
  context: RunContext,
  options: {
    width: number;
    height: number;
    timeoutMs: number;
    captureFn?: ScreenshotCaptureFn;
  },
): Promise<CapturedScreenshot | null> {
  const captureFn = options.captureFn ?? defaultCaptureScreenshot;
  try {
    const buffer = await captureFn(page, options.timeoutMs);
    if (!buffer || buffer.byteLength === 0) {
      throw new Error('Screenshot buffer was empty.');
    }

    const artifactId = randomUUID();
    return {
      id: artifactId,
      buffer,
      width: options.width,
      height: options.height,
      capturedAt: new Date().toISOString(),
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    context.addFinding({
      module: 'screenshot',
      category: 'evidence_error',
      severity: 'high',
      title: 'Screenshot capture failed',
      description: 'The engine could not capture a viewport screenshot as evidence for this scan.',
      affectedUrl: page.url() || context.requestedUrl,
      evidence: {
        errorName: error instanceof Error ? error.name : 'ScreenshotError',
        errorMessage: message.slice(0, 1000),
      },
    });
    return null;
  }
}
