import { AlertCircle, Radar } from 'lucide-react';
import type { DemoTarget, DemoTargetId, RunRecord, ScanLimitsSnapshot } from '@sitelens/shared';
import { FindingsList } from '../components/FindingsList.js';
import { ResultsOverview } from '../components/ResultsOverview.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';
import { ScanLauncher, type ScanMode } from '../components/ScanLauncher.js';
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
  externalScanEnabled: boolean;
  externalScanLimits: ScanLimitsSnapshot | null;
  onRunScan: () => void;
  activeRun: RunRecord | null;
  isScanning: boolean;
  isSubmitting: boolean;
  canRunDemo: boolean;
  apiOnline: boolean;
  demoSiteOrigin: string | null;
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
  externalScanEnabled,
  externalScanLimits,
  onRunScan,
  activeRun,
  isScanning,
  isSubmitting,
  canRunDemo,
  apiOnline,
  demoSiteOrigin,
  actionError,
  conflictRunId,
  onOpenRunById,
  loadingTargets,
}: ScanWorkspaceProps) {
  const screenshotArtifact =
    activeRun?.artifacts.find((artifact) => artifact.kind === 'screenshot') ?? null;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Website Inspection</h1>
        <p className="mt-1 text-sm text-slate-600">
          Run deterministic single-page Playwright checks against controlled local fixtures or
          authorized public websites.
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
          externalScanEnabled={externalScanEnabled}
          externalScanLimits={externalScanLimits}
          onRunScan={onRunScan}
          isScanning={isScanning}
          isSubmitting={isSubmitting}
          canRunDemo={canRunDemo}
          apiOnline={apiOnline}
          demoSiteOrigin={demoSiteOrigin}
        />
      )}

      {!activeRun ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <Radar className="h-6 w-6" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">Ready to run your first scan</h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-600">
            Choose a controlled demonstration fixture or switch to <strong>Website URL</strong> to
            inspect an authorized public page. Real findings and a Chromium screenshot will appear
            here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <RunStatusBanner run={activeRun} />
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
        </div>
      )}
    </div>
  );
}
