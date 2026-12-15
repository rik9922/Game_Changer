import { FormatRegistry } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';

if (!FormatRegistry.Has('date-time')) {
  FormatRegistry.Set('date-time', (val) => !Number.isNaN(Date.parse(val)));
}
import {
  AddWorkspaceMemberRequestSchema,
  AdminDiagnosticsTracesResponseSchema,
  AnalysisJobListResponseSchema,
  AnalysisJobSchema,
  AnalysisResultSchema,
  AnnotationDraftSchema,
  AnnotationListResponseSchema,
  AnnotationRecordSchema,
  AttachModelSignatureRequestSchema,
  AuditEventListResponseSchema,
  AuthStatusResponseSchema,
  BootstrapFirstOwnerRequestSchema,
  CalibrationProfileListResponseSchema,
  CalibrationProfileSchema,
  CaptureSessionListResponseSchema,
  CaptureSessionSchema,
  CocoDatasetBundleSchema,
  CocoImportRequestSchema,
  CocoImportResponseSchema,
  CollabEventSchema,
  CreateAnalysisJobRequestSchema,
  CreateAnnotationRequestSchema,
  CreateCalibrationProfileRequestSchema,
  CreateCaptureSessionRequestSchema,
  CreateExportRequestSchema,
  CreateLiveSessionRequestSchema,
  CreateLiveSnapshotRequestSchema,
  CreateMeasurementRequestSchema,
  CreateModelDeploymentRequestSchema,
  CreatePairingSessionRequestSchema,
  CreateQualityProfileRequestSchema,
  CreateRestorationProfileRequestSchema,
  CreateResultCorrectionRequestSchema,
  CreateRetentionHoldRequestSchema,
  CreateReviewRequestSchema,
  CreateTrainingAuthorizationRequestSchema,
  CreateTrainingJobRequestSchema,
  CreateUploadRequestSchema,
  CreateWorkspaceRequestSchema,
  DatasetComplianceEventSchema,
  DatasetComplianceStatusSchema,
  DeletionCheckResponseSchema,
  DeviceListResponseSchema,
  DeviceMeResponseSchema,
  ErrorEnvelopeSchema,
  ExchangePairingTokenRequestSchema,
  ExchangePairingTokenResponseSchema,
  ExportArtifactListResponseSchema,
  ExportArtifactSchema,
  FinalizeUploadRequestSchema,
  FinalizeUploadResponseSchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  JobEventListResponseSchema,
  LiveFrameAckSchema,
  LiveFrameHeaderV1Schema,
  LiveHeartbeatResponseSchema,
  LiveResultEnvelopeV1Schema,
  LiveSessionEventListResponseSchema,
  LiveSessionListResponseSchema,
  LiveSessionSchema,
  LiveSessionSnapshotResponseSchema,
  LiveSessionStateSchema,
  LiveSessionSummaryV1Schema,
  LiveStreamTicketResponseSchema,
  LoginRequestSchema,
  MeasurementCoordinateSystemSchema,
  MeasurementListResponseSchema,
  MeasurementSchema,
  MediaAssetListResponseSchema,
  MediaAssetSchema,
  MediaDerivativeSchema,
  MediaVerificationJobSchema,
  MediaVerifyResponseSchema,
  ModelArtifactListResponseSchema,
  ModelArtifactSchema,
  ModelDeploymentEventSchema,
  ModelDeploymentSchema,
  ModelLifecycleDecisionRequestSchema,
  NodeDiagnosticsResponseSchema,
  OfflineSyncBatchRequestSchema,
  OfflineSyncBatchResponseSchema,
  OpenCvGrabCutAssistResponseSchema,
  PairingSessionResponseSchema,
  PatchAnnotationRequestSchema,
  PhysicalCalibrationBenchmarkReportSchema,
  PhysicalCalibrationBenchmarkRequestSchema,
  PilotDatasetReadinessReportSchema,
  QualityAssessmentSchema,
  QualityProfileSchema,
  RegisterModelArtifactRequestSchema,
  RegisterSigningKeyRequestSchema,
  RegisterTaskPackRequestSchema,
  ReleaseRetentionHoldRequestSchema,
  RequestDerivativeRequestSchema,
  RestorationProfileSchema,
  RestorationRunSchema,
  RestoreAssetRequestSchema,
  ResultComparisonResponseSchema,
  ResultCorrectionListResponseSchema,
  ResultCorrectionSchema,
  ResultProvenanceManifestSchema,
  RetentionEventSchema,
  RetentionHoldSchema,
  ReviewListResponseSchema,
  ReviewRecordSchema,
  RollbackDeploymentRequestSchema,
  RunQualityAssessmentRequestSchema,
  RunRestorationRequestSchema,
  RuntimeResourceSlotListResponseSchema,
  SafeDeleteRequestSchema,
  SafeDeleteResponseSchema,
  SetupStatusResponseSchema,
  TaskPackListResponseSchema,
  TaskPackManifestSchema,
  TaskPackSummarySchema,
  TrainedModelSummarySchema,
  TrainingAuthorizationSchema,
  TrainingDatasetVersionSchema,
  TrainingJobSchema,
  TrainingRunSchema,
  TransferProgressEventSchema,
  UpdateAssetPilotMetadataRequestSchema,
  UpdateLiveSessionConfigRequestSchema,
  UpdateRetentionRequestSchema,
  UpdateTaskPackStatusRequestSchema,
  UpdateWorkspaceMemberRoleRequestSchema,
  UpsertAnnotationDraftRequestSchema,
  WorkerClaimJobRequestSchema,
  WorkerClaimJobResponseSchema,
  WorkerClaimedJobSchema,
  WorkerCompleteJobRequestSchema,
  WorkerDeployedModelSpecSchema,
  WorkerFailJobRequestSchema,
  WorkerHeartbeatRequestSchema,
  WorkspaceMemberListResponseSchema,
  WorkspacePresenceResponseSchema
} from '../src/index.js';

describe('api-contracts TypeBox schemas', () => {
  it('validates ErrorEnvelopeSchema', () => {
    expect(
      Value.Check(ErrorEnvelopeSchema, {
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication is required',
          request_id: 'req_123'
        }
      })
    ).toBe(true);

    expect(
      Value.Check(ErrorEnvelopeSchema, {
        error: { code: 'UNAUTHORIZED' }
      })
    ).toBe(false);
  });

  it('validates HealthLiveResponseSchema and HealthReadyResponseSchema', () => {
    expect(
      Value.Check(HealthLiveResponseSchema, {
        status: 'ok',
        timestamp: '2026-12-07T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(HealthReadyResponseSchema, {
        status: 'ready',
        checks: {
          database: { status: 'ok' },
          migrations: { status: 'ok' },
          media_storage: { status: 'ok' },
          disk_space: { status: 'ok' }
        },
        timestamp: '2026-12-07T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(HealthReadyResponseSchema, {
        status: 'unknown',
        checks: {}
      })
    ).toBe(false);
  });

  it('validates LoginRequestSchema and CreateWorkspaceRequestSchema', () => {
    expect(
      Value.Check(LoginRequestSchema, {
        email: 'operator@local.dev',
        password: 'strong-password-123'
      })
    ).toBe(true);

    expect(
      Value.Check(LoginRequestSchema, {
        email: 'a',
        password: 'short'
      })
    ).toBe(false);

    expect(Value.Check(CreateWorkspaceRequestSchema, { name: 'Lab A' })).toBe(true);
    expect(Value.Check(CreateWorkspaceRequestSchema, { name: '' })).toBe(false);
  });

  it('validates NodeDiagnosticsResponseSchema', () => {
    expect(
      Value.Check(NodeDiagnosticsResponseSchema, {
        node_name: 'local-node',
        version: '0.1.0',
        environment: 'development',
        uptime_seconds: 12.5,
        node_version: 'v26.7.0',
        memory: { rss_bytes: 50000000, heap_used_bytes: 20000000 },
        database: { status: 'ok', latency_ms: 2.1 },
        migrations: { applied_count: 1, pending_count: 0 },
        storage: { writable: true, free_bytes: 100000000, threshold_bytes: 1024 },
        worker: { status: 'not_configured' },
        timestamp: '2026-12-07T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(NodeDiagnosticsResponseSchema, {
        node_name: 'local-node',
        worker: { status: 'bogus' }
      })
    ).toBe(false);

    expect(
      Value.Check(AdminDiagnosticsTracesResponseSchema, {
        retention_policy: {
          max_days: 7,
          max_bytes: 104857600,
          current_bytes: 512,
          span_count: 1
        },
        spans: [
          {
            trace_id: 'trc_1',
            span_id: 'spn_1',
            parent_span_id: null,
            service: 'api',
            span_name: 'POST /api/v1/worker/jobs/complete',
            correlation_id: 'req_1',
            job_id: 'job_1',
            status: 'ok',
            duration_ms: 12.4,
            attributes: { status_code: 200 },
            timestamp: '2026-12-12T00:00:00.000Z'
          }
        ]
      })
    ).toBe(true);
  });

  it('validates workspace member and audit event contracts', () => {
    expect(
      Value.Check(AddWorkspaceMemberRequestSchema, {
        email: 'member@local.dev',
        role: 'member'
      })
    ).toBe(true);
    expect(
      Value.Check(AddWorkspaceMemberRequestSchema, {
        email: 'member@local.dev',
        role: 'owner'
      })
    ).toBe(false);

    expect(Value.Check(UpdateWorkspaceMemberRoleRequestSchema, { role: 'viewer' })).toBe(true);
    expect(Value.Check(UpdateWorkspaceMemberRoleRequestSchema, { role: 'superuser' })).toBe(false);

    expect(
      Value.Check(WorkspaceMemberListResponseSchema, {
        members: [
          {
            user_id: 'usr_1',
            email: 'owner@local.dev',
            display_name: 'Owner',
            role: 'owner',
            status: 'active',
            joined_at: '2026-12-07T00:00:00.000Z'
          }
        ]
      })
    ).toBe(true);

    expect(
      Value.Check(AuditEventListResponseSchema, {
        events: [
          {
            id: 'aud_1',
            workspace_id: 'ws_1',
            actor_user_id: 'usr_1',
            action: 'workspace.created',
            resource_type: 'workspace',
            resource_id: 'ws_1',
            details: { name: 'Lab' },
            created_at: '2026-12-07T00:00:00.000Z'
          }
        ]
      })
    ).toBe(true);
  });

  it('validates media upload and verification contracts', () => {
    expect(
      Value.Check(CreateUploadRequestSchema, {
        original_filename: 'sample.png',
        mime_type: 'image/png',
        expected_size: 1024,
        chunk_size: 512
      })
    ).toBe(true);
    expect(
      Value.Check(CreateUploadRequestSchema, {
        original_filename: 'sample.png',
        mime_type: 'image/png',
        expected_size: 0,
        chunk_size: 512
      })
    ).toBe(false);

    expect(
      Value.Check(MediaVerifyResponseSchema, {
        asset_id: 'ast_1',
        stored_sha256: 'a'.repeat(64),
        computed_sha256: 'a'.repeat(64),
        valid: true,
        byte_size: 1024
      })
    ).toBe(true);

    expect(
      Value.Check(FinalizeUploadResponseSchema, {
        duplicate: false,
        asset: {
          id: 'ast_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          capture_session_id: 'cap_1',
          asset_kind: 'image',
          original_filename: 'sample.png',
          mime_type: 'image/png',
          byte_size: 1024,
          sha256: 'a'.repeat(64),
          width: 640,
          height: 480,
          duration_ms: null,
          captured_at: null,
          ingested_at: '2026-12-07T00:00:00.000Z',
          state: 'ready',
          metadata: {}
        }
      })
    ).toBe(true);
  });

  it('validates capture session and finalize upload contracts', () => {
    expect(
      Value.Check(CreateCaptureSessionRequestSchema, {
        device_id: 'cam-front',
        capture_context: { facing_mode: 'user' }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateCaptureSessionRequestSchema, {
        device_id: ''
      })
    ).toBe(false);

    const validSession = {
      id: 'cap_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      device_id: 'cam-rear',
      operator_user_id: 'usr_1',
      started_at: '2026-12-07T00:00:00.000Z',
      ended_at: null,
      capture_context: { source: 'web_camera' }
    };
    expect(Value.Check(CaptureSessionSchema, validSession)).toBe(true);
    expect(
      Value.Check(CaptureSessionSchema, {
        ...validSession,
        operator_user_id: undefined
      })
    ).toBe(false);

    expect(
      Value.Check(CaptureSessionListResponseSchema, {
        sessions: [validSession]
      })
    ).toBe(true);

    expect(
      Value.Check(FinalizeUploadRequestSchema, {
        capture_session_id: 'cap_1',
        width: 1280,
        height: 720,
        duration_ms: 0,
        captured_at: '2026-12-07T00:00:00.000Z',
        metadata: { source: 'web_camera' }
      })
    ).toBe(true);
    expect(
      Value.Check(FinalizeUploadRequestSchema, {
        width: 0
      })
    ).toBe(false);
    expect(
      Value.Check(FinalizeUploadRequestSchema, {
        expected_sha256: 'too-short'
      })
    ).toBe(false);
  });

  it('validates P06 device pairing and transfer progress event contracts', () => {
    expect(
      Value.Check(CreatePairingSessionRequestSchema, {
        project_id: 'prj_1',
        ttl_seconds: 180
      })
    ).toBe(true);
    expect(
      Value.Check(CreatePairingSessionRequestSchema, {
        ttl_seconds: 10
      })
    ).toBe(false);

    expect(
      Value.Check(PairingSessionResponseSchema, {
        id: 'pair_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        pairing_token: 'tok_sample_1234567890abcdef',
        pairing_url: 'http://localhost:5173/?pair=tok_sample_1234567890abcdef',
        state: 'pending',
        expires_at: '2026-12-07T18:15:00.000Z',
        created_at: '2026-12-07T18:10:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(ExchangePairingTokenRequestSchema, {
        pairing_token: 'tok_sample_1234567890abcdef',
        device_label: 'Field Phone',
        platform: 'iOS',
        browser: 'Mobile Safari'
      })
    ).toBe(true);
    expect(
      Value.Check(ExchangePairingTokenRequestSchema, {
        pairing_token: 'short',
        device_label: ''
      })
    ).toBe(false);

    const validDevice = {
      id: 'dev_1',
      workspace_id: 'ws_1',
      label: 'Field Phone',
      platform: 'iOS',
      browser: 'Mobile Safari',
      capabilities: { camera: true },
      status: 'active',
      created_at: '2026-12-07T18:10:00.000Z',
      last_seen_at: '2026-12-07T18:10:00.000Z',
      revoked_at: null
    };

    expect(
      Value.Check(ExchangePairingTokenResponseSchema, {
        device: validDevice,
        device_token: 'devtok_sample_value_only',
        expires_at: '2026-12-08T18:10:00.000Z',
        workspace_id: 'ws_1',
        project_id: null
      })
    ).toBe(true);

    expect(Value.Check(DeviceListResponseSchema, { devices: [validDevice] })).toBe(true);
    expect(
      Value.Check(DeviceMeResponseSchema, {
        device: validDevice,
        workspace_id: 'ws_1',
        projects: [{ id: 'prj_1', name: 'Batch A', description: null, status: 'active' }]
      })
    ).toBe(true);

    expect(
      Value.Check(TransferProgressEventSchema, {
        event_id: 'evt_1',
        sequence: 1,
        type: 'upload.chunk_received',
        occurred_at: '2026-12-07T18:10:05.000Z',
        workspace_id: 'ws_1',
        resource_id: 'upl_1',
        payload: { chunk_index: 0, received_bytes: 512 }
      })
    ).toBe(true);
    expect(
      Value.Check(TransferProgressEventSchema, {
        event_id: 'evt_1',
        sequence: 0,
        type: 'unknown.event',
        occurred_at: '2026-12-07T18:10:05.000Z',
        workspace_id: 'ws_1',
        resource_id: 'upl_1',
        payload: {}
      })
    ).toBe(false);
  });

  it('validates P07 durable job orchestration and worker protocol contracts', () => {
    expect(
      Value.Check(CreateAnalysisJobRequestSchema, {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: ['ast_1'],
        calibration_profile_id: 'cal_1',
        parameters: { minimum_area_px: 12 },
        priority: 2,
        max_attempts: 3,
        timeout_seconds: 120,
        client_request_id: 'req-abc-123'
      })
    ).toBe(true);
    expect(
      Value.Check(CreateAnalysisJobRequestSchema, {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: []
      })
    ).toBe(false);

    const jobSample = {
      id: 'job_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      task_pack_id: 'baseline-inspection',
      task_pack_version: '0.1.0',
      requested_by: 'usr_1',
      idempotency_key: 'req-abc-123',
      state: 'queued',
      priority: 0,
      parameters: {},
      input_manifest: [
        {
          asset_id: 'ast_1',
          sha256: 'a'.repeat(64),
          mime_type: 'image/png',
          byte_size: 1024
        }
      ],
      progress: { stage: 'queued', percent: 0 },
      worker_id: null,
      attempt: 0,
      max_attempts: 3,
      timeout_seconds: 300,
      error_code: null,
      error_message: null,
      result_id: null,
      cancel_requested_at: null,
      next_run_at: '2026-12-07T18:20:00.000Z',
      created_at: '2026-12-07T18:20:00.000Z',
      started_at: null,
      finished_at: null
    };
    expect(Value.Check(AnalysisJobSchema, jobSample)).toBe(true);
    expect(Value.Check(AnalysisJobListResponseSchema, { jobs: [jobSample] })).toBe(true);

    expect(
      Value.Check(JobEventListResponseSchema, {
        events: [
          {
            id: 'jevt_1',
            job_id: 'job_1',
            sequence: 1,
            event_type: 'job.queued',
            progress_stage: 'queued',
            progress_percent: 0,
            message_code: 'JOB_QUEUED',
            details: {},
            created_at: '2026-12-07T18:20:00.000Z'
          }
        ]
      })
    ).toBe(true);

    expect(
      Value.Check(AnalysisResultSchema, {
        id: 'res_1',
        job_id: 'job_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        schema_version: '1.0',
        status: 'complete',
        payload: { count: 4 },
        quality: { flags: [] },
        limitations: ['2D planar view only'],
        execution: { worker_id: 'w1', runtime: 'python' },
        created_at: '2026-12-07T18:21:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(WorkerClaimJobRequestSchema, { worker_id: 'worker-1', lease_seconds: 30 })
    ).toBe(true);
    expect(Value.Check(WorkerClaimJobResponseSchema, { claim: null })).toBe(true);
    expect(
      Value.Check(WorkerHeartbeatRequestSchema, {
        worker_id: 'worker-1',
        lease_token: 'lease_abc',
        progress_stage: 'processing',
        progress_percent: 50
      })
    ).toBe(true);
    expect(
      Value.Check(WorkerCompleteJobRequestSchema, {
        worker_id: 'worker-1',
        lease_token: 'lease_abc',
        result: {
          status: 'complete',
          payload: { ok: true },
          execution: { runtime: 'test' }
        }
      })
    ).toBe(true);
    expect(
      Value.Check(WorkerFailJobRequestSchema, {
        worker_id: 'worker-1',
        lease_token: 'lease_abc',
        error_code: 'TRANSIENT_IO',
        error_message: 'Temporary read error',
        retryable: true
      })
    ).toBe(true);
  });

  it('validates P09 calibration profile and measurement contracts', () => {
    expect(
      Value.Check(CreateCalibrationProfileRequestSchema, {
        name: 'Bench Scale 100mm',
        method: 'reference_scale',
        camera_mode: 'mac-webcam-1080p',
        parameters: { reference_px: 500, reference_mm: 50 },
        reference_target: { description: '50mm steel gauge block' }
      })
    ).toBe(true);

    expect(
      Value.Check(CreateCalibrationProfileRequestSchema, {
        name: 'Bad method',
        method: 'uncalibrated_guess',
        parameters: {},
        reference_target: {}
      })
    ).toBe(false);

    const profileSample = {
      id: 'cal_1',
      workspace_id: 'ws_1',
      device_id: null,
      name: 'Bench Scale 100mm',
      version: 1,
      supersedes_profile_id: null,
      method: 'reference_scale',
      camera_model: 'pinhole_brown_conrady',
      camera_mode: 'mac-webcam-1080p',
      parameters: { pixels_per_mm: 10 },
      reference_target: { description: '50mm gauge block' },
      uncertainty: { scale_relative_uncertainty: 0.005 },
      valid_from: '2026-12-08T00:00:00.000Z',
      valid_until: null,
      status: 'active',
      created_by: 'usr_1',
      created_at: '2026-12-08T00:00:00.000Z',
      revoked_at: null
    };
    expect(Value.Check(CalibrationProfileSchema, profileSample)).toBe(true);
    expect(Value.Check(CalibrationProfileListResponseSchema, { profiles: [profileSample] })).toBe(
      true
    );

    expect(
      Value.Check(CreateMeasurementRequestSchema, {
        measurement_kind: 'distance',
        points_px: [
          { x: 100, y: 200 },
          { x: 350, y: 200 }
        ],
        calibration_profile_id: 'cal_1',
        coplanar_verified: true
      })
    ).toBe(true);

    expect(
      Value.Check(CreateMeasurementRequestSchema, {
        measurement_kind: 'distance',
        points_px: [{ x: 100, y: 200 }]
      })
    ).toBe(false);

    const measurementSample = {
      id: 'meas_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      media_asset_id: null,
      result_id: null,
      calibration_profile_id: 'cal_1',
      measurement_kind: 'distance',
      label: 'Width',
      value: 25,
      unit: 'mm',
      coordinate_space: 'planar_mm',
      geometry: {
        points_px: [
          { x: 100, y: 200 },
          { x: 350, y: 200 }
        ]
      },
      uncertainty: { abs_uncertainty: 0.14, relative_uncertainty_pct: 0.56, unit: 'mm' },
      provenance: { calibration_profile_id: 'cal_1', coordinate_space: 'planar_mm' },
      method: 'reference_scale',
      validity_status: 'valid',
      warnings: [],
      created_by: 'usr_1',
      created_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(MeasurementSchema, measurementSample)).toBe(true);
    expect(Value.Check(MeasurementListResponseSchema, { measurements: [measurementSample] })).toBe(
      true
    );
  });

  it('validates P10 task pack manifest, version, and model artifact contracts', () => {
    const manifest = {
      manifest_version: '1',
      id: 'sample-color-stats',
      version: '0.1.0',
      display_name: 'Sample Color Stats',
      domain: 'diagnostics',
      intended_use: ['Pixel histogram diagnostics'],
      non_goals: ['Colorimetry'],
      inputs: { media: ['image/png'], min_images: 1, max_images: 5 },
      parameters_schema: { type: 'object' },
      result_schema: { type: 'object' },
      execution: {
        adapter: 'sample_color_histogram',
        max_runtime_seconds: 60,
        max_memory_mb: 1024,
        cancellation_supported: true
      },
      requirements: {
        calibration: 'none',
        network: false,
        min_platform_version: '0.1.0'
      },
      licence: { pack: 'MIT' },
      limitations: ['Relative pixel stats only']
    };
    expect(Value.Check(TaskPackManifestSchema, manifest)).toBe(true);
    expect(Value.Check(RegisterTaskPackRequestSchema, { manifest })).toBe(true);
    expect(Value.Check(UpdateTaskPackStatusRequestSchema, { status: 'disabled' })).toBe(true);
    expect(Value.Check(UpdateTaskPackStatusRequestSchema, { status: 'deleted' })).toBe(false);

    const versionSample = {
      id: 'tpv_1',
      task_pack_id: 'sample-color-stats',
      version: '0.1.0',
      manifest_version: '1',
      manifest_sha256: 'a'.repeat(64),
      manifest,
      parameters_schema: manifest.parameters_schema,
      result_schema: manifest.result_schema,
      compatibility: { network: false },
      licence: manifest.licence,
      status: 'enabled',
      published_by: null,
      published_at: '2026-12-08T00:00:00.000Z'
    };
    const packSample = {
      id: 'sample-color-stats',
      display_name: 'Sample Color Stats',
      description: 'Diagnostics',
      domain: 'diagnostics',
      publisher: 'camera-intel-platform',
      current_status: 'enabled',
      latest_version: versionSample,
      created_at: '2026-12-08T00:00:00.000Z',
      updated_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(TaskPackSummarySchema, packSample)).toBe(true);
    expect(Value.Check(TaskPackListResponseSchema, { task_packs: [packSample] })).toBe(true);

    const modelReq = {
      name: 'sample-color-histogram-adapter',
      version: '0.1.0',
      framework: 'opencv-cpu',
      sha256: 'b'.repeat(64),
      licence: { spdx: 'MIT' },
      provenance: { source: 'built-in' }
    };
    expect(Value.Check(RegisterModelArtifactRequestSchema, modelReq)).toBe(true);
    const modelSample = {
      id: 'mdl_1',
      ...modelReq,
      storage_key: null,
      runtime_requirements: {},
      status: 'active',
      created_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(ModelArtifactSchema, modelSample)).toBe(true);
    expect(Value.Check(ModelArtifactListResponseSchema, { models: [modelSample] })).toBe(true);
  });

  it('validates P11 result correction contracts', () => {
    expect(
      Value.Check(CreateResultCorrectionRequestSchema, {
        correction_type: 'adjust_count_note',
        count_delta: 1,
        foreign_count_delta: 0,
        rationale: 'Missed one touching grain on the left border'
      })
    ).toBe(true);
    expect(
      Value.Check(CreateResultCorrectionRequestSchema, {
        correction_type: 'adjust_count_note',
        rationale: 'ok'
      })
    ).toBe(false);

    const corrSample = {
      id: 'corr_1',
      result_id: 'res_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      author_user_id: 'usr_1',
      correction_type: 'adjust_count_note',
      target_instance_id: null,
      original_label: null,
      corrected_label: null,
      count_delta: 1,
      foreign_count_delta: 0,
      geometry: {},
      rationale: 'Verified manual count adjustment',
      created_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(ResultCorrectionSchema, corrSample)).toBe(true);
    expect(
      Value.Check(ResultCorrectionListResponseSchema, {
        corrections: [corrSample],
        net_count_delta: 1,
        net_foreign_count_delta: 0,
        original_result_immutable: true
      })
    ).toBe(true);
  });

  it('validates P12 annotation, review, provenance, export, and comparison contracts', () => {
    expect(
      Value.Check(CreateAnnotationRequestSchema, {
        kind: 'region',
        body: 'Inspect dark speck in top-left quadrant',
        geometry: { x: 10, y: 12, width: 40, height: 40 }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateAnnotationRequestSchema, {
        kind: 'region',
        body: ''
      })
    ).toBe(false);

    expect(
      Value.Check(PatchAnnotationRequestSchema, {
        expected_revision: 1,
        status: 'resolved'
      })
    ).toBe(true);
    expect(
      Value.Check(PatchAnnotationRequestSchema, {
        expected_revision: 0,
        status: 'resolved'
      })
    ).toBe(false);

    const annSample = {
      id: 'ann_1',
      result_id: 'res_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      media_asset_id: 'ast_1',
      author_user_id: 'usr_1',
      kind: 'comment',
      body: 'Verified ROI spacing',
      geometry: {},
      status: 'open',
      resolved_by_user_id: null,
      resolved_at: null,
      revision: 1,
      created_at: '2026-12-08T00:00:00.000Z',
      updated_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(AnnotationRecordSchema, annSample)).toBe(true);
    expect(Value.Check(AnnotationListResponseSchema, { annotations: [annSample] })).toBe(true);

    expect(
      Value.Check(CreateReviewRequestSchema, {
        decision: 'approved',
        rationale: 'Calibrated particle counts and provenance verified',
        evidence_refs: [{ result_id: 'res_1' }]
      })
    ).toBe(true);

    const revSample = {
      id: 'rev_1',
      result_id: 'res_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      reviewer_user_id: 'usr_owner',
      decision: 'approved',
      rationale: 'Calibrated particle counts and provenance verified',
      evidence_refs: [],
      provenance_snapshot_sha256: 'a'.repeat(64),
      revision: 1,
      created_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(ReviewRecordSchema, revSample)).toBe(true);
    expect(
      Value.Check(ReviewListResponseSchema, {
        reviews: [revSample],
        latest_decision: 'approved',
        official_status: 'approved'
      })
    ).toBe(true);

    expect(
      Value.Check(ResultProvenanceManifestSchema, {
        provenance_version: 'p12.provenance.v1',
        provenance_sha256: 'a'.repeat(64),
        generated_at: '2026-12-08T00:00:00.000Z',
        redacted: true,
        result: {
          id: 'res_1',
          job_id: 'job_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          schema_version: '1.0',
          status: 'succeeded',
          created_at: '2026-12-08T00:00:00.000Z'
        },
        job: {
          id: 'job_1',
          task_pack_id: 'particle-inspection',
          task_pack_version: '0.1.0',
          task_pack_version_id: 'tpv_1',
          manifest_sha256: 'b'.repeat(64),
          worker_id: 'worker-1',
          parameters: {},
          execution: {},
          created_at: '2026-12-08T00:00:00.000Z',
          started_at: '2026-12-08T00:00:01.000Z',
          finished_at: '2026-12-08T00:00:02.000Z'
        },
        task_pack: {
          task_pack_id: 'particle-inspection',
          version: '0.1.0',
          manifest_sha256: 'b'.repeat(64),
          licence: { license_id: 'BSD-3-Clause' }
        },
        source_media: [
          {
            media_asset_id: 'ast_1',
            role: 'primary',
            original_filename: 'sample.png',
            mime_type: 'image/png',
            byte_size: 2048,
            recorded_sha256: 'c'.repeat(64),
            live_sha256: 'c'.repeat(64),
            integrity_status: 'verified',
            captured_at: '2026-12-08T00:00:00.000Z',
            width: 640,
            height: 480,
            device_id: 'cam-1',
            capture_context: { redaction: 'applied' }
          }
        ],
        all_source_media_verified: true,
        calibrations: [],
        measurement_summary: {
          count: 1,
          validated_count: 1,
          uncalibrated_count: 0,
          invalid_count: 0
        },
        human_layer: {
          annotations_count: 1,
          open_annotations_count: 1,
          corrections_count: 0,
          net_count_delta: 0,
          net_foreign_count_delta: 0,
          latest_review: revSample,
          review_history_count: 1,
          original_result_immutable: true
        }
      })
    ).toBe(true);

    expect(
      Value.Check(CreateExportRequestSchema, {
        result_id: 'res_1',
        format: 'json',
        redact_sensitive_metadata: true
      })
    ).toBe(true);
    expect(
      Value.Check(CreateExportRequestSchema, {
        result_id: 'res_1',
        format: 'pdf',
        redact_sensitive_metadata: true
      })
    ).toBe(true);
    expect(
      Value.Check(CreateExportRequestSchema, {
        result_id: 'res_1',
        format: 'overlay_png',
        redact_sensitive_metadata: true
      })
    ).toBe(true);

    const exportSample = {
      id: 'exp_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      result_id: 'res_1',
      requested_by_user_id: 'usr_1',
      format: 'json',
      redacted: true,
      mime_type: 'application/json',
      byte_size: 4096,
      sha256: 'd'.repeat(64),
      manifest: { provenance_sha256: 'a'.repeat(64) },
      download_path: '/api/v1/exports/exp_1/download',
      created_at: '2026-12-08T00:00:00.000Z'
    };
    expect(Value.Check(ExportArtifactSchema, exportSample)).toBe(true);
    expect(Value.Check(ExportArtifactListResponseSchema, { exports: [exportSample] })).toBe(true);

    const compSide = {
      result_id: 'res_1',
      job_id: 'job_1',
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      status: 'succeeded',
      created_at: '2026-12-08T00:00:00.000Z',
      latest_review_decision: 'approved',
      correction_count: 0,
      net_count_delta: 0,
      net_foreign_count_delta: 0,
      annotations_count: 1,
      particle_count: 12,
      adjusted_particle_count: 12,
      foreign_object_count: 1,
      adjusted_foreign_object_count: 1,
      calibrated_median_diameter_mm: 1.5,
      measurement_count: 12,
      source_media_sha256s: ['c'.repeat(64)]
    };
    expect(
      Value.Check(ResultComparisonResponseSchema, {
        project_id: 'prj_1',
        left: compSide,
        right: { ...compSide, result_id: 'res_2', job_id: 'job_2', particle_count: 14 },
        diff: {
          same_task_pack: true,
          same_source_media: true,
          particle_count_delta: 2,
          adjusted_particle_count_delta: 2,
          foreign_object_count_delta: 0,
          median_diameter_mm_delta: 0
        }
      })
    ).toBe(true);
  });

  it('validates P13 collaboration, shared draft, and offline sync contracts', () => {
    expect(
      Value.Check(WorkspacePresenceResponseSchema, {
        workspace_id: 'ws_1',
        participants: [
          {
            user_id: 'usr_1',
            display_name: 'Operator',
            role: 'owner',
            active_result_id: 'res_1',
            status: 'online',
            last_seen_at: '2026-12-08T00:00:00.000Z'
          }
        ]
      })
    ).toBe(true);

    expect(
      Value.Check(CollabEventSchema, {
        event_id: 'cevt_1',
        sequence: 1,
        type: 'draft.updated',
        occurred_at: '2026-12-08T00:00:00.000Z',
        workspace_id: 'ws_1',
        resource_id: 'res_1',
        actor_user_id: 'usr_1',
        payload: { revision: 2 }
      })
    ).toBe(true);

    expect(
      Value.Check(AnnotationDraftSchema, {
        id: 'drf_1',
        result_id: 'res_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        content: 'Shared inspection draft',
        revision: 1,
        updated_by_user_id: 'usr_1',
        updated_at: '2026-12-08T00:00:00.000Z',
        authoritative: false
      })
    ).toBe(true);

    expect(
      Value.Check(UpsertAnnotationDraftRequestSchema, {
        content: 'Updated note',
        expected_revision: 1
      })
    ).toBe(true);

    expect(
      Value.Check(OfflineSyncBatchRequestSchema, {
        operations: [
          {
            client_op_id: 'op_1001',
            op_type: 'annotation.create',
            result_id: 'res_1',
            kind: 'comment',
            body: 'Offline observation'
          },
          {
            client_op_id: 'op_1002',
            op_type: 'draft.update',
            result_id: 'res_1',
            expected_revision: 1,
            content: 'Offline draft update'
          },
          {
            client_op_id: 'op_1003',
            op_type: 'review.create',
            result_id: 'res_1'
          }
        ]
      })
    ).toBe(true);

    expect(
      Value.Check(OfflineSyncBatchResponseSchema, {
        workspace_id: 'ws_1',
        processed_at: '2026-12-08T00:00:00.000Z',
        results: [
          {
            client_op_id: 'op_1001',
            outcome: 'applied',
            resource_id: 'ann_1',
            error_code: null,
            message: null,
            server_record: { id: 'ann_1', revision: 1 }
          },
          {
            client_op_id: 'op_1003',
            outcome: 'rejected',
            resource_id: null,
            error_code: 'OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY',
            message: 'Official reviews require online submission',
            server_record: null
          }
        ]
      })
    ).toBe(true);
  });

  it('validates P15 media lifecycle, derivative, retention, deletion, and resource slot schemas', () => {
    expect(
      Value.Check(MediaAssetSchema, {
        id: 'ast_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        capture_session_id: null,
        asset_kind: 'image',
        original_filename: 'sample.png',
        mime_type: 'image/png',
        byte_size: 120,
        sha256: 'a'.repeat(64),
        width: 16,
        height: 16,
        duration_ms: null,
        captured_at: null,
        ingested_at: '2026-12-08T00:00:00.000Z',
        state: 'ready',
        retention_mode: 'standard',
        verification_status: 'verified',
        verified_probed_at: '2026-12-08T00:00:01.000Z',
        probed_metadata: { media_kind: 'image', width: 16, height: 16 },
        client_declared_metadata: { width: 9999 },
        active_hold_count: 0,
        metadata: {}
      })
    ).toBe(true);

    expect(
      Value.Check(MediaDerivativeSchema, {
        id: 'drv_1',
        source_asset_id: 'ast_1',
        derivative_kind: 'thumbnail',
        status: 'queued',
        mime_type: 'image/webp',
        byte_size: null,
        sha256: null,
        transform_version: 'p15-thumb-v1',
        parameters: { max_dim: 320 },
        attempt: 0,
        error_code: null,
        error_message: null,
        created_at: '2026-12-08T00:00:00.000Z',
        updated_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(MediaVerificationJobSchema, {
        id: 'mvj_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        asset_id: 'ast_1',
        verification_mode: 'legacy_in_place',
        state: 'queued',
        worker_id: null,
        attempt: 0,
        max_attempts: 3,
        probed_metadata: {},
        error_code: null,
        error_message: null,
        requested_by_user_id: 'usr_1',
        started_at: null,
        finished_at: null,
        created_at: '2026-12-08T00:00:00.000Z',
        updated_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(RequestDerivativeRequestSchema, {
        derivative_kind: 'preview',
        parameters: { max_dim: 1280 }
      })
    ).toBe(true);
    expect(
      Value.Check(UpdateRetentionRequestSchema, {
        retention_mode: 'training_enabled',
        retention_expires_at: null
      })
    ).toBe(true);
    expect(
      Value.Check(CreateRetentionHoldRequestSchema, {
        hold_kind: 'legal',
        reason: 'Preserve evidence for audit'
      })
    ).toBe(true);
    expect(
      Value.Check(ReleaseRetentionHoldRequestSchema, {
        release_reason: 'Audit completed'
      })
    ).toBe(true);
    expect(
      Value.Check(RetentionHoldSchema, {
        id: 'hold_1',
        workspace_id: 'ws_1',
        asset_id: 'ast_1',
        hold_kind: 'review',
        reason: 'Review in progress',
        placed_by_user_id: 'usr_1',
        released_at: null,
        released_by_user_id: null,
        release_reason: null,
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);
    expect(
      Value.Check(RetentionEventSchema, {
        id: 'revt_1',
        workspace_id: 'ws_1',
        asset_id: 'ast_1',
        event_type: 'asset.quarantined',
        actor_user_id: 'usr_1',
        previous_state: null,
        new_state: 'quarantined',
        details: {},
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);
    expect(
      Value.Check(DeletionCheckResponseSchema, {
        asset_id: 'ast_1',
        state: 'ready',
        can_soft_delete: false,
        can_owner_force_purge: true,
        blockers: [
          {
            blocker_class: 'published_dataset',
            resource_id: 'ds_1',
            summary: 'Referenced by published dataset snapshot'
          }
        ]
      })
    ).toBe(true);
    expect(
      Value.Check(SafeDeleteRequestSchema, {
        force_exception: true,
        force_reason: 'Owner authorized emergency privacy purge',
        acknowledge_provenance_impact: true
      })
    ).toBe(true);
    expect(
      Value.Check(RestoreAssetRequestSchema, {
        reason: 'Restored after accidental delete'
      })
    ).toBe(true);
    expect(
      Value.Check(SafeDeleteResponseSchema, {
        outcome: 'purged_by_owner_exception',
        asset: {
          id: 'ast_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          asset_kind: 'image',
          original_filename: 'sample.png',
          mime_type: 'image/png',
          byte_size: 120,
          sha256: 'a'.repeat(64),
          width: 16,
          height: 16,
          duration_ms: null,
          captured_at: null,
          ingested_at: '2026-12-08T00:00:00.000Z',
          state: 'purged',
          metadata: {}
        }
      })
    ).toBe(true);
    expect(
      Value.Check(RuntimeResourceSlotListResponseSchema, {
        slots: [
          {
            slot_key: 'heavy_compute_slot_0',
            slot_class: 'heavy_compute',
            owner_job_id: null,
            owner_job_kind: null,
            worker_id: null,
            acquired_at: null,
            heartbeat_at: null,
            lease_expires_at: null
          }
        ]
      })
    ).toBe(true);
  });

  it('validates P16 quality profiles, restoration profiles, assessments, and restoration runs', () => {
    expect(
      Value.Check(CreateQualityProfileRequestSchema, {
        workspace_id: 'ws_1',
        task_pack_id: 'particle-material-inspection',
        name: 'metrology-strict',
        thresholds: { min_laplacian_var_warn: 80, min_luminance_fail: 15 }
      })
    ).toBe(true);

    expect(
      Value.Check(QualityProfileSchema, {
        id: 'qp_1',
        workspace_id: 'ws_1',
        task_pack_id: 'particle-material-inspection',
        task_pack_version_id: null,
        name: 'metrology-strict',
        version: 1,
        thresholds: { min_laplacian_var_warn: 80 },
        profile_sha256: 'a'.repeat(64),
        status: 'active',
        created_by_user_id: 'usr_1',
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(CreateRestorationProfileRequestSchema, {
        workspace_id: 'ws_1',
        name: 'denoise-clahe',
        operations: ['denoise_bilateral', 'clahe_contrast'],
        allowed_for_quantitative_measurement: false
      })
    ).toBe(true);

    expect(
      Value.Check(RestorationProfileSchema, {
        id: 'rp_1',
        workspace_id: null,
        name: 'preview-clahe-contrast',
        version: 1,
        operations_schema: { operations: ['clahe_contrast'] },
        allowed_for_quantitative_measurement: false,
        validation_evidence: {},
        profile_sha256: 'b'.repeat(64),
        status: 'active',
        created_by_user_id: null,
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(RunQualityAssessmentRequestSchema, {
        quality_profile_id: 'qp_1'
      })
    ).toBe(true);

    expect(
      Value.Check(QualityAssessmentSchema, {
        id: 'qa_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        asset_id: 'ast_1',
        derivative_id: null,
        quality_profile_id: 'qp_1',
        quality_profile_version: 1,
        quality_profile_sha256: 'a'.repeat(64),
        verdict: 'warn',
        metrics: { laplacian_var: 42.5, mean_luminance: 120.0 },
        warnings: [
          {
            code: 'LOW_SHARPNESS',
            severity: 'warn',
            metric: 'laplacian_var',
            observed: 42.5,
            threshold: 80,
            message: 'Image focus sharpness is below recommended metrology threshold'
          }
        ],
        recommendations: [
          {
            action: 'Recapture with steadier focus or apply preview clarity enhancement',
            reason: 'Blurred edges increase segmentation uncertainty',
            suggested_restoration_profile: 'preview-unsharp-clarity'
          }
        ],
        assessment_version: 'p16-classical-v1',
        requested_by_user_id: 'usr_1',
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(RunRestorationRequestSchema, {
        restoration_profile_id: 'rp_1',
        parameters: { clip_limit: 2.0 }
      })
    ).toBe(true);

    expect(
      Value.Check(RestorationRunSchema, {
        id: 'rrun_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        source_asset_id: 'ast_1',
        output_derivative_id: 'drv_1',
        restoration_profile_id: 'rp_1',
        restoration_profile_version: 1,
        restoration_profile_sha256: 'b'.repeat(64),
        allowed_for_quantitative_measurement: false,
        parameters: {},
        algorithm_version: 'p16-restoration-v1',
        caution_flags: ['unvalidated_for_quantitative_measurement'],
        status: 'succeeded',
        requested_by_user_id: 'usr_1',
        error_code: null,
        error_message: null,
        created_at: '2026-12-08T00:00:00.000Z',
        finished_at: '2026-12-08T00:00:01.000Z'
      })
    ).toBe(true);
  });

  it('validates P17 dataset curation, authorization, and compliance contracts', () => {
    expect(
      Value.Check(CreateTrainingAuthorizationRequestSchema, {
        scope_type: 'project',
        target_project_id: 'prj_1',
        authorized_basis: 'internal_qc_consent',
        source_reference: 'sop-qc-2026-v1',
        allowed_purposes: ['model_training']
      })
    ).toBe(true);

    expect(
      Value.Check(TrainingAuthorizationSchema, {
        id: 'tau_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        scope_type: 'asset',
        target_asset_id: 'ast_1',
        target_project_id: null,
        target_capture_session_id: null,
        authorized_basis: 'customer_agreement',
        source_reference: 'contract-42',
        allowed_purposes: ['model_training'],
        supersedes_authorization_id: null,
        granted_by_user_id: 'usr_1',
        granted_at: '2026-12-08T00:00:00.000Z',
        expires_at: null,
        status: 'active',
        withdrawn_by_user_id: null,
        withdrawn_at: null,
        withdrawal_reason: null
      })
    ).toBe(true);

    const statusObj = {
      dataset_version_id: 'dver_1',
      workspace_id: 'ws_1',
      compliance_state: 'withdrawal_affected',
      withdrawn_asset_count: 1,
      last_event_at: '2026-12-08T01:00:00.000Z',
      updated_at: '2026-12-08T01:00:00.000Z'
    };
    expect(Value.Check(DatasetComplianceStatusSchema, statusObj)).toBe(true);

    expect(
      Value.Check(DatasetComplianceEventSchema, {
        id: 'dce_1',
        dataset_version_id: 'dver_1',
        workspace_id: 'ws_1',
        event_type: 'authorization_withdrawn',
        affected_asset_id: 'ast_1',
        authorization_id: 'tau_1',
        actor_user_id: 'usr_1',
        details: { withdrawal_reason: 'Owner revoked permission' },
        created_at: '2026-12-08T01:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(TrainingDatasetVersionSchema, {
        id: 'dver_1',
        dataset_id: 'ds_1',
        workspace_id: 'ws_1',
        version: 1,
        status: 'published',
        split_config: {
          train_ratio: 0.7,
          val_ratio: 0.15,
          test_ratio: 0.15,
          seed: 42,
          near_duplicate_hamming_threshold: 8,
          require_verified_annotation: true
        },
        class_distribution: { quartz: 12 },
        quality_distribution: { pass: 12 },
        leakage_audit: { exact_duplicates_blocked: 0, cross_split_group_overlap: 0 },
        snapshot_sha256: 'c'.repeat(64),
        published_by_user_id: 'usr_1',
        published_at: '2026-12-08T00:00:00.000Z',
        created_at: '2026-12-08T00:00:00.000Z',
        compliance_status: statusObj
      })
    ).toBe(true);
  });

  it('validates P18 training job, run, signing key, and trained model contracts', () => {
    expect(
      Value.Check(CreateTrainingJobRequestSchema, {
        dataset_version_id: 'dver_1',
        architecture: 'classical_logreg_features',
        hyperparameters: { seed: 42, epochs: 25 },
        idempotency_key: 'train_key_1'
      })
    ).toBe(true);
    expect(
      Value.Check(CreateTrainingJobRequestSchema, {
        dataset_version_id: 'dver_1',
        architecture: 'classical_logreg_onnx',
        hyperparameters: { seed: 42, epochs: 25 }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateTrainingJobRequestSchema, {
        dataset_version_id: 'dver_1',
        architecture: 'transfer_mobilenet_onnx',
        hyperparameters: { seed: 42, epochs: 15 }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateTrainingJobRequestSchema, {
        dataset_version_id: 'dver_1',
        architecture: 'classical_multiscale_mlp_onnx',
        hyperparameters: { seed: 42, epochs: 15, batch_size: 16 }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateTrainingJobRequestSchema, {
        dataset_version_id: 'dver_1',
        architecture: 'compact_conv_image_onnx',
        hyperparameters: { seed: 42, epochs: 15, batch_size: 8, conv_channels: 8 },
        resource_budget: { max_memory_mb: 2048, max_runtime_seconds: 120 }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateTrainingJobRequestSchema, {
        dataset_version_id: 'dver_1',
        architecture: 'pretrained_mobilenet_v3_small_onnx',
        hyperparameters: { seed: 42, epochs: 10 },
        resume_from_job_id: 'tjob_prev'
      })
    ).toBe(true);

    expect(
      Value.Check(TrainingJobSchema, {
        id: 'tjob_1',
        workspace_id: 'ws_1',
        project_id: 'prj_1',
        dataset_version_id: 'dver_1',
        architecture: 'classical_logreg_features',
        hyperparameters: { seed: 42 },
        resource_budget: { max_memory_mb: 2048 },
        idempotency_key: 'train_key_1',
        state: 'queued',
        progress_stage: 'queued',
        progress_percent: 0,
        worker_id: null,
        lease_expires_at: null,
        checkpoint_storage_key: null,
        cancel_requested_at: null,
        error_code: null,
        error_message: null,
        requested_by_user_id: 'usr_1',
        created_at: '2026-12-08T00:00:00.000Z',
        started_at: null,
        finished_at: null
      })
    ).toBe(true);

    expect(
      Value.Check(TrainingRunSchema, {
        id: 'trun_1',
        training_job_id: 'tjob_1',
        workspace_id: 'ws_1',
        dataset_version_id: 'dver_1',
        dataset_snapshot_sha256: 'a'.repeat(64),
        seed: 42,
        backend_used: 'numpy_opencv_cpu',
        dependency_versions: { numpy: '2.5.5' },
        epoch_metrics: [{ epoch: 1, train_loss: 0.4, train_accuracy: 0.9 }],
        validation_metrics: { accuracy: 0.95 },
        peak_rss_mb: 64.2,
        artifact_storage_key: 'models/weights/mod_1.json',
        artifact_sha256: 'b'.repeat(64),
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(RegisterSigningKeyRequestSchema, {
        key_id: 'ci-signing-key-1',
        public_key_pem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA...\n-----END PUBLIC KEY-----',
        owner_label: 'Lab Lead Signing Key'
      })
    ).toBe(true);

    expect(
      Value.Check(AttachModelSignatureRequestSchema, {
        signing_key_id: 'ci-signing-key-1',
        signature_b64: 'dGVzdC1zaWduYXR1cmUtYjY0LXZhbHVl'
      })
    ).toBe(true);

    expect(
      Value.Check(TrainedModelSummarySchema, {
        id: 'mod_1',
        name: 'quartz-logreg',
        version: 'v1',
        framework: 'numpy_opencv_cpu',
        artifact_kind: 'classical_trained_model',
        lifecycle_status: 'awaiting_approval',
        architecture: 'classical_logreg_features',
        training_run_id: 'trun_1',
        dataset_version_id: 'dver_1',
        storage_key: 'models/weights/mod_1.json',
        sha256: 'b'.repeat(64),
        checksum_intact: true,
        signature_status: 'unsigned_checksum_only',
        signing_key_id: null,
        input_spec: { feature_dim: 51 },
        output_spec: { classes: ['mica', 'quartz'] },
        provenance: {},
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);
  });

  it('validates P19 model governance, deployment binding, and rollback contracts', () => {
    expect(
      Value.Check(ModelLifecycleDecisionRequestSchema, {
        decision: 'approve',
        rationale: 'Verified evaluation metrics and checksum'
      })
    ).toBe(true);

    expect(
      Value.Check(CreateModelDeploymentRequestSchema, {
        workspace_id: 'ws_1',
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: 'tpv_1',
        model_artifact_id: 'mod_1',
        rationale: 'Promote v1 after offline test evaluation'
      })
    ).toBe(true);

    expect(
      Value.Check(ModelDeploymentSchema, {
        id: 'mdep_1',
        workspace_id: 'ws_1',
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: 'tpv_1',
        task_pack_manifest_sha256: 'a'.repeat(64),
        model_artifact_id: 'mod_1',
        model_version: 'v1',
        model_sha256: 'b'.repeat(64),
        validated_input_spec: { media_kind: 'image' },
        validated_output_spec: { task_type: 'classification' },
        compatibility_check: { compatible: true },
        status: 'active',
        previous_deployment_id: null,
        deployed_by_user_id: 'usr_1',
        deployed_at: '2026-12-08T00:00:00.000Z',
        retired_at: null,
        rationale: 'Promote v1'
      })
    ).toBe(true);

    expect(
      Value.Check(ModelDeploymentEventSchema, {
        id: 'mdevt_1',
        deployment_id: 'mdep_1',
        workspace_id: 'ws_1',
        event_type: 'deployed',
        actor_user_id: 'usr_1',
        from_model_artifact_id: null,
        to_model_artifact_id: 'mod_1',
        rationale: 'Promote v1',
        details: {},
        created_at: '2026-12-08T00:00:00.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(RollbackDeploymentRequestSchema, {
        target_model_artifact_id: 'mod_0',
        rationale: 'Rollback after regression'
      })
    ).toBe(true);
  });

  it('validates P21 auth status and unified worker deployed model claim contracts', () => {
    expect(
      Value.Check(AuthStatusResponseSchema, {
        authenticated: false,
        user: null,
        csrf_token: null
      })
    ).toBe(true);

    expect(
      Value.Check(SetupStatusResponseSchema, {
        needs_setup: true,
        node_env: 'development'
      })
    ).toBe(true);

    expect(
      Value.Check(BootstrapFirstOwnerRequestSchema, {
        email: 'owner@local.dev',
        display_name: 'Local Owner',
        password: 'secure-password-123',
        workspace_name: 'Lab Alpha'
      })
    ).toBe(true);

    expect(
      Value.Check(WorkerDeployedModelSpecSchema, {
        model_deployment_id: 'mdep_1',
        model_artifact_id: 'mod_1',
        model_artifact_kind: 'classical_trained_model',
        model_name: 'mineral-clf',
        model_version: '1.0.0',
        model_sha256: 'a'.repeat(64),
        model_signature_status: 'unsigned_checksum_only',
        framework: 'numpy_opencv_cpu',
        architecture: 'classical_logreg_features'
      })
    ).toBe(true);

    expect(
      Value.Check(WorkerClaimedJobSchema, {
        lease_token: 'lease_1',
        lease_expires_at: '2026-12-09T00:00:00.000Z',
        deployed_model: null,
        job: {
          id: 'job_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          task_pack_id: 'baseline-inspection',
          task_pack_version: '0.1.0',
          requested_by: 'usr_1',
          idempotency_key: null,
          state: 'leased',
          priority: 0,
          parameters: {},
          input_manifest: [],
          progress: { stage: 'queued', percent: 0 },
          worker_id: 'wrk_1',
          attempt: 1,
          max_attempts: 3,
          timeout_seconds: 60,
          error_code: null,
          error_message: null,
          result_id: null,
          cancel_requested_at: null,
          next_run_at: '2026-12-09T00:00:00.000Z',
          created_at: '2026-12-09T00:00:00.000Z',
          started_at: '2026-12-09T00:00:00.000Z',
          finished_at: null
        }
      })
    ).toBe(true);

    expect(
      Value.Check(MediaAssetListResponseSchema, {
        assets: [],
        total_count: 42,
        limit: 12,
        offset: 24
      })
    ).toBe(true);

    expect(
      Value.Check(TaskPackManifestSchema, {
        manifest_version: '1',
        id: 'onnx-custom-inspector',
        version: '1.0.0',
        display_name: 'ONNX Custom Inspector',
        domain: 'industrial',
        intended_use: ['Detect surface anomalies'],
        non_goals: ['Clinical diagnosis'],
        inputs: { media: ['image/png'], min_images: 1, max_images: 4 },
        parameters_schema: { type: 'object', properties: {} },
        result_schema: { type: 'object', additionalProperties: true },
        execution: {
          adapter: 'declarative_pipeline',
          max_runtime_seconds: 120,
          max_memory_mb: 1024,
          cancellation_supported: true
        },
        execution_pipeline: [
          { id: 'prep', kind: 'preprocess', params: { resize_hw: [224, 224], color_space: 'rgb' } },
          {
            id: 'clf',
            kind: 'onnx_classifier',
            model_ref: { name: 'surface-clf', version: '1.0.0' },
            params: { labels: ['ok', 'defect'] }
          }
        ],
        requirements: {
          calibration: 'optional_for_pixel_geometry',
          network: false,
          min_platform_version: '0.1.0'
        },
        model_references: [{ name: 'surface-clf', version: '1.0.0' }],
        licence: { pack: 'Apache-2.0' },
        limitations: ['Demo declarative pipeline test']
      })
    ).toBe(true);

    expect(
      Value.Check(WorkerClaimedJobSchema, {
        lease_token: 'lease_2',
        lease_expires_at: '2026-12-09T00:00:00.000Z',
        deployed_model: null,
        task_pack_spec: {
          task_pack_id: 'onnx-custom-inspector',
          task_pack_version: '1.0.0',
          manifest_sha256: 'b'.repeat(64),
          adapter: 'declarative_pipeline',
          execution_pipeline: [{ id: 'prep', kind: 'preprocess' }],
          model_artifacts: [
            {
              model_artifact_id: 'mdl_1',
              name: 'surface-clf',
              version: '1.0.0',
              framework: 'onnxruntime',
              sha256: 'c'.repeat(64),
              has_weights: true,
              licence: { spdx: 'Apache-2.0' }
            }
          ]
        },
        job: {
          id: 'job_2',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          task_pack_id: 'onnx-custom-inspector',
          task_pack_version: '1.0.0',
          requested_by: 'usr_1',
          idempotency_key: null,
          state: 'leased',
          priority: 0,
          parameters: {},
          input_manifest: [],
          progress: { stage: 'queued', percent: 0 },
          worker_id: 'wrk_1',
          attempt: 1,
          max_attempts: 3,
          timeout_seconds: 60,
          error_code: null,
          error_message: null,
          result_id: null,
          cancel_requested_at: null,
          next_run_at: '2026-12-09T00:00:00.000Z',
          created_at: '2026-12-09T00:00:00.000Z',
          started_at: '2026-12-09T00:00:00.000Z',
          finished_at: null
        }
      })
    ).toBe(true);

    expect(
      Value.Check(CocoDatasetBundleSchema, {
        info: {
          description: 'Camera Intelligence COCO 1.0 Export',
          version: '1',
          dataset_id: 'ds_1',
          dataset_version_id: 'dver_1',
          dataset_status: 'published',
          snapshot_sha256: 'a'.repeat(64),
          date_created: '2026-12-09T00:00:00.000Z'
        },
        licenses: [{ id: 1, name: 'Workspace Training Authorization' }],
        categories: [{ id: 1, name: 'quartz' }],
        images: [{ id: 1, file_name: 'sample.png', width: 640, height: 480 }],
        annotations: [{ id: 1, image_id: 1, category_id: 1, bbox: [10, 20, 100, 80], area: 8000 }]
      })
    ).toBe(true);

    expect(
      Value.Check(CocoImportRequestSchema, {
        coco: {
          categories: [{ id: 1, name: 'quartz' }],
          images: [{ id: 1, file_name: 'sample.png', width: 640, height: 480 }],
          annotations: [{ id: 1, image_id: 1, category_id: 1, bbox: [10, 20, 100, 80] }]
        }
      })
    ).toBe(true);

    expect(
      Value.Check(CocoImportResponseSchema, {
        imported_assets: 1,
        staged_annotations: 1,
        verification_status: 'draft',
        skipped_filenames: [],
        skipped_annotations: 0
      })
    ).toBe(true);

    expect(
      Value.Check(OpenCvGrabCutAssistResponseSchema, {
        polygon: [
          { x: 10, y: 10 },
          { x: 50, y: 10 },
          { x: 50, y: 50 }
        ],
        method: 'opencv_grabcut',
        source_origin: 'model_prediction',
        verification_status: 'draft',
        disclaimer: 'GrabCut suggestion requires human verification.'
      })
    ).toBe(true);
  });

  it('validates P33 pilot metadata and real-data readiness schemas', () => {
    expect(
      Value.Check(UpdateAssetPilotMetadataRequestSchema, {
        specimen_id: 'SPEC-001',
        batch_id: 'BATCH-2026-01',
        acquisition_protocol_id: 'p33.particle_tray.v1',
        data_source: 'local_camera_capture',
        reuse_basis: 'owner_qc_consent',
        is_synthetic_debug: false,
        physical_reference_record: {
          reference_method: 'manual_physical_tally',
          expected_particle_count: 50,
          expected_foreign_count: 1
        }
      })
    ).toBe(true);

    expect(
      Value.Check(PilotDatasetReadinessReportSchema, {
        project_id: 'prj_1',
        pilot_domain: 'particle_granular_visual_inspection',
        protocol_id: 'p33.particle_tray.v1',
        status: 'incomplete_pending_physical_captures',
        summary: {
          total_verified_assets: 0,
          real_physical_assets: 0,
          synthetic_or_unclassified_assets: 0,
          distinct_physical_groups: 0,
          assets_with_complete_metadata: 0,
          assets_with_reference_counts: 0,
          assets_with_quality_pass_or_warn: 0,
          assets_with_approved_annotations: 0,
          authorized_assets: 0,
          published_versions_count: 0,
          untouched_test_holdout_real_assets: 0
        },
        checklist: [
          {
            id: 'real_physical_captures',
            label: 'Real physical tray captures',
            status: 'blocked_external_input',
            detail: 'Pending physical acquisition'
          }
        ],
        incomplete_asset_ids: [],
        external_dependency_note: 'BLOCKED_BY_EXTERNAL_INPUT'
      })
    ).toBe(true);
  });

  it('validates P34 measurement coordinate systems and physical calibration benchmark contracts', () => {
    expect(Value.Check(MeasurementCoordinateSystemSchema, 'pixel_space')).toBe(true);
    expect(Value.Check(MeasurementCoordinateSystemSchema, 'planar_2d')).toBe(true);
    expect(Value.Check(MeasurementCoordinateSystemSchema, 'calibrated_planar')).toBe(true);
    expect(Value.Check(MeasurementCoordinateSystemSchema, 'reconstructed_3d')).toBe(true);

    expect(
      Value.Check(PhysicalCalibrationBenchmarkRequestSchema, {
        calibration_profile_id: 'cal_1',
        synthetic_only: true,
        tolerance_abs_mm: 0.5,
        tolerance_rel_pct: 3.0,
        samples: [
          {
            sample_id: 'cal-center-01',
            condition: 'center',
            repeat_group: 'center-group-a',
            measured_mm: 25.04,
            ground_truth_caliper_mm: 25.0,
            uncertainty_mm: 0.12
          }
        ]
      })
    ).toBe(true);

    expect(
      Value.Check(PhysicalCalibrationBenchmarkReportSchema, {
        benchmark_version: 'p34.calibration_benchmark.v1',
        project_id: 'prj_1',
        calibration_profile_id: 'cal_1',
        sample_count: 1,
        valid_measurement_count: 1,
        invalid_calibration_cases: 0,
        invalid_calibration_rejected_count: 0,
        invalid_calibration_rejection_rate: null,
        mae_mm: 0.04,
        rmse_mm: 0.04,
        relative_error_pct: 0.16,
        max_abs_error_mm: 0.04,
        repeatability_sd_mm: null,
        within_2sigma_rate: 1.0,
        tolerance_abs_mm: 0.5,
        tolerance_rel_pct: 3.0,
        within_tolerance: true,
        synthetic_only: true,
        qualifies_p34_physical_gate: false,
        classification: 'SYNTHETIC_DEBUG_ONLY',
        by_condition: {
          center: {
            sample_count: 1,
            valid_measurement_count: 1,
            mae_mm: 0.04,
            rmse_mm: 0.04,
            relative_error_pct: 0.16,
            max_abs_error_mm: 0.04,
            within_2sigma_rate: 1.0
          }
        },
        notes: ['Synthetic debug only']
      })
    ).toBe(true);
  });

  it('validates P49 live TaskPack capability extension, binary frame header, and result envelope contracts', () => {
    expect(Value.Check(LiveSessionStateSchema, 'running')).toBe(true);
    expect(Value.Check(LiveSessionStateSchema, 'bogus_state')).toBe(false);

    expect(
      Value.Check(TaskPackManifestSchema, {
        manifest_version: '1',
        id: 'particle-inspection',
        version: '0.1.0',
        display_name: 'Particle Inspection',
        domain: 'materials',
        intended_use: ['Granular bench inspection'],
        non_goals: ['Chemical assay'],
        inputs: { media: ['image/jpeg'], min_images: 1, max_images: 10 },
        parameters_schema: { type: 'object' },
        result_schema: { type: 'object' },
        execution: {
          adapter: 'opencv_particle_watershed',
          max_runtime_seconds: 180,
          max_memory_mb: 2048,
          cancellation_supported: true
        },
        requirements: {
          calibration: 'optional_for_planar_mm',
          network: false,
          min_platform_version: '0.1.0'
        },
        licence: { pack: 'MIT' },
        limitations: ['2D surface only'],
        live: {
          supports_live_input: true,
          live_mode: 'stationary_bench',
          cadence: {
            min_fps: 1,
            preferred_fps: 5,
            max_fps: 10,
            backpressure_policy: 'latest_frame_wins'
          },
          calibration: {
            require_for_physical_units: true,
            fallback_coordinate_space: 'pixel'
          }
        }
      })
    ).toBe(true);

    expect(
      Value.Check(LiveFrameHeaderV1Schema, {
        schema_version: 'live.frame.v1',
        session_id: 'lsn_1',
        stream_id: 'str_1',
        seq: 1,
        capture_ts_ms: 1765809600123,
        monotonic_ms: 100,
        device_id: null,
        camera_label: 'FaceTime HD Camera',
        width: 640,
        height: 480,
        rotation_deg: 0,
        mime_type: 'image/jpeg',
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        calibration_profile_id: null
      })
    ).toBe(true);

    expect(
      Value.Check(LiveResultEnvelopeV1Schema, {
        schema_version: 'live.result.v1',
        session_id: 'lsn_1',
        event_seq: 1,
        frame_seq: 1,
        capture_ts_ms: 1765809600123,
        completed_ts_ms: 1765809600168,
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        model_version: 'opencv-particle-watershed-baseline@0.1.0',
        coordinate_space: 'pixel',
        calibration_profile_id: null,
        evidence_taxonomy: 'model_derived',
        quality_flags: [],
        abstained: false,
        abstention_reasons: [],
        current_frame: { detection_count: 0, detections: [] },
        session_aggregate: {
          active_tracks: 0,
          unique_session_count: 0,
          counting_semantics: 'stationary_bench',
          repeated_observations: 1
        },
        timings_ms: {
          decode: 0,
          preprocess: 0,
          inference: 12.3,
          postprocess: 0.4,
          worker_total: 12.7
        }
      })
    ).toBe(true);

    expect(
      Value.Check(LiveFrameAckSchema, {
        type: 'frame_ack',
        seq: 1,
        accepted: true,
        dropped_superseded: 0,
        worker_queue_depth: 1,
        server_rx_ms: 1765809600129
      })
    ).toBe(true);

    // P50 expanded tracking metrics inside live.result.v1 and live.session_summary.v1
    expect(
      Value.Check(LiveResultEnvelopeV1Schema, {
        schema_version: 'live.result.v1',
        session_id: 'lsn_p50_1',
        event_seq: 5,
        frame_seq: 5,
        capture_ts_ms: 1765809600500,
        completed_ts_ms: 1765809600518,
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        model_version: 'opencv-particle-watershed-baseline@0.1.0',
        coordinate_space: 'pixel',
        calibration_profile_id: null,
        evidence_taxonomy: 'model_derived',
        quality_flags: [],
        abstained: false,
        abstention_reasons: [],
        current_frame: { detection_count: 2, detections: [] },
        session_aggregate: {
          active_tracks: 2,
          tentative_tracks: 0,
          lost_tracks: 0,
          expired_tracks: 0,
          unique_session_count: 2,
          total_confirmed_tracks: 2,
          counting_semantics: 'stationary_bench',
          repeated_observations: 6,
          tracking_degraded: false,
          degradation_reasons: [],
          rolling_inference_fps: 10.0,
          latency_p50_ms: 14.2,
          latency_p95_ms: 18.0,
          drop_ratio: 0.0,
          class_counts: { granular_particle: 2 }
        },
        timings_ms: {
          decode: 0,
          preprocess: 0,
          inference: 13.0,
          postprocess: 0.8,
          worker_total: 13.8
        }
      })
    ).toBe(true);

    expect(
      Value.Check(LiveSessionSummaryV1Schema, {
        schema_version: 'live.session_summary.v1',
        session_id: 'lsn_p50_1',
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        model_version: 'opencv-particle-watershed-baseline@0.1.0',
        counting_semantics: 'stationary_bench',
        coordinate_space: 'pixel',
        frames_processed: 30,
        frames_abstained: 0,
        frames_dropped_superseded: 2,
        drop_ratio: 0.0625,
        unique_session_count: 10,
        total_confirmed_tracks: 10,
        active_tracks: 10,
        expired_tracks: 0,
        repeated_observations: 280,
        latency_p50_ms: 14.2,
        latency_p95_ms: 19.5,
        postprocess_p95_ms: 1.2,
        rolling_inference_fps: 10.0,
        tracking_degraded_frames: 0,
        milestone_events_count: 0
      })
    ).toBe(true);
  });

  it('validates P51 Live Control Plane REST, snapshot, ticket, and event contracts', () => {
    expect(
      Value.Check(CreateLiveSessionRequestSchema, {
        task_pack_id: 'particle-inspection',
        calibration_profile_id: 'cal_1',
        source_label: 'Workstation USB Cam',
        processing_location: 'local_worker_python',
        config: { target_fps: 10, counting_semantics: 'stationary_bench' }
      })
    ).toBe(true);
    expect(
      Value.Check(CreateLiveSessionRequestSchema, {
        task_pack_id: 'particle-inspection',
        unknown_field: 'disallowed'
      })
    ).toBe(false);

    expect(
      Value.Check(UpdateLiveSessionConfigRequestSchema, {
        target_fps: 5,
        counting_semantics: 'flow_counting',
        parameters: { min_particle_area_px: 20 }
      })
    ).toBe(true);
    expect(
      Value.Check(UpdateLiveSessionConfigRequestSchema, {
        task_pack_version: '9.9.9'
      })
    ).toBe(false);

    const sampleSession = {
      id: 'lsn_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      device_id: null,
      created_by_user_id: 'usr_1',
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      task_pack_manifest_hash: 'a'.repeat(64),
      model_deployment_id: null,
      calibration_profile_id: null,
      processing_location: 'local_worker_python',
      status: 'ready',
      source_label: 'Workstation Camera',
      config: { target_fps: 5 },
      summary: {},
      last_event_seq: 1,
      started_at: null,
      ended_at: null,
      last_heartbeat_at: null,
      created_at: '2026-12-15T16:00:00.000Z',
      updated_at: '2026-12-15T16:00:00.000Z'
    };
    expect(Value.Check(LiveSessionSchema, sampleSession)).toBe(true);
    expect(Value.Check(LiveSessionListResponseSchema, { sessions: [sampleSession] })).toBe(true);

    expect(
      Value.Check(LiveSessionEventListResponseSchema, {
        events: [
          {
            id: 'levt_1',
            session_id: 'lsn_1',
            event_seq: 1,
            event_type: 'session.state',
            severity: 'info',
            payload: { status: 'ready' },
            occurred_at: '2026-12-15T16:00:00.000Z'
          }
        ],
        next_after_seq: 1
      })
    ).toBe(true);

    expect(
      Value.Check(CreateLiveSnapshotRequestSchema, {
        mime_type: 'image/png',
        image_base64: 'iVBORw0KGgoAAAANSUhEUg==',
        frame_seq: 4,
        capture_ts_ms: 1765809600400,
        result_snapshot: { active_tracks: 2 }
      })
    ).toBe(true);

    expect(
      Value.Check(LiveStreamTicketResponseSchema, {
        session_id: 'lsn_1',
        stream_token: 'tkt_abc',
        expires_at: '2026-12-15T16:01:00.000Z',
        expires_in_seconds: 60
      })
    ).toBe(true);

    expect(
      Value.Check(LiveHeartbeatResponseSchema, {
        session_id: 'lsn_1',
        status: 'running',
        last_heartbeat_at: '2026-12-15T16:00:30.000Z',
        lease_expires_at: '2026-12-15T16:01:05.000Z'
      })
    ).toBe(true);

    expect(
      Value.Check(LiveSessionSnapshotResponseSchema, {
        snapshot: {
          id: 'lsnp_1',
          session_id: 'lsn_1',
          media_asset_id: 'ast_1',
          frame_seq: 4,
          capture_ts_ms: 1765809600400,
          result_snapshot: {},
          created_by_user_id: 'usr_1',
          created_at: '2026-12-15T16:00:30.000Z'
        },
        asset: {
          id: 'ast_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          capture_session_id: null,
          parent_asset_id: null,
          asset_kind: 'image',
          original_filename: 'live_snap_1.png',
          mime_type: 'image/png',
          byte_size: 128,
          sha256: 'b'.repeat(64),
          width: 64,
          height: 64,
          duration_ms: null,
          captured_at: null,
          ingested_at: '2026-12-15T16:00:30.000Z',
          state: 'ready',
          verification_status: 'verified',
          retention_mode: 'standard',
          retention_expires_at: null,
          verified_probed_at: '2026-12-15T16:00:30.000Z',
          probed_metadata: { width: 64, height: 64 },
          client_declared_metadata: {},
          verification_error_code: null,
          verification_error_message: null,
          soft_deleted_at: null,
          purge_eligible_at: null,
          purged_at: null,
          purge_exception_reason: null,
          integrity_anomaly_code: null,
          metadata: {}
        },
        duplicate: false
      })
    ).toBe(true);
  });
});
