import { type PointerEvent, useEffect, useId, useRef, useState } from 'react';

export interface WipeCompareViewerProps {
  originalUrl: string;
  restoredUrl: string;
  originalLabel: string;
  restoredLabel: string;
  operationName: string;
  profileVersion: number;
  profileSha256?: string | null;
  parameters?: Record<string, unknown>;
  psnrDb?: string | number | null;
}

function formatParamEntries(
  parameters: Record<string, unknown> | undefined
): Array<[string, string]> {
  if (!parameters) return [];
  return Object.entries(parameters)
    .filter(([key]) => key !== 'psnr_vs_original_db')
    .map(([key, value]) => [
      key,
      typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)
    ]);
}

/** Interactive Original vs Enhanced Canvas Comparison with wipe split slider, side-by-side mode, zoom, and pan. */
export function WipeCompareViewer({
  originalUrl,
  restoredUrl,
  originalLabel,
  restoredLabel,
  operationName,
  profileVersion,
  profileSha256,
  parameters,
  psnrDb
}: WipeCompareViewerProps) {
  const sliderId = useId();
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const [originalSrc, setOriginalSrc] = useState<string | null>(null);
  const [restoredSrc, setRestoredSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'wipe' | 'side_by_side'>('wipe');
  const [splitPercent, setSplitPercent] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    let active = true;
    const objectUrls: string[] = [];

    async function fetchPair() {
      setLoading(true);
      setLoadError(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      try {
        const [origRes, restRes] = await Promise.all([
          fetch(originalUrl, { credentials: 'include' }),
          fetch(restoredUrl, { credentials: 'include' })
        ]);
        if (!origRes.ok) {
          throw new Error(`Original image unavailable (HTTP ${origRes.status})`);
        }
        if (!restRes.ok) {
          throw new Error(`Restored derivative unavailable (HTTP ${restRes.status})`);
        }
        const [origBlob, restBlob] = await Promise.all([origRes.blob(), restRes.blob()]);
        const origObjUrl = URL.createObjectURL(origBlob);
        const restObjUrl = URL.createObjectURL(restBlob);
        objectUrls.push(origObjUrl, restObjUrl);

        if (!active) {
          for (const url of objectUrls) URL.revokeObjectURL(url);
          return;
        }
        setOriginalSrc(origObjUrl);
        setRestoredSrc(restObjUrl);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load image comparison pair');
      } finally {
        if (active) setLoading(false);
      }
    }

    void fetchPair();
    return () => {
      active = false;
      for (const url of objectUrls) {
        URL.revokeObjectURL(url);
      }
    };
  }, [originalUrl, restoredUrl]);

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    dragRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = dragRef.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    dragRef.current = { x: event.clientX, y: event.clientY };
    setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  const paramEntries = formatParamEntries(parameters);

  return (
    <div className="wipe-compare-root" data-testid="wipe-compare-viewer">
      <div className="visual-viewer-toolbar">
        <div className="inline-actions">
          <button
            type="button"
            className={viewMode === 'wipe' ? 'btn-active-mode' : 'ml-btn-secondary'}
            data-testid="compare-mode-wipe"
            onClick={() => setViewMode('wipe')}
          >
            Wipe Slider
          </button>
          <button
            type="button"
            className={viewMode === 'side_by_side' ? 'btn-active-mode' : 'ml-btn-secondary'}
            data-testid="compare-mode-side"
            onClick={() => setViewMode('side_by_side')}
          >
            Side-by-Side
          </button>
        </div>

        <div className="inline-actions">
          <button
            type="button"
            className="ml-btn-secondary"
            data-testid="compare-zoom-out"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          >
            Zoom −
          </button>
          <span className="ml-muted small">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="ml-btn-secondary"
            data-testid="compare-zoom-in"
            onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
          >
            Zoom +
          </button>
          <button
            type="button"
            className="ml-btn-secondary"
            data-testid="compare-zoom-fit"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            Fit
          </button>
        </div>
      </div>

      {viewMode === 'wipe' && (
        <div className="wipe-slider-row">
          <label htmlFor={sliderId} className="small">
            <strong>Split:</strong> {splitPercent}% Original / {100 - splitPercent}% Restored
          </label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={100}
            value={splitPercent}
            data-testid="wipe-split-slider"
            onChange={(e) => setSplitPercent(Number(e.target.value))}
          />
        </div>
      )}

      {loading && <p className="ml-muted small">Loading original &amp; restored canvases...</p>}
      {loadError && (
        <div className="ml-alert ml-alert-error" role="alert">
          {loadError}
        </div>
      )}

      {!loading &&
        !loadError &&
        originalSrc &&
        restoredSrc &&
        (viewMode === 'wipe' ? (
          <div
            className="wipe-compare-stage"
            data-testid="wipe-compare-stage"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            <div
              className="wipe-compare-transform"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
              }}
            >
              <img
                src={restoredSrc}
                alt={restoredLabel}
                className="wipe-compare-img wipe-compare-base"
                draggable={false}
              />
              <img
                src={originalSrc}
                alt={originalLabel}
                className="wipe-compare-img wipe-compare-overlay"
                style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                draggable={false}
              />
            </div>
            <div
              className="wipe-divider-line"
              style={{ left: `${splitPercent}%` }}
              aria-hidden="true"
            >
              <span className="wipe-divider-handle">↔</span>
            </div>
            <span className="wipe-corner-tag wipe-corner-left">Original</span>
            <span className="wipe-corner-tag wipe-corner-right">Restored</span>
          </div>
        ) : (
          <div className="two-col" data-testid="side-by-side-stage">
            <div>
              <p className="ml-muted small">{originalLabel}</p>
              <div
                className="wipe-compare-stage wipe-compare-pane"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
              >
                <div
                  className="wipe-compare-transform"
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
                  }}
                >
                  <img
                    src={originalSrc}
                    alt={originalLabel}
                    className="wipe-compare-img"
                    draggable={false}
                  />
                </div>
              </div>
            </div>
            <div>
              <p className="ml-muted small">{restoredLabel}</p>
              <div
                className="wipe-compare-stage wipe-compare-pane"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
              >
                <div
                  className="wipe-compare-transform"
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
                  }}
                >
                  <img
                    src={restoredSrc}
                    alt={restoredLabel}
                    className="wipe-compare-img"
                    draggable={false}
                  />
                </div>
              </div>
            </div>
          </div>
        ))}

      <div className="wipe-diff-bar" data-testid="restoration-parameter-diff">
        <span>
          <strong>Operation:</strong> {operationName} · <strong>Profile:</strong> v{profileVersion}
          {profileSha256 ? ` (${profileSha256.slice(0, 12)}…)` : ''}
        </span>
        <span>
          <strong>PSNR:</strong> {psnrDb != null ? `${psnrDb} dB` : '—'}
        </span>
        {paramEntries.length > 0 && (
          <span>
            <strong>Parameters:</strong> {paramEntries.map(([k, v]) => `${k}=${v}`).join(', ')}
          </span>
        )}
      </div>
    </div>
  );
}
