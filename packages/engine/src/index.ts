export {
  DEFAULT_DEMO_OBSERVATION_MS,
  DEFAULT_EXTERNAL_OBSERVATION_MS,
  DEFAULT_NAVIGATION_TIMEOUT_MS,
  DEFAULT_RUN_TIMEOUT_MS,
  DEFAULT_SCREENSHOT_TIMEOUT_MS,
  DEFAULT_VIEWPORT,
  inspectPageInBrowser,
  runWebsiteScan,
  type EngineRunInput,
  type EngineRunResult,
  type SharedBrowserInspectionInput,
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
  CrawlBudget,
  type CrawlBudgetOptions,
  type CrawlBudgetStats,
} from './security/crawl-budget.js';
export {
  guardedFetch,
  type GuardedFetchFailure,
  type GuardedFetchFailureCode,
  type GuardedFetchOptions,
  type GuardedFetchResult,
  type GuardedFetchSuccess,
  type GuardedMethod,
} from './security/guarded-fetch.js';
export {
  attachBrowserSecurityGuards,
  buildBrowserLaunchOptions,
  buildHardenedChromiumArgs,
  buildHardenedFirefoxUserPrefs,
  type BrowserGuardAccountingHooks,
  type BrowserGuardOptions,
  type BrowserGuardState,
  type TransportFailureEvent,
} from './security/browser-guard.js';
export { crawlWebsite, type CrawlWebsiteInput, type CrawlWebsiteResult } from './crawl/crawler.js';
export {
  deriveCrawlScope,
  isWithinCrawlScope,
  normalizeDiscoveredUrl,
  type CrawlScope,
  type NormalizedLinkResult,
} from './crawl/url-normalizer.js';
export { evaluateLinkEligibility, isUserExcludedPath, safeLinkLabel } from './crawl/exclusions.js';
export { parseRobotsTxt, type ParsedRobotsPolicy } from './crawl/robots.js';
export { runBrokenLinkChecks } from './crawl/link-checker.js';
export {
  buildModuleCoverageSummary,
  resolveScanPlan,
  selectModuleTargetPages,
  type CandidatePageMeta,
  type PlanResolutionResult,
} from './crawl/scan-planner.js';
export {
  buildFindingGroups,
  computeFindingFingerprint,
  normalizeMessageForFingerprint,
  normalizeResourceForFingerprint,
} from './diagnostics/fingerprint.js';
export { assessFindingSeverity } from './diagnostics/severity-rules.js';
export { buildDiagnosticDetails } from './diagnostics/descriptions.js';
export {
  collectSoft404Signals,
  evaluateSoft404Candidate,
  type Soft404Signals,
} from './diagnostics/soft-404.js';
export {
  BudgetExhaustionTracker,
  budgetExhaustionKindFromReasonCode,
  budgetExhaustionTitle,
} from './diagnostics/budget-summary.js';
export {
  deriveSourceContext,
  extractStackScriptUrl,
  extractUndefinedIdentifier,
  isPlausibleScriptResource,
  isProxyTransportErrorMessage,
  isStorageOrPermissionMessage,
} from './diagnostics/rules.js';
export {
  accessibilitySummaryToModuleResult,
  buildAccessibilityRunPayload,
  type AccessibilityPageBundle,
} from './accessibility/aggregate.js';
export {
  getAxeTagsForProfile,
  getBundledAxeInfo,
  runAccessibilityCheckOnPage,
  type RunAccessibilityInput,
  type RunAccessibilityPageOutput,
} from './accessibility/runner.js';
export {
  buildAccessibilityRuleFingerprint,
  extractWcagMetadata,
  mapAxeImpactToSeverity,
  mapAxeRuleResult,
  normalizeSelectorForSubgroup,
  sanitizeHtmlExcerpt,
} from './accessibility/mapper.js';
export {
  buildResponsiveFingerprint,
  buildResponsiveOccurrence,
  buildResponsiveRunPayload,
  collectResponsivePageAnalysis,
  inspectLivePageResponsive,
  isExactPrimaryDesktopMatch,
  makeUnattemptedCell,
  normalizeResponsiveSelector,
  responsiveSummaryToModuleResult,
  runSecondaryViewportInspection,
  type InspectLivePageResponsiveInput,
  type InspectResponsiveOutput,
  type RawResponsiveObservation,
  type ResponsiveCellBundle,
  type ResponsivePageCheckResult,
  type ResponsiveScreenshotBudget,
  type RunSecondaryViewportInput,
} from './responsive/index.js';
export {
  buildCrossBrowserFingerprint,
  buildCrossBrowserRunPayload,
  buildReusedChromiumCell,
  clearBrowserAvailabilityCache,
  collectCrossBrowserBaselineSnapshot,
  compareCrossBrowserPageCells,
  createEmptyEngineMetrics,
  crossBrowserSummaryToModuleResult,
  detectBrowserAvailability,
  extractEngineObservations,
  getPlaywrightBrowserType,
  isExactDesktopBaselineMatch,
  makeUnattemptedXbCell,
  makeUnavailableXbCell,
  normalizeXbErrorSignature,
  runCrossBrowserEnginePage,
  type CrossBrowserBaselineSnapshot,
  type CrossBrowserComparisonFinding,
  type RunCrossBrowserEnginePageInput,
  type RunCrossBrowserEnginePageOutput,
} from './cross-browser/index.js';
export {
  LIGHTWEIGHT_PERF_INIT_SCRIPT,
  attachCdpSecurityGuard,
  buildPerformanceRunPayload,
  classifyResourceCategory,
  collectLightweightPerformanceCell,
  computeResourceBreakdown,
  computeSessionWindowCls,
  createPerformanceEvidenceBudget,
  detectPerformanceAvailability,
  extractLightweightObservations,
  groupPerformanceOpportunities,
  performanceSummaryToModuleResult,
  runGuardedLighthouseAudit,
  type CdpBlockedRecord,
  type CdpGuardHandle,
  type CdpGuardOptions,
  type CdpGuardStats,
  type PerformanceEvidenceBudget,
  type RawLighthouseOpportunity,
  type RunGuardedLighthouseInput,
  type RunGuardedLighthouseOutput,
} from './performance/index.js';
