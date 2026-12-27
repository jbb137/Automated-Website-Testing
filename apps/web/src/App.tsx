import { useCallback, useEffect, useState } from 'react';
import type {
  DemoTarget,
  DemoTargetId,
  HealthResponse,
  RunRecord,
  RunSummary,
} from '@sitelens/shared';
import { Sidebar, type ActiveRoute } from './components/Sidebar.js';
import {
  ApiRequestError,
  createRun,
  fetchHealth,
  fetchRun,
  fetchRuns,
  fetchTargets,
} from './lib/api.js';
import { RunHistory } from './pages/RunHistory.js';
import { ScanWorkspace } from './pages/ScanWorkspace.js';

const POLL_INTERVAL_MS = 750;
const HEALTH_POLL_INTERVAL_MS = 10_000;

function isTerminal(run: RunRecord): boolean {
  return run.executionStatus === 'completed' || run.executionStatus === 'engine_error';
}

export function App() {
  const [activeRoute, setActiveRoute] = useState<ActiveRoute>('scan');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [targets, setTargets] = useState<DemoTarget[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(true);
  const [selectedTargetId, setSelectedTargetId] = useState<DemoTargetId>('healthy-demo');

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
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

  const handleRunScan = async () => {
    setActionError(null);
    setConflictRunId(null);
    setIsSubmitting(true);
    try {
      const created = await createRun(selectedTargetId);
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

  const handleOpenRunById = async (runId: string) => {
    setActionError(null);
    setConflictRunId(null);
    try {
      const loaded = await fetchRun(runId);
      setActiveRun(loaded);
      setSelectedTargetId(loaded.targetId);
      setActiveRoute('scan');
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : 'Failed to load selected run.');
    }
  };

  const isScanning = activeRun !== null && !isTerminal(activeRun);
  const canRun =
    health !== null &&
    healthError === null &&
    health.demoSiteAvailable &&
    targets.length > 0 &&
    !loadingTargets;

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

          {health && !health.demoSiteAvailable && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <strong>Demo fixture server unavailable:</strong> Could not reach{' '}
              <code className="text-xs">{health.demoSiteOrigin}</code>. Start the demo server via{' '}
              <code className="text-xs">npm run dev</code> before launching a scan.
            </div>
          )}

          {activeRoute === 'scan' ? (
            <ScanWorkspace
              targets={targets}
              selectedTargetId={selectedTargetId}
              onSelectTarget={setSelectedTargetId}
              onRunScan={() => {
                void handleRunScan();
              }}
              activeRun={activeRun}
              isScanning={isScanning}
              isSubmitting={isSubmitting}
              canRun={canRun}
              demoSiteOrigin={health?.demoSiteOrigin ?? null}
              actionError={actionError}
              conflictRunId={conflictRunId}
              onOpenRunById={(id) => {
                void handleOpenRunById(id);
              }}
              loadingTargets={loadingTargets}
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
