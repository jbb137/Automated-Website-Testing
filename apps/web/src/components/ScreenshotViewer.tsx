import { useEffect, useState } from 'react';
import { CameraOff, Maximize2, X } from 'lucide-react';
import type { ArtifactMetadata, InspectionCoverage, RenderSignals } from '@sitelens/shared';
import { formatBytes, formatTimestamp } from '../lib/format.js';

interface ScreenshotViewerProps {
  artifact: ArtifactMetadata | null;
  pageTitle: string | null;
  isRunning: boolean;
  inspectionCoverage?: InspectionCoverage;
  renderSignals?: RenderSignals | null;
}

export function ScreenshotViewer({
  artifact,
  pageTitle,
  isRunning,
  inspectionCoverage,
  renderSignals,
}: ScreenshotViewerProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [loadFailedUrl, setLoadFailedUrl] = useState<string | null>(null);

  const imageFailed = artifact !== null && loadFailedUrl === artifact.url;

  useEffect(() => {
    if (!modalOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen]);

  return (
    <section
      aria-labelledby="screenshot-heading"
      className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
        <div>
          <h3 id="screenshot-heading" className="text-sm font-semibold text-slate-900">
            Screenshot Evidence
          </h3>
          {artifact ? (
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
              {artifact.width}×{artifact.height} · {formatBytes(artifact.sizeBytes)} · PNG
            </p>
          ) : (
            <p className="mt-0.5 text-[11px] text-slate-500">Real Chromium viewport capture</p>
          )}
        </div>

        {artifact && !imageFailed && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Expand
          </button>
        )}
      </div>

      <div className="p-4">
        {!artifact || imageFailed ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 px-6 py-12 text-center">
            <CameraOff className="mb-2 h-7 w-7 text-slate-400" />
            <div className="text-sm font-semibold text-slate-700">
              {isRunning ? 'Waiting for screenshot capture...' : 'Screenshot unavailable'}
            </div>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              {isRunning
                ? 'Playwright will capture a viewport PNG once navigation and checks finish.'
                : imageFailed
                  ? 'The image file could not be loaded from the local backend API.'
                  : 'No screenshot evidence was recorded for this run.'}
            </p>
          </div>
        ) : (
          <div>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              aria-label="Open full screenshot preview"
              className="group block w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100 focus:outline-none"
            >
              <img
                src={artifact.url}
                alt={`Captured viewport screenshot of ${pageTitle ?? 'tested demonstration page'}`}
                onError={() => setLoadFailedUrl(artifact.url)}
                className="block h-auto w-full object-cover transition duration-150 group-hover:scale-[1.01]"
              />
            </button>
            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
              <span>Captured {formatTimestamp(artifact.capturedAt)}</span>
              <span className="font-mono">{artifact.fileName}</span>
            </div>
            {renderSignals?.screenshotAssessment === 'minimal_or_blank' &&
              inspectionCoverage !== 'full' && (
                <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
                  Screenshot shows a minimal, blank, or restricted view captured during an
                  incomplete inspection — retained as diagnostic evidence.
                </div>
              )}
          </div>
        )}
      </div>

      {modalOpen && artifact && !imageFailed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded screenshot evidence"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-xl bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {pageTitle ?? 'Captured Screenshot'}
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  {artifact.width}×{artifact.height} · {formatBytes(artifact.sizeBytes)} ·{' '}
                  {formatTimestamp(artifact.capturedAt)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close screenshot preview"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[82vh] overflow-auto bg-slate-100 p-4">
              <img
                src={artifact.url}
                alt={`Full viewport screenshot of ${pageTitle ?? 'tested demonstration page'}`}
                className="mx-auto block h-auto max-w-full rounded border border-slate-200 bg-white shadow-sm"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
