import { type Static, Type } from '@sinclair/typebox';
import { Point2DSchema } from './calibration.js';

export const AuthorizationScopeTypeSchema = Type.Union([
  Type.Literal('asset'),
  Type.Literal('project'),
  Type.Literal('capture_session')
]);
export type AuthorizationScopeType = Static<typeof AuthorizationScopeTypeSchema>;

export const AuthorizationStatusSchema = Type.Union([
  Type.Literal('active'),
  Type.Literal('withdrawn'),
  Type.Literal('expired')
]);
export type AuthorizationStatus = Static<typeof AuthorizationStatusSchema>;

export const TrainingAuthorizationSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  scope_type: AuthorizationScopeTypeSchema,
  target_asset_id: Type.Union([Type.String(), Type.Null()]),
  target_project_id: Type.Union([Type.String(), Type.Null()]),
  target_capture_session_id: Type.Union([Type.String(), Type.Null()]),
  authorized_basis: Type.String(),
  source_reference: Type.String(),
  allowed_purposes: Type.Array(Type.String()),
  supersedes_authorization_id: Type.Union([Type.String(), Type.Null()]),
  granted_by_user_id: Type.String(),
  granted_at: Type.String({ format: 'date-time' }),
  expires_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  status: AuthorizationStatusSchema,
  withdrawn_by_user_id: Type.Union([Type.String(), Type.Null()]),
  withdrawn_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  withdrawal_reason: Type.Union([Type.String(), Type.Null()])
});
export type TrainingAuthorization = Static<typeof TrainingAuthorizationSchema>;

export const CreateTrainingAuthorizationRequestSchema = Type.Object({
  scope_type: AuthorizationScopeTypeSchema,
  target_asset_id: Type.Optional(Type.String({ minLength: 1 })),
  target_project_id: Type.Optional(Type.String({ minLength: 1 })),
  target_capture_session_id: Type.Optional(Type.String({ minLength: 1 })),
  authorized_basis: Type.String({ minLength: 2, maxLength: 200 }),
  source_reference: Type.String({ minLength: 2, maxLength: 500 }),
  allowed_purposes: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
  supersedes_authorization_id: Type.Optional(Type.String({ minLength: 1 })),
  expires_at: Type.Optional(Type.Union([Type.String({ format: 'date-time' }), Type.Null()]))
});
export type CreateTrainingAuthorizationRequest = Static<
  typeof CreateTrainingAuthorizationRequestSchema
>;

export const WithdrawTrainingAuthorizationRequestSchema = Type.Object({
  withdrawal_reason: Type.String({ minLength: 2, maxLength: 1000 })
});
export type WithdrawTrainingAuthorizationRequest = Static<
  typeof WithdrawTrainingAuthorizationRequestSchema
>;

export const TrainingAuthorizationResolutionSchema = Type.Object({
  authorized: Type.Boolean(),
  decision_reason: Type.String(),
  winning_authorization_id: Type.Union([Type.String(), Type.Null()]),
  winning_scope_type: Type.Union([AuthorizationScopeTypeSchema, Type.Null()]),
  blocking_withdrawal_id: Type.Union([Type.String(), Type.Null()]),
  preconditions_met: Type.Boolean(),
  precondition_failures: Type.Array(Type.String())
});
export type TrainingAuthorizationResolution = Static<typeof TrainingAuthorizationResolutionSchema>;

export const TrainingEligibilityStatusSchema = Type.Union([
  Type.Literal('not_evaluated'),
  Type.Literal('not_eligible'),
  Type.Literal('candidate'),
  Type.Literal('awaiting_annotation'),
  Type.Literal('awaiting_verification'),
  Type.Literal('approved'),
  Type.Literal('excluded'),
  Type.Literal('withdrawn')
]);
export type TrainingEligibilityStatus = Static<typeof TrainingEligibilityStatusSchema>;

export const TrainingEligibilityRecordSchema = Type.Object({
  id: Type.String(),
  asset_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  authorization_id: Type.Union([Type.String(), Type.Null()]),
  status: TrainingEligibilityStatusSchema,
  reason: Type.String(),
  changed_by_user_id: Type.Union([Type.String(), Type.Null()]),
  updated_at: Type.String({ format: 'date-time' })
});
export type TrainingEligibilityRecord = Static<typeof TrainingEligibilityRecordSchema>;

export const AnnotationTypeSchema = Type.Union([
  Type.Literal('classification'),
  Type.Literal('bbox'),
  Type.Literal('polygon'),
  Type.Literal('instance_mask'),
  Type.Literal('semantic_mask'),
  Type.Literal('landmark'),
  Type.Literal('quality_label'),
  Type.Literal('anomaly_label'),
  Type.Literal('regression_target')
]);
export type AnnotationType = Static<typeof AnnotationTypeSchema>;

export const AnnotationSourceOriginSchema = Type.Union([
  Type.Literal('human'),
  Type.Literal('human_corrected'),
  Type.Literal('model_prediction')
]);
export type AnnotationSourceOrigin = Static<typeof AnnotationSourceOriginSchema>;

export const AnnotationVerificationStatusSchema = Type.Union([
  Type.Literal('draft'),
  Type.Literal('verified'),
  Type.Literal('approved'),
  Type.Literal('rejected')
]);
export type AnnotationVerificationStatus = Static<typeof AnnotationVerificationStatusSchema>;

export const AssetAnnotationSchema = Type.Object({
  id: Type.String(),
  asset_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  annotation_type: AnnotationTypeSchema,
  source_origin: AnnotationSourceOriginSchema,
  verification_status: AnnotationVerificationStatusSchema,
  current_version: Type.Integer({ minimum: 1 }),
  latest_version_id: Type.Union([Type.String(), Type.Null()]),
  payload: Type.Record(Type.String(), Type.Unknown()),
  payload_sha256: Type.String(),
  author_user_id: Type.String(),
  verified_by_user_id: Type.Union([Type.String(), Type.Null()]),
  verified_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  created_at: Type.String({ format: 'date-time' }),
  updated_at: Type.String({ format: 'date-time' })
});
export type AssetAnnotation = Static<typeof AssetAnnotationSchema>;

export const CreateAssetAnnotationRequestSchema = Type.Object({
  annotation_type: AnnotationTypeSchema,
  source_origin: Type.Optional(AnnotationSourceOriginSchema),
  payload: Type.Record(Type.String(), Type.Unknown())
});
export type CreateAssetAnnotationRequest = Static<typeof CreateAssetAnnotationRequestSchema>;

export const UpdateAnnotationVerificationRequestSchema = Type.Object({
  verification_status: Type.Union([
    Type.Literal('verified'),
    Type.Literal('approved'),
    Type.Literal('rejected')
  ])
});
export type UpdateAnnotationVerificationRequest = Static<
  typeof UpdateAnnotationVerificationRequestSchema
>;

export const GroupingSourceSchema = Type.Union([
  Type.Literal('specimen'),
  Type.Literal('scene'),
  Type.Literal('session_device_window'),
  Type.Literal('curator_override')
]);
export type GroupingSource = Static<typeof GroupingSourceSchema>;

export const MediaAcquisitionGroupSchema = Type.Object({
  asset_id: Type.String(),
  workspace_id: Type.String(),
  specimen_id: Type.Union([Type.String(), Type.Null()]),
  scene_id: Type.Union([Type.String(), Type.Null()]),
  site_id: Type.Union([Type.String(), Type.Null()]),
  acquisition_group_key: Type.String(),
  grouping_source: GroupingSourceSchema,
  updated_by_user_id: Type.Union([Type.String(), Type.Null()]),
  updated_at: Type.String({ format: 'date-time' })
});
export type MediaAcquisitionGroup = Static<typeof MediaAcquisitionGroupSchema>;

export const UpsertAcquisitionGroupRequestSchema = Type.Object({
  specimen_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  batch_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  scene_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  site_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  acquisition_group_key: Type.Optional(Type.String({ minLength: 1 })),
  grouping_source: Type.Optional(GroupingSourceSchema)
});
export type UpsertAcquisitionGroupRequest = Static<typeof UpsertAcquisitionGroupRequestSchema>;

export const DatasetProblemTypeSchema = Type.Union([
  Type.Literal('classification'),
  Type.Literal('detection'),
  Type.Literal('segmentation'),
  Type.Literal('quality'),
  Type.Literal('regression'),
  Type.Literal('anomaly')
]);
export type DatasetProblemType = Static<typeof DatasetProblemTypeSchema>;

export const DatasetSplitSchema = Type.Union([
  Type.Literal('train'),
  Type.Literal('val'),
  Type.Literal('test')
]);
export type DatasetSplit = Static<typeof DatasetSplitSchema>;

export const DatasetVersionStatusSchema = Type.Union([
  Type.Literal('draft'),
  Type.Literal('published'),
  Type.Literal('archived')
]);
export type DatasetVersionStatus = Static<typeof DatasetVersionStatusSchema>;

export const DatasetComplianceStateSchema = Type.Union([
  Type.Literal('clean'),
  Type.Literal('withdrawal_affected'),
  Type.Literal('retraining_recommended'),
  Type.Literal('superseded')
]);
export type DatasetComplianceState = Static<typeof DatasetComplianceStateSchema>;

export const NearDuplicateResolutionStatusSchema = Type.Union([
  Type.Literal('unresolved'),
  Type.Literal('confirmed_same_group'),
  Type.Literal('confirmed_distinct')
]);
export type NearDuplicateResolutionStatus = Static<typeof NearDuplicateResolutionStatusSchema>;

export const TrainingDatasetSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  name: Type.String(),
  problem_type: DatasetProblemTypeSchema,
  description: Type.String(),
  created_by_user_id: Type.String(),
  created_at: Type.String({ format: 'date-time' })
});
export type TrainingDataset = Static<typeof TrainingDatasetSchema>;

export const CreateTrainingDatasetRequestSchema = Type.Object({
  name: Type.String({ minLength: 2, maxLength: 120 }),
  problem_type: DatasetProblemTypeSchema,
  description: Type.Optional(Type.String({ maxLength: 1000 }))
});
export type CreateTrainingDatasetRequest = Static<typeof CreateTrainingDatasetRequestSchema>;

export const SplitConfigSchema = Type.Object({
  train_ratio: Type.Number({ minimum: 0.1, maximum: 0.95 }),
  val_ratio: Type.Number({ minimum: 0, maximum: 0.8 }),
  test_ratio: Type.Number({ minimum: 0, maximum: 0.8 }),
  seed: Type.Integer({ minimum: 0, maximum: 2147483647 }),
  near_duplicate_hamming_threshold: Type.Integer({ minimum: 0, maximum: 64 }),
  require_verified_annotation: Type.Boolean()
});
export type SplitConfig = Static<typeof SplitConfigSchema>;

export const CreateDatasetVersionRequestSchema = Type.Object({
  split_config: Type.Optional(Type.Partial(SplitConfigSchema)),
  asset_ids: Type.Optional(Type.Array(Type.String({ minLength: 1 })))
});
export type CreateDatasetVersionRequest = Static<typeof CreateDatasetVersionRequestSchema>;

export const TrainingDatasetSampleSchema = Type.Object({
  dataset_version_id: Type.String(),
  asset_id: Type.String(),
  input_source_type: Type.Literal('original'),
  asset_sha256: Type.String(),
  annotation_version_id: Type.Union([Type.String(), Type.Null()]),
  annotation_payload_sha256: Type.Union([Type.String(), Type.Null()]),
  authorization_id: Type.Union([Type.String(), Type.Null()]),
  acquisition_group_key: Type.String(),
  split: Type.Union([DatasetSplitSchema, Type.Null()]),
  excluded_reason: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String({ format: 'date-time' })
});
export type TrainingDatasetSample = Static<typeof TrainingDatasetSampleSchema>;

export const NearDuplicateReviewSchema = Type.Object({
  id: Type.String(),
  dataset_version_id: Type.String(),
  left_asset_id: Type.String(),
  right_asset_id: Type.String(),
  metric_name: Type.String(),
  distance_score: Type.Number(),
  details: Type.Record(Type.String(), Type.Unknown()),
  resolution_status: NearDuplicateResolutionStatusSchema,
  reviewed_by_user_id: Type.Union([Type.String(), Type.Null()]),
  reviewed_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  rationale: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String({ format: 'date-time' })
});
export type NearDuplicateReview = Static<typeof NearDuplicateReviewSchema>;

export const ResolveNearDuplicateRequestSchema = Type.Object({
  resolution_status: Type.Union([
    Type.Literal('confirmed_same_group'),
    Type.Literal('confirmed_distinct')
  ]),
  rationale: Type.Optional(Type.String({ maxLength: 1000 }))
});
export type ResolveNearDuplicateRequest = Static<typeof ResolveNearDuplicateRequestSchema>;

export const DatasetComplianceStatusSchema = Type.Object({
  dataset_version_id: Type.String(),
  workspace_id: Type.String(),
  compliance_state: DatasetComplianceStateSchema,
  withdrawn_asset_count: Type.Integer({ minimum: 0 }),
  last_event_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  updated_at: Type.String({ format: 'date-time' })
});
export type DatasetComplianceStatus = Static<typeof DatasetComplianceStatusSchema>;

export const DatasetComplianceEventSchema = Type.Object({
  id: Type.String(),
  dataset_version_id: Type.String(),
  workspace_id: Type.String(),
  event_type: Type.Union([
    Type.Literal('authorization_withdrawn'),
    Type.Literal('asset_purged_by_exception'),
    Type.Literal('compliance_reviewed'),
    Type.Literal('superseded_by_clean_version')
  ]),
  affected_asset_id: Type.Union([Type.String(), Type.Null()]),
  authorization_id: Type.Union([Type.String(), Type.Null()]),
  actor_user_id: Type.Union([Type.String(), Type.Null()]),
  details: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String({ format: 'date-time' })
});
export type DatasetComplianceEvent = Static<typeof DatasetComplianceEventSchema>;

export const TrainingDatasetVersionSchema = Type.Object({
  id: Type.String(),
  dataset_id: Type.String(),
  workspace_id: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  status: DatasetVersionStatusSchema,
  split_config: SplitConfigSchema,
  class_distribution: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
  quality_distribution: Type.Record(Type.String(), Type.Unknown()),
  leakage_audit: Type.Record(Type.String(), Type.Unknown()),
  snapshot_sha256: Type.Union([Type.String(), Type.Null()]),
  published_by_user_id: Type.Union([Type.String(), Type.Null()]),
  published_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  created_at: Type.String({ format: 'date-time' }),
  compliance_status: Type.Union([DatasetComplianceStatusSchema, Type.Null()])
});
export type TrainingDatasetVersion = Static<typeof TrainingDatasetVersionSchema>;

export const DatasetVersionDetailResponseSchema = Type.Object({
  dataset: TrainingDatasetSchema,
  version: TrainingDatasetVersionSchema,
  samples: Type.Array(TrainingDatasetSampleSchema),
  near_duplicate_reviews: Type.Array(NearDuplicateReviewSchema),
  compliance_events: Type.Array(DatasetComplianceEventSchema)
});
export type DatasetVersionDetailResponse = Static<typeof DatasetVersionDetailResponseSchema>;

export const SnapshotIntegrityVerificationSchema = Type.Object({
  dataset_version_id: Type.String(),
  status: DatasetVersionStatusSchema,
  stored_snapshot_sha256: Type.Union([Type.String(), Type.Null()]),
  recomputed_snapshot_sha256: Type.Union([Type.String(), Type.Null()]),
  snapshot_intact: Type.Boolean(),
  compliance_state: Type.Union([DatasetComplianceStateSchema, Type.Null()]),
  withdrawn_asset_count: Type.Integer({ minimum: 0 })
});
export type SnapshotIntegrityVerification = Static<typeof SnapshotIntegrityVerificationSchema>;

export const CocoCategorySchema = Type.Object({
  id: Type.Integer({ minimum: 1 }),
  name: Type.String({ minLength: 1 }),
  supercategory: Type.Optional(Type.String())
});
export type CocoCategory = Static<typeof CocoCategorySchema>;

export const CocoImageSchema = Type.Object({
  id: Type.Integer({ minimum: 1 }),
  file_name: Type.String({ minLength: 1 }),
  width: Type.Integer({ minimum: 1 }),
  height: Type.Integer({ minimum: 1 }),
  asset_id: Type.Optional(Type.String()),
  asset_sha256: Type.Optional(Type.String()),
  split: Type.Optional(DatasetSplitSchema),
  acquisition_group_key: Type.Optional(Type.String())
});
export type CocoImage = Static<typeof CocoImageSchema>;

export const CocoAnnotationSchema = Type.Object({
  id: Type.Integer({ minimum: 1 }),
  image_id: Type.Integer({ minimum: 1 }),
  category_id: Type.Integer({ minimum: 1 }),
  bbox: Type.Optional(Type.Array(Type.Number(), { minItems: 4, maxItems: 4 })),
  segmentation: Type.Optional(Type.Array(Type.Array(Type.Number()))),
  keypoints: Type.Optional(Type.Array(Type.Number())),
  area: Type.Optional(Type.Number({ minimum: 0 })),
  iscrowd: Type.Optional(Type.Union([Type.Literal(0), Type.Literal(1)])),
  annotation_version_id: Type.Optional(Type.String()),
  source_origin: Type.Optional(AnnotationSourceOriginSchema)
});
export type CocoAnnotation = Static<typeof CocoAnnotationSchema>;

export const CocoDatasetBundleSchema = Type.Object({
  info: Type.Object({
    description: Type.String(),
    version: Type.String(),
    dataset_id: Type.String(),
    dataset_version_id: Type.String(),
    dataset_status: DatasetVersionStatusSchema,
    snapshot_sha256: Type.Union([Type.String(), Type.Null()]),
    date_created: Type.String()
  }),
  licenses: Type.Array(
    Type.Object({
      id: Type.Integer({ minimum: 1 }),
      name: Type.String(),
      url: Type.Optional(Type.String())
    })
  ),
  categories: Type.Array(CocoCategorySchema),
  images: Type.Array(CocoImageSchema),
  annotations: Type.Array(CocoAnnotationSchema)
});
export type CocoDatasetBundle = Static<typeof CocoDatasetBundleSchema>;

export const CocoImportRequestSchema = Type.Object({
  coco: Type.Object({
    categories: Type.Array(CocoCategorySchema, { minItems: 1, maxItems: 500 }),
    images: Type.Array(CocoImageSchema, { minItems: 1, maxItems: 5000 }),
    annotations: Type.Array(CocoAnnotationSchema, { maxItems: 50000 })
  }),
  source_origin: Type.Optional(
    Type.Union([Type.Literal('human'), Type.Literal('model_prediction')])
  )
});
export type CocoImportRequest = Static<typeof CocoImportRequestSchema>;

export const CocoImportResponseSchema = Type.Object({
  imported_assets: Type.Integer({ minimum: 0 }),
  staged_annotations: Type.Integer({ minimum: 0 }),
  verification_status: Type.Literal('draft'),
  skipped_filenames: Type.Array(Type.String()),
  skipped_annotations: Type.Integer({ minimum: 0 })
});
export type CocoImportResponse = Static<typeof CocoImportResponseSchema>;

export const OpenCvGrabCutAssistRequestSchema = Type.Object({
  bbox: Type.Object({
    x: Type.Number({ minimum: 0 }),
    y: Type.Number({ minimum: 0 }),
    width: Type.Number({ exclusiveMinimum: 0 }),
    height: Type.Number({ exclusiveMinimum: 0 })
  }),
  iterations: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 }))
});
export type OpenCvGrabCutAssistRequest = Static<typeof OpenCvGrabCutAssistRequestSchema>;

export const OpenCvGrabCutAssistResponseSchema = Type.Object({
  polygon: Type.Array(Point2DSchema, { minItems: 3 }),
  method: Type.Literal('opencv_grabcut'),
  source_origin: Type.Literal('model_prediction'),
  verification_status: Type.Literal('draft'),
  disclaimer: Type.String()
});
export type OpenCvGrabCutAssistResponse = Static<typeof OpenCvGrabCutAssistResponseSchema>;

export const PilotDataSourceSchema = Type.Union([
  Type.Literal('local_camera_capture'),
  Type.Literal('mobile_paired_capture'),
  Type.Literal('local_file_import'),
  Type.Literal('verified_external_dataset')
]);
export type PilotDataSource = Static<typeof PilotDataSourceSchema>;

export const PhysicalReferenceRecordSchema = Type.Object({
  reference_method: Type.Union([
    Type.Literal('manual_physical_tally'),
    Type.Literal('seeded_contaminant_count'),
    Type.Literal('calibrated_reference_instrument'),
    Type.Literal('unrecorded')
  ]),
  expected_particle_count: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
  expected_foreign_count: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
  sample_material: Type.Optional(Type.String({ maxLength: 200 })),
  foreign_object_class: Type.Optional(Type.String({ maxLength: 200 })),
  reference_notes: Type.Optional(Type.String({ maxLength: 1000 }))
});
export type PhysicalReferenceRecord = Static<typeof PhysicalReferenceRecordSchema>;

export const UpdateAssetPilotMetadataRequestSchema = Type.Object({
  specimen_id: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 160 }), Type.Null()])
  ),
  batch_id: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 160 }), Type.Null()])),
  material_name: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 200 }), Type.Null()])
  ),
  scene_id: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 160 }), Type.Null()])),
  acquisition_protocol_id: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 160 }), Type.Null()])
  ),
  physical_reference_record: Type.Optional(
    Type.Union([PhysicalReferenceRecordSchema, Type.Null()])
  ),
  data_source: Type.Optional(Type.Union([PilotDataSourceSchema, Type.Null()])),
  reuse_basis: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 300 }), Type.Null()])
  ),
  is_synthetic_debug: Type.Optional(Type.Boolean())
});
export type UpdateAssetPilotMetadataRequest = Static<typeof UpdateAssetPilotMetadataRequestSchema>;

export const AssetPilotMetadataResponseSchema = Type.Object({
  asset_id: Type.String(),
  specimen_id: Type.Union([Type.String(), Type.Null()]),
  batch_id: Type.Union([Type.String(), Type.Null()]),
  material_name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  scene_id: Type.Union([Type.String(), Type.Null()]),
  capture_session_id: Type.Union([Type.String(), Type.Null()]),
  device_id: Type.Union([Type.String(), Type.Null()]),
  acquisition_protocol_id: Type.Union([Type.String(), Type.Null()]),
  physical_reference_record: Type.Union([PhysicalReferenceRecordSchema, Type.Null()]),
  data_source: Type.Union([PilotDataSourceSchema, Type.Null()]),
  reuse_basis: Type.Union([Type.String(), Type.Null()]),
  is_synthetic_debug: Type.Boolean(),
  capture_quality_status: Type.Union([
    Type.Literal('pass'),
    Type.Literal('warn'),
    Type.Literal('fail'),
    Type.Literal('unassessed')
  ]),
  acquisition_group: MediaAcquisitionGroupSchema
});
export type AssetPilotMetadataResponse = Static<typeof AssetPilotMetadataResponseSchema>;

export const PilotReadinessChecklistItemSchema = Type.Object({
  id: Type.String(),
  label: Type.String(),
  status: Type.Union([
    Type.Literal('pass'),
    Type.Literal('fail'),
    Type.Literal('blocked_external_input')
  ]),
  detail: Type.String()
});
export type PilotReadinessChecklistItem = Static<typeof PilotReadinessChecklistItemSchema>;

export const PilotDatasetReadinessReportSchema = Type.Object({
  project_id: Type.String(),
  pilot_domain: Type.Literal('particle_granular_visual_inspection'),
  protocol_id: Type.Literal('p33.particle_tray.v1'),
  status: Type.Union([
    Type.Literal('incomplete_pending_physical_captures'),
    Type.Literal('ready_for_validation')
  ]),
  summary: Type.Object({
    total_verified_assets: Type.Integer({ minimum: 0 }),
    real_physical_assets: Type.Integer({ minimum: 0 }),
    synthetic_or_unclassified_assets: Type.Integer({ minimum: 0 }),
    distinct_physical_groups: Type.Integer({ minimum: 0 }),
    assets_with_complete_metadata: Type.Integer({ minimum: 0 }),
    assets_with_reference_counts: Type.Integer({ minimum: 0 }),
    assets_with_quality_pass_or_warn: Type.Integer({ minimum: 0 }),
    assets_with_approved_annotations: Type.Integer({ minimum: 0 }),
    authorized_assets: Type.Integer({ minimum: 0 }),
    published_versions_count: Type.Integer({ minimum: 0 }),
    untouched_test_holdout_real_assets: Type.Integer({ minimum: 0 })
  }),
  checklist: Type.Array(PilotReadinessChecklistItemSchema),
  incomplete_asset_ids: Type.Array(Type.String()),
  external_dependency_note: Type.String()
});
export type PilotDatasetReadinessReport = Static<typeof PilotDatasetReadinessReportSchema>;
