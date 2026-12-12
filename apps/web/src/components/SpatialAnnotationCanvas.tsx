import type {
  AnnotationSourceOrigin,
  AnnotationVerificationStatus,
  Point2D
} from '@camera-intel/api-contracts';
import {
  type MouseEvent,
  type PointerEvent,
  type WheelEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react';

export type SpatialTool = 'bbox' | 'polygon' | 'point' | 'measurement_ref' | 'pan';

export interface SpatialBBox {
  id: string;
  label: string;
  bbox: { x: number; y: number; width: number; height: number };
  sourceOrigin?: AnnotationSourceOrigin;
  verificationStatus?: AnnotationVerificationStatus;
}

export interface SpatialPolygon {
  id: string;
  label: string;
  points: Point2D[];
  sourceOrigin?: AnnotationSourceOrigin;
  verificationStatus?: AnnotationVerificationStatus;
}

export interface SpatialPoint {
  id: string;
  label: string;
  x: number;
  y: number;
  role: 'point' | 'measurement_ref';
  sourceOrigin?: AnnotationSourceOrigin;
  verificationStatus?: AnnotationVerificationStatus;
}

export interface SpatialAnnotationCanvasProps {
  imageUrl: string | null;
  activeLabel: string;
  readOnly?: boolean;
  boxes: SpatialBBox[];
  polygons: SpatialPolygon[];
  points: SpatialPoint[];
  onBoxesChange: (next: SpatialBBox[]) => void;
  onPolygonsChange: (next: SpatialPolygon[]) => void;
  onPointsChange: (next: SpatialPoint[]) => void;
  onGrabCutAssist?: (bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => Promise<void>;
  grabCutBusy?: boolean;
}

function shapeStroke(
  origin?: AnnotationSourceOrigin,
  status?: AnnotationVerificationStatus
): string {
  if (origin === 'model_prediction' || status === 'draft') {
    return '#d97706';
  }
  if (status === 'approved' || status === 'verified') {
    return '#059669';
  }
  if (status === 'rejected') {
    return '#dc2626';
  }
  return '#0284c7';
}

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

/** Interactive HTML5 <canvas> + SVG spatial annotation editor for bbox, polygon, landmark/point, measurement_ref, and GrabCut draft assist. */
export function SpatialAnnotationCanvas({
  imageUrl,
  activeLabel,
  readOnly = false,
  boxes,
  polygons,
  points,
  onBoxesChange,
  onPolygonsChange,
  onPointsChange,
  onGrabCutAssist,
  grabCutBusy = false
}: SpatialAnnotationCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const panDragRef = useRef<{ x: number; y: number } | null>(null);
  const boxDragStartRef = useRef<Point2D | null>(null);

  const [tool, setTool] = useState<SpatialTool>('bbox');
  const [imgDimensions, setImgDimensions] = useState<{ width: number; height: number } | null>(
    null
  );
  const [loadingImage, setLoadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const [draftBox, setDraftBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [draftPolyPoints, setDraftPolyPoints] = useState<Point2D[]>([]);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    async function loadBitmap() {
      const canvas = canvasRef.current;
      if (!imageUrl) {
        setImgDimensions(null);
        setImageError(null);
        if (canvas) {
          canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
        }
        return;
      }

      setLoadingImage(true);
      setImageError(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setDraftBox(null);
      setDraftPolyPoints([]);

      try {
        const res = await fetch(imageUrl, { credentials: 'include' });
        if (!res.ok) {
          throw new Error(`Image unavailable (HTTP ${res.status})`);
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
          img.onerror = () => reject(new Error('Failed to decode annotation canvas image'));
          img.src = objectUrl!;
        });
      } catch (err) {
        if (active) {
          setImgDimensions(null);
          setImageError(err instanceof Error ? err.message : 'Unable to load annotation canvas');
        }
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        if (active) setLoadingImage(false);
      }
    }

    void loadBitmap();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageUrl]);

  const finishPolygon = useCallback(() => {
    if (draftPolyPoints.length < 3) return;
    onPolygonsChange([
      ...polygons,
      {
        id: `poly_${Date.now()}_${polygons.length + 1}`,
        label: activeLabel.trim() || 'object',
        points: draftPolyPoints,
        sourceOrigin: 'human',
        verificationStatus: 'draft'
      }
    ]);
    setDraftPolyPoints([]);
  }, [activeLabel, draftPolyPoints, onPolygonsChange, polygons]);

  const handleUndo = useCallback(() => {
    if (draftPolyPoints.length > 0) {
      setDraftPolyPoints((prev) => prev.slice(0, -1));
      return;
    }
    if (tool === 'bbox' && boxes.length > 0) {
      onBoxesChange(boxes.slice(0, -1));
      return;
    }
    if (tool === 'polygon' && polygons.length > 0) {
      onPolygonsChange(polygons.slice(0, -1));
      return;
    }
    if ((tool === 'point' || tool === 'measurement_ref') && points.length > 0) {
      onPointsChange(points.slice(0, -1));
    }
  }, [
    boxes,
    draftPolyPoints.length,
    onBoxesChange,
    onPointsChange,
    onPolygonsChange,
    points,
    polygons,
    tool
  ]);

  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused(e.target)) return;
      const lower = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && lower === 'z') {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (lower === 'w') {
        setTool('bbox');
      } else if (lower === 'p') {
        setTool('polygon');
      } else if (lower === 'k') {
        setTool('point');
      } else if (lower === 'm') {
        setTool('measurement_ref');
      } else if (lower === 'h') {
        setTool('pan');
      } else if (e.key === 'Escape') {
        setDraftBox(null);
        setDraftPolyPoints([]);
      } else if (e.key === 'Enter' && tool === 'polygon' && draftPolyPoints.length >= 3) {
        e.preventDefault();
        finishPolygon();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftPolyPoints.length, finishPolygon, handleUndo, readOnly, tool]);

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
    if (!imgDimensions) return;
    if (readOnly || tool === 'pan' || e.shiftKey) {
      panDragRef.current = { x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    const pt = clientPointToImage(e.clientX, e.clientY);
    if (!pt) return;

    if (tool === 'bbox') {
      boxDragStartRef.current = pt;
      setDraftBox({ x: pt.x, y: pt.y, width: 1, height: 1 });
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (tool === 'polygon') {
      setDraftPolyPoints((prev) => [...prev, pt]);
    } else if (tool === 'point' || tool === 'measurement_ref') {
      onPointsChange([
        ...points,
        {
          id: `pt_${Date.now()}_${points.length + 1}`,
          label: activeLabel.trim() || (tool === 'measurement_ref' ? 'cal_ref' : 'landmark'),
          x: pt.x,
          y: pt.y,
          role: tool,
          sourceOrigin: 'human',
          verificationStatus: 'draft'
        }
      ]);
    }
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (panDragRef.current) {
      const dx = e.clientX - panDragRef.current.x;
      const dy = e.clientY - panDragRef.current.y;
      panDragRef.current = { x: e.clientX, y: e.clientY };
      setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      return;
    }

    const start = boxDragStartRef.current;
    if (start && tool === 'bbox') {
      const cur = clientPointToImage(e.clientX, e.clientY);
      if (!cur) return;
      const minX = Math.min(start.x, cur.x);
      const minY = Math.min(start.y, cur.y);
      const width = Math.abs(cur.x - start.x);
      const height = Math.abs(cur.y - start.y);
      setDraftBox({
        x: Math.round(minX * 10) / 10,
        y: Math.round(minY * 10) / 10,
        width: Math.round(width * 10) / 10,
        height: Math.round(height * 10) / 10
      });
    }
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    if (panDragRef.current) {
      panDragRef.current = null;
    }
    const start = boxDragStartRef.current;
    if (start && tool === 'bbox') {
      boxDragStartRef.current = null;
      const cur = clientPointToImage(e.clientX, e.clientY);
      const finalBox = cur
        ? {
            x: Math.round(Math.min(start.x, cur.x) * 10) / 10,
            y: Math.round(Math.min(start.y, cur.y) * 10) / 10,
            width: Math.round(Math.abs(cur.x - start.x) * 10) / 10,
            height: Math.round(Math.abs(cur.y - start.y) * 10) / 10
          }
        : draftBox;
      setDraftBox(null);
      if (finalBox && finalBox.width >= 4 && finalBox.height >= 4) {
        onBoxesChange([
          ...boxes,
          {
            id: `box_${Date.now()}_${boxes.length + 1}`,
            label: activeLabel.trim() || 'object',
            bbox: finalBox,
            sourceOrigin: 'human',
            verificationStatus: 'draft'
          }
        ]);
      }
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function handleDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (tool === 'polygon' && draftPolyPoints.length >= 3) {
      e.preventDefault();
      finishPolygon();
    }
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    if (!imgDimensions) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => Math.max(0.5, Math.min(6, Math.round(z * factor * 100) / 100)));
  }

  const lastBox = boxes[boxes.length - 1] ?? null;
  const strokeWidth = imgDimensions
    ? Math.max(1.5, Math.round(Math.max(imgDimensions.width, imgDimensions.height) * 0.003))
    : 2;

  return (
    <div className="visual-viewer" data-testid="spatial-annotation-canvas">
      <div className="visual-viewer-toolbar">
        <div>
          <strong>Spatial Annotation Canvas</strong>
          {imgDimensions && (
            <span className="muted small" style={{ marginLeft: '0.5rem' }}>
              {imgDimensions.width}×{imgDimensions.height} px · {Math.round(zoom * 100)}% ·
              Shortcuts: W BBox, P Polygon, K Point, M Measure, Esc Clear, Ctrl+Z Undo
            </span>
          )}
        </div>

        <div className="inline-actions">
          {!readOnly && (
            <>
              <button
                type="button"
                className={tool === 'bbox' ? 'btn-active-mode' : 'ml-btn-secondary'}
                data-testid="tool-bbox"
                onClick={() => setTool('bbox')}
              >
                BBox (W)
              </button>
              <button
                type="button"
                className={tool === 'polygon' ? 'btn-active-mode' : 'ml-btn-secondary'}
                data-testid="tool-polygon"
                onClick={() => setTool('polygon')}
              >
                Polygon (P)
              </button>
              <button
                type="button"
                className={tool === 'point' ? 'btn-active-mode' : 'ml-btn-secondary'}
                data-testid="tool-point"
                onClick={() => setTool('point')}
              >
                Point (K)
              </button>
              <button
                type="button"
                className={tool === 'measurement_ref' ? 'btn-active-mode' : 'ml-btn-secondary'}
                data-testid="tool-measurement"
                onClick={() => setTool('measurement_ref')}
              >
                Measure Ref (M)
              </button>
              <button
                type="button"
                className={tool === 'pan' ? 'btn-active-mode' : 'ml-btn-secondary'}
                data-testid="tool-pan"
                onClick={() => setTool('pan')}
              >
                Pan (H)
              </button>
              {tool === 'polygon' && (
                <button
                  type="button"
                  className="ml-btn-primary"
                  data-testid="finish-polygon-btn"
                  onClick={finishPolygon}
                  disabled={draftPolyPoints.length < 3}
                >
                  Finish Polygon ({draftPolyPoints.length})
                </button>
              )}
              <button
                type="button"
                className="ml-btn-secondary"
                data-testid="annotation-undo-btn"
                onClick={handleUndo}
              >
                Undo
              </button>
              {onGrabCutAssist && (
                <button
                  type="button"
                  className="ml-btn-secondary"
                  data-testid="grabcut-assist-btn"
                  disabled={!lastBox || grabCutBusy}
                  onClick={() => lastBox && void onGrabCutAssist(lastBox.bbox)}
                >
                  {grabCutBusy ? 'Running GrabCut...' : 'GrabCut Assist (Draft)'}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="ml-btn-secondary"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          >
            Zoom −
          </button>
          <button
            type="button"
            className="ml-btn-secondary"
            onClick={() => setZoom((z) => Math.min(6, Number((z + 0.25).toFixed(2))))}
          >
            Zoom +
          </button>
          <button
            type="button"
            className="ml-btn-secondary"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            Fit
          </button>
        </div>
      </div>

      {loadingImage && <p className="ml-muted small">Decoding image bitmap onto canvas...</p>}
      {imageError && (
        <div className="ml-alert ml-alert-error" role="alert">
          {imageError}
        </div>
      )}

      <div
        className="visual-viewer-stage"
        style={{
          display: imageUrl && !imageError ? 'flex' : 'none',
          cursor: tool === 'pan' || readOnly ? 'grab' : 'crosshair'
        }}
        data-testid="annotation-canvas-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
      >
        <div
          className="visual-stage-transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
          }}
        >
          <canvas
            ref={canvasRef}
            className="visual-canvas-layer"
            data-testid="annotation-canvas-bitmap"
          />
          {imgDimensions && (
            <svg
              className="visual-svg-layer"
              viewBox={`0 0 ${imgDimensions.width} ${imgDimensions.height}`}
              preserveAspectRatio="none"
              aria-hidden="true"
              data-testid="annotation-svg-overlay"
            >
              {boxes.map((box) => {
                const stroke = shapeStroke(box.sourceOrigin, box.verificationStatus);
                return (
                  <g key={box.id}>
                    <rect
                      x={box.bbox.x}
                      y={box.bbox.y}
                      width={box.bbox.width}
                      height={box.bbox.height}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                      strokeDasharray={box.verificationStatus === 'draft' ? '6 3' : undefined}
                    />
                    <text
                      x={box.bbox.x + 2}
                      y={Math.max(12, box.bbox.y - 4)}
                      fill={stroke}
                      fontSize={Math.max(11, Math.round(imgDimensions.height * 0.025))}
                      fontWeight="bold"
                    >
                      {box.label} ({box.verificationStatus ?? 'draft'})
                    </text>
                  </g>
                );
              })}

              {draftBox && (
                <rect
                  x={draftBox.x}
                  y={draftBox.y}
                  width={draftBox.width}
                  height={draftBox.height}
                  fill="rgba(2, 132, 199, 0.14)"
                  stroke="#0284c7"
                  strokeWidth={strokeWidth}
                  strokeDasharray="4 3"
                />
              )}

              {polygons.map((poly) => {
                const stroke = shapeStroke(poly.sourceOrigin, poly.verificationStatus);
                const ptsStr = poly.points.map((pt) => `${pt.x},${pt.y}`).join(' ');
                return (
                  <g key={poly.id}>
                    <polygon
                      points={ptsStr}
                      fill="rgba(16, 185, 129, 0.14)"
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                      strokeDasharray={
                        poly.sourceOrigin === 'model_prediction' ||
                        poly.verificationStatus === 'draft'
                          ? '6 3'
                          : undefined
                      }
                    />
                    {poly.points[0] && (
                      <text
                        x={poly.points[0].x}
                        y={Math.max(12, poly.points[0].y - 4)}
                        fill={stroke}
                        fontSize={Math.max(11, Math.round(imgDimensions.height * 0.025))}
                        fontWeight="bold"
                      >
                        {poly.label}
                        {poly.sourceOrigin === 'model_prediction' ? ' [GrabCut draft]' : ''}
                      </text>
                    )}
                  </g>
                );
              })}

              {draftPolyPoints.length > 0 && (
                <polyline
                  points={draftPolyPoints.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth={strokeWidth}
                  strokeDasharray="4 2"
                />
              )}

              {points.map((pt) => {
                const stroke = shapeStroke(pt.sourceOrigin, pt.verificationStatus);
                return (
                  <g key={pt.id}>
                    <circle cx={pt.x} cy={pt.y} r={Math.max(4, strokeWidth * 2)} fill={stroke} />
                    <text
                      x={pt.x + 6}
                      y={pt.y - 4}
                      fill={stroke}
                      fontSize={Math.max(11, Math.round(imgDimensions.height * 0.022))}
                    >
                      {pt.label} [{pt.role}]
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>

      <p className="ml-muted small">
        Shapes staged in editor: <strong>{boxes.length}</strong> bbox(es) ·{' '}
        <strong>{polygons.length}</strong> polygon(s) · <strong>{points.length}</strong>{' '}
        point/measurement ref(s). All saved annotations enter <code>draft</code> status and require
        explicit human approval before snapshot inclusion.
      </p>
    </div>
  );
}
