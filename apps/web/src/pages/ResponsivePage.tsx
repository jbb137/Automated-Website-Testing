import { Loader2, MonitorSmartphone, Play, Square } from 'lucide-react';
import {
  RESPONSIVE_MULTI_PAGE_DEMO_TARGET,
  RESPONSIVE_PRESETS,
  type DemoTarget,
  type DemoTargetId,
  type MultiPageFixtureId,
  type ResponsiveConfig,
  type ResponsivePresetId,
  type RunRecord,
  type RunSummary,
} from '@sitelens/shared';
import { ResponsiveResultsView } from '../components/ResponsiveResultsView.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';

interface ResponsivePageProps {
  targets: DemoTarget[];
  runs: RunSummary[];
  activeRun: RunRecord | null;
  responsiveConfig: ResponsiveConfig;
  onResponsiveConfigChange: (config: ResponsiveConfig) => void;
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

const PRESET_LIST: readonly ResponsivePresetId[] = ['desktop', 'tablet', 'mobile', 'small_mobile'];

export function ResponsivePage({
  targets,
  runs,
  activeRun,
  responsiveConfig,
  onResponsiveConfigChange,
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
}: ResponsivePageProps) {
  const busy = isScanning || isSubmitting;
  const canLaunchFixture = apiOnline && demoSiteAvailable && !busy;
  const respTargets = targets.filter((t) => t.isResponsiveFixture);
  const respRuns = runs.filter(
    (r) => r.responsiveSummary !== null && r.responsiveSummary.status !== 'not_run',
  );

  const toggleProfile = (id: ResponsivePresetId) => {
    const exists = responsiveConfig.profiles.includes(id);
    if (exists && responsiveConfig.profiles.length === 1 && !responsiveConfig.customViewport) {
      return;
    }
    const next = exists
      ? responsiveConfig.profiles.filter((p) => p !== id)
      : [...responsiveConfig.profiles, id];
    onResponsiveConfigChange({ ...responsiveConfig, profiles: next });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Responsive &amp; Multi-Viewport Analysis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Deterministic Chromium geometry checks across emulated desktop, tablet, and mobile
            viewports. Does not claim physical iPhone, Android, Safari, or touchscreen
            compatibility.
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

      {/* Quick Fixture Launcher */}
      <section
        aria-label="Responsive quick launcher"
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Controlled Responsive Fixtures (Fixtures A–F)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Select up to 4 emulated Chromium viewport profiles and run isolated layout checks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {PRESET_LIST.map((id) => {
              const p = RESPONSIVE_PRESETS[id];
              const checked = responsiveConfig.profiles.includes(id);
              return (
                <label
                  key={id}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 ${
                    checked
                      ? 'border-teal-600 bg-teal-50 text-teal-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={() => toggleProfile(id)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                  />
                  <span>
                    {p.id.replace('_', ' ')} ({p.width}×{p.height})
                  </span>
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
          {respTargets.map((target) => (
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
            onClick={() => onLaunchCrawlFixture(RESPONSIVE_MULTI_PAGE_DEMO_TARGET.id)}
            className="flex flex-col items-start justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left text-xs transition hover:border-teal-500 hover:bg-teal-50/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div>
              <div className="font-semibold text-slate-900">
                {RESPONSIVE_MULTI_PAGE_DEMO_TARGET.name}
              </div>
              <div className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                3-page crawl aggregating shared wide nav overflow &amp; page-specific issues.
              </div>
            </div>
            <span className="mt-2.5 inline-flex items-center gap-1 font-semibold text-teal-800">
              <Play className="h-3 w-3" />
              Crawl Fixture E
            </span>
          </button>
        </div>

        {respRuns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-xs">
            <label htmlFor="resp-run-picker" className="font-medium text-slate-700">
              Inspect saved responsive run:
            </label>
            <select
              id="resp-run-picker"
              value={
                activeRun &&
                activeRun.responsiveSummary &&
                activeRun.responsiveSummary.status !== 'not_run'
                  ? activeRun.id
                  : ''
              }
              onChange={(e) => {
                if (e.target.value) onOpenRunById(e.target.value);
              }}
              className="max-w-md rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">Select a run with responsive results...</option>
              {respRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.targetName} — {r.responsiveSummary?.uniqueDetectedIssueGroups ?? 0} issue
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
          <ResponsiveResultsView run={activeRun} isRunning={isScanning} />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700">
            <MonitorSmartphone className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">No responsive scan selected yet</h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Run one of the local responsive fixtures above, or enable{' '}
            <strong>Include Responsive Analysis</strong> in <strong>New Scan</strong> for any
            authorized website URL or multi-page crawl.
          </p>
        </div>
      )}
    </div>
  );
}
