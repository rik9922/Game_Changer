import type {
  AdminAuditListResponse,
  AdminDeviceListResponse,
  AdminDeviceRow,
  AdminDiagnosticsTracesResponse,
  AdminGovernanceStatusResponse,
  AdminJobListResponse,
  AdminJobRow,
  AdminLiveSessionListResponse,
  AdminOverviewResponse,
  AdminTerminateLiveSessionResponse,
  AdminUserListResponse,
  AdminUserRow,
  AdminWorkspaceListResponse,
  AdminWorkspaceRow,
  AnalysisJob,
  AnalysisJobListResponse,
  AnalysisResult,
  AnnotationDraft,
  AnnotationListResponse,
  AnnotationRecord,
  AssetAnnotation,
  AssetPilotMetadataResponse,
  AssignableWorkspaceRole,
  AuditEvent,
  AuditEventListResponse,
  AuthStatusResponse,
  BootstrapFirstOwnerRequest,
  CalibrationProfile,
  CalibrationProfileListResponse,
  CaptureSession,
  CaptureSessionListResponse,
  CocoDatasetBundle,
  CocoImportRequest,
  CocoImportResponse,
  CreateAnalysisJobRequest,
  CreateAnnotationRequest,
  CreateAssetAnnotationRequest,
  CreateCalibrationProfileRequest,
  CreateCaptureSessionRequest,
  CreateDatasetVersionRequest,
  CreateEvaluationProtocolRequest,
  CreateExportRequest,
  CreateLiveSessionRequest,
  CreateLiveSnapshotRequest,
  CreateMeasurementRequest,
  CreateModelDeploymentRequest,
  CreatePairingSessionRequest,
  CreateQualityProfileRequest,
  CreateRestorationProfileRequest,
  CreateResultCorrectionRequest,
  CreateRetentionHoldRequest,
  CreateReviewRequest,
  CreateTrainingAuthorizationRequest,
  CreateTrainingDatasetRequest,
  CreateTrainingJobRequest,
  DatasetVersionDetailResponse,
  DeletionCheckResponse,
  Device,
  DeviceListResponse,
  DeviceMeResponse,
  EndCaptureSessionRequest,
  EndToEndLineageResponse,
  ErrorEnvelope,
  ExchangePairingTokenRequest,
  ExchangePairingTokenResponse,
  ExportArtifact,
  ExportArtifactListResponse,
  FinalizeUploadResponse,
  FrameSuitabilityAdvisoryResponse,
  HealthReadyResponse,
  JobEvent,
  JobEventListResponse,
  LiveHeartbeatResponse,
  LiveSession,
  LiveSessionEventListResponse,
  LiveSessionListResponse,
  LiveSessionSnapshotResponse,
  LiveStreamTicketResponse,
  MeResponse,
  Measurement,
  MeasurementListResponse,
  MediaAcquisitionGroup,
  MediaAsset,
  MediaAssetListResponse,
  MediaDerivative,
  MediaDerivativeListResponse,
  MediaVerificationJob,
  MediaVerificationJobListResponse,
  MediaVerifyResponse,
  ModelArtifact,
  ModelArtifactListResponse,
  ModelCard,
  ModelDeployment,
  ModelDeploymentEvent,
  ModelEvaluationProtocol,
  ModelLifecycleDecisionRequest,
  ModelQualificationReport,
  NodeDiagnosticsResponse,
  NodeSummaryResponse,
  OfflineSyncBatchRequest,
  OfflineSyncBatchResponse,
  OpenCvGrabCutAssistRequest,
  OpenCvGrabCutAssistResponse,
  PairingSessionResponse,
  PatchAnnotationRequest,
  PhysicalCalibrationBenchmarkReport,
  PhysicalCalibrationBenchmarkRequest,
  PilotDatasetReadinessReport,
  Project,
  ProjectListResponse,
  QualityAssessment,
  QualityAssessmentListResponse,
  QualityProfile,
  QualityProfileListResponse,
  RegisterTaskPackRequest,
  ReleaseRetentionHoldRequest,
  RequestDerivativeRequest,
  ResolveNearDuplicateRequest,
  RestorationProfile,
  RestorationProfileListResponse,
  RestorationRun,
  RestorationRunListResponse,
  ResultComparisonResponse,
  ResultCorrection,
  ResultCorrectionListResponse,
  ResultProvenanceManifest,
  RetentionEvent,
  RetentionEventListResponse,
  RetentionHold,
  RetentionHoldListResponse,
  RetentionMode,
  ReviewListResponse,
  ReviewRecord,
  RollbackDeploymentRequest,
  RunIndependentQualificationRequest,
  RunQualityAssessmentRequest,
  RunRestorationRequest,
  RuntimeResourceSlot,
  RuntimeResourceSlotListResponse,
  SafeDeleteRequest,
  SafeDeleteResponse,
  SessionResponse,
  SetupStatusResponse,
  SnapshotIntegrityVerification,
  TaskPackListResponse,
  TaskPackStatus,
  TaskPackSummary,
  TaskPackVersion,
  TaskPackVersionCompareRequest,
  TaskPackVersionCompareResponse,
  TaskPackVersionListResponse,
  TrainedModelDetailResponse,
  TrainedModelSummary,
  TrainingAuthorization,
  TrainingAuthorizationResolution,
  TrainingDataset,
  TrainingDatasetVersion,
  TrainingEligibilityRecord,
  TrainingJob,
  TrainingJobDetailResponse,
  TrustedSigningKey,
  UpdateAnnotationVerificationRequest,
  UpdateAssetPilotMetadataRequest,
  UpdateLiveSessionConfigRequest,
  UpdateRetentionRequest,
  UpsertAcquisitionGroupRequest,
  UpsertAnnotationDraftRequest,
  WithdrawTrainingAuthorizationRequest,
  Workspace,
  WorkspaceListResponse,
  WorkspaceMember,
  WorkspaceMemberListResponse,
  WorkspacePresenceResponse
} from '@camera-intel/api-contracts';
import { uploadWithResume } from '../transfer/resumable-upload.js';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { expectedStatuses?: number[]; deviceToken?: string } = {}
): Promise<{ status: number; data: T }> {
  const { expectedStatuses, deviceToken, ...fetchOpts } = options;
  const headers = new Headers(fetchOpts.headers);
  if (fetchOpts.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (fetchOpts.method ?? 'GET').toUpperCase();
  if (deviceToken) {
    headers.set('Authorization', `Bearer ${deviceToken}`);
  } else if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && csrfToken) {
    headers.set('x-csrf-token', csrfToken);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...fetchOpts,
      headers,
      credentials: deviceToken ? 'omit' : 'include'
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      0,
      'NETWORK_UNREACHABLE',
      'Cannot reach the local API server. Ensure the local stack/API service is running and connected.'
    );
  }

  const text = await response.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      const statusCode = response.status || 502;
      throw new ApiClientError(
        statusCode,
        statusCode >= 500 ? 'API_PROXY_ERROR' : 'INVALID_API_RESPONSE',
        response.ok
          ? 'API returned a non-JSON response. Verify Vite is proxying /api to the API server.'
          : `API server unavailable or misconfigured (HTTP ${statusCode} non-JSON response).`
      );
    }
  }

  if (!response.ok && (!expectedStatuses || !expectedStatuses.includes(response.status))) {
    const errEnv = parsed as Partial<ErrorEnvelope>;
    const code =
      errEnv.error?.code ??
      (!text && response.status >= 500 ? 'API_PROXY_ERROR' : `HTTP_${response.status}`);
    const message =
      errEnv.error?.message ??
      (!text && response.status >= 500
        ? `Local API server unreachable via proxy (HTTP ${response.status}). Ensure the API service is running on :4000.`
        : `Request failed with status ${response.status}`);
    throw new ApiClientError(response.status, code, message);
  }

  return { status: response.status, data: parsed as T };
}

export async function fetchNodeHealth(): Promise<{
  readyStatus: number;
  ready: HealthReadyResponse;
  node: NodeSummaryResponse;
}> {
  const [readyRes, nodeRes] = await Promise.all([
    requestJson<HealthReadyResponse>('/health/ready', { expectedStatuses: [200, 503] }),
    requestJson<NodeSummaryResponse>('/api/v1/node')
  ]);
  return { readyStatus: readyRes.status, ready: readyRes.data, node: nodeRes.data };
}

export async function getCurrentSession(): Promise<MeResponse | null> {
  const res = await requestJson<AuthStatusResponse>('/api/v1/auth/status');
  if (!res.data.authenticated || !res.data.user || !res.data.csrf_token) {
    setCsrfToken(null);
    return null;
  }
  setCsrfToken(res.data.csrf_token);
  return {
    user: res.data.user,
    csrf_token: res.data.csrf_token
  };
}

export async function getSetupStatus(): Promise<SetupStatusResponse> {
  const res = await requestJson<SetupStatusResponse>('/api/v1/system/setup-status');
  return res.data;
}

export async function bootstrapFirstOwner(
  body: BootstrapFirstOwnerRequest
): Promise<SessionResponse> {
  const res = await requestJson<SessionResponse>('/api/v1/auth/bootstrap-first-owner', {
    method: 'POST',
    body: JSON.stringify(body)
  });
  setCsrfToken(res.data.csrf_token);
  return res.data;
}

export async function login(email: string, password: string): Promise<SessionResponse> {
  const res = await requestJson<SessionResponse>('/api/v1/auth/session', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
  setCsrfToken(res.data.csrf_token);
  return res.data;
}

export async function logout(): Promise<void> {
  await requestJson<{ ok: true }>('/api/v1/auth/session', { method: 'DELETE' });
  setCsrfToken(null);
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const res = await requestJson<WorkspaceListResponse>('/api/v1/workspaces');
  return res.data.workspaces;
}

export async function createWorkspace(name: string): Promise<Workspace> {
  const res = await requestJson<Workspace>('/api/v1/workspaces', {
    method: 'POST',
    body: JSON.stringify({ name })
  });
  return res.data;
}

export async function listProjects(workspaceId: string): Promise<Project[]> {
  const res = await requestJson<ProjectListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects`
  );
  return res.data.projects;
}

export async function createProject(
  workspaceId: string,
  name: string,
  description: string | null
): Promise<Project> {
  const res = await requestJson<Project>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects`,
    {
      method: 'POST',
      body: JSON.stringify({ name, description })
    }
  );
  return res.data;
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const res = await requestJson<WorkspaceMemberListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`
  );
  return res.data.members;
}

export async function addWorkspaceMember(
  workspaceId: string,
  email: string,
  role: AssignableWorkspaceRole
): Promise<WorkspaceMember> {
  const res = await requestJson<WorkspaceMember>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify({ email, role })
    }
  );
  return res.data;
}

export async function revokeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
  await requestJson<{ ok: true }>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' }
  );
}

export async function listAuditEvents(workspaceId: string): Promise<AuditEvent[]> {
  const res = await requestJson<AuditEventListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/audit-events`
  );
  return res.data.events;
}

export interface ListProjectAssetsQuery {
  includeDeleted?: boolean;
  q?: string;
  state?: string;
  retentionMode?: string;
  verificationStatus?: string;
  limit?: number;
  offset?: number;
}

export interface ProjectAssetsPage {
  assets: MediaAsset[];
  total_count: number;
  limit: number;
  offset: number;
}

export async function listProjectAssetsPage(
  projectId: string,
  query: ListProjectAssetsQuery = {}
): Promise<ProjectAssetsPage> {
  const params = new URLSearchParams();
  if (query.includeDeleted) params.set('include_deleted', 'true');
  if (query.q && query.q.trim().length > 0) params.set('q', query.q.trim());
  if (query.state && query.state !== 'all') params.set('state', query.state);
  if (query.retentionMode && query.retentionMode !== 'all') {
    params.set('retention_mode', query.retentionMode);
  }
  if (query.verificationStatus && query.verificationStatus !== 'all') {
    params.set('verification_status', query.verificationStatus);
  }
  if (typeof query.limit === 'number') params.set('limit', String(query.limit));
  if (typeof query.offset === 'number') params.set('offset', String(query.offset));
  const qs = params.toString();
  const res = await requestJson<MediaAssetListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/assets${qs ? `?${qs}` : ''}`
  );
  return {
    assets: res.data.assets,
    total_count: res.data.total_count ?? res.data.assets.length,
    limit: res.data.limit ?? query.limit ?? 50,
    offset: res.data.offset ?? query.offset ?? 0
  };
}

export async function listProjectAssets(
  projectId: string,
  includeDeleted = false
): Promise<MediaAsset[]> {
  const qs = includeDeleted ? '?include_deleted=true' : '';
  const res = await requestJson<MediaAssetListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/assets${qs}`
  );
  return res.data.assets;
}

export interface UploadFileOptions {
  chunkSize?: number;
  captureSessionId?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  capturedAt?: string;
  retentionMode?: RetentionMode;
  metadata?: Record<string, unknown>;
  deviceToken?: string;
  existingUploadId?: string;
  onUploadSessionCreated?: (uploadId: string) => void;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
}

export async function startCaptureSession(
  projectId: string,
  body: CreateCaptureSessionRequest = {},
  deviceToken?: string
): Promise<CaptureSession> {
  const res = await requestJson<CaptureSession>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/capture-sessions`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      deviceToken
    }
  );
  return res.data;
}

export async function listCaptureSessions(projectId: string): Promise<CaptureSession[]> {
  const res = await requestJson<CaptureSessionListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/capture-sessions`
  );
  return res.data.sessions;
}

export async function endCaptureSession(
  sessionId: string,
  body: EndCaptureSessionRequest = {},
  deviceToken?: string
): Promise<CaptureSession> {
  const res = await requestJson<CaptureSession>(
    `/api/v1/capture-sessions/${encodeURIComponent(sessionId)}/end`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      deviceToken
    }
  );
  return res.data;
}

export async function uploadProjectFile(
  projectId: string,
  file: File,
  chunkSizeOrOptions: number | UploadFileOptions = 1024 * 1024
): Promise<FinalizeUploadResponse> {
  const options: UploadFileOptions =
    typeof chunkSizeOrOptions === 'number' ? { chunkSize: chunkSizeOrOptions } : chunkSizeOrOptions;

  return uploadWithResume({
    projectId,
    file,
    authMode: options.deviceToken
      ? { kind: 'device', deviceToken: options.deviceToken }
      : { kind: 'operator', csrfToken },
    existingUploadId: options.existingUploadId,
    chunkSize: options.chunkSize,
    captureSessionId: options.captureSessionId,
    width: options.width,
    height: options.height,
    durationMs: options.durationMs,
    capturedAt: options.capturedAt,
    retentionMode: options.retentionMode,
    metadata: options.metadata,
    onUploadSessionCreated: options.onUploadSessionCreated,
    onProgress: options.onProgress
      ? (p) => options.onProgress?.(p.uploadedBytes, p.totalBytes)
      : undefined
  });
}

export async function verifyAssetIntegrity(assetId: string): Promise<MediaVerifyResponse> {
  const res = await requestJson<MediaVerifyResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/verify`
  );
  return res.data;
}

export async function deleteAsset(assetId: string): Promise<void> {
  await requestJson<{ ok: true }>(`/api/v1/assets/${encodeURIComponent(assetId)}`, {
    method: 'DELETE'
  });
}

export async function createPairingSession(
  workspaceId: string,
  body: CreatePairingSessionRequest = {}
): Promise<PairingSessionResponse> {
  const res = await requestJson<PairingSessionResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/pairing-sessions`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function exchangePairingToken(
  body: ExchangePairingTokenRequest
): Promise<ExchangePairingTokenResponse> {
  const res = await requestJson<ExchangePairingTokenResponse>('/api/v1/device-pairing/exchange', {
    method: 'POST',
    body: JSON.stringify(body)
  });
  return res.data;
}

export async function listWorkspaceDevices(workspaceId: string): Promise<Device[]> {
  const res = await requestJson<DeviceListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/devices`
  );
  return res.data.devices;
}

export async function revokeWorkspaceDevice(deviceId: string): Promise<void> {
  await requestJson<{ ok: true }>(`/api/v1/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE'
  });
}

export async function getPairedDeviceMe(deviceToken: string): Promise<DeviceMeResponse> {
  const res = await requestJson<DeviceMeResponse>('/api/v1/device/me', {
    deviceToken
  });
  return res.data;
}

export async function createAnalysisJob(
  projectId: string,
  body: CreateAnalysisJobRequest
): Promise<AnalysisJob> {
  const res = await requestJson<AnalysisJob>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/analysis-jobs`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listProjectAnalysisJobs(projectId: string): Promise<AnalysisJob[]> {
  const res = await requestJson<AnalysisJobListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/analysis-jobs`
  );
  return res.data.jobs;
}

export async function getAnalysisJob(jobId: string): Promise<AnalysisJob> {
  const res = await requestJson<AnalysisJob>(`/api/v1/analysis-jobs/${encodeURIComponent(jobId)}`);
  return res.data;
}

export async function listJobEvents(jobId: string): Promise<JobEvent[]> {
  const res = await requestJson<JobEventListResponse>(
    `/api/v1/analysis-jobs/${encodeURIComponent(jobId)}/events`
  );
  return res.data.events;
}

export async function cancelAnalysisJob(jobId: string): Promise<AnalysisJob> {
  const res = await requestJson<AnalysisJob>(
    `/api/v1/analysis-jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function retryAnalysisJob(jobId: string): Promise<AnalysisJob> {
  const res = await requestJson<AnalysisJob>(
    `/api/v1/analysis-jobs/${encodeURIComponent(jobId)}/retry`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function getAnalysisResult(resultId: string): Promise<AnalysisResult> {
  const res = await requestJson<AnalysisResult>(
    `/api/v1/analysis-results/${encodeURIComponent(resultId)}`
  );
  return res.data;
}

export async function listCalibrationProfiles(workspaceId: string): Promise<CalibrationProfile[]> {
  const res = await requestJson<CalibrationProfileListResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/calibration-profiles`
  );
  return res.data.profiles;
}

export async function createCalibrationProfile(
  workspaceId: string,
  body: CreateCalibrationProfileRequest
): Promise<CalibrationProfile> {
  const res = await requestJson<CalibrationProfile>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/calibration-profiles`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function revokeCalibrationProfile(profileId: string): Promise<CalibrationProfile> {
  const res = await requestJson<CalibrationProfile>(
    `/api/v1/calibration-profiles/${encodeURIComponent(profileId)}/revoke`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function listProjectMeasurements(projectId: string): Promise<Measurement[]> {
  const res = await requestJson<MeasurementListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/measurements`
  );
  return res.data.measurements;
}

export async function createProjectMeasurement(
  projectId: string,
  body: CreateMeasurementRequest
): Promise<Measurement> {
  const res = await requestJson<Measurement>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/measurements`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function runPhysicalCalibrationBenchmark(
  projectId: string,
  body: PhysicalCalibrationBenchmarkRequest
): Promise<PhysicalCalibrationBenchmarkReport> {
  const res = await requestJson<PhysicalCalibrationBenchmarkReport>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/calibration-benchmark`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listTaskPacks(): Promise<TaskPackSummary[]> {
  const res = await requestJson<TaskPackListResponse>('/api/v1/task-packs');
  return res.data.task_packs;
}

export async function listTaskPackVersions(taskPackId: string): Promise<TaskPackVersion[]> {
  const res = await requestJson<TaskPackVersionListResponse>(
    `/api/v1/task-packs/${encodeURIComponent(taskPackId)}/versions`
  );
  return res.data.versions;
}

export async function adviseTaskPackForAsset(
  projectId: string,
  body: { asset_id: string; task_pack_id?: string }
): Promise<FrameSuitabilityAdvisoryResponse> {
  const res = await requestJson<FrameSuitabilityAdvisoryResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/task-packs/advise`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function adviseLiveFrame(
  projectId: string,
  body: { image_base64: string; task_pack_id?: string },
  deviceToken?: string
): Promise<FrameSuitabilityAdvisoryResponse> {
  const res = await requestJson<FrameSuitabilityAdvisoryResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/live/advise-frame`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      ...(deviceToken ? { deviceToken } : {})
    }
  );
  return res.data;
}

export async function compareTaskPackVersionsForAsset(
  projectId: string,
  body: TaskPackVersionCompareRequest
): Promise<TaskPackVersionCompareResponse> {
  const res = await requestJson<TaskPackVersionCompareResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/task-packs/compare-versions`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function registerTaskPack(
  workspaceId: string,
  body: RegisterTaskPackRequest
): Promise<TaskPackVersion> {
  const res = await requestJson<TaskPackVersion>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/task-packs`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function updateTaskPackStatus(
  workspaceId: string,
  taskPackId: string,
  status: TaskPackStatus
): Promise<TaskPackSummary> {
  const res = await requestJson<TaskPackSummary>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/task-packs/${encodeURIComponent(taskPackId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status })
    }
  );
  return res.data;
}

export async function listModelArtifacts(): Promise<ModelArtifact[]> {
  const res = await requestJson<ModelArtifactListResponse>('/api/v1/models');
  return res.data.models;
}

export async function listResultCorrections(
  resultId: string
): Promise<ResultCorrectionListResponse> {
  const res = await requestJson<ResultCorrectionListResponse>(
    `/api/v1/analysis-results/${encodeURIComponent(resultId)}/corrections`
  );
  return res.data;
}

export async function createResultCorrection(
  resultId: string,
  body: CreateResultCorrectionRequest
): Promise<ResultCorrection> {
  const res = await requestJson<ResultCorrection>(
    `/api/v1/analysis-results/${encodeURIComponent(resultId)}/corrections`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function getResultProvenance(
  resultId: string,
  redact = true
): Promise<ResultProvenanceManifest> {
  const res = await requestJson<ResultProvenanceManifest>(
    `/api/v1/results/${encodeURIComponent(resultId)}/provenance?redact=${redact ? 'true' : 'false'}`
  );
  return res.data;
}

export async function listResultAnnotations(resultId: string): Promise<AnnotationRecord[]> {
  const res = await requestJson<AnnotationListResponse>(
    `/api/v1/results/${encodeURIComponent(resultId)}/annotations`
  );
  return res.data.annotations;
}

export async function createResultAnnotation(
  resultId: string,
  body: CreateAnnotationRequest
): Promise<AnnotationRecord> {
  const res = await requestJson<AnnotationRecord>(
    `/api/v1/results/${encodeURIComponent(resultId)}/annotations`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function patchResultAnnotation(
  annotationId: string,
  body: PatchAnnotationRequest
): Promise<AnnotationRecord> {
  const res = await requestJson<AnnotationRecord>(
    `/api/v1/annotations/${encodeURIComponent(annotationId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listResultReviews(resultId: string): Promise<ReviewListResponse> {
  const res = await requestJson<ReviewListResponse>(
    `/api/v1/results/${encodeURIComponent(resultId)}/reviews`
  );
  return res.data;
}

export async function createResultReview(
  resultId: string,
  body: CreateReviewRequest
): Promise<ReviewRecord> {
  const res = await requestJson<ReviewRecord>(
    `/api/v1/results/${encodeURIComponent(resultId)}/reviews`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function compareProjectResults(
  projectId: string,
  leftId: string,
  rightId: string
): Promise<ResultComparisonResponse> {
  const res = await requestJson<ResultComparisonResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/results/compare?leftId=${encodeURIComponent(leftId)}&rightId=${encodeURIComponent(rightId)}`
  );
  return res.data;
}

export async function listResultExports(resultId: string): Promise<ExportArtifact[]> {
  const res = await requestJson<ExportArtifactListResponse>(
    `/api/v1/results/${encodeURIComponent(resultId)}/exports`
  );
  return res.data.exports;
}

export async function createExportArtifact(body: CreateExportRequest): Promise<ExportArtifact> {
  const res = await requestJson<ExportArtifact>('/api/v1/exports', {
    method: 'POST',
    body: JSON.stringify(body)
  });
  return res.data;
}

export async function downloadExportFile(
  exportId: string
): Promise<{ blob: Blob; filename: string; sha256: string | null }> {
  const response = await fetch(`/api/v1/exports/${encodeURIComponent(exportId)}/download`, {
    method: 'GET',
    credentials: 'include'
  });
  if (!response.ok) {
    const text = await response.text();
    let code = `HTTP_${response.status}`;
    let message = `Download failed with status ${response.status}`;
    try {
      const parsed = JSON.parse(text) as Partial<ErrorEnvelope>;
      code = parsed.error?.code ?? code;
      message = parsed.error?.message ?? message;
    } catch {
      // keep generic error details
    }
    throw new ApiClientError(response.status, code, message);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] ?? `${exportId}.bin`;
  const sha256 = response.headers.get('X-Export-Sha256');
  return { blob, filename, sha256 };
}

export async function getWorkspacePresence(
  workspaceId: string
): Promise<WorkspacePresenceResponse> {
  const res = await requestJson<WorkspacePresenceResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/presence`
  );
  return res.data;
}

export async function getResultDraft(resultId: string): Promise<AnnotationDraft> {
  const res = await requestJson<AnnotationDraft>(
    `/api/v1/results/${encodeURIComponent(resultId)}/draft`
  );
  return res.data;
}

export async function upsertResultDraft(
  resultId: string,
  body: UpsertAnnotationDraftRequest
): Promise<AnnotationDraft> {
  const res = await requestJson<AnnotationDraft>(
    `/api/v1/results/${encodeURIComponent(resultId)}/draft`,
    {
      method: 'PUT',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function syncOfflineBatch(
  workspaceId: string,
  body: OfflineSyncBatchRequest
): Promise<OfflineSyncBatchResponse> {
  const res = await requestJson<OfflineSyncBatchResponse>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/sync/batch`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function verifyAssetStructure(
  assetId: string
): Promise<{ asset: MediaAsset; job: MediaVerificationJob }> {
  const res = await requestJson<{ asset: MediaAsset; job: MediaVerificationJob }>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/verify-structure`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.data;
}

export async function listAssetVerificationJobs(assetId: string): Promise<MediaVerificationJob[]> {
  const res = await requestJson<MediaVerificationJobListResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/verification-jobs`
  );
  return res.data.jobs;
}

export async function listAssetDerivatives(assetId: string): Promise<MediaDerivative[]> {
  const res = await requestJson<MediaDerivativeListResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/derivatives`
  );
  return res.data.derivatives;
}

export async function generateAssetDerivative(
  assetId: string,
  body: RequestDerivativeRequest
): Promise<MediaDerivative> {
  const res = await requestJson<MediaDerivative>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/derivatives/generate`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function retryAssetDerivative(
  assetId: string,
  derivativeId: string
): Promise<MediaDerivative> {
  const res = await requestJson<MediaDerivative>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/derivatives/${encodeURIComponent(derivativeId)}/retry`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.data;
}

export async function cancelAssetDerivative(
  assetId: string,
  derivativeId: string
): Promise<MediaDerivative> {
  const res = await requestJson<MediaDerivative>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/derivatives/${encodeURIComponent(derivativeId)}/cancel`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.data;
}

export async function updateAssetRetention(
  assetId: string,
  body: UpdateRetentionRequest
): Promise<MediaAsset> {
  const res = await requestJson<MediaAsset>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/retention`,
    {
      method: 'PATCH',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listAssetHolds(assetId: string): Promise<RetentionHold[]> {
  const res = await requestJson<RetentionHoldListResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/holds`
  );
  return res.data.holds;
}

export async function createAssetHold(
  assetId: string,
  body: CreateRetentionHoldRequest
): Promise<RetentionHold> {
  const res = await requestJson<RetentionHold>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/holds`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function releaseAssetHold(
  assetId: string,
  holdId: string,
  body: ReleaseRetentionHoldRequest
): Promise<RetentionHold> {
  const res = await requestJson<RetentionHold>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/holds/${encodeURIComponent(holdId)}/release`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listAssetRetentionEvents(assetId: string): Promise<RetentionEvent[]> {
  const res = await requestJson<RetentionEventListResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/retention-events`
  );
  return res.data.events;
}

export async function checkAssetDeletion(assetId: string): Promise<DeletionCheckResponse> {
  const res = await requestJson<DeletionCheckResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/deletion-check`
  );
  return res.data;
}

export async function safeDeleteAsset(
  assetId: string,
  body: SafeDeleteRequest = {}
): Promise<SafeDeleteResponse> {
  const res = await requestJson<SafeDeleteResponse & { ok: true }>(
    `/api/v1/assets/${encodeURIComponent(assetId)}`,
    {
      method: 'DELETE',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function restoreMediaAsset(assetId: string, reason?: string): Promise<MediaAsset> {
  const res = await requestJson<MediaAsset>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/restore`,
    {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {})
    }
  );
  return res.data;
}

export async function listRuntimeResourceSlots(): Promise<RuntimeResourceSlot[]> {
  const res = await requestJson<RuntimeResourceSlotListResponse>('/api/v1/runtime/resource-slots');
  return res.data.slots;
}

export async function listQualityProfiles(workspaceId?: string): Promise<QualityProfile[]> {
  const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : '';
  const res = await requestJson<QualityProfileListResponse>(`/api/v1/quality-profiles${qs}`);
  return res.data.profiles;
}

export async function publishQualityProfile(
  body: CreateQualityProfileRequest
): Promise<QualityProfile> {
  const res = await requestJson<QualityProfile>('/api/v1/quality-profiles', {
    method: 'POST',
    body: JSON.stringify(body)
  });
  return res.data;
}

export async function deprecateQualityProfile(profileId: string): Promise<QualityProfile> {
  const res = await requestJson<QualityProfile>(
    `/api/v1/quality-profiles/${encodeURIComponent(profileId)}/deprecate`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.data;
}

export async function listRestorationProfiles(workspaceId?: string): Promise<RestorationProfile[]> {
  const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : '';
  const res = await requestJson<RestorationProfileListResponse>(
    `/api/v1/restoration-profiles${qs}`
  );
  return res.data.profiles;
}

export async function publishRestorationProfile(
  body: CreateRestorationProfileRequest
): Promise<RestorationProfile> {
  const res = await requestJson<RestorationProfile>('/api/v1/restoration-profiles', {
    method: 'POST',
    body: JSON.stringify(body)
  });
  return res.data;
}

export async function deprecateRestorationProfile(profileId: string): Promise<RestorationProfile> {
  const res = await requestJson<RestorationProfile>(
    `/api/v1/restoration-profiles/${encodeURIComponent(profileId)}/deprecate`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.data;
}

export async function listAssetQualityAssessments(assetId: string): Promise<QualityAssessment[]> {
  const res = await requestJson<QualityAssessmentListResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/quality-assessments`
  );
  return res.data.assessments;
}

export async function runAssetQualityAssessment(
  assetId: string,
  body: RunQualityAssessmentRequest
): Promise<QualityAssessment> {
  const res = await requestJson<QualityAssessment>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/quality-assessments`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listAssetRestorationRuns(assetId: string): Promise<RestorationRun[]> {
  const res = await requestJson<RestorationRunListResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/restorations`
  );
  return res.data.runs;
}

export async function runAssetControlledRestoration(
  assetId: string,
  body: RunRestorationRequest
): Promise<{ run: RestorationRun; derivative: MediaDerivative }> {
  const res = await requestJson<{ run: RestorationRun; derivative: MediaDerivative }>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/restorations`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listProjectTrainingAuthorizations(
  projectId: string
): Promise<TrainingAuthorization[]> {
  const res = await requestJson<{ authorizations: TrainingAuthorization[] }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/training-authorizations`
  );
  return res.data.authorizations;
}

export async function createTrainingAuthorization(
  projectId: string,
  body: CreateTrainingAuthorizationRequest
): Promise<TrainingAuthorization> {
  const res = await requestJson<TrainingAuthorization>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/training-authorizations`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function withdrawTrainingAuthorization(
  authorizationId: string,
  body: WithdrawTrainingAuthorizationRequest
): Promise<{ authorization: TrainingAuthorization; affected_dataset_version_ids: string[] }> {
  const res = await requestJson<{
    authorization: TrainingAuthorization;
    affected_dataset_version_ids: string[];
  }>(`/api/v1/training-authorizations/${encodeURIComponent(authorizationId)}/withdraw`, {
    method: 'POST',
    body: JSON.stringify(body)
  });
  return res.data;
}

export async function getAssetTrainingStatus(assetId: string): Promise<{
  resolution: TrainingAuthorizationResolution;
  eligibility: TrainingEligibilityRecord;
  annotations: AssetAnnotation[];
  acquisition_group: MediaAcquisitionGroup;
}> {
  const res = await requestJson<{
    resolution: TrainingAuthorizationResolution;
    eligibility: TrainingEligibilityRecord;
    annotations: AssetAnnotation[];
    acquisition_group: MediaAcquisitionGroup;
  }>(`/api/v1/assets/${encodeURIComponent(assetId)}/training-status`);
  return res.data;
}

export async function createAssetAnnotation(
  assetId: string,
  body: CreateAssetAnnotationRequest
): Promise<AssetAnnotation> {
  const res = await requestJson<AssetAnnotation>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/annotations`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function verifyAssetAnnotation(
  annotationId: string,
  verificationStatus: 'verified' | 'approved' | 'rejected'
): Promise<AssetAnnotation> {
  const res = await requestJson<AssetAnnotation>(
    `/api/v1/asset-annotations/${encodeURIComponent(annotationId)}/verify`,
    {
      method: 'POST',
      body: JSON.stringify({ verification_status: verificationStatus })
    }
  );
  return res.data;
}

export async function upsertAssetAcquisitionGroup(
  assetId: string,
  body: UpsertAcquisitionGroupRequest
): Promise<MediaAcquisitionGroup> {
  const res = await requestJson<MediaAcquisitionGroup>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/acquisition-group`,
    {
      method: 'PUT',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function getAssetPilotMetadata(assetId: string): Promise<AssetPilotMetadataResponse> {
  const res = await requestJson<AssetPilotMetadataResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/pilot-metadata`
  );
  return res.data;
}

export async function updateAssetPilotMetadata(
  assetId: string,
  body: UpdateAssetPilotMetadataRequest
): Promise<AssetPilotMetadataResponse> {
  const res = await requestJson<AssetPilotMetadataResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/pilot-metadata`,
    {
      method: 'PUT',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function getProjectPilotReadiness(
  projectId: string
): Promise<PilotDatasetReadinessReport> {
  const res = await requestJson<PilotDatasetReadinessReport>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/pilot-readiness`
  );
  return res.data;
}

export async function listProjectDatasets(projectId: string): Promise<TrainingDataset[]> {
  const res = await requestJson<{ datasets: TrainingDataset[] }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/datasets`
  );
  return res.data.datasets;
}

export async function createTrainingDataset(
  projectId: string,
  body: CreateTrainingDatasetRequest
): Promise<TrainingDataset> {
  const res = await requestJson<TrainingDataset>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/datasets`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listDatasetVersions(
  datasetId: string
): Promise<{ dataset: TrainingDataset; versions: TrainingDatasetVersion[] }> {
  const res = await requestJson<{ dataset: TrainingDataset; versions: TrainingDatasetVersion[] }>(
    `/api/v1/datasets/${encodeURIComponent(datasetId)}/versions`
  );
  return res.data;
}

export async function createDatasetVersion(
  datasetId: string,
  body: CreateDatasetVersionRequest = {}
): Promise<DatasetVersionDetailResponse> {
  const res = await requestJson<DatasetVersionDetailResponse>(
    `/api/v1/datasets/${encodeURIComponent(datasetId)}/versions`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function getDatasetVersionDetail(
  versionId: string
): Promise<DatasetVersionDetailResponse> {
  const res = await requestJson<DatasetVersionDetailResponse>(
    `/api/v1/dataset-versions/${encodeURIComponent(versionId)}`
  );
  return res.data;
}

export async function resolveNearDuplicateReview(
  reviewId: string,
  body: ResolveNearDuplicateRequest
): Promise<DatasetVersionDetailResponse> {
  const res = await requestJson<DatasetVersionDetailResponse>(
    `/api/v1/near-duplicate-reviews/${encodeURIComponent(reviewId)}/resolve`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function publishDatasetVersion(
  versionId: string
): Promise<DatasetVersionDetailResponse> {
  const res = await requestJson<DatasetVersionDetailResponse>(
    `/api/v1/dataset-versions/${encodeURIComponent(versionId)}/publish`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function verifyDatasetSnapshot(
  versionId: string
): Promise<SnapshotIntegrityVerification> {
  const res = await requestJson<SnapshotIntegrityVerification>(
    `/api/v1/dataset-versions/${encodeURIComponent(versionId)}/verify-snapshot`
  );
  return res.data;
}

export async function exportDatasetVersionCoco(versionId: string): Promise<CocoDatasetBundle> {
  const res = await requestJson<CocoDatasetBundle>(
    `/api/v1/dataset-versions/${encodeURIComponent(versionId)}/export-coco`
  );
  return res.data;
}

export async function importCocoAnnotations(
  projectId: string,
  body: CocoImportRequest
): Promise<CocoImportResponse> {
  const res = await requestJson<CocoImportResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/datasets/import-coco`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function grabCutAnnotationAssist(
  assetId: string,
  body: OpenCvGrabCutAssistRequest
): Promise<OpenCvGrabCutAssistResponse> {
  const res = await requestJson<OpenCvGrabCutAssistResponse>(
    `/api/v1/assets/${encodeURIComponent(assetId)}/annotations/grabcut-assist`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function listProjectTrainingJobs(projectId: string): Promise<TrainingJob[]> {
  const res = await requestJson<{ jobs: TrainingJob[] }>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/training-jobs`
  );
  return res.data.jobs;
}

export async function submitTrainingJob(
  projectId: string,
  body: CreateTrainingJobRequest
): Promise<TrainingJob> {
  const res = await requestJson<TrainingJob>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/training-jobs`,
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
  return res.data;
}

export async function runTrainingJobLocally(jobId: string): Promise<TrainingJobDetailResponse> {
  const res = await requestJson<TrainingJobDetailResponse>(
    `/api/v1/training-jobs/${encodeURIComponent(jobId)}/run-local`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function cancelTrainingJob(jobId: string): Promise<TrainingJob> {
  const res = await requestJson<TrainingJob>(
    `/api/v1/training-jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function resumeTrainingJob(jobId: string): Promise<TrainingJob> {
  const res = await requestJson<TrainingJob>(
    `/api/v1/training-jobs/${encodeURIComponent(jobId)}/resume`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );
  return res.data;
}

export async function listTrainedModels(includeBuiltin = false): Promise<TrainedModelSummary[]> {
  const qs = includeBuiltin ? '?include_builtin=true' : '';
  const res = await requestJson<{ models: TrainedModelSummary[] }>(`/api/v1/trained-models${qs}`);
  return res.data.models;
}

export async function getTrainedModelDetail(modelId: string): Promise<TrainedModelDetailResponse> {
  const res = await requestJson<TrainedModelDetailResponse>(
    `/api/v1/trained-models/${encodeURIComponent(modelId)}`
  );
  return res.data;
}

export async function runIndependentQualification(
  modelId: string,
  payload: RunIndependentQualificationRequest
): Promise<ModelQualificationReport> {
  const res = await requestJson<ModelQualificationReport>(
    `/api/v1/trained-models/${encodeURIComponent(modelId)}/qualify`,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
  return res.data;
}

export async function createEvaluationProtocol(
  workspaceId: string,
  payload: CreateEvaluationProtocolRequest
): Promise<ModelEvaluationProtocol> {
  const res = await requestJson<ModelEvaluationProtocol>(
    `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/evaluation-protocols`,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
  return res.data;
}

export async function getModelCard(modelId: string): Promise<ModelCard> {
  const res = await requestJson<ModelCard>(
    `/api/v1/trained-models/${encodeURIComponent(modelId)}/model-card`
  );
  return res.data;
}

export async function listSigningKeys(): Promise<TrustedSigningKey[]> {
  const res = await requestJson<{ keys: TrustedSigningKey[] }>('/api/v1/signing-keys');
  return res.data.keys;
}

export async function transitionModelLifecycle(
  modelId: string,
  payload: ModelLifecycleDecisionRequest
): Promise<TrainedModelSummary> {
  const res = await requestJson<TrainedModelSummary>(
    `/api/v1/trained-models/${encodeURIComponent(modelId)}/lifecycle`,
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
  return res.data;
}

export async function listModelDeployments(): Promise<{
  deployments: ModelDeployment[];
  events: ModelDeploymentEvent[];
}> {
  const res = await requestJson<{
    deployments: ModelDeployment[];
    events: ModelDeploymentEvent[];
  }>('/api/v1/model-deployments');
  return res.data;
}

export async function deployModelToTaskPack(
  payload: CreateModelDeploymentRequest
): Promise<{ deployment: ModelDeployment; model: TrainedModelSummary }> {
  const res = await requestJson<{ deployment: ModelDeployment; model: TrainedModelSummary }>(
    '/api/v1/model-deployments',
    {
      method: 'POST',
      body: JSON.stringify(payload)
    }
  );
  return res.data;
}

export async function rollbackModelDeployment(
  deploymentId: string,
  payload: RollbackDeploymentRequest
): Promise<{ deployment: ModelDeployment; rolled_back_deployment: ModelDeployment }> {
  const res = await requestJson<{
    deployment: ModelDeployment;
    rolled_back_deployment: ModelDeployment;
  }>(`/api/v1/model-deployments/${encodeURIComponent(deploymentId)}/rollback`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });
  return res.data;
}

export async function runDeployedInferenceForJob(
  jobId: string
): Promise<{ job: AnalysisJob; result: AnalysisResult; deployment: ModelDeployment }> {
  const res = await requestJson<{
    job: AnalysisJob;
    result: AnalysisResult;
    deployment: ModelDeployment;
  }>(`/api/v1/analysis-jobs/${encodeURIComponent(jobId)}/run-deployed`, {
    method: 'POST',
    body: JSON.stringify({})
  });
  return res.data;
}

export async function getResultLineage(resultId: string): Promise<EndToEndLineageResponse> {
  const res = await requestJson<EndToEndLineageResponse>(
    `/api/v1/results/${encodeURIComponent(resultId)}/lineage`
  );
  return res.data;
}

export async function getNodeDiagnostics(): Promise<NodeDiagnosticsResponse> {
  const res = await requestJson<NodeDiagnosticsResponse>('/api/v1/node/diagnostics');
  return res.data;
}

export async function getAdminDiagnosticsTraces(opts?: {
  correlationId?: string;
  jobId?: string;
  limit?: number;
}): Promise<AdminDiagnosticsTracesResponse> {
  const params = new URLSearchParams();
  if (opts?.correlationId?.trim()) params.set('correlation_id', opts.correlationId.trim());
  if (opts?.jobId?.trim()) params.set('job_id', opts.jobId.trim());
  if (opts?.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  const res = await requestJson<AdminDiagnosticsTracesResponse>(
    `/api/v1/admin/diagnostics/traces${qs ? `?${qs}` : ''}`
  );
  return res.data;
}

export async function createLiveSession(
  projectId: string,
  payload: CreateLiveSessionRequest,
  idempotencyKey?: string,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/live-sessions`,
    {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      body: JSON.stringify(payload),
      deviceToken
    }
  );
  return res.data;
}

export async function listProjectLiveSessions(
  projectId: string,
  deviceToken?: string
): Promise<LiveSession[]> {
  const res = await requestJson<LiveSessionListResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/live-sessions`,
    { deviceToken }
  );
  return res.data.sessions;
}

export async function getLiveSession(
  sessionId: string,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}`,
    { deviceToken }
  );
  return res.data;
}

export async function startLiveSession(
  sessionId: string,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/start`,
    { method: 'POST', body: JSON.stringify({}), deviceToken }
  );
  return res.data;
}

export async function pauseLiveSession(
  sessionId: string,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/pause`,
    { method: 'POST', body: JSON.stringify({}), deviceToken }
  );
  return res.data;
}

export async function resumeLiveSession(
  sessionId: string,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/resume`,
    { method: 'POST', body: JSON.stringify({}), deviceToken }
  );
  return res.data;
}

export async function stopLiveSession(
  sessionId: string,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/stop`,
    { method: 'POST', body: JSON.stringify({}), deviceToken }
  );
  return res.data;
}

export async function sendLiveHeartbeat(
  sessionId: string,
  deviceToken?: string
): Promise<LiveHeartbeatResponse> {
  const res = await requestJson<LiveHeartbeatResponse>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/heartbeat`,
    { method: 'POST', body: JSON.stringify({}), deviceToken }
  );
  return res.data;
}

export async function updateLiveSessionConfig(
  sessionId: string,
  payload: UpdateLiveSessionConfigRequest,
  deviceToken?: string
): Promise<LiveSession> {
  const res = await requestJson<LiveSession>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/config`,
    { method: 'PATCH', body: JSON.stringify(payload), deviceToken }
  );
  return res.data;
}

export async function getLiveSessionSummary(
  sessionId: string,
  deviceToken?: string
): Promise<Record<string, unknown>> {
  const res = await requestJson<Record<string, unknown>>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/summary`,
    { deviceToken }
  );
  return res.data;
}

export async function listLiveSessionEvents(
  sessionId: string,
  afterSeq = 0,
  limit = 100,
  deviceToken?: string
): Promise<LiveSessionEventListResponse> {
  const res = await requestJson<LiveSessionEventListResponse>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/events?after_seq=${afterSeq}&limit=${limit}`,
    { deviceToken }
  );
  return res.data;
}

export async function issueLiveStreamTicket(
  sessionId: string,
  deviceToken?: string
): Promise<LiveStreamTicketResponse> {
  const res = await requestJson<LiveStreamTicketResponse>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/stream-token`,
    { method: 'POST', body: JSON.stringify({}), deviceToken }
  );
  return res.data;
}

export async function promoteLiveSnapshot(
  sessionId: string,
  payload: CreateLiveSnapshotRequest,
  deviceToken?: string
): Promise<LiveSessionSnapshotResponse> {
  const res = await requestJson<LiveSessionSnapshotResponse>(
    `/api/v1/live-sessions/${encodeURIComponent(sessionId)}/snapshots`,
    { method: 'POST', body: JSON.stringify(payload), deviceToken }
  );
  return res.data;
}

export async function getAdminOverview(): Promise<AdminOverviewResponse> {
  const res = await requestJson<AdminOverviewResponse>('/api/v1/admin/overview');
  return res.data;
}

export async function getAdminGovernanceStatus(): Promise<AdminGovernanceStatusResponse> {
  const res = await requestJson<AdminGovernanceStatusResponse>('/api/v1/admin/governance-status');
  return res.data;
}

export async function listAdminWorkspaces(): Promise<AdminWorkspaceRow[]> {
  const res = await requestJson<AdminWorkspaceListResponse>('/api/v1/admin/workspaces');
  return res.data.workspaces;
}

export async function listAdminUsers(): Promise<AdminUserRow[]> {
  const res = await requestJson<AdminUserListResponse>('/api/v1/admin/users');
  return res.data.users;
}

export async function listAdminLiveSessions(status?: string): Promise<LiveSession[]> {
  const qs = status?.trim() ? `?status=${encodeURIComponent(status.trim())}` : '';
  const res = await requestJson<AdminLiveSessionListResponse>(`/api/v1/admin/live-sessions${qs}`);
  return res.data.sessions;
}

export async function terminateAdminLiveSession(
  sessionId: string
): Promise<AdminTerminateLiveSessionResponse> {
  const res = await requestJson<AdminTerminateLiveSessionResponse>(
    `/api/v1/admin/live-sessions/${encodeURIComponent(sessionId)}/terminate`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.data;
}

export async function listAdminJobs(opts?: {
  state?: string;
  limit?: number;
}): Promise<AdminJobRow[]> {
  const params = new URLSearchParams();
  if (opts?.state?.trim()) params.set('state', opts.state.trim());
  if (opts?.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  const res = await requestJson<AdminJobListResponse>(`/api/v1/admin/jobs${qs ? `?${qs}` : ''}`);
  return res.data.jobs;
}

export async function listAdminDevices(): Promise<AdminDeviceRow[]> {
  const res = await requestJson<AdminDeviceListResponse>('/api/v1/admin/devices');
  return res.data.devices;
}

export async function listAdminAuditEvents(opts?: {
  workspaceId?: string;
  action?: string;
  limit?: number;
}): Promise<AuditEvent[]> {
  const params = new URLSearchParams();
  if (opts?.workspaceId?.trim()) params.set('workspace_id', opts.workspaceId.trim());
  if (opts?.action?.trim()) params.set('action', opts.action.trim());
  if (opts?.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  const res = await requestJson<AdminAuditListResponse>(`/api/v1/admin/audit${qs ? `?${qs}` : ''}`);
  return res.data.events;
}
