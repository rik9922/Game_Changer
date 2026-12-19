import type { Point2D } from '@camera-intel/api-contracts';
import { type PointerEvent, type WheelEvent, useEffect, useId, useRef, useState } from 'react';

export interface CanvasOverlayBox {
  id: string;
  bbox: { x: number; y: number; width: number; height: number };
  centroid?: Point2D;
  label?: string;
  tone?: 'region' | 'particle' | 'foreign' | 'calibration' | 'annotation';
}

export interface VisualCanvasViewerProps {
  imageUrl: string | null;
  title?: string;
  emptyMessage?: string;
  overlays?: CanvasOverlayBox[];
  pickedPoints?: Point2D[];
  pickMode?: 'none' | 'points';
  measurementLineKind?: 'distance' | 'angle' | 'area';
  onPickPoint?: (point: Point2D) => void;
  onUndoPoint?: () => void;
  onClearPoints?: () => void;
  footerNote?: string;
}

const TONE_STROKE: Record<NonNullable<CanvasOverlayBox['tone']>, string> = {
  region: '#347A58',
  particle: '#4C7892',
  foreign: '#B64D46',
  calibration: '#21483C',
  annotation: '#A96F2B'
};

function parseBox(raw: unknown): CanvasOverlayBox['bbox'] | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.x !== 'number' || typeof b.y !== 'number') return null;
  return {
    x: Number(b.x),
    y: Number(b.y),
    width: Number(b.width ?? 10),
    height: Number(b.height ?? 10)
  };
}

function parsePoint(raw: unknown): Point2D | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>;
  if (typeof p.x === 'number' && typeof p.y === 'number') {
    return { x: Number(p.x), y: Number(p.y) };
  }
  return undefined;
}

/** Extracts normalized bounding-box overlays from worker items[] or flat result arrays. */
export function extractResultOverlayBoxes(
  resultPayload: Record<string, unknown> | undefined
): CanvasOverlayBox[] {
  if (!resultPayload) return [];
  const boxes: CanvasOverlayBox[] = [];

  const items = Array.isArray(resultPayload.items) ? resultPayload.items : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const itemRec = item as Record<string, unknown>;
    const regions = Array.isArray(itemRec.regions) ? itemRec.regions : [];
    regions.forEach((reg, idx) => {
      if (!reg || typeof reg !== 'object') return;
      const r = reg as Record<string, unknown>;
      const bbox = parseBox(r.bbox_px ?? r.bbox);
      if (!bbox) return;
      boxes.push({
        id: `reg_${idx + 1}`,
        bbox,
        centroid: parsePoint(r.centroid_px ?? r.centroid),
        label:
          typeof r.area_px === 'number'
            ? `R${idx + 1} (${Math.round(r.area_px)}px)`
            : `R${idx + 1}`,
        tone: 'region'
      });
    });

    const instances = Array.isArray(itemRec.instances) ? itemRec.instances : [];
    for (const inst of instances) {
      if (!inst || typeof inst !== 'object') continue;
      const i = inst as Record<string, unknown>;
      const bbox = parseBox(i.bbox_px ?? i.bbox);
      if (!bbox) continue;
      const classLabel = typeof i.class_label === 'string' ? i.class_label : 'granular_particle';
      const instId = typeof i.instance_id === 'string' ? i.instance_id : `pt_${boxes.length + 1}`;
      boxes.push({
        id: instId,
        bbox,
        centroid: parsePoint(i.centroid_px ?? i.centroid),
        label: `${instId} · ${classLabel}`,
        tone: classLabel === 'foreign_object' ? 'foreign' : 'particle'
      });
    }

    const defectCandidates = Array.isArray(itemRec.defect_candidates)
      ? itemRec.defect_candidates
      : [];
    for (const cand of defectCandidates) {
      if (!cand || typeof cand !== 'object') continue;
      const c = cand as Record<string, unknown>;
      const bbox = parseBox(c.bbox_px ?? c.bbox);
      if (!bbox) continue;
      const candLabel = typeof c.label === 'string' ? c.label : 'surface_anomaly_candidate';
      const candId =
        typeof c.candidate_id === 'string' ? c.candidate_id : `sfc_${boxes.length + 1}`;
      const scoreSuffix = typeof c.peak_score === 'number' ? ` (${c.peak_score.toFixed(2)})` : '';
      boxes.push({
        id: candId,
        bbox,
        centroid: parsePoint(c.centroid_px ?? c.centroid),
        label: `${candId} · ${candLabel}${scoreSuffix}`,
        tone: 'foreign'
      });
    }

    const morphFeatures = Array.isArray(itemRec.features) ? itemRec.features : [];
    for (const feat of morphFeatures) {
      if (!feat || typeof feat !== 'object') continue;
      const f = feat as Record<string, unknown>;
      const bbox = parseBox(f.bbox_px ?? f.bbox);
      if (!bbox) continue;
      const featLabel = typeof f.label === 'string' ? f.label : 'morphology_feature';
      const featId = typeof f.feature_id === 'string' ? f.feature_id : `morph_${boxes.length + 1}`;
      const diamSuffix =
        typeof f.equivalent_diameter_um === 'number'
          ? ` (${f.equivalent_diameter_um.toFixed(1)}um)`
          : typeof f.equivalent_diameter_px === 'number'
            ? ` (${Math.round(f.equivalent_diameter_px)}px)`
            : '';
      boxes.push({
        id: featId,
        bbox,
        centroid: parsePoint(f.centroid_px ?? f.centroid),
        label: `${featId} · ${featLabel}${diamSuffix}`,
        tone: 'particle'
      });
    }
  }

  const candidateArrays: Array<{ items: unknown; tone: CanvasOverlayBox['tone'] }> = [
    { items: resultPayload.detections, tone: 'particle' },
    { items: resultPayload.particles, tone: 'particle' },
    { items: resultPayload.features, tone: 'particle' },
    { items: resultPayload.regions, tone: 'region' },
    { items: resultPayload.foreign_objects, tone: 'foreign' },
    { items: resultPayload.defect_candidates, tone: 'foreign' }
  ];
  const seenKeys = new Set(
    boxes.map((b) => `${b.tone}:${b.id}:${b.bbox.x}:${b.bbox.y}:${b.bbox.width}:${b.bbox.height}`)
  );
  for (const { items: flatList, tone } of candidateArrays) {
    if (!Array.isArray(flatList)) continue;
    for (let i = 0; i < flatList.length; i++) {
      const entry = flatList[i];
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const bbox = parseBox(obj.bbox ?? obj.bbox_px);
      if (!bbox) continue;
      const id = String(obj.id ?? obj.feature_id ?? obj.candidate_id ?? `${tone}-${i}`);
      const key = `${tone}:${id}:${bbox.x}:${bbox.y}:${bbox.width}:${bbox.height}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      boxes.push({
        id,
        bbox,
        centroid: parsePoint(obj.centroid ?? obj.centroid_px),
        label: typeof obj.label === 'string' ? obj.label : undefined,
        tone
      });
    }
  }

  return boxes;
}

/** Interactive HTML5 <canvas> + pixel-locked SVG overlay viewer with zoom, pan, and point picking. */
export function VisualCanvasViewer({
  imageUrl,
  title = 'Visual Inspection Canvas',
  emptyMessage = 'Select an image asset or completed result to inspect visuals.',
  overlays = [],
  pickedPoints = [],
  pickMode = 'none',
  measurementLineKind = 'distance',
  onPickPoint,
  onUndoPoint,
  onClearPoints,
  footerNote
}: VisualCanvasViewerProps) {
  const showOverlaysId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const [imgDimensions, setImgDimensions] = useState<{ width: number; height: number } | null>(
    null
  );
  const [loadingImage, setLoadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [interactionMode, setInteractionMode] = useState<'pick' | 'pan'>(
    pickMode === 'points' ? 'pick' : 'pan'
  );
  const [showOverlays, setShowOverlays] = useState(true);

  useEffect(() => {
    setInteractionMode(pickMode === 'points' ? 'pick' : 'pan');
  }, [pickMode]);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    async function loadBitmap() {
      const canvas = canvasRef.current;
      if (!imageUrl) {
        setImgDimensions(null);
        setImageError(null);
        if (canvas) {
          const ctx = canvas.getContext('2d');
          ctx?.clearRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }

      setLoadingImage(true);
      setImageError(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });

      try {
        const res = await fetch(imageUrl, { credentials: 'include' });
        if (!res.ok) {
          let detail = `Image unavailable (HTTP ${res.status})`;
          try {
            const body = (await res.json()) as { error?: { code?: string; message?: string } };
            if (body.error?.message) {
              detail = `${body.error.message}${body.error.code ? ` (${body.error.code})` : ''}`;
            }
          } catch {
            // ignore non-json body
          }
          if (active) {
            setImgDimensions(null);
            setImageError(detail);
          }
          return;
        }

        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);

        await new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            if (!active) {
              resolve();
              return;
            }
            const width = Math.max(1, img.naturalWidth || 640);
            const height = Math.max(1, img.naturalHeight || 480);
            setImgDimensions({ width, height });
            const target = canvasRef.current;
            if (target) {
              target.width = width;
              target.height = height;
              const ctx = target.getContext('2d');
              if (ctx) {
                ctx.clearRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
              }
            }
            resolve();
          };
          img.onerror = () => reject(new Error('Failed to decode visual asset image'));
          img.src = objectUrl!;
        });
      } catch (err) {
        if (active) {
          setImgDimensions(null);
          setImageError(err instanceof Error ? err.message : 'Unable to load image');
        }
      } finally {
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
        }
        if (active) {
          setLoadingImage(false);
        }
      }
    }

    void loadBitmap();

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [imageUrl]);

  function clientPointToImage(clientX: number, clientY: number): Point2D | null {
    const canvas = canvasRef.current;
    if (!canvas || !imgDimensions) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const rawX = ((clientX - rect.left) / rect.width) * imgDimensions.width;
    const rawY = ((clientY - rect.top) / rect.height) * imgDimensions.height;
    return {
      x: Math.round(Math.max(0, Math.min(imgDimensions.width, rawX)) * 10) / 10,
      y: Math.round(Math.max(0, Math.min(imgDimensions.height, rawY)) * 10) / 10
    };
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    dragStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragStartRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) >= 4) {
      drag.moved = true;
    }
    if (drag.moved && (interactionMode === 'pan' || e.shiftKey)) {
      setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      drag.x = e.clientX;
      drag.y = e.clientY;
    }
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    const drag = dragStartRef.current;
    dragStartRef.current = null;
    if (!drag || drag.moved) return;
    if (pickMode === 'points' && interactionMode === 'pick' && onPickPoint && !e.shiftKey) {
      const pt = clientPointToImage(e.clientX, e.clientY);
      if (pt) {
        onPickPoint(pt);
      }
    }
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    if (!imgDimensions) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => Math.max(0.5, Math.min(6, Math.round(z * factor * 100) / 100)));
  }

  const pointsAttr = pickedPoints.map((pt) => `${pt.x},${pt.y}`).join(' ');
  const markerRadius = imgDimensions
    ? Math.max(4, Math.round(Math.max(imgDimensions.width, imgDimensions.height) * 0.008))
    : 5;
  const strokeWidth = imgDimensions
    ? Math.max(1.5, Math.round(Math.max(imgDimensions.width, imgDimensions.height) * 0.003))
    : 2;

  return (
    <div className="visual-viewer" data-testid="visual-canvas-viewer">
      <div className="visual-viewer-toolbar">
        <div>
          <strong>{title}</strong>
          {imgDimensions && (
            <span className="muted small" style={{ marginLeft: '0.5rem' }}>
              {imgDimensions.width}×{imgDimensions.height} px · {Math.round(zoom * 100)}%
            </span>
          )}
        </div>
        <div className="inline-actions">
          {pickMode === 'points' && (
            <>
              <button
                type="button"
                className={interactionMode === 'pick' ? 'btn-active-mode' : 'secondary'}
                onClick={() => setInteractionMode('pick')}
                data-testid="canvas-mode-pick"
              >
                Pick Points
              </button>
              <button
                type="button"
                className={interactionMode === 'pan' ? 'btn-active-mode' : 'secondary'}
                onClick={() => setInteractionMode('pan')}
                data-testid="canvas-mode-pan"
              >
                Pan
              </button>
              {onUndoPoint && (
                <button
                  type="button"
                  className="secondary"
                  disabled={pickedPoints.length === 0}
                  onClick={onUndoPoint}
                >
                  Undo Point
                </button>
              )}
              {onClearPoints && (
                <button
                  type="button"
                  className="secondary"
                  disabled={pickedPoints.length === 0}
                  onClick={onClearPoints}
                  data-testid="canvas-clear-points"
                >
                  Clear Points ({pickedPoints.length})
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="secondary"
            disabled={!imgDimensions}
            onClick={() => setZoom((z) => Math.min(6, Math.round(z * 1.25 * 100) / 100))}
            data-testid="canvas-zoom-in"
          >
            Zoom +
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!imgDimensions}
            onClick={() => setZoom((z) => Math.max(0.5, Math.round(z * 0.8 * 100) / 100))}
            data-testid="canvas-zoom-out"
          >
            Zoom −
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!imgDimensions}
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            data-testid="canvas-zoom-fit"
          >
            Fit
          </button>
          {overlays.length > 0 && (
            <label htmlFor={showOverlaysId} className="checkbox-row small">
              <input
                id={showOverlaysId}
                type="checkbox"
                checked={showOverlays}
                onChange={(e) => setShowOverlays(e.target.checked)}
                data-testid="canvas-toggle-overlays"
              />
              Overlays ({overlays.length})
            </label>
          )}
        </div>
      </div>

      {imageError && (
        <div className="alert error" role="alert" data-testid="visual-canvas-error">
          {imageError}
        </div>
      )}

      {!imageUrl && !loadingImage && !imageError && (
        <p className="muted small" style={{ margin: '0.5rem 0' }}>
          {emptyMessage}
        </p>
      )}

      <div
        className="visual-viewer-stage"
        style={{
          display: imageUrl && !imageError ? 'flex' : 'none',
          cursor: interactionMode === 'pick' && pickMode === 'points' ? 'crosshair' : 'grab'
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
      >
        {loadingImage && (
          <div className="muted small" style={{ padding: '1rem' }}>
            Rendering visual canvas...
          </div>
        )}
        <div
          className="visual-stage-transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            aspectRatio: imgDimensions
              ? `${imgDimensions.width} / ${imgDimensions.height}`
              : '4 / 3'
          }}
        >
          <canvas
            ref={canvasRef}
            className="visual-canvas-layer"
            data-testid="visual-canvas"
            aria-label={title}
          />
          {imgDimensions && (
            <svg
              className="visual-svg-layer"
              data-testid="visual-svg-overlay"
              viewBox={`0 0 ${imgDimensions.width} ${imgDimensions.height}`}
              preserveAspectRatio="none"
              aria-label={title}
            >
              <title>{title}</title>
              {showOverlays &&
                overlays.map((ov) => {
                  const color = TONE_STROKE[ov.tone ?? 'region'];
                  return (
                    <g key={ov.id}>
                      <rect
                        x={ov.bbox.x}
                        y={ov.bbox.y}
                        width={ov.bbox.width}
                        height={ov.bbox.height}
                        fill="none"
                        stroke={color}
                        strokeWidth={strokeWidth}
                      />
                      {ov.centroid && (
                        <circle
                          cx={ov.centroid.x}
                          cy={ov.centroid.y}
                          r={Math.max(2, markerRadius * 0.6)}
                          fill={color}
                        />
                      )}
                      {ov.label && (
                        <text
                          x={ov.bbox.x}
                          y={Math.max(14, ov.bbox.y - 4)}
                          fill={color}
                          fontSize={Math.max(11, markerRadius * 2)}
                          fontWeight="600"
                        >
                          {ov.label}
                        </text>
                      )}
                    </g>
                  );
                })}

              {pickedPoints.length >= 2 &&
                (measurementLineKind === 'area' && pickedPoints.length >= 3 ? (
                  <polygon
                    points={pointsAttr}
                    fill="rgba(76, 120, 146, 0.14)"
                    stroke="#4C7892"
                    strokeWidth={strokeWidth}
                  />
                ) : (
                  <polyline
                    points={pointsAttr}
                    fill="none"
                    stroke="#4C7892"
                    strokeWidth={strokeWidth}
                  />
                ))}

              {pickedPoints.map((pt, idx) => (
                <g key={`pick-${idx}-${pt.x}-${pt.y}`}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={markerRadius}
                    fill="#4C7892"
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                  <text
                    x={pt.x + markerRadius + 3}
                    y={pt.y - 3}
                    fill="#21483C"
                    fontSize={Math.max(12, markerRadius * 2)}
                    fontWeight="700"
                  >
                    P{idx + 1}
                  </text>
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>

      {footerNote && <p className="muted small">{footerNote}</p>}
    </div>
  );
}
