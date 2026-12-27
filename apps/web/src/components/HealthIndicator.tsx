import { RefreshCw } from 'lucide-react';
import type { HealthResponse } from '@sitelens/shared';

interface HealthIndicatorProps {
  health: HealthResponse | null;
  error: string | null;
  checking: boolean;
  onRefresh: () => void;
}

export function HealthIndicator({ health, error, checking, onRefresh }: HealthIndicatorProps) {
  const apiOnline = health !== null && error === null;
  const demoReady = health?.demoSiteAvailable ?? false;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold text-slate-700">Local Environment</span>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh environment health"
          className="rounded p-1 text-slate-500 transition hover:bg-slate-200 hover:text-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-slate-600">API Server</span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <span
              className={`h-2 w-2 rounded-full ${apiOnline ? 'bg-emerald-500' : 'bg-rose-500'}`}
            />
            {apiOnline ? 'Online' : 'Offline'}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-slate-600">Demo Fixtures</span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <span
              className={`h-2 w-2 rounded-full ${
                !apiOnline ? 'bg-slate-300' : demoReady ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {!apiOnline ? 'Unknown' : demoReady ? 'Ready' : 'Unavailable'}
          </span>
        </div>
      </div>

      {health && (
        <div className="mt-2 border-t border-slate-200 pt-2 font-mono text-[10px] text-slate-500">
          v{health.version} · localhost only
        </div>
      )}
    </div>
  );
}
