import type { Page, Response } from 'playwright';
import type { PageLoadSummary } from '@sitelens/shared';
import type { RunContext } from '../context.js';
import { severityForMainDocumentStatus } from '../severity.js';

export interface PageLoadOutcome {
  summary: PageLoadSummary;
}

export async function runPageLoadCheck(
  page: Page,
  context: RunContext,
  timeoutMs: number,
): Promise<PageLoadOutcome> {
  const startTime = Date.now();
  let mainResponse: Response | null;

  try {
    mainResponse = await page.goto(context.requestedUrl, {
      waitUntil: 'load',
      timeout: timeoutMs,
    });
  } catch (error: unknown) {
    const loadDurationMs = Date.now() - startTime;
    const message = error instanceof Error ? error.message : String(error);

    context.addFinding({
      module: 'page-load',
      category: 'navigation',
      severity: 'critical',
      title: 'Page failed to load',
      description: `Browser navigation to ${context.requestedUrl} did not complete successfully.`,
      affectedUrl: context.requestedUrl,
      evidence: {
        errorName: error instanceof Error ? error.name : 'NavigationError',
        errorMessage: message.slice(0, 1000),
        timeoutMs,
      },
    });

    return {
      summary: {
        requestedUrl: context.requestedUrl,
        finalUrl: null,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle: null,
        loadDurationMs,
      },
    };
  }

  const loadDurationMs = Date.now() - startTime;
  const httpStatus = mainResponse ? mainResponse.status() : null;
  const finalUrl = page.url();
  let pageTitle: string | null;

  try {
    pageTitle = await page.title();
  } catch {
    pageTitle = null;
  }

  if (httpStatus === null) {
    context.addFinding({
      module: 'page-load',
      category: 'navigation',
      severity: 'critical',
      title: 'Missing main document HTTP response',
      description:
        'Navigation completed without an observable HTTP response for the main document.',
      affectedUrl: finalUrl,
      evidence: {
        loadDurationMs,
      },
    });
    return {
      summary: {
        requestedUrl: context.requestedUrl,
        finalUrl,
        navigationSucceeded: false,
        httpStatus: null,
        pageTitle,
        loadDurationMs,
      },
    };
  }

  if (httpStatus >= 400) {
    context.markNetworkErrorUrl(finalUrl);
    context.addFinding({
      module: 'page-load',
      category: 'navigation',
      severity: severityForMainDocumentStatus(httpStatus),
      title: `Main document returned HTTP ${httpStatus}`,
      description:
        `The requested page responded with HTTP status ${httpStatus} ${mainResponse?.statusText() ?? ''}.`.trim(),
      affectedUrl: finalUrl,
      evidence: {
        httpStatus,
        statusText: mainResponse?.statusText() ?? '',
        resourceType: 'document',
      },
    });
  }

  return {
    summary: {
      requestedUrl: context.requestedUrl,
      finalUrl,
      navigationSucceeded: httpStatus < 400,
      httpStatus,
      pageTitle,
      loadDurationMs,
    },
  };
}
