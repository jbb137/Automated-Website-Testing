import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import { redactSensitiveUrl, type Finding } from '@sitelens/shared';
import { extractOriginSafe } from './rules.js';

export interface Soft404Signals {
  title: string;
  headingText: string;
  bodyTextLength: number;
  hasArticleElement: boolean;
}

const MISSING_TITLE_PATTERN =
  /\b404\b(?:\s*[-–—:|]\s*(?:not\s+found|page\s+not\s+found|error))?|^\s*page\s+not\s+found\b|^\s*not\s+found\b|page\s+doesn'?t\s+exist|no\s+longer\s+available/i;
const MISSING_HEADING_PATTERN =
  /^\s*(?:404\b|error\s*404\b|page\s+not\s+found\b|we\s+couldn'?t\s+find\s+(?:that|this)\s+page|this\s+page\s+(?:does\s+not|doesn'?t)\s+exist|nothing\s+found\b)/i;
const HELP_OR_DOCS_TITLE_PATTERN =
  /\bhow\s+to\b|\bguide\b|\bunderstanding\b|\bfixing?\b|\btroubleshoot|\bdocs?\b|\bdocumentation\b|\btutorial\b/i;

/**
 * Reads minimal DOM signals to spot potential soft-404 pages returning HTTP 200.
 * Uses a JS string expression because @sitelens/engine intentionally omits the DOM lib.
 */
export async function collectSoft404Signals(page: Page): Promise<Soft404Signals | null> {
  try {
    return (await page.evaluate(`(() => {
      const title = (document.title || '').trim().slice(0, 200);
      const h1 = document.querySelector('h1');
      const headingText = h1 ? (h1.innerText || h1.textContent || '').trim().slice(0, 200) : '';
      const mainEl = document.querySelector('main') || document.body;
      const bodyText = mainEl ? (mainEl.innerText || mainEl.textContent || '').trim() : '';
      return {
        title,
        headingText,
        bodyTextLength: bodyText.length,
        hasArticleElement: Boolean(document.querySelector('article')),
      };
    })()`)) as Soft404Signals;
  } catch {
    return null;
  }
}

/**
 * Conservative multi-signal soft-404 heuristic:
 * - Never triggers on HTTP status != 200.
 * - Never triggers on a keyword alone or on informational/docs articles discussing "404".
 * - Always classifies as `potential_issue` + `requires_manual_verification` + `low` severity.
 */
export function evaluateSoft404Candidate(
  signals: Soft404Signals | null,
  httpStatus: number | null,
  pageUrl: string,
  runId: string,
): Finding | null {
  if (!signals || httpStatus !== 200) {
    return null;
  }
  if (HELP_OR_DOCS_TITLE_PATTERN.test(signals.title)) {
    return null;
  }
  if (signals.hasArticleElement && signals.bodyTextLength >= 500) {
    return null;
  }

  const titleMatch = MISSING_TITLE_PATTERN.test(signals.title);
  const headingMatch = MISSING_HEADING_PATTERN.test(signals.headingText);
  const isShortPage = signals.bodyTextLength < 800;

  if (!(
    (titleMatch && isShortPage) ||
    (headingMatch && isShortPage) ||
    (titleMatch && headingMatch)
  )) {
    return null;
  }

  const redactedUrl = redactSensitiveUrl(pageUrl);
  return {
    id: randomUUID(),
    runId,
    module: 'soft-404',
    category: 'soft_404_suspected',
    classification: 'potential_issue',
    severity: 'low',
    severityReason:
      'HTTP 200 page contains missing-content signals; requires manual verification before treating as broken.',
    confidence: 'requires_manual_verification',
    fingerprint: null,
    sourceOrigin: extractOriginSafe(redactedUrl),
    sourceResource: redactedUrl,
    pageUrl: redactedUrl,
    frameContext: 'main',
    isThirdPartySource: false,
    diagnostic: null,
    title: 'Suspected soft-404 page (HTTP 200)',
    description: `Page returned HTTP 200 OK but title/heading ("${signals.title || signals.headingText}") and short body (${signals.bodyTextLength} chars) suggest missing content.`,
    affectedUrl: redactedUrl,
    evidence: {
      httpStatus: 200,
      title: signals.title,
      headingText: signals.headingText,
      bodyTextLength: signals.bodyTextLength,
      isConfirmedSiteDefect: false,
    },
    groupingReason: null,
    relatedEvents: [],
    isConfirmedSiteDefect: false,
    timestamp: new Date().toISOString(),
    screenshotArtifactId: null,
  };
}
