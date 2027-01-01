export {
  clearBrowserAvailabilityCache,
  detectBrowserAvailability,
  getPlaywrightBrowserType,
} from './availability.js';
export {
  buildCrossBrowserFingerprint,
  compareCrossBrowserPageCells,
  extractEngineObservations,
  normalizeXbErrorSignature,
  type CrossBrowserComparisonFinding,
} from './checks.js';
export { buildCrossBrowserRunPayload, crossBrowserSummaryToModuleResult } from './aggregate.js';
export {
  buildReusedChromiumCell,
  collectCrossBrowserBaselineSnapshot,
  createEmptyEngineMetrics,
  isExactDesktopBaselineMatch,
  makeUnattemptedXbCell,
  makeUnavailableXbCell,
  runCrossBrowserEnginePage,
  type CrossBrowserBaselineSnapshot,
  type RunCrossBrowserEnginePageInput,
  type RunCrossBrowserEnginePageOutput,
} from './runner.js';
