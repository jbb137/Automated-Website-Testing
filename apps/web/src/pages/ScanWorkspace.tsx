import { useState } from 'react';
import { AlertCircle, Radar } from 'lucide-react';
import type {
  AccessibilityConfig,
  BrowserEngineAvailability,
  CrawlConfig,
  CrossBrowserConfig,
  DemoTarget,
  DemoTargetId,
  MultiPageFixtureId,
  PerformanceConfig,
  ResponsiveConfig,
  RunRecord,
  ScanLimitsSnapshot,
  ScanPlanRequest,
} from '@sitelens/shared';
import { AccessibilityResultsView } from '../components/AccessibilityResultsView.js';
import { CrawlProgressPanel } from '../components/CrawlProgressPanel.js';
import { CrawlResultsView } from '../components/CrawlResultsView.js';
import { CrossBrowserResultsView } from '../components/CrossBrowserResultsView.js';
import { FindingsList } from '../components/FindingsList.js';
import { PerformanceResultsView } from '../components/PerformanceResultsView.js';
import { ResponsiveResultsView } from '../components/ResponsiveResultsView.js';
import { ResultsOverview } from '../components/ResultsOverview.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';
import { ScanLauncher, type CrawlSourceMode, type ScanMode } from '../components/ScanLauncher.js';
import { ScreenshotViewer } from '../components/ScreenshotViewer.js';

interface ScanWorkspaceProps {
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
  onCancelScan: () => void;
  isCancelling: boolean;
  activeRun: RunRecord | null;
  isScanning: boolean;
  isSubmitting: boolean;
  canRunDemo: boolean;
  apiOnline: boolean;
  demoSiteOrigin: string | null;
  demoSiteAvailable: boolean;
  actionError: string | null;
  conflictRunId: string | null;
  onOpenRunById: (runId: string) => void;
  loadingTargets: boolean;
}

export function ScanWorkspace({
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
  isCancelling,
  activeRun,
  isScanning,
  isSubmitting,
  canRunDemo,
  apiOnline,
  demoSiteOrigin,
  demoSiteAvailable,
  actionError,
  conflictRunId,
  onOpenRunById,
  loadingTargets,
}: ScanWorkspaceProps) {
  const [singlePageTab, setSinglePageTab] = useState<
    'diagnostics' | 'accessibility' | 'responsive' | 'cross-browser' | 'performance'
  >('diagnostics');
  const screenshotArtifact =
    activeRun?.artifacts.find((artifact) => artifact.kind === 'screenshot') ?? null;
  const hasA11yResults =
    activeRun?.accessibilitySummary !== null &&
    activeRun?.accessibilitySummary !== undefined &&
    activeRun.accessibilitySummary.status !== 'not_run';
  const hasRespResults =
    activeRun?.responsiveSummary !== null &&
    activeRun?.responsiveSummary !== undefined &&
    activeRun.responsiveSummary.status !== 'not_run';
  const hasXbResults =
    activeRun?.crossBrowserSummary !== null &&
    activeRun?.crossBrowserSummary !== undefined &&
    activeRun.crossBrowserSummary.status !== 'not_run';
  const hasPerfResults =
    activeRun?.performanceSummary !== null &&
    activeRun?.performanceSummary !== undefined &&
    activeRun.performanceSummary.status !== 'not_run';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Website Inspection</h1>
        <p className="mt-1 text-sm text-slate-600">
          Run deterministic Playwright checks against controlled fixtures, authorized single pages,
          or bounded multi-page websites with broken-link detection.
        </p>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
            <span>{actionError}</span>
          </div>
          {conflictRunId && (
            <button
              type="button"
              onClick={() => onOpenRunById(conflictRunId)}
              className="shrink-0 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
            >
              View Active Run
            </button>
          )}
        </div>
      )}

      {loadingTargets && mode === 'demo' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading authorized demonstration targets...
        </div>
      ) : (
        <ScanLauncher
          mode={mode}
          onModeChange={onModeChange}
          targets={targets}
          selectedTargetId={selectedTargetId}
          onSelectTarget={onSelectTarget}
          externalUrl={externalUrl}
          onExternalUrlChange={onExternalUrlChange}
          authorizationChecked={authorizationChecked}
          onAuthorizationCheckedChange={onAuthorizationCheckedChange}
          crawlSourceMode={crawlSourceMode}
          onCrawlSourceModeChange={onCrawlSourceModeChange}
          crawlFixtureId={crawlFixtureId}
          onCrawlFixtureIdChange={onCrawlFixtureIdChange}
          crawlConfig={crawlConfig}
          onCrawlConfigChange={onCrawlConfigChange}
          accessibilityConfig={accessibilityConfig}
          onAccessibilityConfigChange={onAccessibilityConfigChange}
          responsiveConfig={responsiveConfig}
          onResponsiveConfigChange={onResponsiveConfigChange}
          crossBrowserConfig={crossBrowserConfig}
          onCrossBrowserConfigChange={onCrossBrowserConfigChange}
          performanceConfig={performanceConfig}
          onPerformanceConfigChange={onPerformanceConfigChange}
          browserAvailability={browserAvailability}
          scanPlan={scanPlan}
          onScanPlanChange={onScanPlanChange}
          externalScanEnabled={externalScanEnabled}
          siteCrawlEnabled={siteCrawlEnabled}
          externalScanLimits={externalScanLimits}
          onRunScan={onRunScan}
          onCancelScan={onCancelScan}
          canCancel={isScanning && activeRun !== null}
          isCancelling={isCancelling}
          isScanning={isScanning}
          isSubmitting={isSubmitting}
          canRunDemo={canRunDemo}
          apiOnline={apiOnline}
          demoSiteOrigin={demoSiteOrigin}
          demoSiteAvailable={demoSiteAvailable}
        />
      )}

      {!activeRun ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <Radar className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">Ready to run your first scan</h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Choose a controlled fixture, switch to <strong>Website URL</strong> for a single page,
            or select <strong>Site Crawl</strong> for multi-page inspection and broken-link checks.
          </p>
        </div>
      ) : activeRun.scanKind === 'site_crawl' ? (
        <div className="space-y-4">
          <RunStatusBanner
            run={activeRun}
            onCancel={isScanning ? onCancelScan : undefined}
            isCancelling={isCancelling}
          />
          {isScanning && activeRun.crawlProgress && (
            <CrawlProgressPanel
              progress={activeRun.crawlProgress}
              limits={activeRun.crawlLimits}
              currentStep={activeRun.currentStep}
            />
          )}
          <CrawlResultsView key={activeRun.id} run={activeRun} isRunning={isScanning} />
        </div>
      ) : (
        <div className="space-y-4">
          <RunStatusBanner
            run={activeRun}
            onCancel={isScanning ? onCancelScan : undefined}
            isCancelling={isCancelling}
          />
          {(hasA11yResults || hasRespResults || hasXbResults || hasPerfResults) && (
            <div
              role="tablist"
              aria-label="Single-page results view"
              className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2"
            >
              <button
                type="button"
                role="tab"
                aria-selected={singlePageTab === 'diagnostics'}
                onClick={() => setSinglePageTab('diagnostics')}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                  singlePageTab === 'diagnostics'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                Diagnostics &amp; Evidence
              </button>
              {hasA11yResults && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={singlePageTab === 'accessibility'}
                  onClick={() => setSinglePageTab('accessibility')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                    singlePageTab === 'accessibility'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Accessibility ({activeRun.accessibilitySummary?.uniqueViolationRuleGroups ?? 0}{' '}
                  rule
                  {(activeRun.accessibilitySummary?.uniqueViolationRuleGroups ?? 0) === 1
                    ? ''
                    : 's'}
                  )
                </button>
              )}
              {hasRespResults && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={singlePageTab === 'responsive'}
                  onClick={() => setSinglePageTab('responsive')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                    singlePageTab === 'responsive'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Responsive ({activeRun.responsiveSummary?.uniqueDetectedIssueGroups ?? 0} issue
                  {(activeRun.responsiveSummary?.uniqueDetectedIssueGroups ?? 0) === 1 ? '' : 's'})
                </button>
              )}
              {hasXbResults && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={singlePageTab === 'cross-browser'}
                  onClick={() => setSinglePageTab('cross-browser')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                    singlePageTab === 'cross-browser'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Cross-Browser ({activeRun.crossBrowserSummary?.uniqueDetectedIssueGroups ?? 0}{' '}
                  issue
                  {(activeRun.crossBrowserSummary?.uniqueDetectedIssueGroups ?? 0) === 1 ? '' : 's'}
                  )
                </button>
              )}
              {hasPerfResults && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={singlePageTab === 'performance'}
                  onClick={() => setSinglePageTab('performance')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${
                    singlePageTab === 'performance'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Performance ({activeRun.performanceSummary?.opportunityGroupCount ?? 0} opp)
                </button>
              )}
            </div>
          )}
          {hasA11yResults && singlePageTab === 'accessibility' ? (
            <AccessibilityResultsView run={activeRun} isRunning={isScanning} />
          ) : hasRespResults && singlePageTab === 'responsive' ? (
            <ResponsiveResultsView run={activeRun} isRunning={isScanning} />
          ) : hasXbResults && singlePageTab === 'cross-browser' ? (
            <CrossBrowserResultsView run={activeRun} isRunning={isScanning} />
          ) : hasPerfResults && singlePageTab === 'performance' ? (
            <PerformanceResultsView run={activeRun} isRunning={isScanning} />
          ) : (
            <>
              <ResultsOverview run={activeRun} />
              <div className="grid gap-4 xl:grid-cols-12">
                <div className="xl:col-span-7">
                  <FindingsList findings={activeRun.findings} isRunning={isScanning} />
                </div>
                <div className="xl:col-span-5">
                  <ScreenshotViewer
                    artifact={screenshotArtifact}
                    pageTitle={activeRun.page.pageTitle}
                    isRunning={isScanning}
                    inspectionCoverage={activeRun.inspectionCoverage}
                    renderSignals={activeRun.renderSignals}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
