import type {
  CalibrationMethod,
  CalibrationProfile,
  Measurement,
  MeasurementKind,
  MediaAsset,
  Point2D
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { VisualCanvasViewer } from '../components/VisualCanvasViewer.js';
import {
  ApiClientError,
  createCalibrationProfile,
  createProjectMeasurement,
  listCalibrationProfiles,
  listProjectMeasurements,
  revokeCalibrationProfile
} from '../lib/api.js';

export interface CalibrationPanelProps {
  workspaceId: string;
  projectId: string;
  assets: MediaAsset[];
  canManage: boolean;
}

function getErrorText(err: unknown): string {
  if (err instanceof ApiClientError) {
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error';
}

function formatScaleSummary(profile: CalibrationProfile): string {
  const ppm = profile.parameters.pixels_per_mm;
  const residual = profile.parameters.rms_residual_mm;
  const reproj = profile.parameters.reprojection_error_px;
  const parts: string[] = [];
  if (typeof ppm === 'number') {
    parts.push(`${ppm} px/mm`);
  }
  if (typeof residual === 'number') {
    parts.push(`homography RMS ${residual} mm`);
  }
  if (typeof reproj === 'number') {
    parts.push(`reproj ${reproj} px`);
  }
  return parts.join(' · ') || profile.method;
}

function parsePointsSafe(text: string): Point2D[] {
  const out: Point2D[] = [];
  for (const part of text.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const coords = trimmed.split(',').map((s) => Number(s.trim()));
    if (coords.length === 2 && Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
      out.push({ x: coords[0]!, y: coords[1]! });
    }
  }
  return out;
}

function formatPointsText(points: Point2D[]): string {
  return points.map((pt) => `${pt.x},${pt.y}`).join('; ');
}

const DEFAULT_HOMOGRAPHY_CORRESPONDENCES = JSON.stringify(
  [
    { px: { x: 100, y: 100 }, mm: { x: 0, y: 0 } },
    { px: { x: 600, y: 100 }, mm: { x: 50, y: 0 } },
    { px: { x: 600, y: 600 }, mm: { x: 50, y: 50 } },
    { px: { x: 100, y: 600 }, mm: { x: 0, y: 50 } }
  ],
  null,
  2
);

export function CalibrationPanel({
  workspaceId,
  projectId,
  assets,
  canManage
}: CalibrationPanelProps) {
  const profileNameId = useId();
  const profileMethodId = useId();
  const cameraModeId = useId();
  const refDescId = useId();
  const refPxId = useId();
  const refMmId = useId();
  const corrJsonId = useId();
  const supersedesId = useId();

  const measKindId = useId();
  const measCalId = useId();
  const measAssetId = useId();
  const measLabelId = useId();
  const pointsInputId = useId();

  const [profiles, setProfiles] = useState<CalibrationProfile[]>([]);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Create calibration profile state
  const [profileName, setProfileName] = useState('');
  const [method, setMethod] = useState<CalibrationMethod>('reference_scale');
  const [cameraMode, setCameraMode] = useState('local-1080p');
  const [referenceDesc, setReferenceDesc] = useState('Flat steel ruler on inspection plane');
  const [referencePx, setReferencePx] = useState('500');
  const [referenceMm, setReferenceMm] = useState('50');
  const [correspondencesText, setCorrespondencesText] = useState(
    DEFAULT_HOMOGRAPHY_CORRESPONDENCES
  );
  const [supersedesProfileId, setSupersedesProfileId] = useState('');
  const [creatingProfile, setCreatingProfile] = useState(false);

  // Create measurement state
  const [measurementKind, setMeasurementKind] = useState<MeasurementKind>('distance');
  const [selectedCalibrationId, setSelectedCalibrationId] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [measurementLabel, setMeasurementLabel] = useState('');
  const [pointsText, setPointsText] = useState('100,100; 350,100');
  const [usingPresetPoints, setUsingPresetPoints] = useState(true);
  const [coplanarVerified, setCoplanarVerified] = useState(true);
  const [outOfPlane, setOutOfPlane] = useState(false);
  const [creatingMeasurement, setCreatingMeasurement] = useState(false);

  const readyImageAssets = useMemo(
    () => assets.filter((a) => a.mime_type.startsWith('image/') && a.state === 'ready'),
    [assets]
  );
  const pickedPoints = useMemo(() => parsePointsSafe(pointsText), [pointsText]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profileList, measList] = await Promise.all([
        listCalibrationProfiles(workspaceId),
        listProjectMeasurements(projectId)
      ]);
      setProfiles(profileList);
      setMeasurements(measList);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, projectId]);

  useEffect(() => {
    setSelectedCalibrationId('');
    setSelectedAssetId('');
    setStatusMessage(null);
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedAssetId && readyImageAssets.length > 0) {
      setSelectedAssetId(readyImageAssets[0]!.id);
    }
  }, [readyImageAssets, selectedAssetId]);

  const activeProfiles = profiles.filter((p) => p.status === 'active');

  function handleCanvasPickPoint(pt: Point2D) {
    const basePoints = usingPresetPoints ? [] : pickedPoints;
    const maxPts = measurementKind === 'distance' ? 2 : measurementKind === 'angle' ? 3 : 20;
    const nextPoints = basePoints.length >= maxPts ? [pt] : [...basePoints, pt];
    setUsingPresetPoints(false);
    setPointsText(formatPointsText(nextPoints));
  }

  function handleUndoPickedPoint() {
    const basePoints = usingPresetPoints ? [] : pickedPoints;
    if (basePoints.length === 0) return;
    setUsingPresetPoints(false);
    setPointsText(formatPointsText(basePoints.slice(0, -1)));
  }

  function handleClearPickedPoints() {
    setUsingPresetPoints(false);
    setPointsText('');
  }

  async function handleCreateProfile(e: FormEvent) {
    e.preventDefault();
    if (!profileName.trim()) return;
    setCreatingProfile(true);
    setError(null);
    setStatusMessage(null);
    try {
      let parameters: Record<string, unknown>;
      if (method === 'reference_scale') {
        parameters = {
          reference_px: Number(referencePx),
          reference_mm: Number(referenceMm)
        };
      } else {
        parameters = {
          correspondences: JSON.parse(correspondencesText) as unknown[]
        };
      }

      const created = await createCalibrationProfile(workspaceId, {
        name: profileName.trim(),
        method,
        camera_mode: cameraMode.trim() || 'unspecified',
        parameters,
        reference_target: { description: referenceDesc.trim() || 'Planar reference target' },
        supersedes_profile_id: supersedesProfileId || null
      });

      setProfileName('');
      setSupersedesProfileId('');
      setSelectedCalibrationId(created.id);
      setStatusMessage(
        `Saved calibration profile ${created.name} (v${created.version}, ${created.method})`
      );
      await loadData();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setCreatingProfile(false);
    }
  }

  async function handleRevokeProfile(profileId: string) {
    setError(null);
    setStatusMessage(null);
    try {
      await revokeCalibrationProfile(profileId);
      if (selectedCalibrationId === profileId) {
        setSelectedCalibrationId('');
      }
      setStatusMessage(`Revoked calibration profile ${profileId}`);
      await loadData();
    } catch (err) {
      setError(getErrorText(err));
    }
  }

  function parsePoints(text: string): Point2D[] {
    return text
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((pair) => {
        const coords = pair.split(',').map((s) => Number(s.trim()));
        if (coords.length !== 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) {
          throw new Error(`Invalid coordinate pair "${pair}". Expected "x,y; x2,y2"`);
        }
        return { x: coords[0]!, y: coords[1]! };
      });
  }

  async function handleCreateMeasurement(e: FormEvent) {
    e.preventDefault();
    setCreatingMeasurement(true);
    setError(null);
    setStatusMessage(null);
    try {
      const points = parsePoints(pointsText);
      const created = await createProjectMeasurement(projectId, {
        measurement_kind: measurementKind,
        points_px: points,
        calibration_profile_id: selectedCalibrationId || null,
        media_asset_id: selectedAssetId || null,
        label: measurementLabel.trim() || null,
        coplanar_verified: coplanarVerified,
        out_of_plane: outOfPlane
      });
      setMeasurementLabel('');
      setStatusMessage(
        `Measured ${created.value} ${created.unit} (${created.coordinate_space} · ${created.validity_status})`
      );
      await loadData();
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setCreatingMeasurement(false);
    }
  }

  return (
    <section className="card" aria-label="Calibration and Measurement">
      <div className="section-head">
        <h2>Calibration &amp; Planar Measurement</h2>
        <button type="button" className="btn-secondary" onClick={() => void loadData()}>
          Refresh Calibration
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {statusMessage && <p className="muted small">{statusMessage}</p>}

      {canManage && (
        <form onSubmit={(e) => void handleCreateProfile(e)} style={{ marginBottom: '1rem' }}>
          <h3>Create Calibration Profile</h3>
          <div className="inline-form" style={{ flexWrap: 'wrap' }}>
            <label htmlFor={profileNameId} className="small">
              Profile Name
              <input
                id={profileNameId}
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="e.g. Bench planar 50mm"
                required
              />
            </label>
            <label htmlFor={profileMethodId} className="small">
              Method
              <select
                id={profileMethodId}
                value={method}
                onChange={(e) => setMethod(e.target.value as CalibrationMethod)}
              >
                <option value="reference_scale">reference_scale</option>
                <option value="planar_homography">planar_homography</option>
              </select>
            </label>
            <label htmlFor={cameraModeId} className="small">
              Camera Mode
              <input
                id={cameraModeId}
                type="text"
                value={cameraMode}
                onChange={(e) => setCameraMode(e.target.value)}
                placeholder="mac-webcam-1080p"
              />
            </label>
            <label htmlFor={refDescId} className="small">
              Reference Target
              <input
                id={refDescId}
                type="text"
                value={referenceDesc}
                onChange={(e) => setReferenceDesc(e.target.value)}
              />
            </label>
          </div>

          {method === 'reference_scale' ? (
            <div className="inline-form" style={{ marginTop: '0.5rem' }}>
              <label htmlFor={refPxId} className="small">
                Reference px
                <input
                  id={refPxId}
                  type="number"
                  step="any"
                  value={referencePx}
                  onChange={(e) => setReferencePx(e.target.value)}
                  required
                />
              </label>
              <label htmlFor={refMmId} className="small">
                Reference mm
                <input
                  id={refMmId}
                  type="number"
                  step="any"
                  value={referenceMm}
                  onChange={(e) => setReferenceMm(e.target.value)}
                  required
                />
              </label>
              {pickedPoints.length >= 2 && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const p1 = pickedPoints[0]!;
                    const p2 = pickedPoints[1]!;
                    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                    setReferencePx(dist.toFixed(2));
                  }}
                >
                  Use P1–P2 Canvas Span
                </button>
              )}
            </div>
          ) : (
            <div style={{ marginTop: '0.5rem' }}>
              <label htmlFor={corrJsonId} className="small">
                Planar Correspondences (4+ px -&gt; mm pairs)
                <textarea
                  id={corrJsonId}
                  rows={5}
                  value={correspondencesText}
                  onChange={(e) => setCorrespondencesText(e.target.value)}
                  style={{ width: '100%', fontFamily: 'monospace' }}
                />
              </label>
            </div>
          )}

          <div className="inline-form" style={{ marginTop: '0.5rem' }}>
            <label htmlFor={supersedesId} className="small">
              Supersede Profile (optional)
              <select
                id={supersedesId}
                value={supersedesProfileId}
                onChange={(e) => setSupersedesProfileId(e.target.value)}
              >
                <option value="">New profile line (v1)</option>
                {activeProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (v{p.version})
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={creatingProfile || !profileName.trim()}>
              {creatingProfile ? 'Saving...' : 'Save Calibration Profile'}
            </button>
          </div>
        </form>
      )}

      <h3>Workspace Calibration Profiles ({profiles.length})</h3>
      {loading && profiles.length === 0 ? (
        <p className="muted">Loading calibration profiles...</p>
      ) : profiles.length === 0 ? (
        <p className="muted">
          No calibration profiles saved yet (measurements default to pixel-only).
        </p>
      ) : (
        <ul className="list" style={{ marginBottom: '1rem' }}>
          {profiles.map((profile) => (
            <li key={profile.id} className="project-item">
              <div>
                <strong>{profile.name}</strong>{' '}
                <span className={`badge ${profile.status === 'active' ? 'ok' : 'warn'}`}>
                  {profile.status} · v{profile.version}
                </span>{' '}
                {profile.drift_assessment && (
                  <span
                    className={`badge ${
                      profile.drift_assessment.drift_status === 'healthy' ? 'ok' : 'warn'
                    }`}
                    data-testid={`calibration-drift-${profile.id}`}
                  >
                    {profile.drift_assessment.drift_status} ({profile.drift_assessment.age_days}d)
                  </span>
                )}
                <div className="muted small">
                  <code>{profile.id}</code> · {profile.method} · {profile.camera_mode} ·{' '}
                  {formatScaleSummary(profile)}
                </div>
                {profile.drift_assessment && profile.drift_assessment.alerts.length > 0 && (
                  <output className="muted small" style={{ display: 'block' }}>
                    Alert: {profile.drift_assessment.alerts.join(' ')}
                  </output>
                )}
              </div>
              {canManage && profile.status === 'active' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleRevokeProfile(profile.id)}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <form onSubmit={(e) => void handleCreateMeasurement(e)} style={{ marginBottom: '1rem' }}>
          <h3>Compute Server Measurement</h3>
          <div className="inline-form" style={{ flexWrap: 'wrap' }}>
            <label htmlFor={measKindId} className="small">
              Kind
              <select
                id={measKindId}
                value={measurementKind}
                onChange={(e) => {
                  const next = e.target.value as MeasurementKind;
                  setMeasurementKind(next);
                  setUsingPresetPoints(true);
                  if (next === 'angle') {
                    setPointsText('100,200; 100,100; 200,100');
                  } else if (next === 'area') {
                    setPointsText('100,100; 300,100; 300,200; 100,200');
                  } else {
                    setPointsText('100,100; 350,100');
                  }
                }}
              >
                <option value="distance">distance (2 pts)</option>
                <option value="angle">angle (3 pts: p1,vertex,p3)</option>
                <option value="area">area (3+ polygon pts)</option>
              </select>
            </label>

            <label htmlFor={measCalId} className="small">
              Calibration Profile
              <select
                id={measCalId}
                value={selectedCalibrationId}
                onChange={(e) => setSelectedCalibrationId(e.target.value)}
              >
                <option value="">Uncalibrated (pixel-only)</option>
                {activeProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (v{p.version} · {p.method})
                  </option>
                ))}
              </select>
            </label>

            <label htmlFor={measAssetId} className="small">
              Evidence Asset (optional)
              <select
                id={measAssetId}
                value={selectedAssetId}
                onChange={(e) => setSelectedAssetId(e.target.value)}
              >
                <option value="">None</option>
                {assets.map((asset) => (
                  <option key={asset.id} value={asset.id}>
                    {asset.original_filename}
                  </option>
                ))}
              </select>
            </label>

            <label htmlFor={measLabelId} className="small">
              Label (optional)
              <input
                id={measLabelId}
                type="text"
                value={measurementLabel}
                onChange={(e) => setMeasurementLabel(e.target.value)}
                placeholder="e.g. Sample width"
              />
            </label>
          </div>

          <div className="inline-form" style={{ marginTop: '0.5rem', flexWrap: 'wrap' }}>
            <label htmlFor={pointsInputId} className="small" style={{ flex: 1 }}>
              Points px (&quot;x1,y1; x2,y2; ...&quot;)
              <input
                id={pointsInputId}
                type="text"
                data-testid="calibration-points-input"
                value={pointsText}
                onChange={(e) => {
                  setUsingPresetPoints(false);
                  setPointsText(e.target.value);
                }}
                style={{ width: '100%' }}
                required
              />
            </label>
            <label
              className="small"
              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <input
                type="checkbox"
                checked={coplanarVerified}
                onChange={(e) => setCoplanarVerified(e.target.checked)}
              />
              Co-planar verified
            </label>
            <label
              className="small"
              style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <input
                type="checkbox"
                checked={outOfPlane}
                onChange={(e) => setOutOfPlane(e.target.checked)}
              />
              Out-of-plane / 3D parallax
            </label>
            <button type="submit" disabled={creatingMeasurement}>
              {creatingMeasurement ? 'Computing...' : 'Compute Measurement'}
            </button>
          </div>
        </form>
      )}

      <div style={{ marginBottom: '1rem' }}>
        <VisualCanvasViewer
          title="Interactive Calibration & Metrology Canvas"
          imageUrl={
            selectedAssetId ? `/api/v1/assets/${encodeURIComponent(selectedAssetId)}/content` : null
          }
          emptyMessage="Select an Evidence Asset above to pick calibration or measurement points directly on the image."
          pickMode={canManage ? 'points' : 'none'}
          measurementLineKind={measurementKind}
          pickedPoints={usingPresetPoints ? [] : pickedPoints}
          onPickPoint={handleCanvasPickPoint}
          onUndoPoint={handleUndoPickedPoint}
          onClearPoints={handleClearPickedPoints}
          footerNote={
            canManage
              ? 'Click directly on the canvas to pick pixel coordinates (Shift+drag or switch to Pan mode to pan).'
              : undefined
          }
        />
      </div>

      <h3>Project Measurements ({measurements.length})</h3>
      {measurements.length === 0 ? (
        <p className="muted">No measurements recorded for this project yet.</p>
      ) : (
        <ul className="list">
          {measurements.map((m) => {
            const absUnc = m.uncertainty.abs_uncertainty;
            const relPct = m.uncertainty.relative_uncertainty_pct;
            return (
              <li
                key={m.id}
                className="project-item"
                style={{ flexDirection: 'column', alignItems: 'stretch' }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem'
                  }}
                >
                  <div>
                    <strong>
                      {m.label ? `${m.label}: ` : ''}
                      {m.value} {m.unit}
                    </strong>
                    {typeof absUnc === 'number' && (
                      <span className="muted small">
                        {' '}
                        (± {absUnc} {m.unit}
                        {typeof relPct === 'number' ? `, ${relPct}%` : ''})
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <span className={`badge ${m.coordinate_space === 'planar_mm' ? 'ok' : 'warn'}`}>
                      {m.coordinate_space}
                    </span>
                    <span className={`badge ${m.validity_status === 'valid' ? 'ok' : 'warn'}`}>
                      {m.validity_status}
                    </span>
                  </div>
                </div>
                <div className="muted small">
                  {m.measurement_kind} · method: {m.method}
                  {m.calibration_profile_id
                    ? ` · profile: ${m.calibration_profile_id}`
                    : ' · uncalibrated'}
                </div>
                {m.warnings.length > 0 && (
                  <ul className="muted small" style={{ margin: '0.25rem 0 0 1rem' }}>
                    {m.warnings.map((w, idx) => (
                      <li key={`${m.id}-warn-${idx}`}>{w}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
