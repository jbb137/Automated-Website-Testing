import { Accessibility, Loader2, Play, Square } from 'lucide-react';
import {
  A11Y_MULTI_PAGE_DEMO_TARGET,
  type AccessibilityConfig,
  type AccessibilityProfile,
  type DemoTarget,
  type DemoTargetId,
  type MultiPageFixtureId,
  type RunRecord,
  type RunSummary,
} from '@sitelens/shared';
import { AccessibilityResultsView } from '../components/AccessibilityResultsView.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';

interface AccessibilityPageProps {
  targets: DemoTarget[];
  runs: RunSummary[];
  activeRun: RunRecord | null;
  accessibilityConfig: AccessibilityConfig;
  onAccessibilityConfigChange: (config: AccessibilityConfig) => void;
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

export function AccessibilityPage({
  targets,
  runs,
  activeRun,
  accessibilityConfig,
  onAccessibilityConfigChange,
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
}: AccessibilityPageProps) {
  const busy = isScanning || isSubmitting;
  const canLaunchFixture = apiOnline && demoSiteAvailable && !busy;
  const a11yTargets = targets.filter((t) => t.isAccessibilityFixture);
  const a11yRuns = runs.filter(
    (r) => r.accessibilitySummary !== null && r.accessibilitySummary.status !== 'not_run',
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Accessibility Analysis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Automated WCAG 2.2 Level A/AA rule checks powered by locally bundled{' '}
            <code className="text-xs">axe-core</code>. Automated findings supplement — never replace
            — manual keyboard, screen-reader, and visual review.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToNewScan}
          className="inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
        >
          Scan External URL or Site Crawl
        </button>
      </div>

      {/* Quick Accessibility Fixture Launcher */}
      <section
        aria-label="Accessibility module quick launcher"
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Controlled Accessibility Test Fixtures (Fixtures A–E)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Verify automated detection, grouping, ambiguous warnings, and cross-module separation
              against local fixtures.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="font-medium text-slate-700">Profile</span>
              <select
                aria-label="Accessibility quick launcher profile"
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
                <option value="wcag22aa">WCAG 2.2 A/AA</option>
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
              <span>Element crops</span>
            </label>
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

        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          {a11yTargets.map((target) => (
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
            onClick={() => onLaunchCrawlFixture(A11Y_MULTI_PAGE_DEMO_TARGET.id)}
            className="flex flex-col items-start justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left text-xs transition hover:border-teal-500 hover:bg-teal-50/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div>
              <div className="font-semibold text-slate-900">{A11Y_MULTI_PAGE_DEMO_TARGET.name}</div>
              <div className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                Multi-page crawl aggregating shared nav defects &amp; unique page violations.
              </div>
            </div>
            <span className="mt-2.5 inline-flex items-center gap-1 font-semibold text-teal-800">
              <Play className="h-3 w-3" />
              Crawl Fixture C
            </span>
          </button>
        </div>

        {a11yRuns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-xs">
            <label htmlFor="a11y-run-picker" className="font-medium text-slate-700">
              Inspect saved accessibility run:
            </label>
            <select
              id="a11y-run-picker"
              value={
                activeRun &&
                activeRun.accessibilitySummary &&
                activeRun.accessibilitySummary.status !== 'not_run'
                  ? activeRun.id
                  : ''
              }
              onChange={(e) => {
                if (e.target.value) onOpenRunById(e.target.value);
              }}
              className="max-w-md rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="">Select a run with accessibility results...</option>
              {a11yRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.targetName} — {r.accessibilitySummary?.uniqueViolationRuleGroups ?? 0} rule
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
          <AccessibilityResultsView run={activeRun} isRunning={isScanning} />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700">
            <Accessibility className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">
            No accessibility scan selected yet
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Run one of the local accessibility fixtures above, or enable{' '}
            <strong>Include Accessibility Analysis</strong> in <strong>New Scan</strong> for any
            authorized website URL or multi-page crawl.
          </p>
        </div>
      )}
    </div>
  );
}
