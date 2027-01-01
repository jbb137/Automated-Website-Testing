import { useCallback, useEffect, useState } from 'react';
import {
  defaultAccessibilityConfig,
  defaultCrossBrowserConfig,
  defaultPerformanceConfig,
  defaultResponsiveConfig,
  type AccessibilityConfig,
  type BrowserEngineAvailability,
  type CrawlConfig,
  type CrossBrowserConfig,
  type DemoTarget,
  type DemoTargetId,
  type HealthResponse,
  type MultiPageFixtureId,
  type PerformanceConfig,
  type ResponsiveConfig,
  type RunRecord,
  type RunSummary,
  type ScanPlanRequest,
} from '@sitelens/shared';
import type { CrawlSourceMode, ScanMode } from './components/ScanLauncher.js';
import { Sidebar, type ActiveRoute } from './components/Sidebar.js';
import {
  ApiRequestError,
  cancelRunRequest,
  createCrawlExternalRun,
  createCrawlFixtureRun,
  createDemoRun,
  createExternalUrlRun,
  fetchBrowsers,
  fetchHealth,
  fetchRun,
  fetchRuns,
  fetchTargets,
} from './lib/api.js';
import { AccessibilityPage } from './pages/AccessibilityPage.js';
import { CrossBrowserPage } from './pages/CrossBrowserPage.js';
import { PerformancePage } from './pages/PerformancePage.js';
import { ResponsivePage } from './pages/ResponsivePage.js';
import { RunHistory } from './pages/RunHistory.js';
import { ScanWorkspace } from './pages/ScanWorkspace.js';

const POLL_INTERVAL_MS = 750;
const HEALTH_POLL_INTERVAL_MS = 10_000;

function isTerminal(run: RunRecord): boolean {
  return (
    run.executionStatus === 'completed' ||
    run.executionStatus === 'cancelled' ||
    run.executionStatus === 'interrupted' ||
    run.executionStatus === 'engine_error'
  );
}

const DEFAULT_CRAWL_CONFIG: CrawlConfig = {
  preset: 'quick',
  maxPages: 10,
  maxDepth: 2,
  checkBrokenLinks: true,
  captureScreenshots: true,
  excludedPaths: [],
};

export function App() {
  const [activeRoute, setActiveRoute] = useState<ActiveRoute>('scan');
  const [scanMode, setScanMode] = useState<ScanMode>('demo');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [targets, setTargets] = useState<DemoTarget[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(true);
  const [selectedTargetId, setSelectedTargetId] = useState<DemoTargetId>('healthy-demo');

  const [externalUrl, setExternalUrl] = useState('');
  const [authorizationChecked, setAuthorizationChecked] = useState(false);

  const [crawlSourceMode, setCrawlSourceMode] = useState<CrawlSourceMode>('fixture');
  const [crawlFixtureId, setCrawlFixtureId] = useState<MultiPageFixtureId>('multipage-demo');
  const [crawlConfig, setCrawlConfig] = useState<CrawlConfig>(DEFAULT_CRAWL_CONFIG);
  const [accessibilityConfig, setAccessibilityConfig] = useState<AccessibilityConfig>(() =>
    defaultAccessibilityConfig({ enabled: false, profile: 'wcag22aa' }),
  );
  const [responsiveConfig, setResponsiveConfig] = useState<ResponsiveConfig>(() =>
    defaultResponsiveConfig({ enabled: false }),
  );
  const [crossBrowserConfig, setCrossBrowserConfig] = useState<CrossBrowserConfig>(() =>
    defaultCrossBrowserConfig({ enabled: false }),
  );
  const [performanceConfig, setPerformanceConfig] = useState<PerformanceConfig>(() =>
    defaultPerformanceConfig({
      enabled: false,
      mode: 'lightweight',
      profiles: ['mobile', 'desktop'],
    }),
  );
  const [browserAvailability, setBrowserAvailability] = useState<BrowserEngineAvailability[]>([]);
  const [scanPlan, setScanPlan] = useState<ScanPlanRequest>({
    strategy: 'balanced',
    prioritizeSecondaryBudget: true,
  });

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictRunId, setConflictRunId] = useState<string | null>(null);

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const result = await fetchHealth();
      setHealth(result);
      setHealthError(null);
    } catch (error: unknown) {
      setHealth(null);
      setHealthError(
        error instanceof Error ? error.message : 'Unable to reach the local backend API.',
      );
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const list = await fetchRuns();
      setRuns(list);
    } catch {
      // Health indicator surfaces connectivity issues.
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      await refreshHealth();
      try {
        const fetchedTargets = await fetchTargets();
        if (!cancelled) {
          setTargets(fetchedTargets);
          const firstTarget = fetchedTargets[0];
          if (firstTarget) {
            setSelectedTargetId(firstTarget.id);
          }
        }
      } catch (error: unknown) {
        if (!cancelled) {
          setActionError(
            error instanceof Error
              ? error.message
              : 'Failed to load authorized demonstration targets.',
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingTargets(false);
        }
      }

      if (!cancelled) {
        await refreshHistory();
        void fetchBrowsers(false)
          .then((res) => {
            if (!cancelled) setBrowserAvailability(res.browsers);
          })
          .catch(() => undefined);
      }
    };

    void bootstrap();

    const interval = window.setInterval(() => {
      void refreshHealth();
    }, HEALTH_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [refreshHealth, refreshHistory]);

  const activeRunId = activeRun?.id ?? null;
  const activeRunIsTerminal = activeRun ? isTerminal(activeRun) : true;

  useEffect(() => {
    if (!activeRunId || activeRunIsTerminal) {
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const updated = await fetchRun(activeRunId);
        if (cancelled) {
          return;
        }
        setActiveRun(updated);
        if (isTerminal(updated)) {
          setIsCancelling(false);
          void refreshHistory();
          void refreshHealth();
        }
      } catch (error: unknown) {
        if (!cancelled) {
          setActionError(
            error instanceof Error ? error.message : 'Lost connection while polling scan status.',
          );
        }
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeRunId, activeRunIsTerminal, refreshHealth, refreshHistory]);

  const handleModeChange = (nextMode: ScanMode) => {
    setActionError(null);
    setConflictRunId(null);
    setAuthorizationChecked(false);
    setScanMode(nextMode);
  };

  const handleRunScan = async () => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      let created: RunRecord;
      const a11yOpt = accessibilityConfig.enabled ? accessibilityConfig : undefined;
      const respOpt = responsiveConfig.enabled ? responsiveConfig : undefined;
      const xbOpt = crossBrowserConfig.enabled ? crossBrowserConfig : undefined;
      const perfOpt = performanceConfig.enabled ? performanceConfig : undefined;
      if (scanMode === 'demo') {
        created = await createDemoRun(selectedTargetId, a11yOpt, respOpt, xbOpt, perfOpt);
      } else if (scanMode === 'url') {
        created = await createExternalUrlRun(
          externalUrl.trim(),
          true,
          a11yOpt,
          respOpt,
          xbOpt,
          perfOpt,
        );
        setAuthorizationChecked(false);
      } else if (crawlSourceMode === 'fixture') {
        created = await createCrawlFixtureRun(
          crawlFixtureId,
          crawlConfig,
          a11yOpt,
          respOpt,
          scanPlan,
          xbOpt,
          perfOpt,
        );
      } else {
        created = await createCrawlExternalRun(
          externalUrl.trim(),
          true,
          crawlConfig,
          a11yOpt,
          respOpt,
          scanPlan,
          xbOpt,
          perfOpt,
        );
        setAuthorizationChecked(false);
      }
      setActiveRun(created);
      setActiveRoute('scan');
      void refreshHistory();
    } catch (error: unknown) {
      if (error instanceof ApiRequestError && error.statusCode === 409) {
        const details = error.details as { activeRunId?: string } | undefined;
        setConflictRunId(details?.activeRunId ?? null);
      }
      setActionError(error instanceof Error ? error.message : 'Failed to start scan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchA11yDemoFixture = async (targetId: DemoTargetId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledConfig: AccessibilityConfig = { ...accessibilityConfig, enabled: true };
      setAccessibilityConfig(enabledConfig);
      setScanMode('demo');
      setSelectedTargetId(targetId);
      const created = await createDemoRun(targetId, enabledConfig);
      setActiveRun(created);
      setActiveRoute('accessibility');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start accessibility fixture scan.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchA11yCrawlFixture = async (fixtureId: MultiPageFixtureId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledConfig: AccessibilityConfig = { ...accessibilityConfig, enabled: true };
      setAccessibilityConfig(enabledConfig);
      setScanMode('crawl');
      setCrawlSourceMode('fixture');
      setCrawlFixtureId(fixtureId);
      const created = await createCrawlFixtureRun(fixtureId, crawlConfig, enabledConfig);
      setActiveRun(created);
      setActiveRoute('accessibility');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start accessibility crawl fixture.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchRespDemoFixture = async (targetId: DemoTargetId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledResp: ResponsiveConfig = { ...responsiveConfig, enabled: true };
      const targetMeta = targets.find((t) => t.id === targetId);
      const a11yOpt = targetMeta?.isAccessibilityFixture
        ? { ...accessibilityConfig, enabled: true }
        : undefined;
      setResponsiveConfig(enabledResp);
      if (a11yOpt) setAccessibilityConfig(a11yOpt);
      setScanMode('demo');
      setSelectedTargetId(targetId);
      const created = await createDemoRun(targetId, a11yOpt, enabledResp);
      setActiveRun(created);
      setActiveRoute('responsive');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start responsive fixture scan.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchRespCrawlFixture = async (fixtureId: MultiPageFixtureId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledResp: ResponsiveConfig = { ...responsiveConfig, enabled: true };
      setResponsiveConfig(enabledResp);
      setScanMode('crawl');
      setCrawlSourceMode('fixture');
      setCrawlFixtureId(fixtureId);
      const created = await createCrawlFixtureRun(fixtureId, crawlConfig, undefined, enabledResp);
      setActiveRun(created);
      setActiveRoute('responsive');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start responsive crawl fixture.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchXbDemoFixture = async (targetId: DemoTargetId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledXb: CrossBrowserConfig = { ...crossBrowserConfig, enabled: true };
      const targetMeta = targets.find((t) => t.id === targetId);
      const a11yOpt = targetMeta?.isAccessibilityFixture
        ? { ...accessibilityConfig, enabled: true }
        : undefined;
      const respOpt = targetMeta?.isResponsiveFixture
        ? { ...responsiveConfig, enabled: true }
        : undefined;
      setCrossBrowserConfig(enabledXb);
      if (a11yOpt) setAccessibilityConfig(a11yOpt);
      if (respOpt) setResponsiveConfig(respOpt);
      setScanMode('demo');
      setSelectedTargetId(targetId);
      const created = await createDemoRun(targetId, a11yOpt, respOpt, enabledXb);
      setActiveRun(created);
      setActiveRoute('cross-browser');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start cross-browser fixture scan.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchXbCrawlFixture = async (fixtureId: MultiPageFixtureId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledXb: CrossBrowserConfig = { ...crossBrowserConfig, enabled: true };
      setCrossBrowserConfig(enabledXb);
      setScanMode('crawl');
      setCrawlSourceMode('fixture');
      setCrawlFixtureId(fixtureId);
      const created = await createCrawlFixtureRun(
        fixtureId,
        crawlConfig,
        undefined,
        undefined,
        scanPlan,
        enabledXb,
      );
      setActiveRun(created);
      setActiveRoute('cross-browser');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start cross-browser crawl fixture.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchPerfDemoFixture = async (targetId: DemoTargetId) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    setIsSubmitting(true);
    try {
      const enabledPerf: PerformanceConfig = { ...performanceConfig, enabled: true };
      const targetMeta = targets.find((t) => t.id === targetId);
      const a11yOpt = targetMeta?.isAccessibilityFixture
        ? { ...accessibilityConfig, enabled: true }
        : undefined;
      const respOpt = targetMeta?.isResponsiveFixture
        ? { ...responsiveConfig, enabled: true }
        : undefined;
      const xbOpt = targetMeta?.isCrossBrowserFixture
        ? { ...crossBrowserConfig, enabled: true }
        : undefined;
      setPerformanceConfig(enabledPerf);
      if (a11yOpt) setAccessibilityConfig(a11yOpt);
      if (respOpt) setResponsiveConfig(respOpt);
      if (xbOpt) setCrossBrowserConfig(xbOpt);
      setScanMode('demo');
      setSelectedTargetId(targetId);
      const created = await createDemoRun(targetId, a11yOpt, respOpt, xbOpt, enabledPerf);
      setActiveRun(created);
      setActiveRoute('performance');
      void refreshHistory();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : 'Failed to start performance fixture scan.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelScan = async () => {
    if (!activeRun || isTerminal(activeRun)) return;
    setActionError(null);
    setIsCancelling(true);
    try {
      const updated = await cancelRunRequest(activeRun.id);
      setActiveRun(updated);
    } catch (error: unknown) {
      setIsCancelling(false);
      setActionError(error instanceof Error ? error.message : 'Failed to cancel active scan.');
    }
  };

  const handleOpenRunById = async (runId: string, stayOnCurrentRoute = false) => {
    setActionError(null);
    setConflictRunId(null);
    setIsCancelling(false);
    try {
      const loaded = await fetchRun(runId);
      setActiveRun(loaded);
      if (loaded.scanKind === 'site_crawl') {
        setScanMode('crawl');
        setCrawlSourceMode(loaded.isControlledFixture ? 'fixture' : 'url');
        if (loaded.crawlFixtureId) {
          setCrawlFixtureId(loaded.crawlFixtureId);
        }
        if (!loaded.isControlledFixture) {
          setExternalUrl(loaded.targetUrl);
        }
        if (loaded.crawlConfig) {
          setCrawlConfig(loaded.crawlConfig);
        }
        setAuthorizationChecked(false);
      } else if (loaded.sourceType === 'custom_url') {
        setScanMode('url');
        setExternalUrl(loaded.targetUrl);
        setAuthorizationChecked(false);
      } else {
        setScanMode('demo');
        if (loaded.targetId) {
          setSelectedTargetId(loaded.targetId);
        }
      }
      if (!stayOnCurrentRoute) {
        setActiveRoute('scan');
      }
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : 'Failed to load selected run.');
    }
  };

  const apiOnline = health !== null && healthError === null;
  const isScanning = activeRun !== null && !isTerminal(activeRun);
  const canRunDemo = apiOnline && health.demoSiteAvailable && targets.length > 0 && !loadingTargets;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 lg:flex-row">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={setActiveRoute}
        historyCount={runs.length}
        health={health}
        healthError={healthError}
        checkingHealth={checkingHealth}
        onRefreshHealth={() => {
          void refreshHealth();
        }}
      />

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl space-y-4">
          {healthError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <strong>Backend API offline:</strong> {healthError}
            </div>
          )}

          {health &&
            !health.demoSiteAvailable &&
            (scanMode === 'demo' || (scanMode === 'crawl' && crawlSourceMode === 'fixture')) && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                <strong>Demo fixture server unavailable:</strong> Could not reach{' '}
                <code className="text-xs">{health.demoSiteOrigin}</code>. Start the demo server via{' '}
                <code className="text-xs">npm run dev</code> before launching a demonstration scan.
              </div>
            )}

          {activeRoute === 'scan' ? (
            <ScanWorkspace
              mode={scanMode}
              onModeChange={handleModeChange}
              targets={targets}
              selectedTargetId={selectedTargetId}
              onSelectTarget={setSelectedTargetId}
              externalUrl={externalUrl}
              onExternalUrlChange={setExternalUrl}
              authorizationChecked={authorizationChecked}
              onAuthorizationCheckedChange={setAuthorizationChecked}
              crawlSourceMode={crawlSourceMode}
              onCrawlSourceModeChange={setCrawlSourceMode}
              crawlFixtureId={crawlFixtureId}
              onCrawlFixtureIdChange={setCrawlFixtureId}
              crawlConfig={crawlConfig}
              onCrawlConfigChange={setCrawlConfig}
              accessibilityConfig={accessibilityConfig}
              onAccessibilityConfigChange={setAccessibilityConfig}
              responsiveConfig={responsiveConfig}
              onResponsiveConfigChange={setResponsiveConfig}
              crossBrowserConfig={crossBrowserConfig}
              onCrossBrowserConfigChange={setCrossBrowserConfig}
              performanceConfig={performanceConfig}
              onPerformanceConfigChange={setPerformanceConfig}
              browserAvailability={browserAvailability}
              scanPlan={scanPlan}
              onScanPlanChange={setScanPlan}
              externalScanEnabled={health?.externalScanEnabled ?? false}
              siteCrawlEnabled={health?.siteCrawlEnabled ?? false}
              externalScanLimits={health?.externalScanLimits ?? null}
              onRunScan={() => {
                void handleRunScan();
              }}
              onCancelScan={() => {
                void handleCancelScan();
              }}
              isCancelling={isCancelling}
              activeRun={activeRun}
              isScanning={isScanning}
              isSubmitting={isSubmitting}
              canRunDemo={canRunDemo}
              apiOnline={apiOnline}
              demoSiteOrigin={health?.demoSiteOrigin ?? null}
              demoSiteAvailable={health?.demoSiteAvailable ?? false}
              actionError={actionError}
              conflictRunId={conflictRunId}
              onOpenRunById={(id) => {
                void handleOpenRunById(id);
              }}
              loadingTargets={loadingTargets}
            />
          ) : activeRoute === 'accessibility' ? (
            <AccessibilityPage
              targets={targets}
              runs={runs}
              activeRun={activeRun}
              accessibilityConfig={accessibilityConfig}
              onAccessibilityConfigChange={setAccessibilityConfig}
              onLaunchDemoFixture={(id) => {
                void handleLaunchA11yDemoFixture(id);
              }}
              onLaunchCrawlFixture={(id) => {
                void handleLaunchA11yCrawlFixture(id);
              }}
              onOpenRunById={(id) => {
                void handleOpenRunById(id, true);
              }}
              onCancelScan={() => {
                void handleCancelScan();
              }}
              onGoToNewScan={() => setActiveRoute('scan')}
              isScanning={isScanning}
              isSubmitting={isSubmitting}
              isCancelling={isCancelling}
              apiOnline={apiOnline}
              demoSiteAvailable={health?.demoSiteAvailable ?? false}
            />
          ) : activeRoute === 'responsive' ? (
            <ResponsivePage
              targets={targets}
              runs={runs}
              activeRun={activeRun}
              responsiveConfig={responsiveConfig}
              onResponsiveConfigChange={setResponsiveConfig}
              onLaunchDemoFixture={(id) => {
                void handleLaunchRespDemoFixture(id);
              }}
              onLaunchCrawlFixture={(id) => {
                void handleLaunchRespCrawlFixture(id);
              }}
              onOpenRunById={(id) => {
                void handleOpenRunById(id, true);
              }}
              onCancelScan={() => {
                void handleCancelScan();
              }}
              onGoToNewScan={() => setActiveRoute('scan')}
              isScanning={isScanning}
              isSubmitting={isSubmitting}
              isCancelling={isCancelling}
              apiOnline={apiOnline}
              demoSiteAvailable={health?.demoSiteAvailable ?? false}
            />
          ) : activeRoute === 'cross-browser' ? (
            <CrossBrowserPage
              targets={targets}
              runs={runs}
              activeRun={activeRun}
              crossBrowserConfig={crossBrowserConfig}
              onCrossBrowserConfigChange={setCrossBrowserConfig}
              onLaunchDemoFixture={(id) => {
                void handleLaunchXbDemoFixture(id);
              }}
              onLaunchCrawlFixture={(id) => {
                void handleLaunchXbCrawlFixture(id);
              }}
              onOpenRunById={(id) => {
                void handleOpenRunById(id, true);
              }}
              onCancelScan={() => {
                void handleCancelScan();
              }}
              onGoToNewScan={() => setActiveRoute('scan')}
              isScanning={isScanning}
              isSubmitting={isSubmitting}
              isCancelling={isCancelling}
              apiOnline={apiOnline}
              demoSiteAvailable={health?.demoSiteAvailable ?? false}
            />
          ) : activeRoute === 'performance' ? (
            <PerformancePage
              targets={targets}
              runs={runs}
              activeRun={activeRun}
              performanceConfig={performanceConfig}
              onPerformanceConfigChange={setPerformanceConfig}
              onLaunchDemoFixture={(id) => {
                void handleLaunchPerfDemoFixture(id);
              }}
              onOpenRunById={(id) => {
                void handleOpenRunById(id, true);
              }}
              onCancelScan={() => {
                void handleCancelScan();
              }}
              onGoToNewScan={() => setActiveRoute('scan')}
              isScanning={isScanning}
              isSubmitting={isSubmitting}
              isCancelling={isCancelling}
              apiOnline={apiOnline}
              demoSiteAvailable={health?.demoSiteAvailable ?? false}
            />
          ) : (
            <RunHistory
              runs={runs}
              loading={loadingHistory}
              onRefresh={() => {
                void refreshHistory();
              }}
              onSelectRun={(id) => {
                void handleOpenRunById(id);
              }}
            />
          )}
        </div>
      </main>
    </div>
  );
}
