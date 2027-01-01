import {
  Accessibility,
  FileText,
  FolderKanban,
  Gauge,
  Globe,
  History,
  Image,
  MonitorSmartphone,
  Play,
  ScanSearch,
  Settings,
} from 'lucide-react';
import type { HealthResponse } from '@sitelens/shared';
import { HealthIndicator } from './HealthIndicator.js';

export type ActiveRoute =
  'scan' | 'accessibility' | 'responsive' | 'cross-browser' | 'performance' | 'history';

interface SidebarProps {
  activeRoute: ActiveRoute;
  onNavigate: (route: ActiveRoute) => void;
  historyCount: number;
  health: HealthResponse | null;
  healthError: string | null;
  checkingHealth: boolean;
  onRefreshHealth: () => void;
}

const PLANNED_ITEMS = [
  { label: 'Projects', icon: FolderKanban },
  { label: 'Visual Regression', icon: Image },
  { label: 'Client Reports', icon: FileText },
  { label: 'Settings', icon: Settings },
] as const;

export function Sidebar({
  activeRoute,
  onNavigate,
  historyCount,
  health,
  healthError,
  checkingHealth,
  onRefreshHealth,
}: SidebarProps) {
  return (
    <aside className="flex w-full flex-col border-b border-slate-200 bg-white lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0">
      <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white shadow-xs">
          <ScanSearch className="h-5 w-5" />
        </div>
        <div>
          <div className="text-sm font-bold tracking-tight text-slate-900">SiteLens QA</div>
          <div className="text-[11px] font-medium text-teal-700">Local Alpha · Phase 3C</div>
        </div>
      </div>

      <nav className="flex-1 space-y-6 px-3 py-4" aria-label="Primary">
        <div>
          <div className="mb-2 px-2 text-[11px] font-semibold tracking-wider text-slate-600 uppercase">
            Workspace
          </div>
          <div className="flex flex-row flex-wrap gap-1 lg:flex-col">
            <button
              type="button"
              onClick={() => onNavigate('scan')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                activeRoute === 'scan'
                  ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Play className="h-4 w-4 shrink-0" />
              <span>New Scan</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('accessibility')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                activeRoute === 'accessibility'
                  ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Accessibility className="h-4 w-4 shrink-0" />
              <span>Accessibility</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('responsive')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                activeRoute === 'responsive'
                  ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <MonitorSmartphone className="h-4 w-4 shrink-0" />
              <span>Responsive</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('cross-browser')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                activeRoute === 'cross-browser'
                  ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Globe className="h-4 w-4 shrink-0" />
              <span>Cross-Browser</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('performance')}
              className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                activeRoute === 'performance'
                  ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Gauge className="h-4 w-4 shrink-0" />
              <span>Performance</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className={`flex items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                activeRoute === 'history'
                  ? 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <History className="h-4 w-4 shrink-0" />
                <span>Run History</span>
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                {historyCount}
              </span>
            </button>
          </div>
        </div>

        <div className="hidden lg:block">
          <div className="mb-2 px-2 text-[11px] font-semibold tracking-wider text-slate-600 uppercase">
            Planned Modules
          </div>
          <div className="space-y-0.5">
            {PLANNED_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  disabled
                  aria-disabled="true"
                  title="Planned for a future development phase"
                  className="flex w-full cursor-not-allowed items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-slate-400"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                    Planned
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      <div className="hidden p-3 lg:block">
        <HealthIndicator
          health={health}
          error={healthError}
          checking={checkingHealth}
          onRefresh={onRefreshHealth}
        />
      </div>
    </aside>
  );
}
