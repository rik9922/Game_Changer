import { type Static, Type } from '@sinclair/typebox';

export const TrainingArchitectureSchema = Type.Union([
  Type.Literal('classical_logreg_features'),
  Type.Literal('classical_mlp_features'),
  Type.Literal('classical_logreg_onnx'),
  Type.Literal('transfer_mobilenet_onnx')
]);
export type TrainingArchitecture = Static<typeof TrainingArchitectureSchema>;

export const TrainingJobStateSchema = Type.Union([
  Type.Literal('queued'),
  Type.Literal('leased'),
  Type.Literal('running'),
  Type.Literal('succeeded'),
  Type.Literal('failed'),
  Type.Literal('cancelled')
]);
export type TrainingJobState = Static<typeof TrainingJobStateSchema>;

export const ArtifactKindSchema = Type.Union([
  Type.Literal('builtin_adapter'),
  Type.Literal('classical_trained_model'),
  Type.Literal('ml_weight_model')
]);
export type ArtifactKind = Static<typeof ArtifactKindSchema>;

export const ModelLifecycleStatusSchema = Type.Union([
  Type.Literal('experimental'),
  Type.Literal('training'),
  Type.Literal('evaluating'),
  Type.Literal('awaiting_approval'),
  Type.Literal('approved'),
  Type.Literal('deployed'),
  Type.Literal('deprecated'),
  Type.Literal('rejected')
]);
export type ModelLifecycleStatus = Static<typeof ModelLifecycleStatusSchema>;

export const SignatureVerificationStatusSchema = Type.Union([
  Type.Literal('verified_signature'),
  Type.Literal('unsigned_checksum_only'),
  Type.Literal('invalid_signature'),
  Type.Literal('revoked_key')
]);
export type SignatureVerificationStatus = Static<typeof SignatureVerificationStatusSchema>;

export const TrainingHyperparametersSchema = Type.Object({
  seed: Type.Integer({ minimum: 0, maximum: 2147483647 }),
  epochs: Type.Integer({ minimum: 1, maximum: 500 }),
  learning_rate: Type.Number({ exclusiveMinimum: 0, maximum: 10 }),
  l2_reg: Type.Number({ minimum: 0, maximum: 10 }),
  hidden_units: Type.Integer({ minimum: 4, maximum: 256 }),
  train_augment: Type.Boolean()
});
export type TrainingHyperparameters = Static<typeof TrainingHyperparametersSchema>;

export const TrainingResourceBudgetSchema = Type.Object({
  max_memory_mb: Type.Integer({ minimum: 128, maximum: 12288 }),
  max_runtime_seconds: Type.Integer({ minimum: 5, maximum: 3600 })
});
export type TrainingResourceBudget = Static<typeof TrainingResourceBudgetSchema>;

export const CreateTrainingJobRequestSchema = Type.Object({
  dataset_version_id: Type.String({ minLength: 1 }),
  architecture: TrainingArchitectureSchema,
  model_name: Type.Optional(Type.String({ minLength: 2, maxLength: 100 })),
  hyperparameters: Type.Optional(Type.Partial(TrainingHyperparametersSchema)),
  resource_budget: Type.Optional(Type.Partial(TrainingResourceBudgetSchema)),
  idempotency_key: Type.Optional(Type.String({ minLength: 4, maxLength: 120 })),
  allow_withdrawal_affected_override: Type.Optional(Type.Boolean()),
  override_rationale: Type.Optional(Type.String({ minLength: 4, maxLength: 1000 }))
});
export type CreateTrainingJobRequest = Static<typeof CreateTrainingJobRequestSchema>;

export const TrainingJobSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  dataset_version_id: Type.String(),
  architecture: TrainingArchitectureSchema,
  hyperparameters: Type.Record(Type.String(), Type.Unknown()),
  resource_budget: Type.Record(Type.String(), Type.Unknown()),
  idempotency_key: Type.Union([Type.String(), Type.Null()]),
  state: TrainingJobStateSchema,
  progress_stage: Type.String(),
  progress_percent: Type.Integer({ minimum: 0, maximum: 100 }),
  worker_id: Type.Union([Type.String(), Type.Null()]),
  lease_expires_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  checkpoint_storage_key: Type.Union([Type.String(), Type.Null()]),
  cancel_requested_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  error_code: Type.Union([Type.String(), Type.Null()]),
  error_message: Type.Union([Type.String(), Type.Null()]),
  requested_by_user_id: Type.String(),
  created_at: Type.String({ format: 'date-time' }),
  started_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  finished_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()])
});
export type TrainingJob = Static<typeof TrainingJobSchema>;

export const TrainingRunSchema = Type.Object({
  id: Type.String(),
  training_job_id: Type.String(),
  workspace_id: Type.String(),
  dataset_version_id: Type.String(),
  dataset_snapshot_sha256: Type.String(),
  seed: Type.Integer(),
  backend_used: Type.String(),
  dependency_versions: Type.Record(Type.String(), Type.Unknown()),
  epoch_metrics: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  validation_metrics: Type.Record(Type.String(), Type.Unknown()),
  peak_rss_mb: Type.Union([Type.Number(), Type.Null()]),
  artifact_storage_key: Type.Union([Type.String(), Type.Null()]),
  artifact_sha256: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String({ format: 'date-time' })
});
export type TrainingRun = Static<typeof TrainingRunSchema>;

export const ModelEvaluationSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  model_artifact_id: Type.String(),
  training_run_id: Type.String(),
  dataset_version_id: Type.String(),
  evaluated_split: Type.Union([Type.Literal('val'), Type.Literal('test')]),
  metrics: Type.Record(Type.String(), Type.Unknown()),
  confusion_or_error: Type.Record(Type.String(), Type.Unknown()),
  latency_benchmark: Type.Record(Type.String(), Type.Unknown()),
  evaluated_by_worker_id: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String({ format: 'date-time' })
});
export type ModelEvaluation = Static<typeof ModelEvaluationSchema>;

export const TrustedSigningKeySchema = Type.Object({
  id: Type.String(),
  key_id: Type.String(),
  algorithm: Type.Literal('ed25519'),
  public_key_pem: Type.String(),
  fingerprint_sha256: Type.String(),
  owner_label: Type.String(),
  status: Type.Union([Type.Literal('active'), Type.Literal('revoked')]),
  registered_by_user_id: Type.String(),
  created_at: Type.String({ format: 'date-time' }),
  revoked_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()])
});
export type TrustedSigningKey = Static<typeof TrustedSigningKeySchema>;

export const RegisterSigningKeyRequestSchema = Type.Object({
  key_id: Type.String({ minLength: 2, maxLength: 100 }),
  public_key_pem: Type.String({ minLength: 32, maxLength: 4000 }),
  owner_label: Type.String({ minLength: 2, maxLength: 200 })
});
export type RegisterSigningKeyRequest = Static<typeof RegisterSigningKeyRequestSchema>;

export const AttachModelSignatureRequestSchema = Type.Object({
  signing_key_id: Type.String({ minLength: 1 }),
  signature_b64: Type.String({ minLength: 16, maxLength: 1024 })
});
export type AttachModelSignatureRequest = Static<typeof AttachModelSignatureRequestSchema>;

export const TrainedModelSummarySchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  version: Type.String(),
  framework: Type.String(),
  artifact_kind: ArtifactKindSchema,
  lifecycle_status: ModelLifecycleStatusSchema,
  architecture: Type.Union([Type.String(), Type.Null()]),
  training_run_id: Type.Union([Type.String(), Type.Null()]),
  dataset_version_id: Type.Union([Type.String(), Type.Null()]),
  storage_key: Type.Union([Type.String(), Type.Null()]),
  sha256: Type.String(),
  checksum_intact: Type.Boolean(),
  signature_status: SignatureVerificationStatusSchema,
  signing_key_id: Type.Union([Type.String(), Type.Null()]),
  input_spec: Type.Record(Type.String(), Type.Unknown()),
  output_spec: Type.Record(Type.String(), Type.Unknown()),
  provenance: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String({ format: 'date-time' })
});
export type TrainedModelSummary = Static<typeof TrainedModelSummarySchema>;

export const TrainedModelDetailResponseSchema = Type.Object({
  model: TrainedModelSummarySchema,
  training_run: Type.Union([TrainingRunSchema, Type.Null()]),
  evaluations: Type.Array(ModelEvaluationSchema)
});
export type TrainedModelDetailResponse = Static<typeof TrainedModelDetailResponseSchema>;

export const TrainingJobDetailResponseSchema = Type.Object({
  job: TrainingJobSchema,
  training_run: Type.Union([TrainingRunSchema, Type.Null()]),
  model: Type.Union([TrainedModelSummarySchema, Type.Null()]),
  evaluations: Type.Array(ModelEvaluationSchema)
});
export type TrainingJobDetailResponse = Static<typeof TrainingJobDetailResponseSchema>;

export const WorkerClaimTrainingJobRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 2, maxLength: 120 }),
  lease_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 600 }))
});
export type WorkerClaimTrainingJobRequest = Static<typeof WorkerClaimTrainingJobRequestSchema>;

export const WorkerClaimTrainingJobResponseSchema = Type.Object({
  job: TrainingJobSchema,
  lease_token: Type.String(),
  lease_expires_at: Type.String({ format: 'date-time' }),
  dataset_snapshot_sha256: Type.String()
});
export type WorkerClaimTrainingJobResponse = Static<typeof WorkerClaimTrainingJobResponseSchema>;

export const WorkerTrainingHeartbeatRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 2, maxLength: 120 }),
  lease_token: Type.String({ minLength: 8 }),
  progress_stage: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  progress_percent: Type.Optional(Type.Integer({ minimum: 0, maximum: 100 })),
  lease_seconds: Type.Optional(Type.Integer({ minimum: 5, maximum: 600 }))
});
export type WorkerTrainingHeartbeatRequest = Static<typeof WorkerTrainingHeartbeatRequestSchema>;

export const WorkerCompleteTrainingJobRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 2, maxLength: 120 }),
  lease_token: Type.String({ minLength: 8 }),
  temp_artifact_path: Type.String({ minLength: 1 }),
  temp_checkpoint_path: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  artifact_sha256: Type.String({ minLength: 64, maxLength: 64 }),
  backend_used: Type.String({ minLength: 1 }),
  dependency_versions: Type.Record(Type.String(), Type.Unknown()),
  epoch_metrics: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  validation_metrics: Type.Record(Type.String(), Type.Unknown()),
  test_evaluation: Type.Record(Type.String(), Type.Unknown()),
  val_evaluation: Type.Record(Type.String(), Type.Unknown()),
  peak_rss_mb: Type.Number({ minimum: 0 }),
  input_spec: Type.Record(Type.String(), Type.Unknown()),
  output_spec: Type.Record(Type.String(), Type.Unknown()),
  model_name: Type.Optional(Type.String({ minLength: 2, maxLength: 100 }))
});
export type WorkerCompleteTrainingJobRequest = Static<
  typeof WorkerCompleteTrainingJobRequestSchema
>;

export const WorkerFailTrainingJobRequestSchema = Type.Object({
  worker_id: Type.String({ minLength: 2, maxLength: 120 }),
  lease_token: Type.String({ minLength: 8 }),
  error_code: Type.String({ minLength: 2, maxLength: 80 }),
  error_message: Type.String({ minLength: 1, maxLength: 1000 }),
  cancelled: Type.Optional(Type.Boolean()),
  temp_paths: Type.Optional(Type.Array(Type.String()))
});
export type WorkerFailTrainingJobRequest = Static<typeof WorkerFailTrainingJobRequestSchema>;
