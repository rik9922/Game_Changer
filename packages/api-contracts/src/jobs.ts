import { type Static, Type } from '@sinclair/typebox';
import { TaskPackPipelineStageSchema } from './task-packs.js';

export const JobStateSchema = Type.Union([
  Type.Literal('queued'),
  Type.Literal('leased'),
  Type.Literal('running'),
  Type.Literal('retry_wait'),
  Type.Literal('succeeded'),
  Type.Literal('failed'),
  Type.Literal('cancelled')
]);

export const AnalysisResultStatusSchema = Type.Union([
  Type.Literal('complete'),
  Type.Literal('partial'),
  Type.Literal('insufficient_evidence')
]);

export const JobInputManifestItemSchema = Type.Object({
  asset_id: Type.String(),
  sha256: Type.String(),
  mime_type: Type.String(),
  byte_size: Type.Number(),
  input_derivative_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  restoration_run_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  quality_assessment_id: Type.Optional(Type.Union([Type.String(), Type.Null()]))
});

export const JobSampleMetadataSchema = Type.Object({
  sample_id: Type.Optional(Type.Union([Type.String({ maxLength: 160 }), Type.Null()])),
  batch_id: Type.Optional(Type.Union([Type.String({ maxLength: 160 }), Type.Null()])),
  material_name: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
  operating_notes: Type.Optional(Type.Union([Type.String({ maxLength: 500 }), Type.Null()]))
});
export type JobSampleMetadata = Static<typeof JobSampleMetadataSchema>;

export const CreateAnalysisJobRequestSchema = Type.Object({
  task_pack_id: Type.String({ minLength: 1, maxLength: 80 }),
  task_pack_version: Type.String({ minLength: 1, maxLength: 40 }),
  input_asset_ids: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 20 }),
  input_derivative_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  restoration_run_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  quality_assessment_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  calibration_profile_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  sample_metadata: Type.Optional(JobSampleMetadataSchema),
  parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  priority: Type.Optional(Type.Integer({ minimum: -10, maximum: 10 })),
  max_attempts: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })),
  timeout_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 3600 })),
  client_request_id: Type.Optional(Type.String({ minLength: 1, maxLength: 128 }))
});

export const AnalysisJobProgressSchema = Type.Object({
  stage: Type.String(),
  percent: Type.Integer({ minimum: 0, maximum: 100 })
});

export const AnalysisJobSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  task_pack_id: Type.String(),
  task_pack_version: Type.String(),
  task_pack_version_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  manifest_sha256: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  requested_by: Type.String(),
  idempotency_key: Type.Union([Type.String(), Type.Null()]),
  state: JobStateSchema,
  priority: Type.Integer(),
  parameters: Type.Record(Type.String(), Type.Unknown()),
  input_manifest: Type.Array(JobInputManifestItemSchema),
  progress: AnalysisJobProgressSchema,
  worker_id: Type.Union([Type.String(), Type.Null()]),
  attempt: Type.Integer({ minimum: 0 }),
  max_attempts: Type.Integer({ minimum: 1 }),
  timeout_seconds: Type.Integer({ minimum: 5 }),
  error_code: Type.Union([Type.String(), Type.Null()]),
  error_message: Type.Union([Type.String(), Type.Null()]),
  result_id: Type.Union([Type.String(), Type.Null()]),
  cancel_requested_at: Type.Union([Type.String(), Type.Null()]),
  next_run_at: Type.String(),
  created_at: Type.String(),
  started_at: Type.Union([Type.String(), Type.Null()]),
  finished_at: Type.Union([Type.String(), Type.Null()])
});

export const AnalysisJobListResponseSchema = Type.Object({
  jobs: Type.Array(AnalysisJobSchema)
});

export const JobEventSchema = Type.Object({
  id: Type.String(),
  job_id: Type.String(),
  sequence: Type.Integer({ minimum: 1 }),
  event_type: Type.String(),
  progress_stage: Type.Union([Type.String(), Type.Null()]),
  progress_percent: Type.Union([Type.Integer(), Type.Null()]),
  message_code: Type.String(),
  details: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String()
});

export const JobEventListResponseSchema = Type.Object({
  events: Type.Array(JobEventSchema)
});

export const AnalysisResultSchema = Type.Object({
  id: Type.String(),
  job_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  schema_version: Type.String(),
  status: AnalysisResultStatusSchema,
  payload: Type.Record(Type.String(), Type.Unknown()),
  quality: Type.Record(Type.String(), Type.Unknown()),
  limitations: Type.Array(Type.String()),
  execution: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String()
});

export const WorkerDeployedModelSpecSchema = Type.Object({
  model_deployment_id: Type.String(),
  model_artifact_id: Type.String(),
  model_artifact_kind: Type.String(),
  model_name: Type.String(),
  model_version: Type.String(),
  model_sha256: Type.String(),
  model_signature_status: Type.String(),
  framework: Type.String(),
  architecture: Type.Union([Type.String(), Type.Null()]),
  abstention_threshold: Type.Optional(Type.Union([Type.Number(), Type.Null()]))
});

export const WorkerTaskPackModelArtifactRefSchema = Type.Object({
  model_artifact_id: Type.String(),
  name: Type.String(),
  version: Type.String(),
  framework: Type.String(),
  architecture: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  preprocessing_version: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  sha256: Type.String(),
  has_weights: Type.Boolean(),
  licence: Type.Record(Type.String(), Type.Unknown())
});
export type WorkerTaskPackModelArtifactRef = Static<typeof WorkerTaskPackModelArtifactRefSchema>;

export const WorkerTaskPackExecutionSpecSchema = Type.Object({
  task_pack_id: Type.String(),
  task_pack_version: Type.String(),
  manifest_sha256: Type.String(),
  adapter: Type.String(),
  execution_pipeline: Type.Optional(Type.Array(TaskPackPipelineStageSchema)),
  model_artifacts: Type.Array(WorkerTaskPackModelArtifactRefSchema)
});
export type WorkerTaskPackExecutionSpec = Static<typeof WorkerTaskPackExecutionSpecSchema>;

export const WorkerClaimJobRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 1, maxLength: 120 }),
  lease_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 300 }))
});

export const WorkerClaimedJobSchema = Type.Object({
  job: AnalysisJobSchema,
  lease_token: Type.String(),
  lease_expires_at: Type.String(),
  deployed_model: Type.Optional(Type.Union([WorkerDeployedModelSpecSchema, Type.Null()])),
  task_pack_spec: Type.Optional(Type.Union([WorkerTaskPackExecutionSpecSchema, Type.Null()]))
});

export const WorkerClaimJobResponseSchema = Type.Object({
  claim: Type.Union([WorkerClaimedJobSchema, Type.Null()])
});

export const WorkerHeartbeatRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 1, maxLength: 120 }),
  lease_token: Type.String({ minLength: 1, maxLength: 120 }),
  lease_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 300 })),
  progress_stage: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  progress_percent: Type.Optional(Type.Integer({ minimum: 0, maximum: 100 }))
});

export const WorkerHeartbeatResponseSchema = Type.Object({
  ok: Type.Literal(true),
  cancel_requested: Type.Boolean(),
  lease_expires_at: Type.String()
});

export const WorkerCompleteJobResultPayloadSchema = Type.Object({
  schema_version: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })),
  status: AnalysisResultStatusSchema,
  payload: Type.Record(Type.String(), Type.Unknown()),
  quality: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  limitations: Type.Optional(Type.Array(Type.String())),
  execution: Type.Record(Type.String(), Type.Unknown())
});

export const WorkerModelProvenanceSchema = Type.Object({
  model_deployment_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  model_artifact_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  model_artifact_kind: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  model_name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  model_version: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  model_sha256: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  model_signature_status: Type.Optional(Type.Union([Type.String(), Type.Null()]))
});

export const WorkerCompleteJobRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 1, maxLength: 120 }),
  lease_token: Type.String({ minLength: 1, maxLength: 120 }),
  result: WorkerCompleteJobResultPayloadSchema,
  model_provenance: Type.Optional(WorkerModelProvenanceSchema)
});

export const WorkerFailJobRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 1, maxLength: 120 }),
  lease_token: Type.String({ minLength: 1, maxLength: 120 }),
  error_code: Type.String({ minLength: 1, maxLength: 80 }),
  error_message: Type.String({ minLength: 1, maxLength: 500 }),
  retryable: Type.Optional(Type.Boolean())
});

export const ReclaimJobsResponseSchema = Type.Object({
  promoted_count: Type.Integer({ minimum: 0 }),
  reclaimed_to_retry_count: Type.Integer({ minimum: 0 }),
  timed_out_failed_count: Type.Integer({ minimum: 0 })
});

export type JobState = Static<typeof JobStateSchema>;
export type AnalysisResultStatus = Static<typeof AnalysisResultStatusSchema>;
export type JobInputManifestItem = Static<typeof JobInputManifestItemSchema>;
export type CreateAnalysisJobRequest = Static<typeof CreateAnalysisJobRequestSchema>;
export type AnalysisJob = Static<typeof AnalysisJobSchema>;
export type AnalysisJobListResponse = Static<typeof AnalysisJobListResponseSchema>;
export type JobEvent = Static<typeof JobEventSchema>;
export type JobEventListResponse = Static<typeof JobEventListResponseSchema>;
export type AnalysisResult = Static<typeof AnalysisResultSchema>;
export type WorkerClaimJobRequest = Static<typeof WorkerClaimJobRequestSchema>;
export type WorkerDeployedModelSpec = Static<typeof WorkerDeployedModelSpecSchema>;
export type WorkerClaimedJob = Static<typeof WorkerClaimedJobSchema>;
export type WorkerClaimJobResponse = Static<typeof WorkerClaimJobResponseSchema>;
export type WorkerHeartbeatRequest = Static<typeof WorkerHeartbeatRequestSchema>;
export type WorkerHeartbeatResponse = Static<typeof WorkerHeartbeatResponseSchema>;
export type WorkerCompleteJobRequest = Static<typeof WorkerCompleteJobRequestSchema>;
export type WorkerFailJobRequest = Static<typeof WorkerFailJobRequestSchema>;
export type ReclaimJobsResponse = Static<typeof ReclaimJobsResponseSchema>;
