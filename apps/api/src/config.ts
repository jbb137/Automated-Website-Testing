import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DEMO_SITE_ORIGIN,
  DEFAULT_EXTERNAL_SCAN_LIMITS,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';

export const API_VERSION = '0.5.0-phase3b11';

export interface ApiConfig {
  host: string;
  port: number;
  demoSiteOrigin: string;
  dataDir: string;
  allowedOrigins: readonly string[];
  navigationTimeoutMs: number;
  screenshotTimeoutMs: number;
  runTimeoutMs: number;
  externalScanEnabled: boolean;
  siteCrawlEnabled: boolean;
  externalScanLimits: ScanLimitsSnapshot;
}

function resolveDefaultDataDir(): string {
  const currentDir = fileURLToPath(new URL('.', import.meta.url));
  // apps/api/src or apps/api/dist -> repository root /data
  return resolve(currentDir, '..', '..', '..', 'data');
}

export function loadApiConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  const port = Number(process.env.API_PORT ?? '3001');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid API_PORT value: ${process.env.API_PORT}`);
  }

  return {
    host: overrides.host ?? process.env.API_HOST ?? '127.0.0.1',
    port: overrides.port ?? port,
    demoSiteOrigin:
      overrides.demoSiteOrigin ?? process.env.DEMO_SITE_ORIGIN ?? DEFAULT_DEMO_SITE_ORIGIN,
    dataDir: overrides.dataDir ?? process.env.SITELENS_DATA_DIR ?? resolveDefaultDataDir(),
    allowedOrigins: overrides.allowedOrigins ?? [
      'http://127.0.0.1:5173',
      'http://localhost:5173',
      'http://127.0.0.1:4173',
      'http://localhost:4173',
    ],
    navigationTimeoutMs: overrides.navigationTimeoutMs ?? 15_000,
    screenshotTimeoutMs: overrides.screenshotTimeoutMs ?? 10_000,
    runTimeoutMs: overrides.runTimeoutMs ?? 45_000,
    externalScanEnabled: overrides.externalScanEnabled ?? true,
    siteCrawlEnabled: overrides.siteCrawlEnabled ?? true,
    externalScanLimits: overrides.externalScanLimits ?? {
      navigationTimeoutMs: DEFAULT_EXTERNAL_SCAN_LIMITS.navigationTimeoutMs,
      observationWindowMs: DEFAULT_EXTERNAL_SCAN_LIMITS.observationWindowMs,
      runTimeoutMs: DEFAULT_EXTERNAL_SCAN_LIMITS.runTimeoutMs,
      maxRedirects: DEFAULT_EXTERNAL_SCAN_LIMITS.maxRedirects,
      maxRequests: DEFAULT_EXTERNAL_SCAN_LIMITS.maxRequests,
      maxTransferBytes: DEFAULT_EXTERNAL_SCAN_LIMITS.maxTransferBytes,
      allowedMethods: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods],
      allowedPorts: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
    },
  };
}
