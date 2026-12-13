import type {
  AnnotationType,
  AssetAnnotation,
  AuthorizationScopeType,
  CocoDatasetBundle,
  CocoImportResponse,
  DatasetProblemType,
  DatasetVersionDetailResponse,
  MediaAcquisitionGroup,
  MediaAsset,
  PilotDatasetReadinessReport,
  TrainingAuthorization,
  TrainingAuthorizationResolution,
  TrainingDataset,
  TrainingDatasetVersion,
  TrainingEligibilityRecord,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  SpatialAnnotationCanvas,
  type SpatialBBox,
  type SpatialPoint,
  type SpatialPolygon
} from '../components/SpatialAnnotationCanvas.js';
import { Card, DarkHighlightCard, SectionHeading, StatusPill } from '../components/ui/index.js';
import {
  createAssetAnnotation,
  createDatasetVersion,
  createTrainingAuthorization,
  createTrainingDataset,
  exportDatasetVersionCoco,
  getAssetPilotMetadata,
  getAssetTrainingStatus,
  getDatasetVersionDetail,
  getProjectPilotReadiness,
  grabCutAnnotationAssist,
  importCocoAnnotations,
  listDatasetVersions,
  listProjectDatasets,
  listProjectTrainingAuthorizations,
  publishDatasetVersion,
  resolveNearDuplicateReview,
  updateAssetPilotMetadata,
  verifyAssetAnnotation,
  withdrawTrainingAuthorization
} from '../lib/api.js';

interface DatasetsCurationPanelProps {
  projectId: string;
  userRole: WorkspaceRole;
  assets: MediaAsset[];
  initialDatasetId?: string;
  view?: 'all' | 'datasets' | 'annotation';
}

function hydrateSpatialShapes(annotations: AssetAnnotation[]): {
  boxes: SpatialBBox[];
  polygons: SpatialPolygon[];
  points: SpatialPoint[];
} {
  const boxes: SpatialBBox[] = [];
  const polygons: SpatialPolygon[] = [];
  const points: SpatialPoint[] = [];

  for (const ann of annotations) {
    const fallbackLabel = typeof ann.payload.label === 'string' ? ann.payload.label : 'object';
    if (ann.annotation_type === 'bbox' && Array.isArray(ann.payload.objects)) {
      for (const raw of ann.payload.objects as Array<Record<string, unknown>>) {
        const b = raw.bbox as Record<string, unknown> | undefined;
        if (b && typeof b.x === 'number' && typeof b.y === 'number') {
          boxes.push({
            id: typeof raw.id === 'string' ? raw.id : `box_${boxes.length + 1}`,
            label: typeof raw.label === 'string' ? raw.label : fallbackLabel,
            bbox: {
              x: Number(b.x),
              y: Number(b.y),
              width: Number(b.width ?? 10),
              height: Number(b.height ?? 10)
            },
            sourceOrigin: ann.source_origin,
            verificationStatus: ann.verification_status
          });
        }
      }
    } else if (ann.annotation_type === 'polygon' && Array.isArray(ann.payload.polygons)) {
      for (const raw of ann.payload.polygons as Array<Record<string, unknown>>) {
        if (Array.isArray(raw.points) && raw.points.length >= 3) {
          polygons.push({
            id: typeof raw.id === 'string' ? raw.id : `poly_${polygons.length + 1}`,
            label: typeof raw.label === 'string' ? raw.label : fallbackLabel,
            points: (raw.points as Array<Record<string, unknown>>).map((p) => ({
              x: Number(p.x ?? 0),
              y: Number(p.y ?? 0)
            })),
            sourceOrigin: ann.source_origin,
            verificationStatus: ann.verification_status
          });
        }
      }
    } else if (ann.annotation_type === 'landmark' && Array.isArray(ann.payload.points)) {
      for (const raw of ann.payload.points as Array<Record<string, unknown>>) {
        if (typeof raw.x === 'number' && typeof raw.y === 'number') {
          points.push({
            id: typeof raw.id === 'string' ? raw.id : `pt_${points.length + 1}`,
            label: typeof raw.label === 'string' ? raw.label : fallbackLabel,
            x: Number(raw.x),
            y: Number(raw.y),
            role: raw.role === 'measurement_ref' ? 'measurement_ref' : 'point',
            sourceOrigin: ann.source_origin,
            verificationStatus: ann.verification_status
          });
        }
      }
    }
  }

  return { boxes, polygons, points };
}

function SvgHorizontalBarChart({
  title,
  entries,
  barColor,
  testId
}: {
  title: string;
  entries: Array<{ label: string; value: number }>;
  barColor: string;
  testId: string;
}) {
  const maxVal = Math.max(1, ...entries.map((e) => e.value));
  const rowH = 26;
  const svgH = Math.max(44, entries.length * rowH + 16);

  return (
    <div className="svg-chart-card" data-testid={testId}>
      <h5 style={{ margin: '0 0 0.4rem 0' }}>{title}</h5>
      {entries.length === 0 ? (
        <p className="ml-muted small">No distribution entries recorded.</p>
      ) : (
        <svg viewBox={`0 0 340 ${svgH}`} width="100%" height={svgH} role="img" aria-label={title}>
          {entries.map((entry, idx) => {
            const y = idx * rowH + 8;
            const barW = Math.max(4, Math.round((entry.value / maxVal) * 185));
            return (
              <g key={entry.label}>
                <text x={4} y={y + 13} fontSize="11" fill="#42514A">
                  {entry.label.slice(0, 14)}
                </text>
                <rect x={108} y={y + 2} width={barW} height={15} rx={3} fill={barColor} />
                <text x={114 + barW} y={y + 13} fontSize="11" fontWeight="bold" fill="#1E2A25">
                  {entry.value}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

export function DatasetsCurationPanel({
  projectId,
  userRole,
  assets,
  initialDatasetId,
  view = 'all'
}: DatasetsCurationPanelProps) {
  const uid = useId();
  const canWrite = userRole !== 'viewer';
  const canAdmin = userRole === 'owner' || userRole === 'admin';

  const verifiedImages = useMemo(
    () =>
      assets.filter(
        (a) =>
          a.asset_kind === 'image' && a.state === 'ready' && a.verification_status === 'verified'
      ),
    [assets]
  );

  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const [authorizations, setAuthorizations] = useState<TrainingAuthorization[]>([]);
  const [datasets, setDatasets] = useState<TrainingDataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [versions, setVersions] = useState<TrainingDatasetVersion[]>([]);
  const [selectedVersionDetail, setSelectedVersionDetail] =
    useState<DatasetVersionDetailResponse | null>(null);

  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [assetStatus, setAssetStatus] = useState<{
    resolution: TrainingAuthorizationResolution;
    eligibility: TrainingEligibilityRecord;
    annotations: AssetAnnotation[];
    acquisition_group: MediaAcquisitionGroup;
  } | null>(null);

  const [boxes, setBoxes] = useState<SpatialBBox[]>([]);
  const [polygons, setPolygons] = useState<SpatialPolygon[]>([]);
  const [points, setPoints] = useState<SpatialPoint[]>([]);
  const [grabCutBusy, setGrabCutBusy] = useState(false);

  const [scopeType, setScopeType] = useState<AuthorizationScopeType>('project');
  const [authBasis, setAuthBasis] = useState('internal_qc_consent');
  const [authSourceRef, setAuthSourceRef] = useState('sop-qc-2026-v1');
  const [annotationLabel, setAnnotationLabel] = useState('quartz');
  const [annotationType, setAnnotationType] = useState<AnnotationType>('classification');
  const [regressionTargetValue, setRegressionTargetValue] = useState('');
  const [regressionTargetUnit, setRegressionTargetUnit] = useState('unit');
  const [specimenId, setSpecimenId] = useState('');
  const [pilotBatchId, setPilotBatchId] = useState('');
  const [pilotProtocolId, setPilotProtocolId] = useState('p33.particle_tray.v1');
  const [pilotReuseBasis, setPilotReuseBasis] = useState('');
  const [pilotRefParticles, setPilotRefParticles] = useState('');
  const [pilotRefForeign, setPilotRefForeign] = useState('');
  const [pilotReadiness, setPilotReadiness] = useState<PilotDatasetReadinessReport | null>(null);
  const [datasetName, setDatasetName] = useState('');
  const [problemType, setProblemType] = useState<DatasetProblemType>('detection');
  const [withdrawReason, setWithdrawReason] = useState('Consent revoked by custodian');
  const [dupRationale, setDupRationale] = useState(
    'Verified specimen identity via studio comparison'
  );

  const [exportedCoco, setExportedCoco] = useState<CocoDatasetBundle | null>(null);
  const [cocoImportJson, setCocoImportJson] = useState('');
  const [cocoImportResult, setCocoImportResult] = useState<CocoImportResponse | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSelectedAssetId((prev) => {
      if (prev && verifiedImages.some((a) => a.id === prev)) return prev;
      return verifiedImages[0]?.id ?? '';
    });
  }, [verifiedImages]);

  const loadProjectData = useCallback(async () => {
    try {
      const [authList, dsList, readiness] = await Promise.all([
        listProjectTrainingAuthorizations(projectId),
        listProjectDatasets(projectId),
        getProjectPilotReadiness(projectId).catch(() => null)
      ]);
      setAuthorizations(authList);
      setDatasets(dsList);
      setPilotReadiness(readiness);
      setSelectedDatasetId((prev) => {
        if (initialDatasetId && dsList.some((d) => d.id === initialDatasetId)) {
          return initialDatasetId;
        }
        if (prev && dsList.some((d) => d.id === prev)) return prev;
        return dsList[0]?.id ?? '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading dataset project metadata');
    }
  }, [initialDatasetId, projectId]);

  const loadAssetTraining = useCallback(async (assetId: string) => {
    if (!assetId) {
      setAssetStatus(null);
      setBoxes([]);
      setPolygons([]);
      setPoints([]);
      return;
    }
    try {
      const [info, pilotMeta] = await Promise.all([
        getAssetTrainingStatus(assetId),
        getAssetPilotMetadata(assetId).catch(() => null)
      ]);
      setAssetStatus(info);
      setSpecimenId(info.acquisition_group.specimen_id ?? '');
      setPilotBatchId(pilotMeta?.batch_id ?? '');
      setPilotProtocolId(pilotMeta?.acquisition_protocol_id ?? 'p33.particle_tray.v1');
      setPilotReuseBasis(pilotMeta?.reuse_basis ?? '');
      const refRec = pilotMeta?.physical_reference_record;
      setPilotRefParticles(
        refRec?.expected_particle_count !== null && refRec?.expected_particle_count !== undefined
          ? String(refRec.expected_particle_count)
          : ''
      );
      setPilotRefForeign(
        refRec?.expected_foreign_count !== null && refRec?.expected_foreign_count !== undefined
          ? String(refRec.expected_foreign_count)
          : ''
      );
      const hydrated = hydrateSpatialShapes(info.annotations);
      setBoxes(hydrated.boxes);
      setPolygons(hydrated.polygons);
      setPoints(hydrated.points);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading asset training status');
    }
  }, []);

  const loadDatasetVersions = useCallback(async (datasetId: string) => {
    if (!datasetId) {
      setVersions([]);
      setSelectedVersionDetail(null);
      setExportedCoco(null);
      return;
    }
    try {
      const res = await listDatasetVersions(datasetId);
      setVersions(res.versions);
      if (res.versions[0]) {
        const detail = await getDatasetVersionDetail(res.versions[0].id);
        setSelectedVersionDetail(detail);
      } else {
        setSelectedVersionDetail(null);
      }
      setExportedCoco(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading dataset versions');
    }
  }, []);

  useEffect(() => {
    void loadProjectData();
  }, [loadProjectData]);

  useEffect(() => {
    void loadAssetTraining(selectedAssetId);
  }, [loadAssetTraining, selectedAssetId]);

  useEffect(() => {
    void loadDatasetVersions(selectedDatasetId);
  }, [loadDatasetVersions, selectedDatasetId]);

  async function handleGrantAuthorization(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createTrainingAuthorization(projectId, {
        scope_type: scopeType,
        ...(scopeType === 'project' ? { target_project_id: projectId } : {}),
        ...(scopeType === 'asset' && selectedAssetId ? { target_asset_id: selectedAssetId } : {}),
        authorized_basis: authBasis.trim(),
        source_reference: authSourceRef.trim(),
        allowed_purposes: ['model_training']
      });
      setNotice(`Granted ${created.scope_type} authorization ${created.id}`);
      await loadProjectData();
      if (selectedAssetId) await loadAssetTraining(selectedAssetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed granting authorization');
    } finally {
      setBusy(false);
    }
  }

  async function handleWithdrawAuthorization(authId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await withdrawTrainingAuthorization(authId, {
        withdrawal_reason: withdrawReason.trim() || 'Revoked via workbench'
      });
      setNotice(
        `Withdrew authorization ${res.authorization.id} (affected published versions: ${res.affected_dataset_version_ids.length})`
      );
      await loadProjectData();
      if (selectedAssetId) await loadAssetTraining(selectedAssetId);
      if (selectedDatasetId) await loadDatasetVersions(selectedDatasetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed withdrawing authorization');
    } finally {
      setBusy(false);
    }
  }

  async function persistSelectedAssetPilotMetadata(forceSave = false) {
    if (!selectedAssetId) return;
    const pCount = Number.parseInt(pilotRefParticles, 10);
    const fCount = Number.parseInt(pilotRefForeign, 10);
    const hasRef = (!Number.isNaN(pCount) && pCount >= 0) || (!Number.isNaN(fCount) && fCount >= 0);
    const hasAnyField =
      specimenId.trim() || pilotBatchId.trim() || pilotReuseBasis.trim() || hasRef;
    if (!forceSave && !hasAnyField) return;
    await updateAssetPilotMetadata(selectedAssetId, {
      ...(specimenId.trim() ? { specimen_id: specimenId.trim() } : {}),
      ...(pilotBatchId.trim() ? { batch_id: pilotBatchId.trim() } : {}),
      ...(pilotProtocolId.trim() ? { acquisition_protocol_id: pilotProtocolId.trim() } : {}),
      ...(pilotReuseBasis.trim() ? { reuse_basis: pilotReuseBasis.trim() } : {}),
      ...(hasRef
        ? {
            physical_reference_record: {
              reference_method: 'manual_physical_tally',
              ...(!Number.isNaN(pCount) && pCount >= 0 ? { expected_particle_count: pCount } : {}),
              ...(!Number.isNaN(fCount) && fCount >= 0 ? { expected_foreign_count: fCount } : {})
            }
          }
        : {}),
      data_source: 'local_camera_capture'
    });
  }

  async function handleSavePilotMetadata() {
    if (!selectedAssetId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await persistSelectedAssetPilotMetadata(true);
      setNotice('Updated P33 pilot acquisition & physical reference metadata.');
      await loadAssetTraining(selectedAssetId);
      await loadProjectData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving pilot metadata');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAnnotation(e: FormEvent) {
    e.preventDefault();
    if (!selectedAssetId || !annotationLabel.trim()) return;
    const label = annotationLabel.trim();
    let payload: Record<string, unknown> = { label };
    if (annotationType === 'regression_target') {
      const numericTarget = Number(regressionTargetValue);
      if (regressionTargetValue.trim().length === 0 || !Number.isFinite(numericTarget)) {
        setError('Regression target requires a finite numeric target value.');
        return;
      }
      payload = {
        label,
        target_variable: label,
        target_value: numericTarget,
        target_unit: regressionTargetUnit.trim() || 'unit'
      };
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createAssetAnnotation(selectedAssetId, {
        annotation_type: annotationType,
        source_origin: 'human',
        payload
      });
      await verifyAssetAnnotation(created.id, 'approved');
      await persistSelectedAssetPilotMetadata(false);
      setNotice(`Saved & approved ${annotationType} "${label}" (v${created.current_version})`);
      await loadAssetTraining(selectedAssetId);
      await loadProjectData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving annotation');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSpatialDrafts() {
    if (!selectedAssetId) return;
    if (boxes.length === 0 && polygons.length === 0 && points.length === 0) {
      setError('Draw at least one bounding box, polygon, or point before saving spatial drafts.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const savedTypes: string[] = [];
      const fallbackLabel = annotationLabel.trim() || 'object';
      if (boxes.length > 0) {
        const hasAssist = boxes.some((b) => b.sourceOrigin === 'model_prediction');
        await createAssetAnnotation(selectedAssetId, {
          annotation_type: 'bbox',
          source_origin: hasAssist ? 'human_corrected' : 'human',
          payload: {
            label: boxes[0]?.label || fallbackLabel,
            objects: boxes.map((b) => ({ id: b.id, label: b.label, bbox: b.bbox }))
          }
        });
        savedTypes.push(`bbox(${boxes.length})`);
      }
      if (polygons.length > 0) {
        const hasGrabCut = polygons.some((p) => p.sourceOrigin === 'model_prediction');
        await createAssetAnnotation(selectedAssetId, {
          annotation_type: 'polygon',
          source_origin: hasGrabCut ? 'model_prediction' : 'human',
          payload: {
            label: polygons[0]?.label || fallbackLabel,
            polygons: polygons.map((p) => ({ id: p.id, label: p.label, points: p.points }))
          }
        });
        savedTypes.push(`polygon(${polygons.length})`);
      }
      if (points.length > 0) {
        await createAssetAnnotation(selectedAssetId, {
          annotation_type: 'landmark',
          source_origin: 'human',
          payload: {
            label: points[0]?.label || fallbackLabel,
            points: points.map((pt) => ({
              id: pt.id,
              label: pt.label,
              x: pt.x,
              y: pt.y,
              role: pt.role
            }))
          }
        });
        savedTypes.push(`landmark(${points.length})`);
      }
      await persistSelectedAssetPilotMetadata(false);
      setNotice(
        `Staged spatial draft annotation(s): ${savedTypes.join(', ')} (status: draft — human approval required)`
      );
      await loadAssetTraining(selectedAssetId);
      await loadProjectData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving spatial annotation drafts');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyAnnotationAction(
    annotationId: string,
    status: 'approved' | 'rejected'
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await verifyAssetAnnotation(annotationId, status);
      setNotice(
        `Annotation ${updated.annotation_type} (${updated.id}) marked '${updated.verification_status}'`
      );
      if (selectedAssetId) {
        await loadAssetTraining(selectedAssetId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed updating annotation verification');
    } finally {
      setBusy(false);
    }
  }

  async function handleGrabCutAssist(bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) {
    if (!selectedAssetId) return;
    setGrabCutBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await grabCutAnnotationAssist(selectedAssetId, { bbox, iterations: 3 });
      setPolygons((prev) => [
        ...prev,
        {
          id: `grabcut_${Date.now()}`,
          label: annotationLabel.trim() || 'object',
          points: res.polygon,
          sourceOrigin: 'model_prediction',
          verificationStatus: 'draft'
        }
      ]);
      setNotice(res.disclaimer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OpenCV GrabCut assist failed');
    } finally {
      setGrabCutBusy(false);
    }
  }

  async function handleCreateDataset(e: FormEvent) {
    e.preventDefault();
    if (!datasetName.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const ds = await createTrainingDataset(projectId, {
        name: datasetName.trim(),
        problem_type: problemType
      });
      setDatasetName('');
      setNotice(`Created dataset ${ds.name}`);
      await loadProjectData();
      setSelectedDatasetId(ds.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed creating dataset');
    } finally {
      setBusy(false);
    }
  }

  async function handleBuildDraftVersion() {
    if (!selectedDatasetId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const detail = await createDatasetVersion(selectedDatasetId, {});
      setSelectedVersionDetail(detail);
      setExportedCoco(null);
      setNotice(`Built draft dataset version v${detail.version.version}`);
      await loadDatasetVersions(selectedDatasetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed building draft dataset version');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveNearDup(
    reviewId: string,
    resolution: 'confirmed_same_group' | 'confirmed_distinct'
  ) {
    setBusy(true);
    setError(null);
    try {
      const detail = await resolveNearDuplicateReview(reviewId, {
        resolution_status: resolution,
        rationale: dupRationale.trim() || `Resolved as ${resolution} in Dataset Studio`
      });
      setSelectedVersionDetail(detail);
      setNotice(`Near-duplicate pair resolved as ${resolution}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed resolving near-duplicate review');
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishVersion(versionId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const detail = await publishDatasetVersion(versionId);
      setSelectedVersionDetail(detail);
      setNotice(
        `Published immutable snapshot v${detail.version.version} (${detail.version.snapshot_sha256?.slice(0, 12) ?? ''})`
      );
      await loadDatasetVersions(selectedDatasetId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed publishing dataset version');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportCoco(versionId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const bundle = await exportDatasetVersionCoco(versionId);
      setExportedCoco(bundle);
      setNotice(
        `Exported COCO 1.0 JSON (${bundle.images.length} images, ${bundle.annotations.length} annotations, snapshot: ${bundle.info.snapshot_sha256?.slice(0, 12) ?? 'draft'})`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed exporting COCO 1.0 JSON');
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadCocoBlob() {
    if (!exportedCoco) return;
    const blob = new Blob([JSON.stringify(exportedCoco, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exportedCoco.info.dataset_id}-v${exportedCoco.info.version}-coco.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleImportCoco(e: FormEvent) {
    e.preventDefault();
    if (!cocoImportJson.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(cocoImportJson) as {
        categories: Array<{ id: number; name: string; supercategory?: string }>;
        images: Array<{
          id: number;
          file_name: string;
          width: number;
          height: number;
          asset_id?: string;
        }>;
        annotations: Array<{
          id: number;
          image_id: number;
          category_id: number;
          bbox?: number[];
          segmentation?: number[][];
          keypoints?: number[];
        }>;
      };
      const res = await importCocoAnnotations(projectId, { coco: parsed });
      setCocoImportResult(res);
      setNotice(
        `Staged ${res.staged_annotations} COCO annotation(s) across ${res.imported_assets} asset(s) as 'draft' — human approval required.`
      );
      if (selectedAssetId) {
        await loadAssetTraining(selectedAssetId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed importing COCO 1.0 JSON');
    } finally {
      setBusy(false);
    }
  }

  const chartStats = useMemo(() => {
    if (!selectedVersionDetail) {
      return { classEntries: [], splitQualityEntries: [], leakage: {} as Record<string, unknown> };
    }
    const classEntries = Object.entries(selectedVersionDetail.version.class_distribution).map(
      ([label, value]) => ({ label, value })
    );
    const splitCounts = { train: 0, val: 0, test: 0, excluded: 0 };
    for (const s of selectedVersionDetail.samples) {
      if (s.split === 'train') splitCounts.train += 1;
      else if (s.split === 'val') splitCounts.val += 1;
      else if (s.split === 'test') splitCounts.test += 1;
      else splitCounts.excluded += 1;
    }
    const qualEntries = Object.entries(selectedVersionDetail.version.quality_distribution).map(
      ([k, v]) => ({ label: `qa:${k}`, value: Number(v) || 0 })
    );
    const splitQualityEntries = [
      { label: 'split:train', value: splitCounts.train },
      { label: 'split:val', value: splitCounts.val },
      { label: 'split:test', value: splitCounts.test },
      { label: 'excluded', value: splitCounts.excluded },
      ...qualEntries
    ];
    return {
      classEntries,
      splitQualityEntries,
      leakage: selectedVersionDetail.version.leakage_audit
    };
  }, [selectedVersionDetail]);

  return (
    <section className="card media-library-panel" aria-label="Dataset Curation Workbench">
      {view === 'all' && (
        <div className="row-between">
          <div>
            <h2>Dataset Curation, Spatial Annotation &amp; Leakage Prevention Studio</h2>
            <p className="ml-muted small">
              Authoritative training permissions (<code>retention_mode = training_enabled</code>{' '}
              does not grant permission on its own), spatial annotations requiring human approval,
              side-by-side duplicate triage, SVG group audits, and COCO 1.0 interchange.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="ml-alert ml-alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && <p className="ml-notice">{notice}</p>}

      {view !== 'annotation' && (
        <div className="cip-page-stack" style={{ marginBottom: 16 }}>
          <div className="cip-dataset-grid">
            <Card>
              <SectionHeading
                title="Datasets"
                action={<StatusPill tone="info">{datasets.length} ACTIVE</StatusPill>}
              />
              {datasets.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No datasets created in this project yet. Use section 3 below to create your first
                  dataset.
                </p>
              ) : (
                <div className="stack">
                  {datasets.map((ds) => {
                    const isSelected = ds.id === selectedDatasetId;
                    return (
                      <div
                        key={ds.id}
                        className={`cip-dataset-row ${isSelected ? 'active' : ''}`.trim()}
                      >
                        <button
                          type="button"
                          className="cip-dataset-row-btn"
                          onClick={() => setSelectedDatasetId(ds.id)}
                          aria-pressed={isSelected}
                        >
                          <strong>{ds.name}</strong>
                          <span className="small muted mono">
                            {ds.id.slice(0, 12)} · {ds.problem_type}
                          </span>
                        </button>
                        <div className="row">
                          <StatusPill tone={isSelected ? 'success' : 'neutral'}>
                            {ds.problem_type.toUpperCase()}
                          </StatusPill>
                          <Link
                            to="/projects/$projectId/datasets/$datasetId/annotate"
                            params={{ projectId, datasetId: ds.id }}
                            className="cip-text-link small"
                          >
                            Annotate →
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <div className="cip-page-stack">
              <DarkHighlightCard>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-sage-300)' }}>
                  DETERMINISTIC SNAPSHOT
                </div>
                <div className="small muted" style={{ color: 'var(--cip-ink-100)', marginTop: 8 }}>
                  SNAPSHOT SHA-256
                </div>
                <div
                  className="mono"
                  style={{
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: 600,
                    margin: '6px 0 10px 0',
                    wordBreak: 'break-all'
                  }}
                >
                  {selectedVersionDetail?.version.snapshot_sha256
                    ? `${selectedVersionDetail.version.snapshot_sha256.slice(0, 12)}…${selectedVersionDetail.version.snapshot_sha256.slice(-8)}`
                    : 'Not yet published'}
                </div>
                <StatusPill tone="forest">
                  {selectedVersionDetail?.version.status === 'published'
                    ? 'IMMUTABLE SNAPSHOT'
                    : 'DRAFT WORKING SET'}
                </StatusPill>
                <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '10px 0 0 0' }}>
                  Membership, split assignments, source hashes, annotation versions and training
                  authorisation are included in the canonical snapshot. Mutable display names and
                  timestamps are excluded.
                </p>
              </DarkHighlightCard>

              <Card>
                <SectionHeading title="Leakage-aware split" />
                {selectedVersionDetail ? (
                  <div className="stack" style={{ gap: 10 }}>
                    {[
                      {
                        label: 'Train',
                        pct: Math.round(
                          selectedVersionDetail.version.split_config.train_ratio * 100
                        ),
                        tone: 'success'
                      },
                      {
                        label: 'Validation',
                        pct: Math.round(selectedVersionDetail.version.split_config.val_ratio * 100),
                        tone: 'info'
                      },
                      {
                        label: 'Test',
                        pct: Math.round(
                          selectedVersionDetail.version.split_config.test_ratio * 100
                        ),
                        tone: 'muted'
                      }
                    ].map((row) => (
                      <div key={row.label}>
                        <div className="row-between small" style={{ marginBottom: 4 }}>
                          <span className="muted">{row.label}</span>
                          <strong className="mono">{row.pct}%</strong>
                        </div>
                        <div className="cip-metric-bar-track">
                          <div
                            className={`cip-metric-bar-fill ${row.tone === 'info' ? '' : row.tone}`.trim()}
                            style={{
                              width: `${Math.max(4, row.pct)}%`,
                              background:
                                row.tone === 'info'
                                  ? 'var(--cip-info)'
                                  : row.tone === 'muted'
                                    ? 'var(--cip-sage-300)'
                                    : undefined
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted" style={{ margin: 0 }}>
                    Build or inspect a dataset version below to audit group-aware train/val/test
                    splits.
                  </p>
                )}
              </Card>
            </div>
          </div>

          <Card padding="compact">
            <p className="small muted" style={{ margin: 0 }}>
              Eligible samples only · verified originals · active training authorisation · retained
              source media · reviewed annotations
            </p>
          </Card>

          {pilotReadiness && (
            <Card padding="compact" data-testid="p33-pilot-readiness-card">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <SectionHeading title="P33 Particle Pilot Real-Data Readiness" />
                <StatusPill
                  tone={pilotReadiness.status === 'ready_for_validation' ? 'success' : 'warning'}
                  dot
                >
                  {pilotReadiness.status === 'ready_for_validation'
                    ? 'Ready for P34'
                    : 'Pending Physical Data'}
                </StatusPill>
              </div>
              <p className="small muted" style={{ margin: '0 0 8px 0' }}>
                {pilotReadiness.external_dependency_note} Real physical assets:{' '}
                <strong>{pilotReadiness.summary.real_physical_assets}</strong> ·
                Synthetic/unclassified:{' '}
                <strong>{pilotReadiness.summary.synthetic_or_unclassified_assets}</strong> ·
                Untouched test holdout:{' '}
                <strong>{pilotReadiness.summary.untouched_test_holdout_real_assets}</strong>
              </p>
              <ul className="ml-list small" style={{ margin: 0 }}>
                {pilotReadiness.checklist.map((item) => (
                  <li key={item.id}>
                    <strong>[{item.status.toUpperCase()}]</strong> {item.label} —{' '}
                    <span className="muted">{item.detail}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      {view !== 'annotation' && (
        <div className="cip-page-stack" style={{ marginBottom: 16 }}>
          <div className="cip-dataset-grid">
            <Card>
              <SectionHeading
                title="Datasets"
                action={<StatusPill tone="info">{datasets.length} ACTIVE</StatusPill>}
              />
              {datasets.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No datasets created in this project yet. Use section 3 below to create your first
                  dataset.
                </p>
              ) : (
                <div className="stack">
                  {datasets.map((ds) => {
                    const isSelected = ds.id === selectedDatasetId;
                    return (
                      <div
                        key={ds.id}
                        className={`cip-dataset-row ${isSelected ? 'active' : ''}`.trim()}
                      >
                        <button
                          type="button"
                          className="cip-dataset-row-btn"
                          onClick={() => setSelectedDatasetId(ds.id)}
                          aria-pressed={isSelected}
                        >
                          <strong>{ds.name}</strong>
                          <span className="small muted mono">
                            {ds.id.slice(0, 12)} · {ds.problem_type}
                          </span>
                        </button>
                        <div className="row">
                          <StatusPill tone={isSelected ? 'success' : 'neutral'}>
                            {ds.problem_type.toUpperCase()}
                          </StatusPill>
                          <Link
                            to="/projects/$projectId/datasets/$datasetId/annotate"
                            params={{ projectId, datasetId: ds.id }}
                            className="cip-text-link small"
                          >
                            Annotate →
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <div className="cip-page-stack">
              <DarkHighlightCard>
                <div className="cip-eyebrow" style={{ color: 'var(--cip-sage-300)' }}>
                  DETERMINISTIC SNAPSHOT
                </div>
                <div className="small muted" style={{ color: 'var(--cip-ink-100)', marginTop: 8 }}>
                  SNAPSHOT SHA-256
                </div>
                <div
                  className="mono"
                  style={{
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: 600,
                    margin: '6px 0 10px 0',
                    wordBreak: 'break-all'
                  }}
                >
                  {selectedVersionDetail?.version.snapshot_sha256
                    ? `${selectedVersionDetail.version.snapshot_sha256.slice(0, 12)}…${selectedVersionDetail.version.snapshot_sha256.slice(-8)}`
                    : 'Not yet published'}
                </div>
                <StatusPill tone="forest">
                  {selectedVersionDetail?.version.status === 'published'
                    ? 'IMMUTABLE SNAPSHOT'
                    : 'DRAFT WORKING SET'}
                </StatusPill>
                <p className="small" style={{ color: 'var(--cip-ink-100)', margin: '10px 0 0 0' }}>
                  Membership, split assignments, source hashes, annotation versions and training
                  authorisation are included in the canonical snapshot. Mutable display names and
                  timestamps are excluded.
                </p>
              </DarkHighlightCard>

              <Card>
                <SectionHeading title="Leakage-aware split" />
                {selectedVersionDetail ? (
                  <div className="stack" style={{ gap: 10 }}>
                    {[
                      {
                        label: 'Train',
                        pct: Math.round(
                          selectedVersionDetail.version.split_config.train_ratio * 100
                        ),
                        tone: 'success'
                      },
                      {
                        label: 'Validation',
                        pct: Math.round(selectedVersionDetail.version.split_config.val_ratio * 100),
                        tone: 'info'
                      },
                      {
                        label: 'Test',
                        pct: Math.round(
                          selectedVersionDetail.version.split_config.test_ratio * 100
                        ),
                        tone: 'muted'
                      }
                    ].map((row) => (
                      <div key={row.label}>
                        <div className="row-between small" style={{ marginBottom: 4 }}>
                          <span className="muted">{row.label}</span>
                          <strong className="mono">{row.pct}%</strong>
                        </div>
                        <div className="cip-metric-bar-track">
                          <div
                            className={`cip-metric-bar-fill ${row.tone === 'info' ? '' : row.tone}`.trim()}
                            style={{
                              width: `${Math.max(4, row.pct)}%`,
                              background:
                                row.tone === 'info'
                                  ? 'var(--cip-info)'
                                  : row.tone === 'muted'
                                    ? 'var(--cip-sage-300)'
                                    : undefined
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted" style={{ margin: 0 }}>
                    Build or inspect a dataset version below to audit group-aware train/val/test
                    splits.
                  </p>
                )}
              </Card>
            </div>
          </div>

          <Card padding="compact">
            <p className="small muted" style={{ margin: 0 }}>
              Eligible samples only · verified originals · active training authorisation · retained
              source media · reviewed annotations
            </p>
          </Card>

          {pilotReadiness && (
            <Card padding="compact" data-testid="p33-pilot-readiness-card">
              <div className="row-between" style={{ marginBottom: 8 }}>
                <SectionHeading title="P33 Particle Pilot Real-Data Readiness" />
                <StatusPill
                  tone={pilotReadiness.status === 'ready_for_validation' ? 'success' : 'warning'}
                  dot
                >
                  {pilotReadiness.status === 'ready_for_validation'
                    ? 'Ready for P34'
                    : 'Pending Physical Data'}
                </StatusPill>
              </div>
              <p className="small muted" style={{ margin: '0 0 8px 0' }}>
                {pilotReadiness.external_dependency_note} Real physical assets:{' '}
                <strong>{pilotReadiness.summary.real_physical_assets}</strong> ·
                Synthetic/unclassified:{' '}
                <strong>{pilotReadiness.summary.synthetic_or_unclassified_assets}</strong> ·
                Untouched test holdout:{' '}
                <strong>{pilotReadiness.summary.untouched_test_holdout_real_assets}</strong>
              </p>
              <ul className="ml-list small" style={{ margin: 0 }}>
                {pilotReadiness.checklist.map((item) => (
                  <li key={item.id}>
                    <strong>[{item.status.toUpperCase()}]</strong> {item.label} —{' '}
                    <span className="muted">{item.detail}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      <div className="cip-page-stack">
        {view !== 'annotation' && (
          <div className="ml-subcard">
            <h4>1. Training Authorizations &amp; Provenance</h4>
            {canAdmin && (
              <form className="ml-inline-form" onSubmit={(e) => void handleGrantAuthorization(e)}>
                <div className="ml-field">
                  <label htmlFor={`${uid}-auth-scope`}>Scope</label>
                  <select
                    id={`${uid}-auth-scope`}
                    value={scopeType}
                    onChange={(e) => setScopeType(e.target.value as AuthorizationScopeType)}
                  >
                    <option value="project">project</option>
                    <option value="asset">asset</option>
                  </select>
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-auth-basis`}>Authorized Basis</label>
                  <input
                    id={`${uid}-auth-basis`}
                    type="text"
                    value={authBasis}
                    onChange={(e) => setAuthBasis(e.target.value)}
                    required
                  />
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-auth-source`}>Source Reference</label>
                  <input
                    id={`${uid}-auth-source`}
                    type="text"
                    value={authSourceRef}
                    onChange={(e) => setAuthSourceRef(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="ml-btn-primary" disabled={busy}>
                  Grant Authorization
                </button>
              </form>
            )}

            {canAdmin && authorizations.length > 0 && (
              <div className="ml-field">
                <label htmlFor={`${uid}-withdraw-reason`}>Withdrawal Reason</label>
                <input
                  id={`${uid}-withdraw-reason`}
                  type="text"
                  value={withdrawReason}
                  onChange={(e) => setWithdrawReason(e.target.value)}
                />
              </div>
            )}

            <ul className="ml-list">
              {authorizations.map((a) => (
                <li key={a.id} className="ml-list-row small">
                  <span>
                    <code>{a.scope_type}</code> · <strong>{a.authorized_basis}</strong> (
                    {a.source_reference}) ·{' '}
                    <span
                      className={`ml-pill ${a.status === 'active' ? 'ml-pill-ok' : 'ml-pill-danger'}`}
                    >
                      {a.status}
                    </span>
                  </span>
                  {canAdmin && a.status === 'active' && (
                    <button
                      type="button"
                      className="ml-btn-danger"
                      onClick={() => void handleWithdrawAuthorization(a.id)}
                      disabled={busy}
                    >
                      Withdraw
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {view !== 'datasets' && (
          <div className="ml-subcard">
            <h4>2. Spatial Annotation Studio &amp; Human Verification Gate</h4>
            {verifiedImages.length === 0 ? (
              <p className="ml-muted small">No verified image assets in project.</p>
            ) : (
              <>
                <div className="ml-filter-bar">
                  <div className="ml-field">
                    <label htmlFor={`${uid}-asset`}>Verified Original Asset</label>
                    <select
                      id={`${uid}-asset`}
                      value={selectedAssetId}
                      onChange={(e) => setSelectedAssetId(e.target.value)}
                    >
                      {verifiedImages.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.original_filename} (retention: {a.retention_mode})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-ann-label`}>Active Class / Object Label</label>
                    <input
                      id={`${uid}-ann-label`}
                      type="text"
                      value={annotationLabel}
                      onChange={(e) => setAnnotationLabel(e.target.value)}
                      required
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-ann-type`}>Annotation Type</label>
                    <select
                      id={`${uid}-ann-type`}
                      value={annotationType}
                      onChange={(e) => setAnnotationType(e.target.value as AnnotationType)}
                    >
                      <option value="classification">classification</option>
                      <option value="anomaly_label">anomaly_label</option>
                      <option value="regression_target">regression_target</option>
                    </select>
                  </div>
                  {annotationType === 'regression_target' && (
                    <>
                      <div className="ml-field">
                        <label htmlFor={`${uid}-reg-target`}>Target Value</label>
                        <input
                          id={`${uid}-reg-target`}
                          type="number"
                          step="any"
                          value={regressionTargetValue}
                          onChange={(e) => setRegressionTargetValue(e.target.value)}
                          required
                        />
                      </div>
                      <div className="ml-field">
                        <label htmlFor={`${uid}-reg-unit`}>Target Unit</label>
                        <input
                          id={`${uid}-reg-unit`}
                          type="text"
                          placeholder="%"
                          value={regressionTargetUnit}
                          onChange={(e) => setRegressionTargetUnit(e.target.value)}
                        />
                      </div>
                    </>
                  )}
                  <div className="ml-field">
                    <label htmlFor={`${uid}-specimen`}>Specimen ID (optional)</label>
                    <input
                      id={`${uid}-specimen`}
                      type="text"
                      value={specimenId}
                      onChange={(e) => setSpecimenId(e.target.value)}
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-batch`}>Batch ID (optional)</label>
                    <input
                      id={`${uid}-batch`}
                      type="text"
                      value={pilotBatchId}
                      onChange={(e) => setPilotBatchId(e.target.value)}
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-protocol`}>Acquisition Protocol ID</label>
                    <input
                      id={`${uid}-protocol`}
                      type="text"
                      value={pilotProtocolId}
                      onChange={(e) => setPilotProtocolId(e.target.value)}
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-reuse`}>Reuse Basis</label>
                    <input
                      id={`${uid}-reuse`}
                      type="text"
                      placeholder="internal_qc_consent"
                      value={pilotReuseBasis}
                      onChange={(e) => setPilotReuseBasis(e.target.value)}
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-ref-particles`}>Ref Particle Count</label>
                    <input
                      id={`${uid}-ref-particles`}
                      type="number"
                      min={0}
                      placeholder="manual physical tally"
                      value={pilotRefParticles}
                      onChange={(e) => setPilotRefParticles(e.target.value)}
                    />
                  </div>
                  <div className="ml-field">
                    <label htmlFor={`${uid}-ref-foreign`}>Ref Foreign Count</label>
                    <input
                      id={`${uid}-ref-foreign`}
                      type="number"
                      min={0}
                      placeholder="seeded count"
                      value={pilotRefForeign}
                      onChange={(e) => setPilotRefForeign(e.target.value)}
                    />
                  </div>
                </div>
                {canWrite && (
                  <div className="inline-actions" style={{ marginBottom: '0.5rem' }}>
                    <button
                      type="button"
                      className="ml-btn-secondary"
                      onClick={() => void handleSavePilotMetadata()}
                      disabled={busy}
                    >
                      Save Pilot Metadata
                    </button>
                  </div>
                )}

                {assetStatus && (
                  <p className="ml-muted small">
                    Eligibility: <strong>{assetStatus.eligibility.status}</strong> (
                    {assetStatus.eligibility.reason}) · Group:{' '}
                    <code>{assetStatus.acquisition_group.acquisition_group_key}</code> (
                    {assetStatus.acquisition_group.grouping_source})
                  </p>
                )}

                <SpatialAnnotationCanvas
                  imageUrl={
                    selectedAssetId
                      ? `/api/v1/assets/${encodeURIComponent(selectedAssetId)}/content`
                      : null
                  }
                  activeLabel={annotationLabel}
                  readOnly={!canWrite}
                  boxes={boxes}
                  polygons={polygons}
                  points={points}
                  onBoxesChange={setBoxes}
                  onPolygonsChange={setPolygons}
                  onPointsChange={setPoints}
                  onGrabCutAssist={canWrite ? handleGrabCutAssist : undefined}
                  grabCutBusy={grabCutBusy}
                />

                {canWrite && (
                  <div className="inline-actions" style={{ marginTop: '0.6rem' }}>
                    <button
                      type="button"
                      className="ml-btn-primary"
                      data-testid="save-spatial-drafts-btn"
                      onClick={() => void handleSaveSpatialDrafts()}
                      disabled={busy}
                    >
                      Save Spatial Drafts (Awaiting Approval)
                    </button>
                    <button
                      type="button"
                      className="ml-btn-secondary"
                      onClick={(e) => void handleSaveAnnotation(e)}
                      disabled={busy}
                    >
                      Save &amp; Approve Annotation
                    </button>
                  </div>
                )}

                {assetStatus && assetStatus.annotations.length > 0 && (
                  <div style={{ marginTop: '0.75rem' }} data-testid="asset-annotations-list">
                    <strong className="small">
                      Persisted Annotations ({assetStatus.annotations.length}) — Human Verification
                      Gate
                    </strong>
                    <ul className="ml-list">
                      {assetStatus.annotations.map((ann) => (
                        <li key={ann.id} className="ml-list-row small">
                          <span>
                            <strong>{ann.annotation_type}</strong> v{ann.current_version} · origin:{' '}
                            <code>{ann.source_origin}</code> ·{' '}
                            <span
                              className={`ml-pill ${
                                ann.verification_status === 'approved' ||
                                ann.verification_status === 'verified'
                                  ? 'ml-pill-ok'
                                  : ann.verification_status === 'rejected'
                                    ? 'ml-pill-danger'
                                    : 'ml-pill-warn'
                              }`}
                            >
                              {ann.verification_status}
                            </span>
                          </span>
                          {canWrite && (
                            <div className="inline-actions">
                              {ann.verification_status !== 'approved' && (
                                <button
                                  type="button"
                                  className="ml-btn-primary"
                                  data-testid={`approve-ann-${ann.annotation_type}`}
                                  onClick={() =>
                                    void handleVerifyAnnotationAction(ann.id, 'approved')
                                  }
                                  disabled={busy}
                                >
                                  Approve
                                </button>
                              )}
                              {ann.verification_status !== 'rejected' && (
                                <button
                                  type="button"
                                  className="ml-btn-danger"
                                  data-testid={`reject-ann-${ann.annotation_type}`}
                                  onClick={() =>
                                    void handleVerifyAnnotationAction(ann.id, 'rejected')
                                  }
                                  disabled={busy}
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {view !== 'annotation' && (
          <div className="ml-subcard">
            <h4>3. Dataset Versions, Duplicate Triage, SVG Audits &amp; COCO 1.0</h4>
            {canWrite && (
              <form className="ml-inline-form" onSubmit={(e) => void handleCreateDataset(e)}>
                <div className="ml-field">
                  <label htmlFor={`${uid}-ds-name`}>New Dataset Name</label>
                  <input
                    id={`${uid}-ds-name`}
                    type="text"
                    placeholder="e.g. quartz-qc-v1"
                    value={datasetName}
                    onChange={(e) => setDatasetName(e.target.value)}
                    required
                  />
                </div>
                <div className="ml-field">
                  <label htmlFor={`${uid}-ds-type`}>Problem Type</label>
                  <select
                    id={`${uid}-ds-type`}
                    value={problemType}
                    onChange={(e) => setProblemType(e.target.value as DatasetProblemType)}
                  >
                    <option value="classification">classification</option>
                    <option value="detection">detection</option>
                    <option value="segmentation">segmentation</option>
                    <option value="quality">quality</option>
                    <option value="anomaly">anomaly</option>
                    <option value="regression">regression</option>
                  </select>
                </div>
                <button type="submit" className="ml-btn-primary" disabled={busy}>
                  Create Dataset
                </button>
              </form>
            )}

            {datasets.length > 0 && (
              <div className="ml-filter-bar">
                <div className="ml-field">
                  <label htmlFor={`${uid}-ds-select`}>Selected Dataset</label>
                  <select
                    id={`${uid}-ds-select`}
                    value={selectedDatasetId}
                    onChange={(e) => setSelectedDatasetId(e.target.value)}
                  >
                    {datasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.problem_type})
                      </option>
                    ))}
                  </select>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    className="ml-btn-secondary"
                    onClick={() => void handleBuildDraftVersion()}
                    disabled={busy || !selectedDatasetId}
                  >
                    Build Draft Version
                  </button>
                )}
              </div>
            )}

            {versions.length > 0 && (
              <ul className="ml-list">
                {versions.map((v) => (
                  <li key={v.id} className="ml-list-row small">
                    <span>
                      Version <strong>v{v.version}</strong> ({v.status})
                    </span>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="ml-btn-secondary"
                        onClick={() =>
                          void getDatasetVersionDetail(v.id).then(setSelectedVersionDetail)
                        }
                      >
                        Inspect
                      </button>
                      {canAdmin && v.status === 'draft' && (
                        <button
                          type="button"
                          className="ml-btn-primary"
                          onClick={() => void handlePublishVersion(v.id)}
                          disabled={busy}
                        >
                          Publish Snapshot
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {selectedVersionDetail && (
              <div className="ml-subcard" data-testid="dataset-version-detail">
                <p className="small">
                  <strong>
                    {selectedVersionDetail.dataset.name} v{selectedVersionDetail.version.version}
                  </strong>{' '}
                  · Status: <code>{selectedVersionDetail.version.status}</code> · Snapshot SHA-256:{' '}
                  <code data-testid="dataset-snapshot-hash">
                    {selectedVersionDetail.version.snapshot_sha256 ?? 'unpublished'}
                  </code>
                </p>
                {selectedVersionDetail.version.compliance_status && (
                  <p className="small">
                    Compliance State:{' '}
                    <span
                      data-testid="dataset-compliance-state"
                      className={`ml-pill ${
                        selectedVersionDetail.version.compliance_status.compliance_state === 'clean'
                          ? 'ml-pill-ok'
                          : 'ml-pill-danger'
                      }`}
                    >
                      {selectedVersionDetail.version.compliance_status.compliance_state}
                    </span>{' '}
                    (affected:{' '}
                    {selectedVersionDetail.version.compliance_status.withdrawn_asset_count})
                  </p>
                )}

                <div className="svg-chart-grid" data-testid="dataset-svg-charts">
                  <SvgHorizontalBarChart
                    title="Class Distribution"
                    entries={chartStats.classEntries}
                    barColor="#4C7892"
                    testId="svg-class-dist"
                  />
                  <SvgHorizontalBarChart
                    title="Split & Quality Breakdown"
                    entries={chartStats.splitQualityEntries}
                    barColor="#347A58"
                    testId="svg-split-quality"
                  />
                  <div className="svg-chart-card" data-testid="leakage-audit-box">
                    <h5 style={{ margin: '0 0 0.4rem 0' }}>Group Leakage Audit</h5>
                    <ul className="ml-list small">
                      <li>
                        Cross-Split Group Overlap:{' '}
                        <strong>{String(chartStats.leakage.cross_split_group_overlap ?? 0)}</strong>
                      </li>
                      <li>
                        Cross-Split SHA-256 Overlap:{' '}
                        <strong>
                          {String(chartStats.leakage.cross_split_sha256_overlap ?? 0)}
                        </strong>
                      </li>
                      <li>
                        Exact Duplicates Blocked:{' '}
                        <strong>{String(chartStats.leakage.exact_duplicates_blocked ?? 0)}</strong>
                      </li>
                      <li>
                        Unresolved Near-Duplicates:{' '}
                        <strong>
                          {String(chartStats.leakage.unresolved_near_duplicates ?? 0)}
                        </strong>
                      </li>
                    </ul>
                  </div>
                </div>

                {selectedVersionDetail.near_duplicate_reviews.length > 0 && (
                  <div data-testid="near-dup-comparator" style={{ marginTop: '0.75rem' }}>
                    <h5 style={{ margin: '0 0 0.35rem 0' }}>
                      Side-by-Side Near-Duplicate Image Triage (
                      {selectedVersionDetail.near_duplicate_reviews.length})
                    </h5>
                    {canWrite && (
                      <div className="ml-field" style={{ marginBottom: '0.45rem' }}>
                        <label htmlFor={`${uid}-dup-rationale`}>Resolution Rationale</label>
                        <input
                          id={`${uid}-dup-rationale`}
                          type="text"
                          value={dupRationale}
                          onChange={(e) => setDupRationale(e.target.value)}
                        />
                      </div>
                    )}
                    <div className="near-dup-grid">
                      {selectedVersionDetail.near_duplicate_reviews.map((rev) => {
                        const leftAsset = assetMap.get(rev.left_asset_id);
                        const rightAsset = assetMap.get(rev.right_asset_id);
                        return (
                          <div key={rev.id} className="near-dup-pair-card">
                            <div className="row-between small">
                              <span>
                                <strong>{rev.metric_name}</strong> dist={rev.distance_score} ·
                                dHash=
                                {String(rev.details.dhash_hamming ?? '-')} · pHash=
                                {String(rev.details.phash_hamming ?? '-')}
                              </span>
                              <span
                                className={`ml-pill ${
                                  rev.resolution_status === 'unresolved'
                                    ? 'ml-pill-warn'
                                    : 'ml-pill-ok'
                                }`}
                              >
                                {rev.resolution_status}
                              </span>
                            </div>
                            <div className="near-dup-pair-imgs">
                              <div>
                                <p className="ml-muted small">
                                  Left: {leftAsset?.original_filename ?? rev.left_asset_id} (group:{' '}
                                  <code>{String(rev.details.left_group_key ?? '')}</code>)
                                </p>
                                <img
                                  src={`/api/v1/assets/${encodeURIComponent(rev.left_asset_id)}/content`}
                                  alt={leftAsset?.original_filename ?? rev.left_asset_id}
                                  className="camera-preview-media"
                                />
                              </div>
                              <div>
                                <p className="ml-muted small">
                                  Right: {rightAsset?.original_filename ?? rev.right_asset_id}{' '}
                                  (group: <code>{String(rev.details.right_group_key ?? '')}</code>)
                                </p>
                                <img
                                  src={`/api/v1/assets/${encodeURIComponent(rev.right_asset_id)}/content`}
                                  alt={rightAsset?.original_filename ?? rev.right_asset_id}
                                  className="camera-preview-media"
                                />
                              </div>
                            </div>
                            {canWrite &&
                              selectedVersionDetail.version.status === 'draft' &&
                              rev.resolution_status === 'unresolved' && (
                                <div className="inline-actions" style={{ marginTop: '0.45rem' }}>
                                  <button
                                    type="button"
                                    className="ml-btn-secondary"
                                    data-testid={`dup-same-group-${rev.id}`}
                                    onClick={() =>
                                      void handleResolveNearDup(rev.id, 'confirmed_same_group')
                                    }
                                    disabled={busy}
                                  >
                                    Merge Same Group
                                  </button>
                                  <button
                                    type="button"
                                    className="ml-btn-primary"
                                    data-testid={`dup-distinct-${rev.id}`}
                                    onClick={() =>
                                      void handleResolveNearDup(rev.id, 'confirmed_distinct')
                                    }
                                    disabled={busy}
                                  >
                                    Different Specimen
                                  </button>
                                </div>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div
                  className="ml-subcard"
                  data-testid="coco-interchange-panel"
                  style={{ marginTop: '0.75rem' }}
                >
                  <div className="row-between">
                    <h5 style={{ margin: 0 }}>COCO 1.0 JSON Interchange</h5>
                    <div className="inline-actions">
                      <button
                        type="button"
                        className="ml-btn-secondary"
                        data-testid="export-coco-btn"
                        onClick={() => void handleExportCoco(selectedVersionDetail.version.id)}
                        disabled={busy}
                      >
                        Export COCO 1.0 JSON
                      </button>
                      {exportedCoco && (
                        <button
                          type="button"
                          className="ml-btn-primary"
                          onClick={handleDownloadCocoBlob}
                        >
                          Download JSON
                        </button>
                      )}
                    </div>
                  </div>
                  {exportedCoco && (
                    <pre className="small" data-testid="coco-export-preview">
                      {JSON.stringify(exportedCoco, null, 2)}
                    </pre>
                  )}

                  {canWrite && (
                    <form
                      onSubmit={(e) => void handleImportCoco(e)}
                      style={{ marginTop: '0.5rem' }}
                    >
                      <label htmlFor={`${uid}-coco-import`} className="small">
                        Import COCO 1.0 JSON (stages labels as <code>draft</code> — human approval
                        required)
                      </label>
                      <textarea
                        id={`${uid}-coco-import`}
                        data-testid="coco-import-textarea"
                        rows={4}
                        value={cocoImportJson}
                        onChange={(e) => setCocoImportJson(e.target.value)}
                        placeholder='{"categories":[{"id":1,"name":"quartz"}],"images":[...],"annotations":[...]}'
                        style={{ width: '100%', fontFamily: 'monospace' }}
                      />
                      <button
                        type="submit"
                        className="ml-btn-secondary"
                        data-testid="import-coco-btn"
                        disabled={busy || !cocoImportJson.trim()}
                      >
                        Import COCO Drafts
                      </button>
                    </form>
                  )}

                  {cocoImportResult && (
                    <p className="ml-muted small" data-testid="coco-import-result">
                      Imported <strong>{cocoImportResult.imported_assets}</strong> asset(s), staged{' '}
                      <strong>{cocoImportResult.staged_annotations}</strong> annotation(s) as{' '}
                      <code>{cocoImportResult.verification_status}</code>. Skipped files:{' '}
                      {cocoImportResult.skipped_filenames.length}.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
