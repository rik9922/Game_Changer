import { type Static, Type } from '@sinclair/typebox';

export const TrainingArchitectureSchema = Type.Union([
  Type.Literal('classical_logreg_features'),
  Type.Literal('classical_mlp_features'),
  Type.Literal('classical_logreg_onnx'),
  Type.Literal('classical_multiscale_mlp_onnx'),
  Type.Literal('compact_conv_image_onnx'),
  Type.Literal('pretrained_mobilenet_v3_small_onnx'),
  Type.Literal('compact_grid_detector_onnx'),
  Type.Literal('compact_unet_instance_seg_onnx'),
  Type.Literal('normal_patch_memory_anomaly_onnx'),
  Type.Literal('compact_visual_regressor_onnx'),
  Type.Literal('transfer_mobilenet_onnx')
]);
export type TrainingArchitecture = Static<typeof TrainingArchitectureSchema>;

export interface TrainingArchitectureDescriptor {
  id: TrainingArchitecture;
  task_type: 'classification' | 'detection' | 'segmentation' | 'anomaly' | 'regression';
  family:
    | 'classical_feature'
    | 'visual_cnn'
    | 'pretrained_backbone'
    | 'visual_detector'
    | 'visual_instance_segmenter'
    | 'patch_memory_anomaly'
    | 'visual_regressor';
  label: string;
  preprocessing_version: string;
  weight_format: 'json' | 'onnx';
  deprecated_alias_of?: TrainingArchitecture;
  requires_local_weights?: boolean;
}

export const UNSUPPORTED_TRAINING_TASK_TYPES: readonly string[] = [];

export const TRAINING_ARCHITECTURE_CATALOGUE: TrainingArchitectureDescriptor[] = [
  {
    id: 'classical_logreg_features',
    task_type: 'classification',
    family: 'classical_feature',
    label: 'Classical 51-D HSV/Quality Logistic Regression (JSON)',
    preprocessing_version: 'p18.hsv_spatial_quality.v1',
    weight_format: 'json'
  },
  {
    id: 'classical_mlp_features',
    task_type: 'classification',
    family: 'classical_feature',
    label: 'Classical 51-D HSV/Quality 2-Layer MLP (JSON)',
    preprocessing_version: 'p18.hsv_spatial_quality.v1',
    weight_format: 'json'
  },
  {
    id: 'classical_logreg_onnx',
    task_type: 'classification',
    family: 'classical_feature',
    label: 'Classical 51-D HSV/Quality Logistic Regression (ONNX)',
    preprocessing_version: 'p18.hsv_spatial_quality.v1',
    weight_format: 'onnx'
  },
  {
    id: 'classical_multiscale_mlp_onnx',
    task_type: 'classification',
    family: 'classical_feature',
    label: 'Classical 115-D Multiscale HSV/RGB/Sobel MLP (ONNX)',
    preprocessing_version: 'p28.multiscale_transfer_features.v1',
    weight_format: 'onnx'
  },
  {
    id: 'compact_conv_image_onnx',
    task_type: 'classification',
    family: 'visual_cnn',
    label: 'Compact 3x64x64 Conv2D-GAP Image Classifier (ONNX)',
    preprocessing_version: 'p35.rgb_tensor_64x64_unit.v1',
    weight_format: 'onnx'
  },
  {
    id: 'pretrained_mobilenet_v3_small_onnx',
    task_type: 'classification',
    family: 'pretrained_backbone',
    label: 'Pretrained MobileNetV3-Small Transfer Classifier (ONNX, local weights)',
    preprocessing_version: 'p35.rgb_tensor_224x224_imagenet.v1',
    weight_format: 'onnx',
    requires_local_weights: true
  },
  {
    id: 'compact_grid_detector_onnx',
    task_type: 'detection',
    family: 'visual_detector',
    label: 'Compact 3x128x128 Anchor-Free Grid Object Detector (ONNX)',
    preprocessing_version: 'p36.rgb_tensor_128x128_unit.v1',
    weight_format: 'onnx'
  },
  {
    id: 'compact_unet_instance_seg_onnx',
    task_type: 'segmentation',
    family: 'visual_instance_segmenter',
    label: 'Compact 3x128x128 Encoder-Decoder Instance Segmenter (ONNX)',
    preprocessing_version: 'p36.rgb_tensor_128x128_unit.v1',
    weight_format: 'onnx'
  },
  {
    id: 'normal_patch_memory_anomaly_onnx',
    task_type: 'anomaly',
    family: 'patch_memory_anomaly',
    label: 'Normal-Only 8x8 Spatial Patch Memory Anomaly Detector (ONNX)',
    preprocessing_version: 'p37.patch_grid_64x64_unit.v1',
    weight_format: 'onnx'
  },
  {
    id: 'compact_visual_regressor_onnx',
    task_type: 'regression',
    family: 'visual_regressor',
    label: 'Compact 3x64x64 Conv2D-GAP Continuous Regressor (ONNX)',
    preprocessing_version: 'p35.rgb_tensor_64x64_unit.v1',
    weight_format: 'onnx'
  },
  {
    id: 'transfer_mobilenet_onnx',
    task_type: 'classification',
    family: 'classical_feature',
    label: 'Deprecated alias -> executes 115-D Multiscale Feature MLP (ONNX)',
    preprocessing_version: 'p28.multiscale_transfer_features.v1',
    weight_format: 'onnx',
    deprecated_alias_of: 'classical_multiscale_mlp_onnx'
  }
];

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
  train_augment: Type.Boolean(),
  batch_size: Type.Optional(Type.Integer({ minimum: 1, maximum: 256 })),
  momentum: Type.Optional(Type.Number({ minimum: 0, maximum: 0.99 })),
  checkpoint_interval: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  conv_channels: Type.Optional(Type.Integer({ minimum: 4, maximum: 32 })),
  pretrained_weights_path: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
  pretrained_weights_sha256: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
  confidence_threshold: Type.Optional(Type.Number({ minimum: 0.01, maximum: 0.99 })),
  nms_iou_threshold: Type.Optional(Type.Number({ minimum: 0.05, maximum: 0.95 })),
  mask_threshold: Type.Optional(Type.Number({ minimum: 0.05, maximum: 0.95 })),
  anomaly_quantile: Type.Optional(Type.Number({ minimum: 0.5, maximum: 0.999 })),
  anomaly_abstain_margin: Type.Optional(Type.Number({ minimum: 0, maximum: 1.0 })),
  regression_range_margin: Type.Optional(Type.Number({ minimum: 0, maximum: 2.0 }))
});
export type TrainingHyperparameters = Static<typeof TrainingHyperparametersSchema>;

export const TrainingResourceBudgetSchema = Type.Object({
  max_memory_mb: Type.Integer({ minimum: 128, maximum: 12288 }),
  max_runtime_seconds: Type.Integer({ minimum: 1, maximum: 3600 })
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
  override_rationale: Type.Optional(Type.String({ minLength: 4, maxLength: 1000 })),
  resume_from_job_id: Type.Optional(Type.String({ minLength: 1 }))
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

export const EvaluationSplitSchema = Type.Union([
  Type.Literal('val'),
  Type.Literal('test'),
  Type.Literal('external'),
  Type.Literal('cross_device'),
  Type.Literal('negative_oos'),
  Type.Literal('robustness')
]);
export type EvaluationSplit = Static<typeof EvaluationSplitSchema>;

export const QualificationStatusSchema = Type.Union([
  Type.Literal('unqualified'),
  Type.Literal('evaluating'),
  Type.Literal('failed_qualification'),
  Type.Literal('qualified')
]);
export type QualificationStatus = Static<typeof QualificationStatusSchema>;

export const QualificationVerdictSchema = Type.Union([
  Type.Literal('not_run'),
  Type.Literal('pass'),
  Type.Literal('fail'),
  Type.Literal('blocked_synthetic_only')
]);
export type QualificationVerdict = Static<typeof QualificationVerdictSchema>;

export const EvaluationThresholdsSchema = Type.Object({
  min_accuracy: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  min_macro_f1: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  max_false_positive_rate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  max_false_negative_rate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  min_selective_accuracy: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  min_robustness_retention: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  max_oos_false_positive_rate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  min_capture_quality_abstention_rate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  max_mae: Type.Optional(Type.Number({ minimum: 0 })),
  min_r2: Type.Optional(Type.Number({ minimum: -10, maximum: 1 })),
  min_auroc: Type.Optional(Type.Number({ minimum: 0, maximum: 1 }))
});
export type EvaluationThresholds = Static<typeof EvaluationThresholdsSchema>;

export const ModelEvaluationProtocolSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  name: Type.String(),
  task_type: Type.String(),
  operating_envelope: Type.Record(Type.String(), Type.Unknown()),
  thresholds: Type.Partial(EvaluationThresholdsSchema),
  require_real_non_synthetic: Type.Boolean(),
  require_cross_device_or_external: Type.Boolean(),
  require_negative_oos: Type.Boolean(),
  protocol_sha256: Type.String(),
  created_by_user_id: Type.String(),
  created_at: Type.String({ format: 'date-time' })
});
export type ModelEvaluationProtocol = Static<typeof ModelEvaluationProtocolSchema>;

export const CreateEvaluationProtocolRequestSchema = Type.Object({
  name: Type.String({ minLength: 2, maxLength: 120 }),
  task_type: Type.String({ minLength: 2, maxLength: 60 }),
  operating_envelope: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  thresholds: Type.Partial(EvaluationThresholdsSchema),
  require_real_non_synthetic: Type.Optional(Type.Boolean()),
  require_cross_device_or_external: Type.Optional(Type.Boolean()),
  require_negative_oos: Type.Optional(Type.Boolean())
});
export type CreateEvaluationProtocolRequest = Static<typeof CreateEvaluationProtocolRequestSchema>;

export const RunIndependentQualificationRequestSchema = Type.Object({
  protocol_id: Type.Optional(Type.String({ minLength: 1 })),
  thresholds: Type.Optional(Type.Partial(EvaluationThresholdsSchema)),
  require_real_non_synthetic: Type.Optional(Type.Boolean()),
  require_cross_device_or_external: Type.Optional(Type.Boolean()),
  require_negative_oos: Type.Optional(Type.Boolean()),
  evaluated_split: Type.Optional(EvaluationSplitSchema),
  dataset_version_id: Type.Optional(Type.String({ minLength: 1 })),
  external_asset_ids: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  negative_oos_asset_ids: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  quality_failure_asset_ids: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
  run_robustness_suite: Type.Optional(Type.Boolean()),
  confidence_threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1 }))
});
export type RunIndependentQualificationRequest = Static<
  typeof RunIndependentQualificationRequestSchema
>;

export const ModelCardSchema = Type.Object({
  schema_version: Type.Literal('p38.model_card.v1'),
  model_id: Type.String(),
  name: Type.String(),
  version: Type.String(),
  architecture: Type.Union([Type.String(), Type.Null()]),
  intended_use: Type.String(),
  non_goals: Type.Array(Type.String()),
  dataset_source: Type.Record(Type.String(), Type.Unknown()),
  dataset_hashes: Type.Record(Type.String(), Type.Unknown()),
  training_configuration: Type.Record(Type.String(), Type.Unknown()),
  weight_provenance: Type.Record(Type.String(), Type.Unknown()),
  evaluation_results: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  known_limitations: Type.Array(Type.String()),
  hardware_requirements: Type.Record(Type.String(), Type.Unknown()),
  licence: Type.Record(Type.String(), Type.Unknown()),
  approval_status: Type.Record(Type.String(), Type.Unknown())
});
export type ModelCard = Static<typeof ModelCardSchema>;

export const ModelEvaluationSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  model_artifact_id: Type.String(),
  training_run_id: Type.Union([Type.String(), Type.Null()]),
  dataset_version_id: Type.Union([Type.String(), Type.Null()]),
  evaluated_split: EvaluationSplitSchema,
  metrics: Type.Record(Type.String(), Type.Unknown()),
  confusion_or_error: Type.Record(Type.String(), Type.Unknown()),
  latency_benchmark: Type.Record(Type.String(), Type.Unknown()),
  evaluation_protocol_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  robustness_report: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  statistical_report: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  failure_cases: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
  qualification_verdict: Type.Optional(QualificationVerdictSchema),
  is_synthetic_only: Type.Optional(Type.Boolean()),
  evaluated_by_worker_id: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String({ format: 'date-time' })
});
export type ModelEvaluation = Static<typeof ModelEvaluationSchema>;

export const ModelQualificationReportSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  model_artifact_id: Type.String(),
  model_sha256: Type.String(),
  protocol_id: Type.Union([Type.String(), Type.Null()]),
  protocol_sha256: Type.String(),
  dataset_version_id: Type.Union([Type.String(), Type.Null()]),
  evaluation_id: Type.Union([Type.String(), Type.Null()]),
  evaluated_split: EvaluationSplitSchema,
  is_synthetic_only: Type.Boolean(),
  acceptance_gate_passed: Type.Boolean(),
  qualification_verdict: QualificationVerdictSchema,
  blocking_reasons: Type.Array(Type.String()),
  statistical_report: Type.Record(Type.String(), Type.Unknown()),
  robustness_report: Type.Record(Type.String(), Type.Unknown()),
  failure_cases: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  model_card_snapshot: Type.Record(Type.String(), Type.Unknown()),
  created_by_user_id: Type.String(),
  created_at: Type.String({ format: 'date-time' })
});
export type ModelQualificationReport = Static<typeof ModelQualificationReportSchema>;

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
  qualification_status: Type.Optional(QualificationStatusSchema),
  qualification_protocol_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  qualification_summary: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  model_card: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  created_at: Type.String({ format: 'date-time' })
});
export type TrainedModelSummary = Static<typeof TrainedModelSummarySchema>;

export const TrainedModelDetailResponseSchema = Type.Object({
  model: TrainedModelSummarySchema,
  training_run: Type.Union([TrainingRunSchema, Type.Null()]),
  evaluations: Type.Array(ModelEvaluationSchema),
  qualification_reports: Type.Optional(Type.Array(ModelQualificationReportSchema)),
  model_card: Type.Optional(Type.Union([ModelCardSchema, Type.Null()]))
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
  temp_checkpoint_path: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  temp_paths: Type.Optional(Type.Array(Type.String()))
});
export type WorkerFailTrainingJobRequest = Static<typeof WorkerFailTrainingJobRequestSchema>;
