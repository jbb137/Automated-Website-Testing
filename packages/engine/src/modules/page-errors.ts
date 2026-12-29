import type { Page } from 'playwright';
import { redactSensitiveUrl, sanitizeEvidenceText } from '@sitelens/shared';
import type { RunContext } from '../context.js';
import type { CheckModule } from './index.js';

export function createPageErrorsModule(): CheckModule {
  return {
    name: 'page-errors',
    attach(page: Page, context: RunContext): void {
      page.on('pageerror', (error: Error) => {
        const message = sanitizeEvidenceText(error.message || String(error));
        const stackSnippet = error.stack
          ? sanitizeEvidenceText(error.stack.split('\n').slice(0, 8).join('\n'))
          : null;

        context.addFinding({
          module: 'page-errors',
          category: 'uncaught_exception',
          severity: 'high',
          title: `Uncaught JavaScript exception: ${error.name || 'Error'}`,
          description: message.slice(0, 1000),
          affectedUrl: redactSensitiveUrl(page.url() || context.requestedUrl),
          evidence: {
            errorName: error.name || 'Error',
            errorMessage: message.slice(0, 2000),
            stackSnippet,
          },
        });
      });
    },
    finalize(): void {
      // Exceptions are recorded immediately as they occur.
    },
  };
}
