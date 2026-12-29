import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Globe,
  Loader2,
  Play,
  ShieldCheck,
} from 'lucide-react';
import {
  validateExternalUrlSyntax,
  type DemoTarget,
  type DemoTargetId,
  type ScanLimitsSnapshot,
} from '@sitelens/shared';

export type ScanMode = 'demo' | 'url';

interface ScanLauncherProps {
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
  isScanning: boolean;
  isSubmitting: boolean;
  canRunDemo: boolean;
  apiOnline: boolean;
  demoSiteOrigin: string | null;
}

export function ScanLauncher({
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
  isScanning,
  isSubmitting,
  canRunDemo,
  apiOnline,
  demoSiteOrigin,
}: ScanLauncherProps) {
  const busy = isScanning || isSubmitting;
  const urlValidation = externalUrl.trim() ? validateExternalUrlSyntax(externalUrl) : null;
  const canRunExternal =
    apiOnline &&
    externalScanEnabled &&
    authorizationChecked &&
    urlValidation !== null &&
    urlValidation.ok;
  const canRun = mode === 'demo' ? canRunDemo : canRunExternal;

  return (
    <section
      aria-labelledby="scan-config-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="scan-config-heading" className="text-base font-semibold text-slate-900">
              {mode === 'demo' ? 'Demonstration Mode' : 'Website Scan Mode'}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
              <ShieldCheck className="h-3 w-3 text-teal-700" />
              {mode === 'demo' ? 'Local Fixtures Only' : 'Guard Proxy Enforced'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {mode === 'demo'
              ? 'Select a controlled demonstration fixture to verify deterministic Playwright detection.'
              : 'Inspect a single authorized public http(s) webpage using an isolated browser and outbound network guard.'}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-nowrap">
          <div
            role="tablist"
            aria-label="Scan mode"
            className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'demo'}
              disabled={busy}
              onClick={() => onModeChange('demo')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                mode === 'demo'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:cursor-not-allowed`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Demo Fixtures
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'url'}
              disabled={busy}
              onClick={() => onModeChange('url')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                mode === 'url'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:cursor-not-allowed`}
            >
              <Globe className="h-3.5 w-3.5" />
              Website URL
            </button>
          </div>

          <button
            type="button"
            onClick={onRunScan}
            disabled={!canRun || busy}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            <span>{busy ? 'Scan Running...' : 'Run Scan'}</span>
          </button>
        </div>
      </div>

      {mode === 'demo' ? (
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
      ) : (
        <div className="space-y-4">
          {!externalScanEnabled && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
            >
              External website scanning is currently disabled by server configuration.
            </div>
          )}

          <div>
            <label
              htmlFor="external-url-input"
              className="mb-1.5 block text-xs font-semibold text-slate-800"
            >
              Website URL (http:// or https://)
            </label>
            <input
              id="external-url-input"
              type="url"
              value={externalUrl}
              onChange={(event) => onExternalUrlChange(event.target.value)}
              disabled={busy || !externalScanEnabled}
              placeholder="https://your-authorized-site.com"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={urlValidation !== null && !urlValidation.ok}
              aria-describedby="external-url-feedback"
              className={`w-full rounded-lg border bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none ${
                urlValidation && !urlValidation.ok
                  ? 'border-rose-400 focus:border-rose-500 focus:ring-1 focus:ring-rose-500'
                  : 'border-slate-300 focus:border-teal-600 focus:ring-1 focus:ring-teal-600'
              } disabled:bg-slate-100 disabled:text-slate-500`}
            />
            <div id="external-url-feedback" className="mt-1.5 text-xs">
              {urlValidation === null ? (
                <span className="text-slate-500">
                  Public websites on ports 80/443 only. Localhost, private IPs, and embedded
                  credentials are rejected.
                </span>
              ) : urlValidation.ok ? (
                <span className="text-emerald-700">
                  Syntax looks valid. Server-side DNS and outbound guard-proxy checks still run
                  before and during navigation.
                </span>
              ) : (
                <span className="font-medium text-rose-700">{urlValidation.reason}</span>
              )}
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={authorizationChecked}
              onChange={(event) => onAuthorizationCheckedChange(event.target.checked)}
              disabled={busy || !externalScanEnabled}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>
              I confirm that <strong>I own this website or have explicit authorization</strong> from
              its owner to run automated, observational QA checks against this URL.
            </span>
          </label>

          <p className="text-[11px] text-slate-500">
            <strong>Privacy note:</strong> Screenshots may capture visible page content and are not
            automatically scrubbed. Avoid scanning authenticated, personal, or sensitive pages.
          </p>

          <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs md:grid-cols-2">
            <div>
              <div className="mb-1 font-semibold text-slate-800">What this scan checks</div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                <li>Single-page HTTP status, redirects, and title</li>
                <li>Console errors and uncaught JS exceptions</li>
                <li>Subresource HTTP errors &amp; transport failures</li>
                <li>
                  Bounded post-load observation (
                  {externalScanLimits
                    ? `${(externalScanLimits.observationWindowMs / 1000).toFixed(0)}s`
                    : '2s'}
                  ) &amp; screenshot
                </li>
              </ul>
            </div>
            <div>
              <div className="mb-1 font-semibold text-slate-800">
                Safety boundaries &amp; exclusions
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                <li>Observational only: no logins, forms, or clicks</li>
                <li>No crawling or broken-link traversal (Phase 2B)</li>
                <li>
                  Methods: {externalScanLimits?.allowedMethods.join(', ') ?? 'GET, HEAD, OPTIONS'} ·
                  Ports: {externalScanLimits?.allowedPorts.join(', ') ?? '80, 443'}
                </li>
                <li>
                  Caps: {externalScanLimits?.maxRedirects ?? 5} redirects ·{' '}
                  {externalScanLimits?.maxRequests ?? 150} requests ·{' '}
                  {externalScanLimits
                    ? `${Math.round(externalScanLimits.maxTransferBytes / (1024 * 1024))} MB`
                    : '25 MB'}
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
