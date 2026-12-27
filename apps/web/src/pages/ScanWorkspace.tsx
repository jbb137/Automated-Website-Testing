import { AlertCircle, Radar } from 'lucide-react';
import type { DemoTarget, DemoTargetId, RunRecord } from '@sitelens/shared';
import { FindingsList } from '../components/FindingsList.js';
import { ResultsOverview } from '../components/ResultsOverview.js';
import { RunStatusBanner } from '../components/RunStatusBanner.js';
import { ScanLauncher } from '../components/ScanLauncher.js';
import { ScreenshotViewer } from '../components/ScreenshotViewer.js';

interface ScanWorkspaceProps {
  targets: DemoTarget[];
  selectedTargetId: DemoTargetId;
  onSelectTarget: (targetId: DemoTargetId) => void;
  onRunScan: () => void;
  activeRun: RunRecord | null;
  isScanning: boolean;
  isSubmitting: boolean;
  canRun: boolean;
  demoSiteOrigin: string | null;
  actionError: string | null;
  conflictRunId: string | null;
  onOpenRunById: (runId: string) => void;
  loadingTargets: boolean;
}

export function ScanWorkspace({
  targets,
  selectedTargetId,
  onSelectTarget,
  onRunScan,
  activeRun,
  isScanning,
  isSubmitting,
  canRun,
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
          Run deterministic Playwright checks against controlled local demonstration pages and
          inspect reproducible evidence.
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

      {loadingTargets ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading authorized demonstration targets...
        </div>
      ) : (
        <ScanLauncher
          targets={targets}
          selectedTargetId={selectedTargetId}
          onSelectTarget={onSelectTarget}
          onRunScan={onRunScan}
          isScanning={isScanning}
          isSubmitting={isSubmitting}
          canRun={canRun}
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
            Choose either the Healthy Storefront Demo or the Faulty Diagnostics Demo above and click{' '}
            <strong>Run Scan</strong>. Real results, findings, and a Chromium screenshot will appear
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
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
