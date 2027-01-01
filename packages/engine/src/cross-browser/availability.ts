import { existsSync } from 'node:fs';
import { chromium, firefox, webkit, type BrowserType } from 'playwright';
import {
  ALL_BROWSER_ENGINES,
  CROSS_BROWSER_ENGINE_META,
  type BrowserEngineAvailability,
  type BrowserEngineId,
} from '@sitelens/shared';

export function getPlaywrightBrowserType(engine: BrowserEngineId): BrowserType {
  if (engine === 'firefox') return firefox;
  if (engine === 'webkit') return webkit;
  return chromium;
}

const availabilityCache = new Map<
  BrowserEngineId,
  { checkedAtMs: number; value: BrowserEngineAvailability }
>();
const CACHE_TTL_MS = 60_000;

export function clearBrowserAvailabilityCache(): void {
  availabilityCache.clear();
}

/**
 * Checks whether Playwright-managed Chromium, Firefox, and WebKit binaries are installed and
 * launchable locally — never downloading browsers automatically during scans or health probes.
 */
export async function detectBrowserAvailability(
  options: {
    engines?: readonly BrowserEngineId[];
    probeLaunch?: boolean;
    bypassCache?: boolean;
  } = {},
): Promise<BrowserEngineAvailability[]> {
  const engines = options.engines ?? ALL_BROWSER_ENGINES;
  const probeLaunch = options.probeLaunch ?? false;
  const results: BrowserEngineAvailability[] = [];

  for (const engine of engines) {
    const cached = availabilityCache.get(engine);
    if (
      !options.bypassCache &&
      !probeLaunch &&
      cached &&
      Date.now() - cached.checkedAtMs < CACHE_TTL_MS
    ) {
      results.push(cached.value);
      continue;
    }

    const meta = CROSS_BROWSER_ENGINE_META[engine];
    const bt = getPlaywrightBrowserType(engine);
    let executableExists: boolean;
    try {
      const exePath = bt.executablePath();
      executableExists = Boolean(exePath && existsSync(exePath));
    } catch {
      executableExists = false;
    }

    if (!executableExists) {
      const value: BrowserEngineAvailability = {
        engine,
        label: meta.label,
        status: 'not_installed',
        version: null,
        executableExists: false,
        message: `${meta.label} browser binary is not installed for the current Playwright version.`,
        installCommand: meta.installCommand,
        scopeNote: meta.scopeNote,
      };
      availabilityCache.set(engine, { checkedAtMs: Date.now(), value });
      results.push(value);
      continue;
    }

    if (!probeLaunch) {
      const value: BrowserEngineAvailability = {
        engine,
        label: meta.label,
        status: 'available',
        version: cached?.value.version ?? null,
        executableExists: true,
        message: `${meta.label} binary is installed locally and ready to launch.`,
        installCommand: meta.installCommand,
        scopeNote: meta.scopeNote,
      };
      availabilityCache.set(engine, { checkedAtMs: Date.now(), value });
      results.push(value);
      continue;
    }

    let browser = null;
    try {
      browser = await bt.launch({ headless: true, timeout: 10_000 });
      const version = browser.version();
      const value: BrowserEngineAvailability = {
        engine,
        label: meta.label,
        status: 'available',
        version,
        executableExists: true,
        message: `${meta.label} ${version} launched cleanly.`,
        installCommand: meta.installCommand,
        scopeNote: meta.scopeNote,
      };
      availabilityCache.set(engine, { checkedAtMs: Date.now(), value });
      results.push(value);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      const isUnsupported = /host system is missing dependencies|unsupported|not supported/i.test(
        msg,
      );
      const value: BrowserEngineAvailability = {
        engine,
        label: meta.label,
        status: isUnsupported ? 'unsupported_host' : 'launch_failed',
        version: null,
        executableExists: true,
        message: `${meta.label} failed to launch: ${msg.slice(0, 260)}`,
        installCommand: meta.installCommand,
        scopeNote: meta.scopeNote,
      };
      availabilityCache.set(engine, { checkedAtMs: Date.now(), value });
      results.push(value);
    } finally {
      if (browser) await browser.close().catch(() => undefined);
    }
  }

  return results;
}
