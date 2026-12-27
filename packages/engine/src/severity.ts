import type { FindingSeverity } from '@sitelens/shared';

export function severityForMainDocumentStatus(status: number): FindingSeverity {
  if (status >= 400) {
    return 'critical';
  }
  return 'info';
}

export function severityForSubresourceStatus(status: number): FindingSeverity {
  if (status >= 500) {
    return 'high';
  }
  return 'medium';
}

export function severityForNetworkFailure(resourceType: string): FindingSeverity {
  if (
    resourceType === 'document' ||
    resourceType === 'script' ||
    resourceType === 'fetch' ||
    resourceType === 'xhr'
  ) {
    return 'high';
  }
  return 'medium';
}
