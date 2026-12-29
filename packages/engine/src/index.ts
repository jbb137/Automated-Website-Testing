export {
  DEFAULT_DEMO_OBSERVATION_MS,
  DEFAULT_EXTERNAL_OBSERVATION_MS,
  DEFAULT_NAVIGATION_TIMEOUT_MS,
  DEFAULT_RUN_TIMEOUT_MS,
  DEFAULT_SCREENSHOT_TIMEOUT_MS,
  DEFAULT_VIEWPORT,
  runWebsiteScan,
  type EngineRunInput,
  type EngineRunResult,
  type UrlPolicyMode,
} from './runner.js';
export { createRunContext, type PendingFindingInput, type RunContext } from './context.js';
export {
  correlateAndClassifyRun,
  type CorrelateRunInput,
  type CorrelateRunOutput,
  type PolicyBlockRecord,
} from './correlation.js';
export { assessPngScreenshotBuffer, collectRenderSignals } from './modules/render-assessment.js';
export { createDefaultCheckModules, type CheckModule } from './modules/index.js';
export type { CapturedScreenshot, ScreenshotCaptureFn } from './modules/screenshot.js';
export {
  classifyIpAddress,
  defaultDnsLookup,
  isDisallowedHostname,
  resolveAndValidateHost,
  validateExternalUrlWithDns,
  type DnsAddressRecord,
  type DnsLookupFn,
  type HostValidationResult,
  type IpClassification,
  type UrlValidationOptions,
  type ValidatedExternalUrlResult,
} from './security/ip-check.js';
export {
  startGuardProxy,
  type GuardProxyHandle,
  type GuardProxyOptions,
  type GuardProxyStats,
  type PolicyBlockEvent,
} from './security/guard-proxy.js';
export {
  attachBrowserSecurityGuards,
  buildHardenedChromiumArgs,
  type BrowserGuardOptions,
  type BrowserGuardState,
} from './security/browser-guard.js';
