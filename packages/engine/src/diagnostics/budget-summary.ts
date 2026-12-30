import {
  redactSensitiveUrl,
  sanitizeEvidenceText,
  type BudgetExhaustionKind,
  type BudgetExhaustionSummary,
} from '@sitelens/shared';

const MAX_AFFECTED_PAGES = 10;
const MAX_SAMPLE_RESOURCES = 15;

export interface RecordBudgetExhaustionInput {
  kind: BudgetExhaustionKind;
  configuredMax: number;
  countedUsage: number;
  affectedPageUrl?: string | null;
  resourceUrl?: string | null;
  timestamp?: string;
  impactSummary: string;
}

interface MutableBucket {
  kind: BudgetExhaustionKind;
  configuredMax: number;
  countedUsage: number;
  blockedAttempts: number;
  firstAffectedPage: string | null;
  affectedPages: string[];
  affectedPagesSet: Set<string>;
  sampleResources: string[];
  sampleResourcesSet: Set<string>;
  firstTimestamp: string;
  latestTimestamp: string;
  impactSummary: string;
}

/**
 * Aggregates scan-wide resource budget exhaustions into one summary per budget category
 * while preserving accurate attempt counts and bounded representative evidence.
 */
export class BudgetExhaustionTracker {
  private readonly buckets = new Map<BudgetExhaustionKind, MutableBucket>();

  record(input: RecordBudgetExhaustionInput): BudgetExhaustionSummary {
    const now = input.timestamp ?? new Date().toISOString();
    const redactedPage = input.affectedPageUrl ? redactSensitiveUrl(input.affectedPageUrl) : null;
    const redactedResource = input.resourceUrl ? redactSensitiveUrl(input.resourceUrl) : null;
    const existing = this.buckets.get(input.kind);

    if (!existing) {
      const bucket: MutableBucket = {
        kind: input.kind,
        configuredMax: input.configuredMax,
        countedUsage: input.countedUsage,
        blockedAttempts: 1,
        firstAffectedPage: redactedPage,
        affectedPages: redactedPage ? [redactedPage] : [],
        affectedPagesSet: new Set(redactedPage ? [redactedPage] : []),
        sampleResources: redactedResource ? [redactedResource] : [],
        sampleResourcesSet: new Set(redactedResource ? [redactedResource] : []),
        firstTimestamp: now,
        latestTimestamp: now,
        impactSummary: sanitizeEvidenceText(input.impactSummary),
      };
      this.buckets.set(input.kind, bucket);
      return this.toSummary(bucket);
    }

    existing.countedUsage = Math.max(existing.countedUsage, input.countedUsage);
    existing.blockedAttempts += 1;
    existing.latestTimestamp = now;
    if (!existing.firstAffectedPage && redactedPage) {
      existing.firstAffectedPage = redactedPage;
    }
    if (redactedPage && !existing.affectedPagesSet.has(redactedPage)) {
      existing.affectedPagesSet.add(redactedPage);
      if (existing.affectedPages.length < MAX_AFFECTED_PAGES) {
        existing.affectedPages.push(redactedPage);
      }
    }
    if (redactedResource && !existing.sampleResourcesSet.has(redactedResource)) {
      existing.sampleResourcesSet.add(redactedResource);
      if (existing.sampleResources.length < MAX_SAMPLE_RESOURCES) {
        existing.sampleResources.push(redactedResource);
      }
    }
    return this.toSummary(existing);
  }

  has(kind: BudgetExhaustionKind): boolean {
    return this.buckets.has(kind);
  }

  getAll(): BudgetExhaustionSummary[] {
    return Array.from(this.buckets.values()).map((bucket) => this.toSummary(bucket));
  }

  private toSummary(bucket: MutableBucket): BudgetExhaustionSummary {
    return {
      kind: bucket.kind,
      configuredMax: bucket.configuredMax,
      countedUsage: bucket.countedUsage,
      blockedAttempts: bucket.blockedAttempts,
      firstAffectedPage: bucket.firstAffectedPage,
      affectedPages: [...bucket.affectedPages],
      sampleResources: [...bucket.sampleResources],
      firstTimestamp: bucket.firstTimestamp,
      latestTimestamp: bucket.latestTimestamp,
      impactSummary: bucket.impactSummary,
    };
  }
}

export function budgetExhaustionKindFromReasonCode(
  reasonCode: string,
): BudgetExhaustionKind | null {
  switch (reasonCode) {
    case 'REQUEST_LIMIT_EXCEEDED':
      return 'request_limit';
    case 'TRANSFER_LIMIT_EXCEEDED':
      return 'byte_limit';
    case 'TIME_LIMIT_REACHED':
      return 'time_limit';
    case 'SCREENSHOT_STORAGE_LIMIT_REACHED':
      return 'screenshot_limit';
    case 'DISCOVERED_URL_LIMIT_REACHED':
      return 'url_inventory_limit';
    case 'QUEUE_SIZE_LIMIT_REACHED':
      return 'queue_size_limit';
    case 'LINK_CHECK_LIMIT_REACHED':
      return 'link_check_limit';
    default:
      return null;
  }
}

export function budgetExhaustionTitle(kind: BudgetExhaustionKind): string {
  switch (kind) {
    case 'request_limit':
      return 'Outgoing request budget exhausted';
    case 'byte_limit':
      return 'Transfer byte budget exhausted';
    case 'time_limit':
      return 'Scan duration budget exhausted';
    case 'screenshot_limit':
      return 'Screenshot storage budget exhausted';
    case 'url_inventory_limit':
      return 'Discovered URL inventory limit reached';
    case 'queue_size_limit':
      return 'Pending crawl queue limit reached';
    case 'link_check_limit':
      return 'Unique link-check budget exhausted';
  }
}
