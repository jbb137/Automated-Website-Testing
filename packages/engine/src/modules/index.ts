import type { Page } from 'playwright';
import type { RunContext } from '../context.js';
import { createConsoleErrorsModule } from './console-errors.js';
import { createNetworkFailuresModule } from './network-failures.js';
import { createPageErrorsModule } from './page-errors.js';

export interface CheckModule {
  readonly name: string;
  attach(page: Page, context: RunContext): void;
  finalize(context: RunContext): void;
}

export function createDefaultCheckModules(): CheckModule[] {
  // Network listener runs finalize first (findings added live), then console-errors
  // deduplicates Chromium's synthetic "Failed to load resource" log if a matching
  // network/HTTP finding was already recorded for that URL.
  return [createNetworkFailuresModule(), createPageErrorsModule(), createConsoleErrorsModule()];
}
