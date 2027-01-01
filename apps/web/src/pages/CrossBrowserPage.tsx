import { useCallback, useEffect, useState } from 'react';
import { Globe, Loader2, Play, RefreshCw, Square } from 'lucide-react';
import {
  ALL_BROWSER_ENGINES,
  CROSS_BROWSER_ENGINE_META,
  XB_MULTI_PAGE_DEMO_TARGET,
  type BrowserEngineAvailability,
  type BrowserEngineId,
  type CrossBrowserConfig,
  type DemoTarget,
  type DemoTargetId,
  type MultiPageFixtureId,
  type RunRecord,
  type RunSummary,
} from '@sitelens/shared';
import { fetchBrowsers } from '../lib/api.js';
import { CrossBrowserResultsView } from '../components/CrossBrowserResultsView.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';

interface CrossBrowserPageProps {
  targets: DemoTarget[];
  runs: RunSummary[];
  activeRun: RunRecord | null;
  crossBrowserConfig: CrossBrowserConfig;
  onCrossBrowserConfigChange: (config: CrossBrowserConfig) => void;
  onLaunchDemoFixture: (targetId: DemoTargetId) => void;
  onLaunchCrawlFixture: (fixtureId: MultiPageFixtureId) => void;
  onOpenRunById: (runId: string) => void;
  onCancelScan: () => void;
  onGoToNewScan: () => void;
  isScanning: boolean;
  isSubmitting: boolean;
  isCancelling: boolean;
  apiOnline: boolean;
  demoSiteAvailable: boolean;
}

export function CrossBrowserPage({
  targets,
  runs,
  activeRun,
  crossBrowserConfig,
  onCrossBrowserConfigChange,
  onLaunchDemoFixture,
  onLaunchCrawlFixture,
  onOpenRunById,
  onCancelScan,
  onGoToNewScan,
  isScanning,
  isSubmitting,
  isCancelling,
  apiOnline,
  demoSiteAvailable,
}: CrossBrowserPageProps) {
  const [browsers, setBrowsers] = useState<BrowserEngineAvailability[]>([]);
  const [checkingBrowsers, setCheckingBrowsers] = useState(false);

  const loadBrowsers = useCallback(async (probe = false) => {
    setCheckingBrowsers(true);
    try {
      const res = await fetchBrowsers(probe);
      setBrowsers(res.browsers);
    } catch {
      setBrowsers([]);
    } finally {
      setCheckingBrowsers(false);
    }
  }, []);

  useEffect(() => {
    if (!apiOnline) return;
    let cancelled = false;
    fetchBrowsers(false)
      .then((res) => {
        if (!cancelled) setBrowsers(res.browsers);
      })
      .catch(() => {
        if (!cancelled) setBrowsers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [apiOnline]);

  const busy = isScanning || isSubmitting;
  const canLaunchFixture = apiOnline && demoSiteAvailable && !busy;
  const xbTargets = targets.filter((t) => t.isCrossBrowserFixture);
  const xbRuns = runs.filter(
    (r) => r.crossBrowserSummary !== null && r.crossBrowserSummary.status !== 'not_run',
  );

  const toggleEngine = (eng: BrowserEngineId) => {
    const exists = crossBrowserConfig.engines.includes(eng);
    if (exists && crossBrowserConfig.engines.length === 1) return;
    const next = exists
      ? crossBrowserConfig.engines.filter((x) => x !== eng)
      : [...crossBrowserConfig.engines, eng];
    onCrossBrowserConfigChange({ ...crossBrowserConfig, engines: next });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Cross-Browser Compatibility Analysis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Genuine Playwright-managed desktop Chromium, Firefox, and WebKit checks at 1280×720 @1x.
            Does not establish compatibility with physical devices, installed Safari, or all branded
            browser releases.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToNewScan}
          className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
        >
          Scan External URL or Site Crawl
        </button>
      </div>

      {/* Browser Availability Panel */}
      <section
        aria-label="Local Playwright browser availability"
        className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Local Browser Engines</h2>
            <p className="text-xs text-slate-600">
              Scans never auto-download browser binaries. Missing engines show setup instructions
              without being reported as website defects.
            </p>
          </div>
          <button
            type="button"
            disabled={checkingBrowsers || !apiOnline}
            onClick={() => void loadBrowsers(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingBrowsers ? 'animate-spin' : ''}`} />
            Probe Launch
          </button>
        </div>

        <div className="grid gap-2.5 md:grid-cols-3">
          {ALL_BROWSER_ENGINES.map((eng) => {
            const avail = browsers.find((b) => b.engine === eng);
            const meta = CROSS_BROWSER_ENGINE_META[eng];
            return (
              <div
                key={eng}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{meta.label}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                      avail?.status === 'available'
                        ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                        : 'bg-slate-100 text-slate-700 ring-slate-300'
                    }`}
                  >
                    {avail ? avail.status.replace('_', ' ') : 'checking...'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  {avail?.version ? `Version ${avail.version} · ` : ''}
                  {meta.scopeNote}
                </p>
                {avail && avail.status !== 'available' && (
                  <code className="mt-1.5 block rounded border border-slate-200 bg-white px-2 py-1 text-[10px] text-slate-800">
                    {avail.installCommand}
                  </code>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Fixture Launcher */}
      <section
        aria-label="Cross-browser quick launcher"
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Controlled Cross-Browser Fixtures (Fixtures A–F)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Select browser engines to run comparable desktop checks against local fixtures.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {ALL_BROWSER_ENGINES.map((eng) => {
              const checked = crossBrowserConfig.engines.includes(eng);
              return (
                <label
                  key={eng}
                  className={`flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                    checked
                      ? 'border-teal-600 bg-teal-50 text-teal-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={() => toggleEngine(eng)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  <span>{CROSS_BROWSER_ENGINE_META[eng].label}</span>
                </label>
              );
            })}
            {isScanning && (
              <button
                type="button"
                onClick={onCancelScan}
                disabled={isCancelling}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
              >
                {isCancelling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-3 w-3 fill-current" />
                )}
                Cancel Scan
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {xbTargets.map((target) => (
            <button
              key={target.id}
              type="button"
              disabled={!canLaunchFixture}
              onClick={() => onLaunchDemoFixture(target.id)}
              className="flex flex-col items-start justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left text-xs transition hover:border-teal-500 hover:bg-teal-50/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div>
                <div className="font-semibold text-slate-900">{target.name}</div>
                <div className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                  {target.expectedFindingsSummary}
                </div>
              </div>
              <span className="mt-2.5 inline-flex items-center gap-1 font-semibold text-teal-800">
                <Play className="h-3 w-3" />
                Run Check
              </span>
            </button>
          ))}
          <button
            type="button"
            disabled={!canLaunchFixture}
            onClick={() => onLaunchCrawlFixture(XB_MULTI_PAGE_DEMO_TARGET.id)}
            className="flex flex-col items-start justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left text-xs transition hover:border-teal-500 hover:bg-teal-50/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div>
              <div className="font-semibold text-slate-900">{XB_MULTI_PAGE_DEMO_TARGET.name}</div>
              <div className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                Multi-page crawl grouping a shared Firefox-only JS fault and a WebKit 404 asset.
              </div>
            </div>
            <span className="mt-2.5 inline-flex items-center gap-1 font-semibold text-teal-800">
              <Play className="h-3 w-3" />
              Crawl Fixture F
            </span>
          </button>
        </div>

        {xbRuns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-xs">
            <label htmlFor="xb-run-picker" className="font-medium text-slate-700">
              Inspect saved cross-browser run:
            </label>
            <select
              id="xb-run-picker"
              value={
                activeRun &&
                activeRun.crossBrowserSummary &&
                activeRun.crossBrowserSummary.status !== 'not_run'
                  ? activeRun.id
                  : ''
              }
              onChange={(e) => {
                if (e.target.value) onOpenRunById(e.target.value);
              }}
              className="max-w-md rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">Select a run with cross-browser results...</option>
              {xbRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.targetName} — {r.crossBrowserSummary?.uniqueDetectedIssueGroups ?? 0} issue
                  group(s)
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      {activeRun ? (
        <div className="space-y-4">
          <RunStatusBanner
            run={activeRun}
            onCancel={isScanning ? onCancelScan : undefined}
            isCancelling={isCancelling}
          />
          <CrossBrowserResultsView run={activeRun} isRunning={isScanning} />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700">
            <Globe className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">
            No cross-browser scan selected yet
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Run one of the local cross-browser fixtures above, or enable{' '}
            <strong>Include Cross-Browser Compatibility Analysis</strong> in{' '}
            <strong>New Scan</strong> for any authorized website URL or multi-page crawl.
          </p>
        </div>
      )}
    </div>
  );
}
