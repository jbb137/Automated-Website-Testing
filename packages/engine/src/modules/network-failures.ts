import type { Page, Request, Response } from 'playwright';
import type { RunContext } from '../context.js';
import { severityForNetworkFailure, severityForSubresourceStatus } from '../severity.js';
import type { CheckModule } from './index.js';

export function createNetworkFailuresModule(): CheckModule {
  return {
    name: 'network-failures',
    attach(page: Page, context: RunContext): void {
      page.on('response', (response: Response) => {
        const status = response.status();
        if (status < 400) {
          return;
        }

        const request = response.request();
        const resourceType = request.resourceType();
        const url = response.url();

        // Main document HTTP >= 400 is reported by page-load to avoid double counting.
        if (resourceType === 'document' && request.frame() === page.mainFrame()) {
          context.markNetworkErrorUrl(url);
          return;
        }

        context.markNetworkErrorUrl(url);
        const statusText = response.statusText();

        context.addFinding({
          module: 'network-failures',
          category: 'http_error',
          severity: severityForSubresourceStatus(status),
          title: `HTTP ${status} error on ${resourceType} resource`,
          description: `Request to ${url} returned HTTP ${status}${statusText ? ` ${statusText}` : ''}.`,
          affectedUrl: url,
          evidence: {
            kind: 'http_response',
            method: request.method(),
            resourceType,
            httpStatus: status,
            statusText,
          },
        });
      });

      page.on('requestfailed', (request: Request) => {
        const resourceType = request.resourceType();
        const url = request.url();
        const errorText = request.failure()?.errorText ?? 'Unknown transport failure';

        context.markNetworkErrorUrl(url);

        context.addFinding({
          module: 'network-failures',
          category: 'network_failure',
          severity: severityForNetworkFailure(resourceType),
          title: `Network request failed (${resourceType})`,
          description: `Transport-level request failure for ${url}: ${errorText}.`,
          affectedUrl: url,
          evidence: {
            kind: 'transport_failure',
            method: request.method(),
            resourceType,
            errorText,
          },
        });
      });
    },
    finalize(): void {
      // Network events are recorded immediately as they occur.
    },
  };
}
