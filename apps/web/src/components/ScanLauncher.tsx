import { AlertTriangle, CheckCircle2, Loader2, Play, ShieldCheck } from 'lucide-react';
import type { DemoTarget, DemoTargetId } from '@sitelens/shared';

interface ScanLauncherProps {
  targets: DemoTarget[];
  selectedTargetId: DemoTargetId;
  onSelectTarget: (targetId: DemoTargetId) => void;
  onRunScan: () => void;
  isScanning: boolean;
  isSubmitting: boolean;
  canRun: boolean;
  demoSiteOrigin: string | null;
}

export function ScanLauncher({
  targets,
  selectedTargetId,
  onSelectTarget,
  onRunScan,
  isScanning,
  isSubmitting,
  canRun,
  demoSiteOrigin,
}: ScanLauncherProps) {
  const busy = isScanning || isSubmitting;

  return (
    <section
      aria-labelledby="scan-config-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 id="scan-config-heading" className="text-base font-semibold text-slate-900">
              Authorized Demonstration Scan
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
              <ShieldCheck className="h-3 w-3 text-teal-700" />
              Local Fixtures Only
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Select a controlled demonstration website to run a real Playwright Chromium inspection.
            External URL scanning is intentionally disabled until Phase 2.
          </p>
        </div>

        <button
          type="button"
          onClick={onRunScan}
          disabled={!canRun || busy}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          <span>{busy ? 'Scan Running...' : 'Run Scan'}</span>
        </button>
      </div>

      <div
        className="grid gap-3 md:grid-cols-2"
        role="radiogroup"
        aria-label="Demonstration target"
      >
        {targets.map((target) => {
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
    </section>
  );
}
