import type {
  CalibrationMethod,
  CalibrationProfile,
  Measurement,
  MeasurementKind,
  MediaAsset,
  PhysicalCalibrationBenchmarkReport,
  Point2D
} from '@camera-intel/api-contracts';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { VisualCanvasViewer } from '../components/VisualCanvasViewer.js';
import {
  Button,
  Card,
  DarkHighlightCard,
  ErrorAlert,
  PageHeader,
  SectionHeading,
  StatusPill
} from '../components/ui/index.js';
import {
  ApiClientError,
  createCalibrationProfile,
  createProjectMeasurement,
  listCalibrationProfiles,
  listProjectMeasurements,
  revokeCalibrationProfile,
  runPhysicalCalibrationBenchmark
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

function formatDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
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
  const measDistId = useId();
  const measAngleId = useId();
  const pointsInputId = useId();
  const benchmarkJsonId = useId();

  const [profiles, setProfiles] = useState<CalibrationProfile[]>([]);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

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

  // Create measurement state
  const [measurementKind, setMeasurementKind] = useState<MeasurementKind>('distance');
  const [selectedCalibrationId, setSelectedCalibrationId] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [measurementLabel, setMeasurementLabel] = useState('');
  const [workingDistanceMm, setWorkingDistanceMm] = useState('');
  const [viewingAngleDeg, setViewingAngleDeg] = useState('');
  const [pointsText, setPointsText] = useState('100,100; 350,100');
  const [usingPresetPoints, setUsingPresetPoints] = useState(true);
  const [coplanarVerified, setCoplanarVerified] = useState(true);
  const [outOfPlane, setOutOfPlane] = useState(false);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [creatingMeasurement, setCreatingMeasurement] = useState(false);
  const [benchmarkSamplesText, setBenchmarkSamplesText] = useState(
    JSON.stringify(
      [
        {
          sample_id: 'syn-cal-center-1',
          condition: 'center',
          repeat_group: 'center-25mm',
          measured_mm: 25.05,
          ground_truth_caliper_mm: 25.0,
          uncertainty_mm: 0.15
        },
        {
          sample_id: 'syn-cal-oop-1',
          condition: 'out_of_plane',
          invalid_calibration_expected: true,
          invalid_calibration_rejected: true
        }
      ],
      null,
      2
    )
  );
  const [benchmarkSyntheticOnly, setBenchmarkSyntheticOnly] = useState(true);
  const [benchmarkReport, setBenchmarkReport] = useState<PhysicalCalibrationBenchmarkReport | null>(
    null
  );
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [benchmarkSamplesText, setBenchmarkSamplesText] = useState(
    JSON.stringify(
      [
        {
          sample_id: 'syn-cal-center-1',
          condition: 'center',
          repeat_group: 'center-25mm',
          measured_mm: 25.05,
          ground_truth_caliper_mm: 25.0,
          uncertainty_mm: 0.15
        },
        {
          sample_id: 'syn-cal-oop-1',
          condition: 'out_of_plane',
          invalid_calibration_expected: true,
          invalid_calibration_rejected: true
        }
      ],
      null,
      2
    )
  );
  const [benchmarkSyntheticOnly, setBenchmarkSyntheticOnly] = useState(true);
  const [benchmarkReport, setBenchmarkReport] =
    useState<PhysicalCalibrationBenchmarkReport | null>(null);
  const [runningBenchmark, setRunningBenchmark] = useState(false);

  const readyImageAssets = useMemo(
    () =>
      assets.filter(
        (a) =>
          a.mime_type.startsWith('image/') &&
          a.state === 'ready' &&
          a.verification_status === 'verified'
      ),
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
  const selectedProfile = profiles.find((profile) => profile.id === selectedCalibrationId) ?? null;
  const currentProfile = selectedProfile ?? activeProfiles[0] ?? null;
  const primaryProfile = activeProfiles[0] ?? null;

  let solveValue = '—';
  let solveUnit = '';
  if (currentProfile) {
    const reproj = currentProfile.parameters.reprojection_error_px;
    const ppm = currentProfile.parameters.pixels_per_mm;
    if (typeof reproj === 'number') {
      solveValue = reproj.toFixed(2);
      solveUnit = 'px';
    } else if (typeof ppm === 'number') {
      solveValue = String(ppm);
      solveUnit = 'px/mm';
    }
  }

  const currentDrift = currentProfile?.drift_assessment?.drift_status;
  const solveTone = !currentProfile
    ? ('warning' as const)
    : currentDrift === undefined || currentDrift === 'healthy'
      ? ('success' as const)
      : ('warning' as const);
  const solveLabel = !currentProfile
    ? 'PIXEL-ONLY'
    : currentDrift === undefined || currentDrift === 'healthy'
      ? 'WITHIN TARGET'
      : currentDrift.toUpperCase().replaceAll('_', ' ');

  const bannerDriftTone =
    primaryProfile?.drift_assessment?.drift_status === 'healthy' ||
    primaryProfile?.drift_assessment?.drift_status === undefined
      ? ('success' as const)
      : ('warning' as const);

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
      setShowCreateForm(false);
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
      const parsedWorkingDist = workingDistanceMm.trim() ? Number(workingDistanceMm) : null;
      const parsedViewingAngle = viewingAngleDeg.trim() ? Number(viewingAngleDeg) : null;
      const created = await createProjectMeasurement(projectId, {
        measurement_kind: measurementKind,
        points_px: points,
        calibration_profile_id: selectedCalibrationId || null,
        media_asset_id: selectedAssetId || null,
        label: measurementLabel.trim() || null,
        coplanar_verified: coplanarVerified,
        out_of_plane: outOfPlane,
        working_distance_mm:
          parsedWorkingDist !== null && Number.isFinite(parsedWorkingDist)
            ? parsedWorkingDist
            : null,
        viewing_angle_deg:
          parsedViewingAngle !== null && Number.isFinite(parsedViewingAngle)
            ? parsedViewingAngle
            : null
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

  async function handleRunBenchmark(e: FormEvent) {
    e.preventDefault();
    setRunningBenchmark(true);
    setError(null);
    try {
      const parsedSamples = JSON.parse(benchmarkSamplesText) as unknown;
      if (!Array.isArray(parsedSamples) || parsedSamples.length === 0) {
        throw new Error('Benchmark samples must be a non-empty JSON array.');
      }
      const report = await runPhysicalCalibrationBenchmark(projectId, {
        calibration_profile_id: selectedCalibrationId || null,
        synthetic_only: benchmarkSyntheticOnly,
        samples: parsedSamples
      });
      setBenchmarkReport(report);
    } catch (err) {
      setError(getErrorText(err));
    } finally {
      setRunningBenchmark(false);
    }
  }

  const targetMethodLabel = (currentProfile?.method ?? method).toUpperCase().replaceAll('_', ' ');
  const selectedAsset = readyImageAssets.find((asset) => asset.id === selectedAssetId) ?? null;

  return (
    <div className="cip-page-stack" aria-label="Calibration manager">
      <PageHeader
        context="CALIBRATION"
        title="Calibration manager"
        subtitle="Define camera geometry, scale references and the uncertainty attached to physical measurements."
        actions={
          <Button variant="secondary" size="md" onClick={() => void loadData()} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh calibration'}
          </Button>
        }
      />

      {error && <ErrorAlert message={error} onRetry={() => void loadData()} />}
      {statusMessage && <div className="alert success">{statusMessage}</div>}

      <div className="cip-calibration-grid">
        <Card>
          <SectionHeading
            title="Calibration profiles"
            action={
              <StatusPill tone={activeProfiles.length > 0 ? 'success' : 'warning'}>
                {profiles.length} PROFILES
              </StatusPill>
            }
          />

          {loading && profiles.length === 0 ? (
            <p className="small muted">Loading calibration profiles...</p>
          ) : profiles.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              No calibration profiles saved yet. Measurements default to pixel-only.
            </p>
          ) : (
            <div className="cip-calibration-profiles">
              {profiles.map((profile) => {
                const isSelected = selectedCalibrationId === profile.id;
                const drift = profile.drift_assessment;
                return (
                  <div
                    key={profile.id}
                    className={`cip-calibration-profile ${isSelected ? 'active' : ''}`.trim()}
                  >
                    <div className="row-between">
                      <button
                        type="button"
                        className="cip-calibration-profile-select"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedCalibrationId(isSelected ? '' : profile.id)}
                      >
                        <span className="cip-calibration-profile-name">{profile.name}</span>
                      </button>
                      <StatusPill tone={profile.status === 'active' ? 'success' : 'warning'}>
                        {profile.status.toUpperCase()}
                      </StatusPill>
                    </div>
                    <div className="cip-calibration-profile-meta">
                      {profile.method} · {profile.camera_mode} · v{profile.version}
                    </div>
                    <div className="row-between small">
                      <span className="muted">{formatScaleSummary(profile)}</span>
                      {drift && (
                        <span
                          className={`ml-pill ${
                            drift.drift_status === 'healthy' ? 'ml-pill-ok' : 'ml-pill-warn'
                          }`}
                          data-testid={`calibration-drift-${profile.id}`}
                        >
                          {drift.drift_status.replaceAll('_', ' ')} ({drift.age_days}d)
                        </span>
                      )}
                    </div>
                    {drift && drift.alerts.length > 0 && (
                      <output className="small muted">Alert: {drift.alerts.join(' ')}</output>
                    )}
                    {canManage && profile.status === 'active' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="cip-calibration-revoke"
                        onClick={() => void handleRevokeProfile(profile.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {canManage && (
            <Button
              variant="primary"
              size="md"
              onClick={() => setShowCreateForm((open) => !open)}
              aria-expanded={showCreateForm}
            >
              {showCreateForm ? 'Close new calibration' : 'New calibration'}
            </Button>
          )}
        </Card>

        <Card className="cip-calibration-target-card">
          <SectionHeading
            title="Calibration target"
            action={<StatusPill tone="info">{targetMethodLabel}</StatusPill>}
          />
          <VisualCanvasViewer
            title={
              selectedAsset
                ? `${selectedAsset.original_filename} · target viewport`
                : 'Reference target viewport'
            }
            imageUrl={
              selectedAsset &&
              selectedAsset.state === 'ready' &&
              selectedAsset.verification_status === 'verified'
                ? `/api/v1/assets/${encodeURIComponent(selectedAsset.id)}/content`
                : null
            }
            emptyMessage={
              selectedAsset && selectedAsset.verification_status !== 'verified'
                ? 'Selected evidence asset requires structural verification before pixels can be rendered.'
                : 'Select a verified evidence asset below to pick calibration or measurement points directly on the image.'
            }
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
        </Card>

        <Card>
          <SectionHeading title="Solve quality" />
          <div className="cip-calibration-stat">
            {solveValue}
            {solveUnit && <span> {solveUnit}</span>}
          </div>
          <div style={{ marginTop: 8 }}>
            <StatusPill tone={solveTone}>{solveLabel}</StatusPill>
          </div>

          {currentProfile ? (
            <dl className="cip-calibration-rows" style={{ margin: '18px 0 0 0' }}>
              <div>
                <dt>Method</dt>
                <dd>{currentProfile.method}</dd>
              </div>
              <div>
                <dt>Camera mode</dt>
                <dd>{currentProfile.camera_mode}</dd>
              </div>
              <div>
                <dt>Scale reference</dt>
                <dd>{formatScaleSummary(currentProfile)}</dd>
              </div>
              <div>
                <dt>Drift</dt>
                <dd>
                  {currentProfile.drift_assessment
                    ? `${currentProfile.drift_assessment.drift_status.replaceAll('_', ' ')} (${currentProfile.drift_assessment.age_days}d)`
                    : 'Not assessed'}
                </dd>
              </div>
              <div>
                <dt>Last verified</dt>
                <dd>{formatDate(currentProfile.created_at)}</dd>
              </div>
            </dl>
          ) : (
            <p className="small muted" style={{ margin: '16px 0 0 0' }}>
              No active calibration profile. Measurements remain labelled in pixels (px-only) until
              a profile is verified.
            </p>
          )}
        </Card>
      </div>

      <DarkHighlightCard>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div style={{ minWidth: 0 }}>
            <div className="cip-eyebrow" style={{ color: 'var(--cip-brand-300)' }}>
              MEASUREMENT QUALIFICATION
            </div>
            <h2 className="cip-h2" style={{ margin: '8px 0 0 0' }}>
              {primaryProfile ? 'Physical measurement enabled' : 'Physical measurement unavailable'}
            </h2>
            <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '8px 0 0 0' }}>
              {primaryProfile
                ? `${primaryProfile.name} v${primaryProfile.version} · ${formatScaleSummary(primaryProfile)}. Values derived without a valid profile remain labelled in pixels.`
                : 'No active calibration profile is registered for this workspace. Measurements are computed and labelled in pixels only.'}
            </p>
          </div>
          <StatusPill tone={primaryProfile ? bannerDriftTone : 'warning'}>
            {primaryProfile ? 'VERIFIED PROFILE' : 'UNCALIBRATED (PX-ONLY)'}
          </StatusPill>
        </div>
      </DarkHighlightCard>

      {canManage && showCreateForm && (
        <Card>
          <SectionHeading
            title="New calibration profile"
            action={<StatusPill tone="info">IMMUTABLE VERSION</StatusPill>}
          />
          <form className="cip-calibration-form" onSubmit={(e) => void handleCreateProfile(e)}>
            <div className="cip-calibration-form-row">
              <label htmlFor={profileNameId}>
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
              <label htmlFor={profileMethodId}>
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
              <label htmlFor={cameraModeId}>
                Camera Mode
                <input
                  id={cameraModeId}
                  type="text"
                  value={cameraMode}
                  onChange={(e) => setCameraMode(e.target.value)}
                  placeholder="mac-webcam-1080p"
                />
              </label>
              <label htmlFor={refDescId}>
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
              <div className="cip-calibration-form-row">
                <label htmlFor={refPxId}>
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
                <label htmlFor={refMmId}>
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
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => {
                      const p1 = pickedPoints[0]!;
                      const p2 = pickedPoints[1]!;
                      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                      setReferencePx(dist.toFixed(2));
                    }}
                  >
                    Use P1–P2 Canvas Span
                  </Button>
                )}
              </div>
            ) : (
              <label htmlFor={corrJsonId}>
                Planar Correspondences (4+ px -&gt; mm pairs)
                <textarea
                  id={corrJsonId}
                  rows={5}
                  value={correspondencesText}
                  onChange={(e) => setCorrespondencesText(e.target.value)}
                />
              </label>
            )}

            <div className="cip-calibration-form-row">
              <label htmlFor={supersedesId}>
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
              <div className="row" style={{ alignItems: 'flex-end', paddingBottom: 2 }}>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={creatingProfile || !profileName.trim()}
                >
                  {creatingProfile ? 'Saving...' : 'Save Calibration Profile'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      <div className="cip-calibration-lower">
        <Card>
          <SectionHeading
            title="Compute measurement"
            action={<StatusPill tone="info">{measurementKind.toUpperCase()}</StatusPill>}
          />
          <form className="cip-calibration-form" onSubmit={(e) => void handleCreateMeasurement(e)}>
            <div className="cip-calibration-form-row">
              <label htmlFor={measKindId}>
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

              <label htmlFor={measCalId}>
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

              <label htmlFor={measAssetId}>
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

              <label htmlFor={measLabelId}>
                Label (optional)
                <input
                  id={measLabelId}
                  type="text"
                  value={measurementLabel}
                  onChange={(e) => setMeasurementLabel(e.target.value)}
                  placeholder="e.g. Sample width"
                />
              </label>

              <label htmlFor={measDistId}>
                Working Distance mm (optional)
                <input
                  id={measDistId}
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={workingDistanceMm}
                  onChange={(e) => setWorkingDistanceMm(e.target.value)}
                  placeholder="e.g. 320"
                />
              </label>

              <label htmlFor={measAngleId}>
                Viewing Angle deg (optional)
                <input
                  id={measAngleId}
                  type="number"
                  step="0.5"
                  min="0"
                  max="90"
                  value={viewingAngleDeg}
                  onChange={(e) => setViewingAngleDeg(e.target.value)}
                  placeholder="0 = normal"
                />
              </label>
            </div>

            <label htmlFor={pointsInputId}>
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
                required
              />
            </label>

            <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
              <label className="cip-checkbox-row">
                <input
                  type="checkbox"
                  checked={coplanarVerified}
                  onChange={(e) => setCoplanarVerified(e.target.checked)}
                />
                Co-planar verified
              </label>
              <label className="cip-checkbox-row">
                <input
                  type="checkbox"
                  checked={outOfPlane}
                  onChange={(e) => setOutOfPlane(e.target.checked)}
                />
                Out-of-plane / 3D parallax
              </label>
              <Button type="submit" variant="primary" size="md" disabled={creatingMeasurement}>
                {creatingMeasurement ? 'Computing...' : 'Compute Measurement'}
              </Button>
            </div>
          </form>
        </Card>

        <Card>
          <SectionHeading
            title="Project measurements"
            action={<StatusPill tone="neutral">{measurements.length} RECORDS</StatusPill>}
          />
          {measurements.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              No measurements recorded for this project yet.
            </p>
          ) : (
            <ul className="cip-calibration-measurements">
              {measurements.map((m) => {
                const absUnc = m.uncertainty.abs_uncertainty;
                const relPct = m.uncertainty.relative_uncertainty_pct;
                return (
                  <li key={m.id} className="cip-calibration-measurement">
                    <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <strong className="small">
                        {m.label ? `${m.label}: ` : ''}
                        {m.value} {m.unit}
                      </strong>
                      <div className="row">
                        <StatusPill
                          tone={m.coordinate_space === 'planar_mm' ? 'success' : 'warning'}
                        >
                          {m.coordinate_space}
                        </StatusPill>
                        <StatusPill tone={m.validity_status === 'valid' ? 'success' : 'warning'}>
                          {m.validity_status}
                        </StatusPill>
                      </div>
                    </div>
                    <div className="small muted">
                      {typeof absUnc === 'number' && (
                        <>
                          ± {absUnc} {m.unit}
                          {typeof relPct === 'number' ? ` (${relPct}%)` : ''} ·{' '}
                        </>
                      )}
                      {m.measurement_kind} · {m.method}
                      {m.calibration_profile_id ? ' · calibrated' : ' · uncalibrated'}
                      {typeof m.provenance.measurement_coordinate_system === 'string'
                        ? ` · ${m.provenance.measurement_coordinate_system}`
                        : ''}
                      {typeof m.provenance.review_status === 'string'
                        ? ` · ${m.provenance.review_status}`
                        : ''}
                    </div>
                    {Array.isArray(m.provenance.quality_flags) &&
                      m.provenance.quality_flags.length > 0 && (
                        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                          {(m.provenance.quality_flags as string[]).map((flag) => (
                            <StatusPill key={`${m.id}-${flag}`} tone="warning">
                              {flag}
                            </StatusPill>
                          ))}
                        </div>
                      )}
                    {m.warnings.length > 0 && (
                      <ul className="muted small" style={{ margin: '4px 0 0 16px' }}>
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
        </Card>
      </div>

      <Card>
        <SectionHeading
          title="Physical calibration benchmark (P34)"
          action={
            <StatusPill tone={benchmarkReport?.qualifies_p34_physical_gate ? 'success' : 'warning'}>
              {benchmarkReport ? benchmarkReport.classification : 'BLOCKED_BY_EXTERNAL_INPUT'}
            </StatusPill>
          }
        />
        <p className="small muted" style={{ marginTop: 0 }}>
          Evaluate calibrated measurements against physical caliper ground truth (tolerance ±0.5 mm
          / ±3.0%). Single-view 3D reconstruction (`reconstructed_3d`) is unsupported and
          out-of-plane captures must fall back to `pixel_space`. Synthetic runs stay excluded from
          physical acceptance.
        </p>
        <form className="cip-calibration-form" onSubmit={(e) => void handleRunBenchmark(e)}>
          <label htmlFor={benchmarkJsonId}>
            Caliper Benchmark Samples (JSON)
            <textarea
              id={benchmarkJsonId}
              rows={5}
              value={benchmarkSamplesText}
              onChange={(e) => setBenchmarkSamplesText(e.target.value)}
            />
          </label>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <label className="cip-checkbox-row">
              <input
                type="checkbox"
                checked={benchmarkSyntheticOnly}
                onChange={(e) => setBenchmarkSyntheticOnly(e.target.checked)}
              />
              Synthetic debug fixture (excluded from physical gate)
            </label>
            <Button type="submit" variant="secondary" size="md" disabled={runningBenchmark}>
              {runningBenchmark ? 'Evaluating...' : 'Evaluate Calibration Benchmark'}
            </Button>
          </div>
        </form>
        {benchmarkReport && (
          <div className="small" style={{ marginTop: 12 }}>
            <strong>
              Samples: {benchmarkReport.valid_measurement_count}/{benchmarkReport.sample_count}
            </strong>
            {' · '}
            MAE: {benchmarkReport.mae_mm ?? '—'} mm · RMSE: {benchmarkReport.rmse_mm ?? '—'} mm ·
            Rel: {benchmarkReport.relative_error_pct ?? '—'}% · Repeatability SD:{' '}
            {benchmarkReport.repeatability_sd_mm ?? '—'} mm · Rejection rate:{' '}
            {benchmarkReport.invalid_calibration_rejection_rate ?? '—'} · Physical Gate:{' '}
            <strong>
              {benchmarkReport.qualifies_p34_physical_gate ? 'PASS' : 'EXCLUDED/FAIL'}
            </strong>
          </div>
        )}
      </Card>

      <Card>
        <SectionHeading
          title="Physical calibration benchmark (P34)"
          action={
            <StatusPill tone={benchmarkReport?.qualifies_p34_physical_gate ? 'success' : 'warning'}>
              {benchmarkReport ? benchmarkReport.classification : 'BLOCKED_BY_EXTERNAL_INPUT'}
            </StatusPill>
          }
        />
        <p className="small muted" style={{ marginTop: 0 }}>
          Evaluate calibrated measurements against physical caliper ground truth (tolerance ±0.5
          mm / ±3.0%). Single-view 3D reconstruction (`reconstructed_3d`) is unsupported and
          out-of-plane captures must fall back to `pixel_space`. Synthetic runs stay excluded from
          physical acceptance.
        </p>
        <form className="cip-calibration-form" onSubmit={(e) => void handleRunBenchmark(e)}>
          <label htmlFor={benchmarkJsonId}>
            Caliper Benchmark Samples (JSON)
            <textarea
              id={benchmarkJsonId}
              rows={5}
              value={benchmarkSamplesText}
              onChange={(e) => setBenchmarkSamplesText(e.target.value)}
            />
          </label>
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <label className="cip-checkbox-row">
              <input
                type="checkbox"
                checked={benchmarkSyntheticOnly}
                onChange={(e) => setBenchmarkSyntheticOnly(e.target.checked)}
              />
              Synthetic debug fixture (excluded from physical gate)
            </label>
            <Button type="submit" variant="secondary" size="md" disabled={runningBenchmark}>
              {runningBenchmark ? 'Evaluating...' : 'Evaluate Calibration Benchmark'}
            </Button>
          </div>
        </form>
        {benchmarkReport && (
          <div className="small" style={{ marginTop: 12 }}>
            <strong>
              Samples: {benchmarkReport.valid_measurement_count}/{benchmarkReport.sample_count}
            </strong>
            {' · '}
            MAE: {benchmarkReport.mae_mm ?? '—'} mm · RMSE: {benchmarkReport.rmse_mm ?? '—'} mm ·
            Rel: {benchmarkReport.relative_error_pct ?? '—'}% · Repeatability SD:{' '}
            {benchmarkReport.repeatability_sd_mm ?? '—'} mm · Rejection rate:{' '}
            {benchmarkReport.invalid_calibration_rejection_rate ?? '—'} · Physical Gate:{' '}
            <strong>{benchmarkReport.qualifies_p34_physical_gate ? 'PASS' : 'EXCLUDED/FAIL'}</strong>
          </div>
        )}
      </Card>
    </div>
  );
}
