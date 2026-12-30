import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import { redactSensitiveUrl, type Finding } from '@sitelens/shared';
import { extractOriginSafe } from './rules.js';

export interface Soft404Signals {
  title: string;
  headingText: string;
  bodyTextLength: number;
  bodySnippet?: string;
  hasArticleElement: boolean;
}

const MISSING_TITLE_PATTERN =
  /^\s*(?:error\s*)?404(?:\s*[-–—:|]\s*(?:page\s+)?not\s+found|\s+not\s+found|\s+error)?\s*$|^\s*page\s+not\s+found\b|^\s*not\s+found\s*(?:[-–—:|]|$)|\b404\s+(?:page\s+)?not\s+found\b|\bpage\s+doesn'?t\s+exist\b|\bno\s+longer\s+available\b|\bwe\s+couldn'?t\s+find\s+(?:that|this)\s+page\b/i;
const MISSING_HEADING_PATTERN =
  /^\s*(?:404(?:\s|$|[-–—:|])|error\s*404\b|page\s+not\s+found\b|we\s+couldn'?t\s+find\s+(?:that|this)\s+page|this\s+page\s+(?:does\s+not|doesn'?t)\s+exist|nothing\s+found\b|the\s+page\s+you\s+(?:are\s+looking\s+for|requested)\s+(?:could\s+not|can'?t)\s+be\s+found)/i;
const MISSING_BODY_PHRASE_PATTERN =
  /page\s+(?:you\s+(?:are\s+looking\s+for|requested)\s+)?(?:could\s+not|can'?t)\s+be\s+found|this\s+page\s+(?:does\s+not|doesn'?t)\s+exist|page\s+has\s+been\s+(?:moved|removed|deleted)|sorry[,.]?\s+(?:we\s+)?couldn'?t\s+find|no\s+longer\s+exists|return\s+to\s+(?:the\s+)?home\s*page/i;
const HELP_OR_DOCS_TITLE_PATTERN =
  /\bhow\s+to\b|\bguide\b|\bunderstanding\b|\bfixing?\b|\btroubleshoot|\bdocs?\b|\bdocumentation\b|\btutorial\b|\bfallback\b|\bstatus\s+codes?\b|\bhttp\s+404\b|\breference\b|\bexplained\b/i;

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
      const bodyText = mainEl ? (mainEl.innerText || mainEl.textContent || '').trim().slice(0, 4000) : '';
      return {
        title,
        headingText,
        bodyTextLength: bodyText.length,
        bodySnippet: bodyText.slice(0, 800),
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
 * - Never triggers on an isolated keyword/number (e.g. "HEAD 404 Fallback OK") or short page alone.
 * - Requires at least two independent missing-page signals AND skips blank/incomplete renders and docs.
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
  // Incomplete or blank pages caused by scanner limits are NOT soft 404s.
  if (signals.bodyTextLength < 25) {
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
  const bodySnippet = signals.bodySnippet ?? '';
  const bodyPhraseMatch = MISSING_BODY_PHRASE_PATTERN.test(bodySnippet);
  const isShortPage = signals.bodyTextLength < 800;

  const strongCombination =
    (titleMatch && headingMatch) ||
    (headingMatch && bodyPhraseMatch && isShortPage) ||
    (titleMatch && bodyPhraseMatch && isShortPage);

  if (!strongCombination) {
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
