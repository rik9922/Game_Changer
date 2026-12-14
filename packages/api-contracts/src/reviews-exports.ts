import { type Static, Type } from '@sinclair/typebox';

export const AnnotationKindSchema = Type.Union([
  Type.Literal('comment'),
  Type.Literal('region'),
  Type.Literal('finding_note')
]);
export type AnnotationKind = Static<typeof AnnotationKindSchema>;

export const AnnotationStatusSchema = Type.Union([Type.Literal('open'), Type.Literal('resolved')]);
export type AnnotationStatus = Static<typeof AnnotationStatusSchema>;

export const CreateAnnotationRequestSchema = Type.Object({
  kind: AnnotationKindSchema,
  body: Type.String({ minLength: 1, maxLength: 2000 }),
  media_asset_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  geometry: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});
export type CreateAnnotationRequest = Static<typeof CreateAnnotationRequestSchema>;

export const PatchAnnotationRequestSchema = Type.Object({
  expected_revision: Type.Integer({ minimum: 1 }),
  body: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
  status: Type.Optional(AnnotationStatusSchema),
  geometry: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});
export type PatchAnnotationRequest = Static<typeof PatchAnnotationRequestSchema>;

export const AnnotationRecordSchema = Type.Object({
  id: Type.String(),
  result_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  media_asset_id: Type.Union([Type.String(), Type.Null()]),
  author_user_id: Type.String(),
  kind: AnnotationKindSchema,
  body: Type.String(),
  geometry: Type.Record(Type.String(), Type.Unknown()),
  status: AnnotationStatusSchema,
  resolved_by_user_id: Type.Union([Type.String(), Type.Null()]),
  resolved_at: Type.Union([Type.String(), Type.Null()]),
  revision: Type.Integer(),
  created_at: Type.String(),
  updated_at: Type.String()
});
export type AnnotationRecord = Static<typeof AnnotationRecordSchema>;

export const AnnotationListResponseSchema = Type.Object({
  annotations: Type.Array(AnnotationRecordSchema)
});
export type AnnotationListResponse = Static<typeof AnnotationListResponseSchema>;

export const ReviewDecisionSchema = Type.Union([
  Type.Literal('approved'),
  Type.Literal('rejected'),
  Type.Literal('reanalysis_requested')
]);
export type ReviewDecision = Static<typeof ReviewDecisionSchema>;

export const CreateReviewRequestSchema = Type.Object({
  decision: ReviewDecisionSchema,
  rationale: Type.String({ minLength: 3, maxLength: 2000 }),
  evidence_refs: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown())))
});
export type CreateReviewRequest = Static<typeof CreateReviewRequestSchema>;

export const ReviewRecordSchema = Type.Object({
  id: Type.String(),
  result_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  reviewer_user_id: Type.String(),
  decision: ReviewDecisionSchema,
  rationale: Type.String(),
  evidence_refs: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  provenance_snapshot_sha256: Type.String(),
  revision: Type.Integer(),
  created_at: Type.String()
});
export type ReviewRecord = Static<typeof ReviewRecordSchema>;

export const ReviewListResponseSchema = Type.Object({
  reviews: Type.Array(ReviewRecordSchema),
  latest_decision: Type.Union([ReviewDecisionSchema, Type.Null()]),
  official_status: Type.Union([Type.Literal('pending_review'), ReviewDecisionSchema])
});
export type ReviewListResponse = Static<typeof ReviewListResponseSchema>;

export const SourceMediaProvenanceSchema = Type.Object({
  media_asset_id: Type.String(),
  role: Type.String(),
  original_filename: Type.String(),
  mime_type: Type.String(),
  byte_size: Type.Integer(),
  recorded_sha256: Type.String(),
  live_sha256: Type.Union([Type.String(), Type.Null()]),
  integrity_status: Type.Union([
    Type.Literal('verified'),
    Type.Literal('mismatch'),
    Type.Literal('missing'),
    Type.Literal('purged_by_owner_exception')
  ]),
  verification_status: Type.Optional(Type.String()),
  purge_exception_reason: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  quality_assessment: Type.Optional(
    Type.Union([
      Type.Object({
        id: Type.String(),
        quality_profile_id: Type.String(),
        quality_profile_version: Type.Integer(),
        quality_profile_sha256: Type.String(),
        verdict: Type.String()
      }),
      Type.Null()
    ])
  ),
  restoration_run: Type.Optional(
    Type.Union([
      Type.Object({
        id: Type.String(),
        restoration_profile_id: Type.String(),
        restoration_profile_version: Type.Integer(),
        restoration_profile_sha256: Type.String(),
        allowed_for_quantitative_measurement: Type.Boolean(),
        output_derivative_id: Type.Union([Type.String(), Type.Null()]),
        caution_flags: Type.Array(Type.String())
      }),
      Type.Null()
    ])
  ),
  captured_at: Type.Union([Type.String(), Type.Null()]),
  width: Type.Union([Type.Integer(), Type.Null()]),
  height: Type.Union([Type.Integer(), Type.Null()]),
  device_id: Type.Union([Type.String(), Type.Null()]),
  capture_context: Type.Record(Type.String(), Type.Unknown())
});
export type SourceMediaProvenance = Static<typeof SourceMediaProvenanceSchema>;

export const ResultProvenanceManifestSchema = Type.Object({
  provenance_version: Type.String(),
  provenance_sha256: Type.String(),
  generated_at: Type.String(),
  redacted: Type.Boolean(),
  result: Type.Object({
    id: Type.String(),
    job_id: Type.String(),
    workspace_id: Type.String(),
    project_id: Type.String(),
    schema_version: Type.String(),
    status: Type.String(),
    created_at: Type.String()
  }),
  job: Type.Object({
    id: Type.String(),
    task_pack_id: Type.String(),
    task_pack_version: Type.String(),
    task_pack_version_id: Type.Union([Type.String(), Type.Null()]),
    manifest_sha256: Type.Union([Type.String(), Type.Null()]),
    worker_id: Type.Union([Type.String(), Type.Null()]),
    parameters: Type.Record(Type.String(), Type.Unknown()),
    execution: Type.Record(Type.String(), Type.Unknown()),
    created_at: Type.String(),
    started_at: Type.Union([Type.String(), Type.Null()]),
    finished_at: Type.Union([Type.String(), Type.Null()])
  }),
  task_pack: Type.Union([
    Type.Object({
      task_pack_id: Type.String(),
      version: Type.String(),
      manifest_sha256: Type.String(),
      licence: Type.Record(Type.String(), Type.Unknown())
    }),
    Type.Null()
  ]),
  source_media: Type.Array(SourceMediaProvenanceSchema),
  all_source_media_verified: Type.Boolean(),
  calibrations: Type.Array(
    Type.Object({
      id: Type.String(),
      name: Type.String(),
      version: Type.Integer(),
      method: Type.String(),
      camera_model: Type.Union([Type.String(), Type.Null()]),
      status: Type.String()
    })
  ),
  measurement_summary: Type.Object({
    count: Type.Integer(),
    validated_count: Type.Integer(),
    uncalibrated_count: Type.Integer(),
    invalid_count: Type.Integer()
  }),
  human_layer: Type.Object({
    annotations_count: Type.Integer(),
    open_annotations_count: Type.Integer(),
    corrections_count: Type.Integer(),
    net_count_delta: Type.Integer(),
    net_foreign_count_delta: Type.Integer(),
    latest_review: Type.Union([ReviewRecordSchema, Type.Null()]),
    review_history_count: Type.Integer(),
    original_result_immutable: Type.Literal(true)
  }),
  model_deployment: Type.Optional(
    Type.Union([
      Type.Object({
        model_deployment_id: Type.Union([Type.String(), Type.Null()]),
        model_artifact_id: Type.String(),
        model_artifact_kind: Type.Union([Type.String(), Type.Null()]),
        model_name: Type.Union([Type.String(), Type.Null()]),
        model_version: Type.Union([Type.String(), Type.Null()]),
        model_sha256: Type.Union([Type.String(), Type.Null()]),
        model_signature_status: Type.Union([Type.String(), Type.Null()]),
        training_run_id: Type.Union([Type.String(), Type.Null()]),
        dataset_version_id: Type.Union([Type.String(), Type.Null()]),
        dataset_name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        dataset_version: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
        dataset_snapshot_sha256: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        qualification_verdict: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        model_licence: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
      }),
      Type.Null()
    ])
  ),
  sample_identification: Type.Optional(
    Type.Object({
      sample_id: Type.Union([Type.String(), Type.Null()]),
      specimen_id: Type.Union([Type.String(), Type.Null()]),
      batch_id: Type.Union([Type.String(), Type.Null()]),
      material_name: Type.Union([Type.String(), Type.Null()]),
      project_name: Type.Union([Type.String(), Type.Null()]),
      workspace_name: Type.Union([Type.String(), Type.Null()])
    })
  ),
  algorithm_or_model: Type.Optional(
    Type.Object({
      kind: Type.String(),
      name: Type.String(),
      version: Type.String(),
      sha256: Type.Union([Type.String(), Type.Null()]),
      licence: Type.Record(Type.String(), Type.Unknown())
    })
  )
});
export type ResultProvenanceManifest = Static<typeof ResultProvenanceManifestSchema>;

export const ExportFormatSchema = Type.Union([
  Type.Literal('json'),
  Type.Literal('csv'),
  Type.Literal('html'),
  Type.Literal('pdf'),
  Type.Literal('overlay_png')
]);
export type ExportFormat = Static<typeof ExportFormatSchema>;

export const CreateExportRequestSchema = Type.Object({
  result_id: Type.String({ minLength: 1 }),
  format: ExportFormatSchema,
  redact_sensitive_metadata: Type.Optional(Type.Boolean()),
  include_annotations: Type.Optional(Type.Boolean()),
  include_corrections: Type.Optional(Type.Boolean()),
  include_reviews: Type.Optional(Type.Boolean())
});
export type CreateExportRequest = Static<typeof CreateExportRequestSchema>;

export const ExportArtifactSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  result_id: Type.String(),
  requested_by_user_id: Type.String(),
  format: ExportFormatSchema,
  redacted: Type.Boolean(),
  mime_type: Type.String(),
  byte_size: Type.Integer(),
  sha256: Type.String(),
  manifest: Type.Record(Type.String(), Type.Unknown()),
  download_path: Type.String(),
  created_at: Type.String()
});
export type ExportArtifact = Static<typeof ExportArtifactSchema>;

export const ExportArtifactListResponseSchema = Type.Object({
  exports: Type.Array(ExportArtifactSchema)
});
export type ExportArtifactListResponse = Static<typeof ExportArtifactListResponseSchema>;

export const ResultComparisonSummarySchema = Type.Object({
  result_id: Type.String(),
  job_id: Type.String(),
  task_pack_id: Type.String(),
  task_pack_version: Type.String(),
  status: Type.String(),
  created_at: Type.String(),
  latest_review_decision: Type.Union([ReviewDecisionSchema, Type.Null()]),
  correction_count: Type.Integer(),
  net_count_delta: Type.Integer(),
  net_foreign_count_delta: Type.Integer(),
  annotations_count: Type.Integer(),
  particle_count: Type.Union([Type.Number(), Type.Null()]),
  adjusted_particle_count: Type.Union([Type.Number(), Type.Null()]),
  foreign_object_count: Type.Union([Type.Number(), Type.Null()]),
  adjusted_foreign_object_count: Type.Union([Type.Number(), Type.Null()]),
  calibrated_median_diameter_mm: Type.Union([Type.Number(), Type.Null()]),
  measurement_count: Type.Integer(),
  source_media_sha256s: Type.Array(Type.String())
});
export type ResultComparisonSummary = Static<typeof ResultComparisonSummarySchema>;

export const ResultComparisonResponseSchema = Type.Object({
  project_id: Type.String(),
  left: ResultComparisonSummarySchema,
  right: ResultComparisonSummarySchema,
  diff: Type.Object({
    same_task_pack: Type.Boolean(),
    same_source_media: Type.Boolean(),
    particle_count_delta: Type.Union([Type.Number(), Type.Null()]),
    adjusted_particle_count_delta: Type.Union([Type.Number(), Type.Null()]),
    foreign_object_count_delta: Type.Union([Type.Number(), Type.Null()]),
    median_diameter_mm_delta: Type.Union([Type.Number(), Type.Null()])
  })
});
export type ResultComparisonResponse = Static<typeof ResultComparisonResponseSchema>;
