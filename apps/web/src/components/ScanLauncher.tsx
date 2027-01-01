import {
  Accessibility,
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Gauge,
  Globe,
  Loader2,
  MonitorSmartphone,
  Network,
  Play,
  ShieldCheck,
  Square,
} from 'lucide-react';
import {
  A11Y_MULTI_PAGE_DEMO_TARGET,
  CRAWL_PRESET_LIMITS,
  EXCLUDED_PATH_MAX_COUNT,
  ExcludedPathSchema,
  ALL_BROWSER_ENGINES,
  ALL_PERFORMANCE_PROFILES,
  CROSS_BROWSER_ENGINE_META,
  HEAVY_MULTI_PAGE_DEMO_TARGET,
  MULTI_PAGE_DEMO_TARGET,
  RESPONSIVE_MULTI_PAGE_DEMO_TARGET,
  RESPONSIVE_PRESETS,
  SCAN_STRATEGY_DEFAULTS,
  SERVER_BUDGET_HARD_LIMITS,
  XB_MULTI_PAGE_DEMO_TARGET,
  estimateScanWorkload,
  validateExternalUrlSyntax,
  type AccessibilityConfig,
  type AccessibilityProfile,
  type BrowserEngineAvailability,
  type BrowserEngineId,
  type CrawlConfig,
  type CrawlPreset,
  type CrossBrowserConfig,
  type DemoTarget,
  type DemoTargetId,
  type ModuleCoverageMode,
  type MultiPageFixtureId,
  type PerformanceConfig,
  type PerformanceProfileId,
  type ResponsiveConfig,
  type ResponsivePresetId,
  type ScanLimitsSnapshot,
  type ScanPlanRequest,
  type ScanStrategyId,
} from '@sitelens/shared';

export type ScanMode = 'demo' | 'url' | 'crawl';
export type CrawlSourceMode = 'url' | 'fixture';

interface ScanLauncherProps {
  mode: ScanMode;
  onModeChange: (mode: ScanMode) => void;
  targets: DemoTarget[];
  selectedTargetId: DemoTargetId;
  onSelectTarget: (targetId: DemoTargetId) => void;
  externalUrl: string;
  onExternalUrlChange: (url: string) => void;
  authorizationChecked: boolean;
  onAuthorizationCheckedChange: (checked: boolean) => void;
  crawlSourceMode: CrawlSourceMode;
  onCrawlSourceModeChange: (source: CrawlSourceMode) => void;
  crawlFixtureId: MultiPageFixtureId;
  onCrawlFixtureIdChange: (fixtureId: MultiPageFixtureId) => void;
  crawlConfig: CrawlConfig;
  onCrawlConfigChange: (config: CrawlConfig) => void;
  accessibilityConfig: AccessibilityConfig;
  onAccessibilityConfigChange: (config: AccessibilityConfig) => void;
  responsiveConfig: ResponsiveConfig;
  onResponsiveConfigChange: (config: ResponsiveConfig) => void;
  crossBrowserConfig: CrossBrowserConfig;
  onCrossBrowserConfigChange: (config: CrossBrowserConfig) => void;
  performanceConfig: PerformanceConfig;
  onPerformanceConfigChange: (config: PerformanceConfig) => void;
  browserAvailability: BrowserEngineAvailability[];
  scanPlan: ScanPlanRequest;
  onScanPlanChange: (plan: ScanPlanRequest) => void;
  externalScanEnabled: boolean;
  siteCrawlEnabled: boolean;
  externalScanLimits: ScanLimitsSnapshot | null;
  onRunScan: () => void;
  onCancelScan?: () => void;
  canCancel?: boolean;
  isCancelling?: boolean;
  isScanning: boolean;
  isSubmitting: boolean;
  canRunDemo: boolean;
  apiOnline: boolean;
  demoSiteOrigin: string | null;
  demoSiteAvailable: boolean;
}

export function ScanLauncher({
  mode,
  onModeChange,
  targets,
  selectedTargetId,
  onSelectTarget,
  externalUrl,
  onExternalUrlChange,
  authorizationChecked,
  onAuthorizationCheckedChange,
  crawlSourceMode,
  onCrawlSourceModeChange,
  crawlFixtureId,
  onCrawlFixtureIdChange,
  crawlConfig,
  onCrawlConfigChange,
  accessibilityConfig,
  onAccessibilityConfigChange,
  responsiveConfig,
  onResponsiveConfigChange,
  crossBrowserConfig,
  onCrossBrowserConfigChange,
  performanceConfig,
  onPerformanceConfigChange,
  browserAvailability,
  scanPlan,
  onScanPlanChange,
  externalScanEnabled,
  siteCrawlEnabled,
  externalScanLimits,
  onRunScan,
  onCancelScan,
  canCancel = false,
  isCancelling = false,
  isScanning,
  isSubmitting,
  canRunDemo,
  apiOnline,
  demoSiteOrigin,
  demoSiteAvailable,
}: ScanLauncherProps) {
  const busy = isScanning || isSubmitting;
  const urlValidation = externalUrl.trim() ? validateExternalUrlSyntax(externalUrl) : null;
  const canRunExternalUrl =
    apiOnline &&
    externalScanEnabled &&
    authorizationChecked &&
    urlValidation !== null &&
    urlValidation.ok;
  const canRunCrawl =
    crawlSourceMode === 'fixture'
      ? apiOnline && demoSiteAvailable
      : apiOnline &&
        externalScanEnabled &&
        siteCrawlEnabled &&
        authorizationChecked &&
        urlValidation !== null &&
        urlValidation.ok;

  const presetInfo = CRAWL_PRESET_LIMITS[crawlConfig.preset];
  const strategyDefaults = SCAN_STRATEGY_DEFAULTS[scanPlan.strategy];
  const effectiveMaxRequests = Math.min(
    scanPlan.budgetOverride?.maxRequests ?? strategyDefaults.maxRequests,
    SERVER_BUDGET_HARD_LIMITS.maxRequests,
  );
  const effectiveMaxTransferBytes = Math.min(
    scanPlan.budgetOverride?.maxTransferBytes ?? strategyDefaults.maxTransferBytes,
    SERVER_BUDGET_HARD_LIMITS.maxTransferBytes,
  );
  const effectiveMaxDurationMs = Math.min(
    scanPlan.budgetOverride?.maxCrawlDurationMs ?? strategyDefaults.maxCrawlDurationMs,
    SERVER_BUDGET_HARD_LIMITS.maxCrawlDurationMs,
  );
  const effectiveMaxScreenshotBytes = Math.min(
    scanPlan.budgetOverride?.maxTotalScreenshotBytes ?? strategyDefaults.maxTotalScreenshotBytes,
    SERVER_BUDGET_HARD_LIMITS.maxTotalScreenshotBytes,
  );
  const a11yCov = scanPlan.accessibilityCoverage ?? strategyDefaults.accessibilityCoverage;
  const respCov = scanPlan.responsiveCoverage ?? strategyDefaults.responsiveCoverage;
  const xbCov = scanPlan.crossBrowserCoverage ?? strategyDefaults.crossBrowserCoverage;
  const perfCov = scanPlan.performanceCoverage ?? strategyDefaults.performanceCoverage;
  const workload = estimateScanWorkload({
    strategy: scanPlan.strategy,
    maxPrimaryPages: crawlConfig.maxPages,
    checkBrokenLinks: crawlConfig.checkBrokenLinks,
    captureScreenshots: crawlConfig.captureScreenshots,
    accessibilityEnabled: accessibilityConfig.enabled,
    accessibilityCoverage: a11yCov,
    responsive: responsiveConfig,
    responsiveCoverage: respCov,
    crossBrowser: crossBrowserConfig,
    crossBrowserCoverage: xbCov,
    performance: performanceConfig,
    performanceCoverage: perfCov,
    maxRequests: effectiveMaxRequests,
    maxTransferBytes: effectiveMaxTransferBytes,
    maxCrawlDurationMs: effectiveMaxDurationMs,
    maxTotalScreenshotBytes: effectiveMaxScreenshotBytes,
  });

  const handleStrategySelect = (nextStrategy: ScanStrategyId) => {
    const def = SCAN_STRATEGY_DEFAULTS[nextStrategy];
    const preset: CrawlPreset =
      nextStrategy === 'quick'
        ? 'quick'
        : nextStrategy === 'comprehensive'
          ? 'extended'
          : 'standard';
    onScanPlanChange({
      strategy: nextStrategy,
      accessibilityCoverage: { ...def.accessibilityCoverage },
      responsiveCoverage: { ...def.responsiveCoverage },
      crossBrowserCoverage: { ...def.crossBrowserCoverage },
      performanceCoverage: { ...def.performanceCoverage },
      prioritizeSecondaryBudget: nextStrategy !== 'comprehensive',
    });
    if (nextStrategy !== 'custom') {
      onCrawlConfigChange({
        ...crawlConfig,
        preset,
        maxPages: Math.min(def.maxPages, SERVER_BUDGET_HARD_LIMITS.maxPages),
        maxDepth: def.maxDepth,
      });
      onAccessibilityConfigChange({
        ...accessibilityConfig,
        enabled: def.accessibilityDefaultEnabled,
      });
      onResponsiveConfigChange({
        ...responsiveConfig,
        enabled: def.responsiveDefaultEnabled,
        profiles: [...def.responsiveProfiles],
      });
    }
  };
  const excludedValidationErrors = crawlConfig.excludedPaths
    .map((p) => {
      const res = ExcludedPathSchema.safeParse(p);
      return res.success ? null : `${p}: ${res.error.issues[0]?.message ?? 'Invalid path'}`;
    })
    .filter((msg): msg is string => msg !== null);
  const effectiveCanRunCrawl =
    canRunCrawl &&
    excludedValidationErrors.length === 0 &&
    crawlConfig.excludedPaths.length <= EXCLUDED_PATH_MAX_COUNT;
  const effectiveCanRun =
    mode === 'demo' ? canRunDemo : mode === 'url' ? canRunExternalUrl : effectiveCanRunCrawl;

  const handlePresetChange = (preset: CrawlPreset) => {
    onCrawlConfigChange({
      ...crawlConfig,
      preset,
      maxPages: CRAWL_PRESET_LIMITS[preset].maxPages,
    });
  };

  return (
    <section
      aria-labelledby="scan-config-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="scan-config-heading" className="text-base font-semibold text-slate-900">
              {mode === 'demo'
                ? 'Demonstration Scan'
                : mode === 'url'
                  ? 'Single-Page Website Scan'
                  : 'Website-Wide Scan'}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
              <ShieldCheck className="h-3 w-3 text-teal-700" />
              {mode === 'demo'
                ? 'Local Fixtures Only'
                : mode === 'crawl' && crawlSourceMode === 'fixture'
                  ? 'Controlled Multi-Page Fixture'
                  : 'Guard Proxy Enforced'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {mode === 'demo'
              ? 'Select a controlled single-page fixture to verify deterministic Playwright detection.'
              : mode === 'url'
                ? 'Inspect a single authorized public http(s) webpage using an isolated browser and outbound network guard.'
                : 'Bounded breadth-first multi-page inspection with broken-link detection (HEAD → GET) inside one authorized origin and path scope.'}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Scan mode"
            className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'demo'}
              disabled={busy}
              onClick={() => onModeChange('demo')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                mode === 'demo'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:cursor-not-allowed`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Demo Fixtures
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'url'}
              disabled={busy}
              onClick={() => onModeChange('url')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                mode === 'url'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:cursor-not-allowed`}
            >
              <Globe className="h-3.5 w-3.5" />
              Website URL
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'crawl'}
              disabled={busy}
              onClick={() => onModeChange('crawl')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                mode === 'crawl'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:cursor-not-allowed`}
            >
              <Network className="h-3.5 w-3.5" />
              Site Crawl
            </button>
          </div>

          {canCancel && onCancelScan ? (
            <button
              type="button"
              onClick={onCancelScan}
              disabled={isCancelling}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-rose-800 disabled:opacity-60"
            >
              {isCancelling ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Square className="h-3.5 w-3.5 fill-current" />
              )}
              <span>{isCancelling ? 'Cancelling...' : 'Cancel Scan'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunScan}
              disabled={!effectiveCanRun || busy}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              <span>{busy ? 'Scan Running...' : 'Run Scan'}</span>
            </button>
          )}
        </div>
      </div>

      {mode === 'demo' && (
        <div className="space-y-4">
          <div
            className="grid gap-3 md:grid-cols-2"
            role="radiogroup"
            aria-label="Demonstration target"
          >
            {targets
              .filter(
                (t) =>
                  !t.isAccessibilityFixture && !t.isResponsiveFixture && !t.isCrossBrowserFixture,
              )
              .map((target) => {
                const selected = target.id === selectedTargetId;
                const isHealthy = target.expectedOutcome === 'passed';
                const urlPreview = demoSiteOrigin ? `${demoSiteOrigin}${target.path}` : target.path;

                return (
                  <button
                    key={target.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => onSelectTarget(target.id)}
                    disabled={busy}
                    className={`group flex flex-col items-start rounded-xl border p-4 text-left transition ${
                      selected
                        ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    } disabled:cursor-not-allowed disabled:opacity-75`}
                  >
                    <div className="mb-2 flex w-full items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        {isHealthy ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                        )}
                        {target.name}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                          isHealthy
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                            : 'bg-amber-50 text-amber-800 ring-amber-200'
                        }`}
                      >
                        {isHealthy ? 'Expected: Pass' : 'Expected: Issues'}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-600">{target.description}</p>

                    <div className="mt-3 w-full space-y-1 border-t border-slate-200/80 pt-2.5 text-[11px]">
                      <div className="truncate font-mono text-slate-700">{urlPreview}</div>
                      <div className="text-slate-500">{target.expectedFindingsSummary}</div>
                    </div>
                  </button>
                );
              })}
          </div>

          {targets.some((t) => t.isAccessibilityFixture && !t.isResponsiveFixture) && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Accessibility className="h-3.5 w-3.5 text-teal-700" />
                <span>Accessibility Demo Fixtures (Phase 3A)</span>
              </div>
              <div
                className="grid gap-3 md:grid-cols-2"
                role="radiogroup"
                aria-label="Accessibility demonstration target"
              >
                {targets
                  .filter((t) => t.isAccessibilityFixture && !t.isResponsiveFixture)
                  .map((target) => {
                    const selected = target.id === selectedTargetId;
                    const isHealthy = target.expectedOutcome === 'passed';
                    const urlPreview = demoSiteOrigin
                      ? `${demoSiteOrigin}${target.path}`
                      : target.path;

                    return (
                      <button
                        key={target.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          onSelectTarget(target.id);
                          if (!accessibilityConfig.enabled) {
                            onAccessibilityConfigChange({
                              ...accessibilityConfig,
                              enabled: true,
                            });
                          }
                        }}
                        disabled={busy}
                        className={`group flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        } disabled:cursor-not-allowed disabled:opacity-75`}
                      >
                        <div className="mb-1.5 flex w-full items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                            {isHealthy ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                            )}
                            {target.name}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${
                              isHealthy
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                : 'bg-amber-50 text-amber-800 ring-amber-200'
                            }`}
                          >
                            {isHealthy ? 'No A11y Faults' : 'Intentional Faults'}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-600">
                          {target.description}
                        </p>
                        <div className="mt-2 w-full truncate border-t border-slate-200/80 pt-1.5 font-mono text-[10px] text-slate-500">
                          {urlPreview}
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
          {targets.some((t) => t.isResponsiveFixture && !t.isCrossBrowserFixture) && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <MonitorSmartphone className="h-3.5 w-3.5 text-teal-700" />
                <span>Responsive Demo Fixtures (Phase 3B.1)</span>
              </div>
              <div
                className="grid gap-3 md:grid-cols-2"
                role="radiogroup"
                aria-label="Responsive demonstration target"
              >
                {targets
                  .filter((t) => t.isResponsiveFixture && !t.isCrossBrowserFixture)
                  .map((target) => {
                    const selected = target.id === selectedTargetId;
                    const isHealthy = target.expectedOutcome === 'passed';
                    const urlPreview = demoSiteOrigin
                      ? `${demoSiteOrigin}${target.path}`
                      : target.path;

                    return (
                      <button
                        key={target.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          onSelectTarget(target.id);
                          if (!responsiveConfig.enabled) {
                            onResponsiveConfigChange({ ...responsiveConfig, enabled: true });
                          }
                          if (target.isAccessibilityFixture && !accessibilityConfig.enabled) {
                            onAccessibilityConfigChange({
                              ...accessibilityConfig,
                              enabled: true,
                            });
                          }
                        }}
                        disabled={busy}
                        className={`group flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        } disabled:cursor-not-allowed disabled:opacity-75`}
                      >
                        <div className="mb-1.5 flex w-full items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                            {isHealthy ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                            )}
                            {target.name}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${
                              isHealthy
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                : 'bg-amber-50 text-amber-800 ring-amber-200'
                            }`}
                          >
                            {isHealthy ? 'Expected: Clean' : 'Intentional Faults'}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-600">
                          {target.description}
                        </p>
                        <div className="mt-2 w-full truncate border-t border-slate-200/80 pt-1.5 font-mono text-[10px] text-slate-500">
                          {urlPreview}
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
          {targets.some((t) => t.isCrossBrowserFixture) && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Globe className="h-3.5 w-3.5 text-teal-700" />
                <span>Cross-Browser Demo Fixtures (Phase 3B.2)</span>
              </div>
              <div
                className="grid gap-3 md:grid-cols-2"
                role="radiogroup"
                aria-label="Cross-browser demonstration target"
              >
                {targets
                  .filter((t) => t.isCrossBrowserFixture)
                  .map((target) => {
                    const selected = target.id === selectedTargetId;
                    const isHealthy = target.expectedOutcome === 'passed';
                    const urlPreview = demoSiteOrigin
                      ? `${demoSiteOrigin}${target.path}`
                      : target.path;

                    return (
                      <button
                        key={target.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          onSelectTarget(target.id);
                          if (!crossBrowserConfig.enabled) {
                            onCrossBrowserConfigChange({
                              ...crossBrowserConfig,
                              enabled: true,
                            });
                          }
                          if (target.isAccessibilityFixture && !accessibilityConfig.enabled) {
                            onAccessibilityConfigChange({
                              ...accessibilityConfig,
                              enabled: true,
                            });
                          }
                          if (target.isResponsiveFixture && !responsiveConfig.enabled) {
                            onResponsiveConfigChange({
                              ...responsiveConfig,
                              enabled: true,
                            });
                          }
                        }}
                        disabled={busy}
                        className={`group flex flex-col items-start rounded-xl border p-3.5 text-left transition ${
                          selected
                            ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        } disabled:cursor-not-allowed disabled:opacity-75`}
                      >
                        <div className="mb-1.5 flex w-full items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                            {isHealthy ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                            )}
                            {target.name}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${
                              isHealthy
                                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                                : 'bg-amber-50 text-amber-800 ring-amber-200'
                            }`}
                          >
                            {isHealthy ? 'Expected: Clean' : 'Intentional Faults'}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-600">
                          {target.description}
                        </p>
                        <div className="mt-2 w-full truncate border-t border-slate-200/80 pt-1.5 font-mono text-[10px] text-slate-600">
                          {urlPreview}
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'url' && (
        <div className="space-y-4">
          {!externalScanEnabled && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              External website scanning is currently disabled by server configuration.
            </div>
          )}

          <div>
            <label
              htmlFor="external-url-input"
              className="mb-1.5 block text-xs font-semibold text-slate-800"
            >
              Website URL (http:// or https://)
            </label>
            <input
              id="external-url-input"
              type="url"
              value={externalUrl}
              onChange={(event) => onExternalUrlChange(event.target.value)}
              disabled={busy || !externalScanEnabled}
              placeholder="https://your-authorized-site.com"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={urlValidation !== null && !urlValidation.ok}
              aria-describedby="external-url-feedback"
              className={`w-full rounded-lg border bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none ${
                urlValidation && !urlValidation.ok
                  ? 'border-rose-400 focus:border-rose-500 focus:ring-1 focus:ring-rose-500'
                  : 'border-slate-300 focus:border-teal-600 focus:ring-1 focus:ring-teal-600'
              } disabled:bg-slate-100 disabled:text-slate-500`}
            />
            <div id="external-url-feedback" className="mt-1.5 text-xs">
              {urlValidation === null ? (
                <span className="text-slate-500">
                  Public websites on ports 80/443 only. Localhost, private IPs, and embedded
                  credentials are rejected.
                </span>
              ) : urlValidation.ok ? (
                <span className="text-emerald-700">
                  Syntax looks valid. Server-side DNS and outbound guard-proxy checks still run
                  before and during navigation.
                </span>
              ) : (
                <span className="font-medium text-rose-700">{urlValidation.reason}</span>
              )}
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={authorizationChecked}
              onChange={(event) => onAuthorizationCheckedChange(event.target.checked)}
              disabled={busy || !externalScanEnabled}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              I confirm that <strong>I own this website or have explicit authorization</strong> from
              its owner to run automated, observational QA checks against this URL.
            </span>
          </label>

          <p className="text-[11px] text-slate-500">
            <strong>Privacy note:</strong> Screenshots may capture visible page content and are not
            automatically scrubbed. Avoid scanning authenticated, personal, or sensitive pages.
          </p>

          <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs md:grid-cols-2">
            <div>
              <div className="mb-1 font-semibold text-slate-800">What this scan checks</div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                <li>Single-page HTTP status, redirects, and title</li>
                <li>Console errors and uncaught JS exceptions</li>
                <li>Subresource HTTP errors &amp; transport failures</li>
                <li>
                  Bounded post-load observation (
                  {externalScanLimits
                    ? `${(externalScanLimits.observationWindowMs / 1000).toFixed(0)}s`
                    : '2s'}
                  ) &amp; screenshot
                </li>
              </ul>
            </div>
            <div>
              <div className="mb-1 font-semibold text-slate-800">
                Safety boundaries &amp; exclusions
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                <li>Observational only: no logins, forms, or clicks</li>
                <li>Single page only (switch to Site Crawl for multi-page checks)</li>
                <li>
                  Methods: {externalScanLimits?.allowedMethods.join(', ') ?? 'GET, HEAD, OPTIONS'} ·
                  Ports: {externalScanLimits?.allowedPorts.join(', ') ?? '80, 443'}
                </li>
                <li>
                  Caps: {externalScanLimits?.maxRedirects ?? 5} redirects ·{' '}
                  {externalScanLimits?.maxRequests ?? 150} requests ·{' '}
                  {externalScanLimits
                    ? `${Math.round(externalScanLimits.maxTransferBytes / (1024 * 1024))} MB`
                    : `${Math.round(effectiveMaxTransferBytes / (1024 * 1024))} MB`}
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {mode === 'crawl' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Crawl target source">
            <button
              type="button"
              role="radio"
              aria-checked={crawlSourceMode === 'fixture'}
              disabled={busy}
              onClick={() => onCrawlSourceModeChange('fixture')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                crawlSourceMode === 'fixture'
                  ? 'border-teal-600 bg-teal-50 text-teal-900'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Controlled Multi-Page Fixture (Local)
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={crawlSourceMode === 'url'}
              disabled={busy}
              onClick={() => onCrawlSourceModeChange('url')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                crawlSourceMode === 'url'
                  ? 'border-teal-600 bg-teal-50 text-teal-900'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              Authorized Website URL
            </button>
          </div>

          {crawlSourceMode === 'fixture' ? (
            <div
              className="grid gap-2.5 sm:grid-cols-2"
              role="radiogroup"
              aria-label="Crawl fixture"
            >
              {[
                MULTI_PAGE_DEMO_TARGET,
                A11Y_MULTI_PAGE_DEMO_TARGET,
                RESPONSIVE_MULTI_PAGE_DEMO_TARGET,
                HEAVY_MULTI_PAGE_DEMO_TARGET,
                XB_MULTI_PAGE_DEMO_TARGET,
              ].map((fixture) => {
                const selected = crawlFixtureId === fixture.id;
                return (
                  <button
                    key={fixture.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={busy}
                    onClick={() => {
                      onCrawlFixtureIdChange(fixture.id);
                      if (fixture.isAccessibilityFixture && !accessibilityConfig.enabled) {
                        onAccessibilityConfigChange({
                          ...accessibilityConfig,
                          enabled: true,
                        });
                      }
                      if (fixture.isResponsiveFixture && !responsiveConfig.enabled) {
                        onResponsiveConfigChange({
                          ...responsiveConfig,
                          enabled: true,
                        });
                      }
                      if (fixture.isCrossBrowserFixture && !crossBrowserConfig.enabled) {
                        onCrossBrowserConfigChange({
                          ...crossBrowserConfig,
                          enabled: true,
                        });
                      }
                    }}
                    className={`rounded-lg border p-3.5 text-left text-xs transition ${
                      selected
                        ? 'border-teal-600 bg-teal-50/50 ring-1 ring-teal-600'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold text-slate-900">{fixture.name}</div>
                    <p className="mt-0.5 text-slate-600">{fixture.description}</p>
                    <div className="mt-1.5 font-mono text-[11px] text-teal-800">
                      {(demoSiteOrigin ?? 'http://127.0.0.1:4174') + fixture.path}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              <div>
                <label
                  htmlFor="crawl-url-input"
                  className="mb-1.5 block text-xs font-semibold text-slate-800"
                >
                  Starting URL (Exact origin + directory path scope)
                </label>
                <input
                  id="crawl-url-input"
                  type="url"
                  value={externalUrl}
                  onChange={(event) => onExternalUrlChange(event.target.value)}
                  disabled={busy || !externalScanEnabled || !siteCrawlEnabled}
                  placeholder="https://your-authorized-site.com/"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={urlValidation !== null && !urlValidation.ok}
                  className={`w-full rounded-lg border bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none ${
                    urlValidation && !urlValidation.ok
                      ? 'border-rose-400 focus:border-rose-500 focus:ring-1 focus:ring-rose-500'
                      : 'border-slate-300 focus:border-teal-600 focus:ring-1 focus:ring-teal-600'
                  } disabled:bg-slate-100 disabled:text-slate-500`}
                />
                <div className="mt-1 text-xs">
                  {urlValidation && !urlValidation.ok ? (
                    <span className="font-medium text-rose-700">{urlValidation.reason}</span>
                  ) : (
                    <span className="text-slate-500">
                      Does not expand to subdomains, apex/www variants, or parent directories.
                    </span>
                  )}
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={authorizationChecked}
                  onChange={(event) => onAuthorizationCheckedChange(event.target.checked)}
                  disabled={busy || !externalScanEnabled || !siteCrawlEnabled}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>
                  I confirm that{' '}
                  <strong>I own or have explicit authorization for the full crawl scope</strong>{' '}
                  (origin and starting path prefix) and understand sequential requests will be sent
                  to discovered internal links.
                </span>
              </label>
            </>
          )}

          {/* Inspection Strategy Selector */}
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">Inspection Strategy</span>
              <span className="text-[11px] text-slate-600">
                Choose preset coverage or customize module scope &amp; bounded budgets.
              </span>
            </div>
            <div
              className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
              role="radiogroup"
              aria-label="Inspection strategy"
            >
              {(['quick', 'balanced', 'comprehensive', 'custom'] as ScanStrategyId[]).map((sid) => {
                const sdef = SCAN_STRATEGY_DEFAULTS[sid];
                const active = scanPlan.strategy === sid;
                return (
                  <button
                    key={sid}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    onClick={() => handleStrategySelect(sid)}
                    className={`rounded-lg border p-2.5 text-left text-xs transition ${
                      active
                        ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-semibold text-slate-900">
                      <span>{sdef.label.replace(' Inspection', '')}</span>
                      <span className="font-mono text-[10px] text-teal-800">
                        {sdef.maxRequests.toLocaleString()} req
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-slate-600">{sdef.summary}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Crawl Configuration */}
          <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-800">Scan Preset</span>
              <select
                value={crawlConfig.preset}
                disabled={busy}
                onChange={(e) => handlePresetChange(e.target.value as CrawlPreset)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="quick">Quick (10 pages max)</option>
                <option value="standard">Standard (25 pages max)</option>
                <option value="extended">Extended (50 pages max)</option>
              </select>
            </label>

            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-800">
                Max Pages (1–{presetInfo.maxPages})
              </span>
              <input
                type="number"
                min={1}
                max={presetInfo.maxPages}
                value={crawlConfig.maxPages}
                disabled={busy}
                onChange={(e) => {
                  const val = Math.max(
                    1,
                    Math.min(presetInfo.maxPages, Number(e.target.value) || 1),
                  );
                  onCrawlConfigChange({ ...crawlConfig, maxPages: val });
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-800">Max Depth (start = 0)</span>
              <select
                value={crawlConfig.maxDepth}
                disabled={busy}
                onChange={(e) =>
                  onCrawlConfigChange({
                    ...crawlConfig,
                    maxDepth: Number(e.target.value),
                  })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value={1}>Depth 1 (start + direct links)</option>
                <option value={2}>Depth 2 (recommended)</option>
                <option value={3}>Depth 3 (deeper crawl)</option>
              </select>
            </label>

            <div className="flex flex-col justify-center gap-2.5 text-xs">
              <label className="flex min-h-6 cursor-pointer items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={crawlConfig.checkBrokenLinks}
                  disabled={busy}
                  onChange={(e) =>
                    onCrawlConfigChange({ ...crawlConfig, checkBrokenLinks: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700"
                />
                <span>Check broken links (HEAD → GET)</span>
              </label>
              <label className="flex min-h-6 cursor-pointer items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={crawlConfig.captureScreenshots}
                  disabled={busy}
                  onChange={(e) =>
                    onCrawlConfigChange({ ...crawlConfig, captureScreenshots: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700"
                />
                <span>
                  Capture screenshots ({Math.round(effectiveMaxScreenshotBytes / (1024 * 1024))} MB
                  cap)
                </span>
              </label>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 text-xs">
            <label
              htmlFor="crawl-excluded-paths"
              className="mb-1 block font-semibold text-slate-800"
            >
              Optional Excluded Path Prefixes (one per line, max {EXCLUDED_PATH_MAX_COUNT})
            </label>
            <textarea
              id="crawl-excluded-paths"
              rows={2}
              disabled={busy}
              value={crawlConfig.excludedPaths.join('\n')}
              onChange={(e) => {
                const lines = e.target.value
                  .split(/\r?\n/)
                  .map((line) => line.trim())
                  .filter((line) => line.length > 0);
                onCrawlConfigChange({ ...crawlConfig, excludedPaths: lines });
              }}
              placeholder="/blog/archive/&#10;/tags/"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none disabled:bg-slate-100"
            />
            {excludedValidationErrors.length > 0 ? (
              <p className="mt-1 font-medium text-rose-700">{excludedValidationErrors[0]}</p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-500">
                Narrow-only: excludes matching paths from both crawling and link checking without
                overriding SSRF, auth/action, or robots.txt rules.
              </p>
            )}
          </div>

          <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3.5 text-xs md:grid-cols-2">
            <div>
              <div className="mb-1 font-semibold text-slate-800">Enforced Global Hard Limits</div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                <li>
                  Max attempted pages: <strong>{crawlConfig.maxPages}</strong> · Max requests:{' '}
                  <strong>{effectiveMaxRequests.toLocaleString()}</strong>
                </li>
                <li>
                  Transfer cap:{' '}
                  <strong>{Math.round(effectiveMaxTransferBytes / (1024 * 1024))} MB</strong> · Max
                  duration: <strong>{Math.round(effectiveMaxDurationMs / 1000)}s</strong> ·
                  Screenshots:{' '}
                  <strong>{Math.round(effectiveMaxScreenshotBytes / (1024 * 1024))} MB</strong>
                </li>
                <li>Server hard ceiling: 50 pages / 4,000 req / 200 MB / 900s / 75 MB shots</li>
                <li>Max 150 unique uncrawled link checks; crawled pages reused automatically</li>
              </ul>
            </div>
            <div>
              <div className="mb-1 font-semibold text-slate-800">Exclusions &amp; Scope Notes</div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                <li>
                  Does not submit forms, click buttons, or log in (performance audits are opt-in)
                </li>
                <li>
                  Skips query-string links, downloads, auth/logout/delete paths, &amp; sensitive
                  URLs
                </li>
                <li>External links inventoried as out-of-scope without making requests</li>
                <li>Stops automatically on HTTP 429 rate limiting or Cancel Scan</li>
              </ul>
            </div>
          </div>

          {/* Expandable Advanced Module Coverage & Bounded Budget Controls */}
          <details className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-900">
              Advanced Planning, Module Coverage &amp; Budget Overrides
            </summary>
            <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 md:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="font-semibold text-slate-800">Accessibility Page Scope</div>
                <select
                  aria-label="Accessibility coverage mode"
                  value={a11yCov.mode}
                  disabled={busy}
                  onChange={(e) =>
                    onScanPlanChange({
                      ...scanPlan,
                      strategy: 'custom',
                      accessibilityCoverage: {
                        ...a11yCov,
                        mode: e.target.value as ModuleCoverageMode,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all_eligible">All eligible pages</option>
                  <option value="representative">Representative pages (deterministic)</option>
                  <option value="explicit_urls">Explicit URLs (within scope)</option>
                </select>
                {a11yCov.mode === 'representative' && (
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">Max representative pages</span>
                    <input
                      type="number"
                      min={1}
                      max={SERVER_BUDGET_HARD_LIMITS.maxPages}
                      value={a11yCov.maxSelectedPages}
                      disabled={busy}
                      onChange={(e) =>
                        onScanPlanChange({
                          ...scanPlan,
                          strategy: 'custom',
                          accessibilityCoverage: {
                            ...a11yCov,
                            maxSelectedPages: Math.max(
                              1,
                              Math.min(
                                SERVER_BUDGET_HARD_LIMITS.maxPages,
                                Number(e.target.value) || 1,
                              ),
                            ),
                          },
                        })
                      }
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="font-semibold text-slate-800">Responsive Page Scope</div>
                <select
                  aria-label="Responsive coverage mode"
                  value={respCov.mode}
                  disabled={busy}
                  onChange={(e) =>
                    onScanPlanChange({
                      ...scanPlan,
                      strategy: 'custom',
                      responsiveCoverage: {
                        ...respCov,
                        mode: e.target.value as ModuleCoverageMode,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all_eligible">All eligible pages</option>
                  <option value="representative">Representative pages (deterministic)</option>
                  <option value="explicit_urls">Explicit URLs (within scope)</option>
                </select>
                {respCov.mode === 'representative' && (
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">Max representative pages</span>
                    <input
                      type="number"
                      min={1}
                      max={SERVER_BUDGET_HARD_LIMITS.maxPages}
                      value={respCov.maxSelectedPages}
                      disabled={busy}
                      onChange={(e) =>
                        onScanPlanChange({
                          ...scanPlan,
                          strategy: 'custom',
                          responsiveCoverage: {
                            ...respCov,
                            maxSelectedPages: Math.max(
                              1,
                              Math.min(
                                SERVER_BUDGET_HARD_LIMITS.maxPages,
                                Number(e.target.value) || 1,
                              ),
                            ),
                          },
                        })
                      }
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                )}
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="font-semibold text-slate-800">Cross-Browser Page Scope</div>
                <select
                  aria-label="Cross-browser coverage mode"
                  value={xbCov.mode}
                  disabled={busy}
                  onChange={(e) =>
                    onScanPlanChange({
                      ...scanPlan,
                      strategy: 'custom',
                      crossBrowserCoverage: {
                        ...xbCov,
                        mode: e.target.value as ModuleCoverageMode,
                      },
                    })
                  }
                  className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all_eligible">All eligible pages</option>
                  <option value="representative">Representative pages (deterministic)</option>
                  <option value="explicit_urls">Explicit URLs (within scope)</option>
                </select>
                {xbCov.mode === 'representative' && (
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">Max representative pages</span>
                    <input
                      type="number"
                      min={1}
                      max={SERVER_BUDGET_HARD_LIMITS.maxPages}
                      value={xbCov.maxSelectedPages}
                      disabled={busy}
                      onChange={(e) =>
                        onScanPlanChange({
                          ...scanPlan,
                          strategy: 'custom',
                          crossBrowserCoverage: {
                            ...xbCov,
                            maxSelectedPages: Math.max(
                              1,
                              Math.min(
                                SERVER_BUDGET_HARD_LIMITS.maxPages,
                                Number(e.target.value) || 1,
                              ),
                            ),
                          },
                        })
                      }
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                    />
                  </label>
                )}
              </div>

              <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <span className="font-medium text-slate-800">
                  Max request units (50–{SERVER_BUDGET_HARD_LIMITS.maxRequests.toLocaleString()})
                </span>
                <input
                  type="number"
                  min={50}
                  max={SERVER_BUDGET_HARD_LIMITS.maxRequests}
                  value={effectiveMaxRequests}
                  disabled={busy}
                  onChange={(e) =>
                    onScanPlanChange({
                      ...scanPlan,
                      strategy: 'custom',
                      budgetOverride: {
                        ...scanPlan.budgetOverride,
                        maxRequests: Math.max(
                          50,
                          Math.min(
                            SERVER_BUDGET_HARD_LIMITS.maxRequests,
                            Number(e.target.value) || 400,
                          ),
                        ),
                      },
                    })
                  }
                  className="w-24 rounded border border-slate-300 bg-white px-2 py-1 font-mono"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <input
                  type="checkbox"
                  checked={scanPlan.prioritizeSecondaryBudget}
                  disabled={busy}
                  onChange={(e) =>
                    onScanPlanChange({
                      ...scanPlan,
                      prioritizeSecondaryBudget: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span className="text-slate-700">
                  Reserve planning headroom for links &amp; responsive checks
                </span>
              </label>
            </div>
          </details>

          {/* Pre-Scan Workload Estimate & Actionable Warnings */}
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">Pre-Scan Workload Estimate</span>
              <span className="text-[11px] text-slate-600">
                Max {workload.maxPrimaryPages} primary · {workload.plannedAccessibilityPagesMax}{' '}
                a11y · {workload.maxResponsiveCombinations} resp combos (
                {workload.estimatedPrimaryDesktopReused} reused,{' '}
                {workload.estimatedSecondaryNavigations} secondary navs)
                {crossBrowserConfig.enabled
                  ? ` · ${workload.maxCrossBrowserCombinations} XB combos (${workload.estimatedCrossBrowserReusedChromium} reused, ${workload.estimatedCrossBrowserSecondaryNavs} secondary)`
                  : ''}{' '}
                {performanceConfig.enabled
                  ? performanceConfig.mode === 'detailed'
                    ? ` · ${workload.maxPerformanceAuditCombinations} perf lab audit(s) (${workload.estimatedPerformanceAdditionalNavs} extra cold navs)`
                    : ` · ${workload.plannedPerformanceLightweightPagesMax} lightweight perf page(s) (0 extra reqs)`
                  : ''}
                · {workload.estimatedTotalScreenshotsMax} shots
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                <span className="text-[10px] font-medium text-slate-600 uppercase">
                  Light site (10–25 req)
                </span>
                <div className="font-mono font-bold text-slate-900">
                  {workload.lightSiteRequestsRange[0].toLocaleString()}–
                  {workload.lightSiteRequestsRange[1].toLocaleString()} req
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                <span className="text-[10px] font-medium text-slate-600 uppercase">
                  Moderate site (25–55 req)
                </span>
                <div className="font-mono font-bold text-slate-900">
                  {workload.moderateSiteRequestsRange[0].toLocaleString()}–
                  {workload.moderateSiteRequestsRange[1].toLocaleString()} req
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                <span className="text-[10px] font-medium text-slate-600 uppercase">
                  Heavy site (55–95 req)
                </span>
                <div className="font-mono font-bold text-slate-900">
                  {workload.heavySiteRequestsRange[0].toLocaleString()}–
                  {workload.heavySiteRequestsRange[1].toLocaleString()} req
                </div>
              </div>
            </div>
            {workload.warnings.map((w) => (
              <div
                key={w.code}
                className={`flex flex-col gap-2 rounded-lg border px-3 py-2 sm:flex-row sm:items-center sm:justify-between ${
                  w.severity === 'warning'
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-sky-200 bg-sky-50 text-sky-950'
                }`}
              >
                <div>
                  <div className="font-semibold">{w.message}</div>
                  <div className="text-[11px]">{w.suggestion}</div>
                </div>
                {w.recommendedAction === 'sample_responsive' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onScanPlanChange({
                        ...scanPlan,
                        strategy: 'custom',
                        responsiveCoverage: {
                          mode: 'representative',
                          maxSelectedPages: 5,
                          selectedUrls: [],
                        },
                      })
                    }
                    className="shrink-0 rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    Sample 5 Pages
                  </button>
                )}
                {w.recommendedAction === 'switch_comprehensive' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleStrategySelect('comprehensive')}
                    className="shrink-0 rounded border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-900 hover:bg-sky-100"
                  >
                    Use Comprehensive (3,000)
                  </button>
                )}
              </div>
            ))}
            <p className="text-[10px] text-slate-600">{workload.disclaimer}</p>
          </div>
        </div>
      )}

      {/* Optional Automated Accessibility Module Configuration */}
      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={accessibilityConfig.enabled}
              disabled={busy}
              onChange={(e) =>
                onAccessibilityConfigChange({
                  ...accessibilityConfig,
                  enabled: e.target.checked,
                })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <Accessibility className="h-3.5 w-3.5 text-teal-700" />
                Include Accessibility Analysis (WCAG 2.2 A/AA)
              </span>
              <span className="mt-0.5 block text-[11px] text-slate-600">
                Runs locally bundled <code className="text-[10px]">axe-core</code> inside the
                existing isolated browser session (no CDN requests, no popups). Does not certify
                full WCAG compliance.
              </span>
            </span>
          </label>

          {accessibilityConfig.enabled && (
            <div className="flex flex-wrap items-center gap-3 pl-6 text-xs lg:pl-0">
              <label className="flex items-center gap-1.5">
                <span className="font-medium text-slate-700">Rule Profile</span>
                <select
                  aria-label="Accessibility rule profile"
                  value={accessibilityConfig.profile}
                  disabled={busy}
                  onChange={(e) =>
                    onAccessibilityConfigChange({
                      ...accessibilityConfig,
                      profile: e.target.value as AccessibilityProfile,
                    })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="wcag22aa">WCAG 2.2 A/AA (Default)</option>
                  <option value="wcag22aa_best_practice">WCAG 2.2 A/AA + Best Practices</option>
                </select>
              </label>

              <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={accessibilityConfig.captureElementScreenshots}
                  disabled={busy}
                  onChange={(e) =>
                    onAccessibilityConfigChange({
                      ...accessibilityConfig,
                      captureElementScreenshots: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span>Capture element screenshots</span>
              </label>
            </div>
          )}
        </div>
      </div>

      {/* Optional Multi-Viewport Responsive Testing Configuration */}
      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={responsiveConfig.enabled}
              disabled={busy}
              onChange={(e) =>
                onResponsiveConfigChange({
                  ...responsiveConfig,
                  enabled: e.target.checked,
                })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <MonitorSmartphone className="h-3.5 w-3.5 text-teal-700" />
                Include Responsive Analysis (Multi-Viewport Emulation)
              </span>
              <span className="mt-0.5 block text-[11px] text-slate-600">
                Tests emulated Chromium viewport/mobile contexts (not physical iPhones, Android
                devices, Safari, or real touchscreens). Reuses shared scan request, byte, duration,
                and screenshot budgets.
              </span>
            </span>
          </label>

          {responsiveConfig.enabled && (
            <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
              {(['desktop', 'tablet', 'mobile', 'small_mobile'] as ResponsivePresetId[]).map(
                (id) => {
                  const p = RESPONSIVE_PRESETS[id];
                  const checked = responsiveConfig.profiles.includes(id);
                  return (
                    <label
                      key={id}
                      className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                        checked
                          ? 'border-teal-600 bg-teal-50 text-teal-900'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy}
                        onChange={() => {
                          if (
                            checked &&
                            responsiveConfig.profiles.length === 1 &&
                            !responsiveConfig.customViewport
                          ) {
                            return;
                          }
                          const next = checked
                            ? responsiveConfig.profiles.filter((x) => x !== id)
                            : [...responsiveConfig.profiles, id];
                          onResponsiveConfigChange({ ...responsiveConfig, profiles: next });
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                      />
                      <span>
                        {p.id.replace('_', ' ')} ({p.width}×{p.height})
                      </span>
                    </label>
                  );
                },
              )}
              <label className="ml-2 flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={responsiveConfig.captureScreenshots}
                  disabled={busy}
                  onChange={(e) =>
                    onResponsiveConfigChange({
                      ...responsiveConfig,
                      captureScreenshots: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span>Viewport screenshots</span>
              </label>
              <span className="text-[11px] text-slate-600">
                Workload:{' '}
                {mode === 'crawl'
                  ? `up to ${crawlConfig.maxPages} × ${responsiveConfig.profiles.length} = ${crawlConfig.maxPages * responsiveConfig.profiles.length} combinations`
                  : `1 × ${responsiveConfig.profiles.length} profile${responsiveConfig.profiles.length === 1 ? '' : 's'}`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Optional Cross-Browser Compatibility Testing Configuration */}
      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={crossBrowserConfig.enabled}
              disabled={busy}
              onChange={(e) =>
                onCrossBrowserConfigChange({
                  ...crossBrowserConfig,
                  enabled: e.target.checked,
                })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <Globe className="h-3.5 w-3.5 text-teal-700" />
                Include Cross-Browser Compatibility Analysis (Desktop Engines)
              </span>
              <span className="mt-0.5 block text-[11px] text-slate-600">
                Runs genuine Playwright-managed Chromium, Firefox, and WebKit engines at 1280×720
                @1x inside the shared guard proxy and budget (never spoofs user agents, never
                auto-downloads browsers, and does not certify installed Safari or physical devices).
              </span>
            </span>
          </label>

          {crossBrowserConfig.enabled && (
            <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
              {ALL_BROWSER_ENGINES.map((eng: BrowserEngineId) => {
                const avail = browserAvailability.find((b) => b.engine === eng);
                const checked = crossBrowserConfig.engines.includes(eng);
                const label = CROSS_BROWSER_ENGINE_META[eng].label;
                return (
                  <label
                    key={eng}
                    title={
                      avail && avail.status !== 'available'
                        ? `${avail.message} Install via: ${avail.installCommand}`
                        : CROSS_BROWSER_ENGINE_META[eng].scopeNote
                    }
                    className={`flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                      checked
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={busy}
                      onChange={() => {
                        if (checked && crossBrowserConfig.engines.length === 1) return;
                        const next = checked
                          ? crossBrowserConfig.engines.filter((x) => x !== eng)
                          : [...crossBrowserConfig.engines, eng];
                        onCrossBrowserConfigChange({ ...crossBrowserConfig, engines: next });
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    <span>{label}</span>
                    {avail && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                          avail.status === 'available'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {avail.status === 'available' ? 'ready' : avail.status.replace('_', ' ')}
                      </span>
                    )}
                  </label>
                );
              })}
              <label className="ml-2 flex min-h-7 cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={crossBrowserConfig.captureScreenshots}
                  disabled={busy}
                  onChange={(e) =>
                    onCrossBrowserConfigChange({
                      ...crossBrowserConfig,
                      captureScreenshots: e.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-teal-700"
                />
                <span>Desktop screenshots</span>
              </label>
              <span className="text-[11px] text-slate-600">
                Workload:{' '}
                {mode === 'crawl'
                  ? `up to ${workload.maxCrossBrowserCombinations} combos (${workload.estimatedCrossBrowserReusedChromium} reused)`
                  : `1 × ${crossBrowserConfig.engines.length} engine${crossBrowserConfig.engines.length === 1 ? '' : 's'}`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Optional Performance Analysis Configuration */}
      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={performanceConfig.enabled}
              disabled={busy}
              onChange={(e) =>
                onPerformanceConfigChange({
                  ...performanceConfig,
                  enabled: e.target.checked,
                })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                <Gauge className="h-3.5 w-3.5 text-teal-700" />
                Include Performance Analysis
              </span>
              <span className="mt-0.5 block text-[11px] text-slate-600">
                Lightweight mode collects zero-extra-request browser timings on primary Chromium
                navigations. Detailed mode runs guarded Lighthouse 13 laboratory audits (desktop /
                emulated mobile) inside the shared budget. Controlled lab data only — never field
                CrUX or physical-phone claims.
              </span>
            </span>
          </label>

          {performanceConfig.enabled && (
            <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
              <select
                aria-label="Performance analysis mode"
                value={performanceConfig.mode}
                disabled={busy}
                onChange={(e) =>
                  onPerformanceConfigChange({
                    ...performanceConfig,
                    mode: e.target.value as 'lightweight' | 'detailed',
                  })
                }
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
              >
                <option value="lightweight">Lightweight (reuses primary nav, 0 extra reqs)</option>
                <option value="detailed">Detailed (Lighthouse 13 cold lab audits)</option>
              </select>

              {performanceConfig.mode === 'detailed' && (
                <>
                  {ALL_PERFORMANCE_PROFILES.map((p: PerformanceProfileId) => {
                    const checked = performanceConfig.profiles.includes(p);
                    return (
                      <label
                        key={p}
                        className={`flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                          checked
                            ? 'border-teal-600 bg-teal-50 text-teal-900'
                            : 'border-slate-300 bg-white text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy}
                          onChange={() => {
                            if (checked && performanceConfig.profiles.length === 1) return;
                            const next = checked
                              ? performanceConfig.profiles.filter((x) => x !== p)
                              : [...performanceConfig.profiles, p];
                            onPerformanceConfigChange({ ...performanceConfig, profiles: next });
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-teal-700"
                        />
                        <span className="capitalize">{p}</span>
                      </label>
                    );
                  })}
                  <select
                    aria-label="Performance audit repeats"
                    value={performanceConfig.repeats}
                    disabled={busy}
                    onChange={(e) =>
                      onPerformanceConfigChange({
                        ...performanceConfig,
                        repeats: Number(e.target.value),
                      })
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                  >
                    <option value={1}>1 repeat</option>
                    <option value={2}>2 repeats</option>
                    <option value={3}>3 repeats</option>
                  </select>
                  <label className="ml-1 flex min-h-7 cursor-pointer items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={performanceConfig.captureEvidence}
                      disabled={busy}
                      onChange={(e) =>
                        onPerformanceConfigChange({
                          ...performanceConfig,
                          captureEvidence: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    <span>Filmstrip evidence</span>
                  </label>
                </>
              )}
              <span className="text-[11px] text-slate-600">
                Workload:{' '}
                {performanceConfig.mode === 'lightweight'
                  ? '0 additional HTTP requests'
                  : mode === 'crawl'
                    ? `${workload.plannedPerformanceDetailedPagesMax} page(s) × ${performanceConfig.profiles.length} profile(s) × ${performanceConfig.repeats} repeat(s) = ${workload.maxPerformanceAuditCombinations} extra nav(s)`
                    : `1 × ${performanceConfig.profiles.length} profile(s) × ${performanceConfig.repeats} repeat(s) = ${performanceConfig.profiles.length * performanceConfig.repeats} extra nav(s)`}
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
