import { useCallback, useEffect, useState } from 'react';
import { Gauge, Loader2, Play, RefreshCw, Square } from 'lucide-react';
import {
  ALL_PERFORMANCE_PROFILES,
  type DemoTarget,
  type DemoTargetId,
  type PerformanceAvailability,
  type PerformanceConfig,
  type PerformanceProfileId,
  type RunRecord,
  type RunSummary,
} from '@sitelens/shared';
import { fetchPerformanceStatus } from '../lib/api.js';
import { PerformanceResultsView } from '../components/PerformanceResultsView.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';

interface PerformancePageProps {
  targets: DemoTarget[];
  runs: RunSummary[];
  activeRun: RunRecord | null;
  performanceConfig: PerformanceConfig;
  onPerformanceConfigChange: (config: PerformanceConfig) => void;
  onLaunchDemoFixture: (targetId: DemoTargetId) => void;
  onOpenRunById: (runId: string) => void;
  onCancelScan: () => void;
  onGoToNewScan: () => void;
  isScanning: boolean;
  isSubmitting: boolean;
  isCancelling: boolean;
  apiOnline: boolean;
  demoSiteAvailable: boolean;
}

export function PerformancePage({
  targets,
  runs,
  activeRun,
  performanceConfig,
  onPerformanceConfigChange,
  onLaunchDemoFixture,
  onOpenRunById,
  onCancelScan,
  onGoToNewScan,
  isScanning,
  isSubmitting,
  isCancelling,
  apiOnline,
  demoSiteAvailable,
}: PerformancePageProps) {
  const [availability, setAvailability] = useState<PerformanceAvailability | null>(null);
  const [checking, setChecking] = useState(false);

  const loadStatus = useCallback(async (refresh = false) => {
    setChecking(true);
    try {
      const res = await fetchPerformanceStatus(refresh);
      setAvailability(res);
    } catch {
      setAvailability(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!apiOnline) return;
    let cancelled = false;
    fetchPerformanceStatus(false)
      .then((res) => {
        if (!cancelled) setAvailability(res);
      })
      .catch(() => {
        if (!cancelled) setAvailability(null);
      });
    return () => {
      cancelled = true;
    };
  }, [apiOnline]);

  const busy = isScanning || isSubmitting;
  const canLaunch = apiOnline && demoSiteAvailable && !busy;
  const perfTargets = targets.filter((t) => t.isPerformanceFixture);
  const perfRuns = runs.filter(
    (r) => r.performanceSummary !== null && r.performanceSummary.status !== 'not_run',
  );

  const toggleProfile = (profile: PerformanceProfileId) => {
    const exists = performanceConfig.profiles.includes(profile);
    if (exists && performanceConfig.profiles.length === 1) return;
    const next = exists
      ? performanceConfig.profiles.filter((p) => p !== profile)
      : [...performanceConfig.profiles, profile];
    onPerformanceConfigChange({ ...performanceConfig, profiles: next });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Website Performance Analysis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Zero-extra-request lightweight Chromium timings and guarded Lighthouse 13 laboratory
            performance audits. Controlled lab measurements only — not real-user field data.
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

      {/* Availability Status Card */}
      <section
        aria-label="Lighthouse audit engine availability"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs"
      >
        <div>
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <span>Detailed Audit Engine (Lighthouse 13)</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                availability?.available
                  ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  : 'bg-slate-100 text-slate-700 ring-slate-300'
              }`}
            >
              {availability
                ? availability.available
                  ? `Available (${availability.lighthouseVersion ?? '13.x'})`
                  : 'Unavailable'
                : 'Checking...'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-600">
            {availability?.message ??
              'Checking local Lighthouse and Playwright Chromium availability.'}
          </p>
        </div>
        <button
          type="button"
          disabled={checking || !apiOnline}
          onClick={() => void loadStatus(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
          Recheck Status
        </button>
      </section>

      {/* Fixture Launcher */}
      <section
        aria-label="Performance fixture quick launcher"
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Controlled Performance Fixtures (Fixtures A–F &amp; H)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Choose lightweight (0 extra requests) or detailed guarded Lighthouse lab auditing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Performance measurement mode"
              value={performanceConfig.mode}
              disabled={busy}
              onChange={(e) =>
                onPerformanceConfigChange({
                  ...performanceConfig,
                  mode: e.target.value as 'lightweight' | 'detailed',
                })
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="lightweight">Lightweight (0 extra reqs)</option>
              <option value="detailed">Detailed (Lighthouse Lab)</option>
            </select>
            {performanceConfig.mode === 'detailed' && (
              <>
                {ALL_PERFORMANCE_PROFILES.map((p) => {
                  const checked = performanceConfig.profiles.includes(p);
                  return (
                    <label
                      key={p}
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
                        onChange={() => toggleProfile(p)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700"
                      />
                      <span className="capitalize">{p}</span>
                    </label>
                  );
                })}
                <select
                  aria-label="Audit repeat count"
                  value={performanceConfig.repeats}
                  disabled={busy}
                  onChange={(e) =>
                    onPerformanceConfigChange({
                      ...performanceConfig,
                      repeats: Number(e.target.value),
                    })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
                >
                  <option value={1}>1 repeat</option>
                  <option value={2}>2 repeats</option>
                  <option value={3}>3 repeats</option>
                </select>
              </>
            )}
            {isScanning && (
              <button
                type="button"
                onClick={onCancelScan}
                disabled={isCancelling}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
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
          {perfTargets.map((target) => (
            <button
              key={target.id}
              type="button"
              disabled={!canLaunch}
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
                Run Performance Check
              </span>
            </button>
          ))}
        </div>

        {perfRuns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-xs">
            <label htmlFor="perf-run-picker" className="font-medium text-slate-700">
              Inspect saved performance run:
            </label>
            <select
              id="perf-run-picker"
              value={
                activeRun &&
                activeRun.performanceSummary &&
                activeRun.performanceSummary.status !== 'not_run'
                  ? activeRun.id
                  : ''
              }
              onChange={(e) => {
                if (e.target.value) onOpenRunById(e.target.value);
              }}
              className="max-w-md rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">Select a run with performance results...</option>
              {perfRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.targetName} — {r.performanceSummary?.mode} ({r.performanceSummary?.status})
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
          <PerformanceResultsView run={activeRun} isRunning={isScanning} />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700">
            <Gauge className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">No performance scan selected yet</h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Run a controlled performance fixture above, or enable{' '}
            <strong>Include Performance Analysis</strong> inside <strong>New Scan</strong> for any
            authorized website URL or multi-page crawl.
          </p>
        </div>
      )}
    </div>
  );
}
