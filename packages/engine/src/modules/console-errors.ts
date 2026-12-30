import type { ConsoleMessage, Page } from 'playwright';
import { redactSensitiveUrl, sanitizeEvidenceText, type FrameContext } from '@sitelens/shared';
import type { RunContext } from '../context.js';
import { deriveSourceContext } from '../diagnostics/rules.js';
import type { CheckModule } from './index.js';

interface CapturedConsoleError {
  text: string;
  url: string;
  pageUrl: string;
  sourceOrigin: string | null;
  sourceResource: string | null;
  frameContext: FrameContext;
  isThirdPartySource: boolean;
  sourceAttribution: 'explicit_location' | 'stack_frame' | 'frame_url' | 'page_fallback';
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
        const pageUrl = page.url() || context.requestedUrl;
        const explicitUrl = location.url ? location.url : null;
        const source = deriveSourceContext({
          explicitSourceUrl: explicitUrl,
          pageUrl,
        });

        captured.push({
          text: sanitizeEvidenceText(msg.text().slice(0, 2000)),
          url: redactSensitiveUrl(explicitUrl ?? pageUrl),
          pageUrl: redactSensitiveUrl(pageUrl),
          sourceOrigin: source.sourceOrigin,
          sourceResource: source.sourceResource,
          frameContext: source.frameContext,
          isThirdPartySource: source.isThirdPartySource,
          sourceAttribution: source.sourceAttribution,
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
          pageUrl: entry.pageUrl,
          sourceOrigin: entry.sourceOrigin,
          sourceResource: entry.sourceResource,
          frameContext: entry.frameContext,
          isThirdPartySource: entry.isThirdPartySource,
          timestamp: entry.timestamp,
          evidence: {
            consoleType: 'error',
            message: entry.text,
            sourceAttribution: entry.sourceAttribution,
            sourceOrigin: entry.sourceOrigin,
            isThirdPartySource: entry.isThirdPartySource,
            frameContext: entry.frameContext,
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
