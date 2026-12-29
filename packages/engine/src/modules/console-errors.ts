import type { ConsoleMessage, Page } from 'playwright';
import { redactSensitiveUrl, sanitizeEvidenceText } from '@sitelens/shared';
import type { RunContext } from '../context.js';
import type { CheckModule } from './index.js';

interface CapturedConsoleError {
  text: string;
  url: string;
  lineNumber: number;
  columnNumber: number;
  timestamp: string;
}

const SYNTHETIC_RESOURCE_ERROR_PREFIX = 'Failed to load resource:';

export function createConsoleErrorsModule(): CheckModule {
  const captured: CapturedConsoleError[] = [];

  return {
    name: 'console-errors',
    attach(page: Page, context: RunContext): void {
      page.on('console', (msg: ConsoleMessage) => {
        if (msg.type() !== 'error') {
          return;
        }
        const location = msg.location();
        captured.push({
          text: sanitizeEvidenceText(msg.text().slice(0, 2000)),
          url: redactSensitiveUrl(location.url || context.requestedUrl),
          lineNumber: location.lineNumber,
          columnNumber: location.columnNumber,
          timestamp: new Date().toISOString(),
        });
      });
    },
    finalize(context: RunContext): void {
      for (const entry of captured) {
        // Chromium emits a duplicate console error for failed HTTP/network/blocked resources.
        // Skip it only when network-failures or policy-guard already recorded that exact URL.
        const isDuplicateResourceError =
          entry.text.startsWith(SYNTHETIC_RESOURCE_ERROR_PREFIX) &&
          (context.hasNetworkErrorForUrl(entry.url) || context.hasPolicyBlockForUrl(entry.url));

        if (isDuplicateResourceError) {
          continue;
        }

        context.addFinding({
          module: 'console-errors',
          category: 'console_error',
          severity: 'medium',
          title: 'Browser console error logged',
          description: entry.text,
          affectedUrl: entry.url,
          timestamp: entry.timestamp,
          evidence: {
            consoleType: 'error',
            message: entry.text,
            location: {
              url: entry.url,
              lineNumber: entry.lineNumber,
              columnNumber: entry.columnNumber,
            },
          },
        });
      }
    },
  };
}
