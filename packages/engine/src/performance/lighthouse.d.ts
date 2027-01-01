declare module 'lighthouse' {
  export interface LhAuditItem {
    url?: string;
    totalBytes?: number;
    wastedBytes?: number;
    wastedMs?: number;
    duration?: number;
    transferSize?: number;
    resourceSize?: number;
    startTime?: number;
    endTime?: number;
    networkRequestTime?: number;
    networkEndTime?: number;
    statusCode?: number;
    resourceType?: string;
    mimeType?: string;
    entity?: string;
    node?: { snippet?: string; selector?: string; nodeLabel?: string };
    data?: string;
    timing?: number;
  }

  export interface LhAuditResult {
    id: string;
    title: string;
    description?: string;
    score: number | null;
    scoreDisplayMode?: string;
    numericValue?: number;
    numericUnit?: string;
    displayValue?: string;
    metricSavings?: { LCP?: number; FCP?: number; TBT?: number; CLS?: number; INP?: number };
    details?: {
      type?: string;
      overallSavingsBytes?: number;
      overallSavingsMs?: number;
      items?: LhAuditItem[];
    };
  }

  export interface LhResult {
    lighthouseVersion?: string;
    userAgent?: string;
    fetchTime?: string;
    runtimeError?: { code: string; message: string };
    categories?: {
      performance?: {
        score: number | null;
        auditRefs?: Array<{ id: string; group?: string; weight: number }>;
      };
    };
    audits?: Record<string, LhAuditResult | undefined>;
  }

  export interface LhFlags {
    port: number;
    onlyCategories?: string[];
    logLevel?: 'silent' | 'error' | 'info' | 'verbose';
    output?: 'json';
    disableStorageReset?: boolean;
  }

  export interface LhConfig {
    extends?: string;
    settings?: Record<string, unknown>;
  }

  export const defaultConfig: LhConfig;
  export const desktopConfig: LhConfig;
  export default function lighthouse(
    url: string,
    flags?: LhFlags,
    config?: LhConfig,
  ): Promise<{ lhr: LhResult } | undefined>;
}
