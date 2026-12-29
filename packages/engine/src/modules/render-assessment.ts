import { inflateSync } from 'node:zlib';
import type { Page } from 'playwright';
import type { RenderSignals, ScreenshotAssessment } from '@sitelens/shared';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CHALLENGE_TEXT_PATTERNS: readonly { label: string; pattern: RegExp }[] = [
  { label: 'captcha_prompt', pattern: /\bcaptcha\b/i },
  { label: 'human_verification', pattern: /verify (?:that )?you are (?:a )?human/i },
  { label: 'browser_check', pattern: /checking your browser|just a moment\.\.\./i },
  { label: 'robot_check', pattern: /robot check|enter the characters you see below/i },
  { label: 'automated_access_notice', pattern: /automated access|unusual traffic/i },
  { label: 'waf_interstitial', pattern: /attention required!?\s*\|?\s*cloudflare|ddos-guard/i },
];

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Inspects an 8-bit RGB/RGBA non-interlaced PNG using built-in node:zlib to detect
 * whether nearly all sampled pixels are uniform (e.g., blank white/gray canvas).
 * Never treats uniformity alone as a website defect; it is strictly a diagnostic signal.
 */
export function assessPngScreenshotBuffer(buffer: Buffer | null): ScreenshotAssessment {
  if (!buffer || buffer.byteLength === 0) {
    return 'unavailable';
  }
  if (buffer.byteLength < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'unknown';
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= buffer.byteLength) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.byteLength) {
      return 'unknown';
    }

    if (type === 'IHDR' && length >= 13) {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8] ?? 0;
      colorType = buffer[dataStart + 9] ?? 0;
      interlace = buffer[dataStart + 12] ?? 0;
    } else if (type === 'IDAT') {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (
    width <= 0 ||
    height <= 0 ||
    bitDepth !== 8 ||
    interlace !== 0 ||
    bpp === 0 ||
    idatChunks.length === 0
  ) {
    return 'unknown';
  }

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idatChunks));
  } catch {
    return 'unknown';
  }

  const stride = width * bpp;
  if (raw.byteLength < (stride + 1) * height) {
    return 'unknown';
  }

  const previousRow = new Uint8Array(stride);
  const currentRow = new Uint8Array(stride);
  const yStep = Math.max(1, Math.floor(height / 32));
  const xStep = Math.max(1, Math.floor(width / 32));

  let refR = -1;
  let refG = -1;
  let refB = -1;
  let sampled = 0;
  let matching = 0;

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filterType = raw[rowStart] ?? 0;

    for (let i = 0; i < stride; i += 1) {
      const x = raw[rowStart + 1 + i] ?? 0;
      const a = i >= bpp ? (currentRow[i - bpp] ?? 0) : 0;
      const b = previousRow[i] ?? 0;
      const c = i >= bpp ? (previousRow[i - bpp] ?? 0) : 0;

      let value = x;
      if (filterType === 1) value = (x + a) & 0xff;
      else if (filterType === 2) value = (x + b) & 0xff;
      else if (filterType === 3) value = (x + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) value = (x + paethPredictor(a, b, c)) & 0xff;

      currentRow[i] = value;
    }

    if (y % yStep === 0) {
      for (let px = 0; px < width; px += xStep) {
        const idx = px * bpp;
        const r = currentRow[idx] ?? 0;
        const g = currentRow[idx + 1] ?? 0;
        const bl = currentRow[idx + 2] ?? 0;
        if (refR === -1) {
          refR = r;
          refG = g;
          refB = bl;
        }
        sampled += 1;
        if (Math.abs(r - refR) <= 4 && Math.abs(g - refG) <= 4 && Math.abs(bl - refB) <= 4) {
          matching += 1;
        }
      }
    }

    previousRow.set(currentRow);
  }

  if (sampled === 0) {
    return 'unknown';
  }
  return matching / sampled >= 0.992 ? 'minimal_or_blank' : 'rendered';
}

export async function collectRenderSignals(
  page: Page,
  screenshotBuffer: Buffer | null,
): Promise<RenderSignals> {
  const screenshotAssessment = assessPngScreenshotBuffer(screenshotBuffer);

  try {
    const domSnapshot = (await page.evaluate(`(() => {
      const body = document.body;
      const title = document.title || '';
      const text = body ? (body.innerText || body.textContent || '').trim() : '';
      const elements = body ? body.querySelectorAll('*') : [];
      let visibleElementCount = 0;
      const maxCheck = Math.min(elements.length, 400);
      for (let i = 0; i < maxCheck; i += 1) {
        const el = elements[i];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          visibleElementCount += 1;
        }
      }

      const hasChallengeDom = Boolean(
        document.querySelector(
          '[id*="captcha" i], [class*="captcha" i], [src*="challenge-platform" i], [src*="turnstile" i], [src*="recaptcha" i], [id*="challenge-running" i], [action*="validateCaptcha" i]',
        ),
      );

      return {
        title: title.slice(0, 300),
        textSample: text.slice(0, 2000),
        textLength: text.length,
        visibleElementCount,
        hasBodyContent: text.length > 0 || visibleElementCount > 0,
        hasChallengeDom,
      };
    })()`)) as {
      title: string;
      textSample: string;
      textLength: number;
      visibleElementCount: number;
      hasBodyContent: boolean;
      hasChallengeDom: boolean;
    };

    const combinedText = `${domSnapshot.title}\n${domSnapshot.textSample}`;
    const suspectedChallengeSignals: string[] = [];
    for (const entry of CHALLENGE_TEXT_PATTERNS) {
      if (entry.pattern.test(combinedText)) {
        suspectedChallengeSignals.push(entry.label);
      }
    }
    if (domSnapshot.hasChallengeDom) {
      suspectedChallengeSignals.push('challenge_dom_element');
    }

    return {
      textLength: domSnapshot.textLength,
      visibleElementCount: domSnapshot.visibleElementCount,
      hasBodyContent: domSnapshot.hasBodyContent,
      suspectedChallengeSignals,
      screenshotAssessment,
    };
  } catch {
    return {
      textLength: 0,
      visibleElementCount: 0,
      hasBodyContent: false,
      suspectedChallengeSignals: [],
      screenshotAssessment,
    };
  }
}
