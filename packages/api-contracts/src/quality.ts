import { type Static, Type } from '@sinclair/typebox';

export const QualityVerdictSchema = Type.Union([
  Type.Literal('pass'),
  Type.Literal('warn'),
  Type.Literal('fail')
]);
export type QualityVerdict = Static<typeof QualityVerdictSchema>;

export const ProfileStatusSchema = Type.Union([Type.Literal('active'), Type.Literal('deprecated')]);
export type ProfileStatus = Static<typeof ProfileStatusSchema>;

export const RestorationRunStatusSchema = Type.Union([
  Type.Literal('queued'),
  Type.Literal('processing'),
  Type.Literal('succeeded'),
  Type.Literal('failed'),
  Type.Literal('cancelled')
]);
export type RestorationRunStatus = Static<typeof RestorationRunStatusSchema>;

export const RestorationOperationSchema = Type.Union([
  Type.Literal('denoise_bilateral'),
  Type.Literal('denoise_nlm'),
  Type.Literal('clahe_contrast'),
  Type.Literal('unsharp_mask'),
  Type.Literal('illumination_normalize'),
  Type.Literal('white_balance_grayworld')
]);
export type RestorationOperation = Static<typeof RestorationOperationSchema>;

export const QualityProfileSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.Union([Type.String(), Type.Null()]),
  task_pack_id: Type.String(),
  task_pack_version_id: Type.Union([Type.String(), Type.Null()]),
  name: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  thresholds: Type.Record(Type.String(), Type.Unknown()),
  profile_sha256: Type.String(),
  status: ProfileStatusSchema,
  created_by_user_id: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String()
});
export type QualityProfile = Static<typeof QualityProfileSchema>;

export const CreateQualityProfileRequestSchema = Type.Object({
  workspace_id: Type.String({ minLength: 1 }),
  task_pack_id: Type.String({ minLength: 1, maxLength: 80 }),
  task_pack_version_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  name: Type.String({ minLength: 2, maxLength: 100 }),
  thresholds: Type.Record(Type.String(), Type.Number())
});
export type CreateQualityProfileRequest = Static<typeof CreateQualityProfileRequestSchema>;

export const QualityProfileListResponseSchema = Type.Object({
  profiles: Type.Array(QualityProfileSchema)
});
export type QualityProfileListResponse = Static<typeof QualityProfileListResponseSchema>;

export const RestorationProfileSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.Union([Type.String(), Type.Null()]),
  name: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  operations_schema: Type.Record(Type.String(), Type.Unknown()),
  allowed_for_quantitative_measurement: Type.Boolean(),
  validation_evidence: Type.Record(Type.String(), Type.Unknown()),
  profile_sha256: Type.String(),
  status: ProfileStatusSchema,
  created_by_user_id: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String()
});
export type RestorationProfile = Static<typeof RestorationProfileSchema>;

export const CreateRestorationProfileRequestSchema = Type.Object({
  workspace_id: Type.String({ minLength: 1 }),
  name: Type.String({ minLength: 2, maxLength: 100 }),
  operations: Type.Array(RestorationOperationSchema, { minItems: 1, maxItems: 5 }),
  default_parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  allowed_for_quantitative_measurement: Type.Optional(Type.Boolean()),
  validation_evidence: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});
export type CreateRestorationProfileRequest = Static<typeof CreateRestorationProfileRequestSchema>;

export const RestorationProfileListResponseSchema = Type.Object({
  profiles: Type.Array(RestorationProfileSchema)
});
export type RestorationProfileListResponse = Static<typeof RestorationProfileListResponseSchema>;

export const QualityAssessmentWarningSchema = Type.Object({
  code: Type.String(),
  severity: Type.Union([Type.Literal('warn'), Type.Literal('fail')]),
  metric: Type.String(),
  observed: Type.Number(),
  threshold: Type.Number(),
  message: Type.String()
});
export type QualityAssessmentWarning = Static<typeof QualityAssessmentWarningSchema>;

export const QualityAssessmentRecommendationSchema = Type.Object({
  action: Type.String(),
  reason: Type.String(),
  suggested_restoration_profile: Type.Optional(Type.Union([Type.String(), Type.Null()]))
});
export type QualityAssessmentRecommendation = Static<typeof QualityAssessmentRecommendationSchema>;

export const QualityAssessmentSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  asset_id: Type.String(),
  derivative_id: Type.Union([Type.String(), Type.Null()]),
  quality_profile_id: Type.String(),
  quality_profile_version: Type.Integer({ minimum: 1 }),
  quality_profile_sha256: Type.String(),
  verdict: QualityVerdictSchema,
  metrics: Type.Record(Type.String(), Type.Unknown()),
  warnings: Type.Array(QualityAssessmentWarningSchema),
  recommendations: Type.Array(QualityAssessmentRecommendationSchema),
  assessment_version: Type.String(),
  requested_by_user_id: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String()
});
export type QualityAssessment = Static<typeof QualityAssessmentSchema>;

export const RunQualityAssessmentRequestSchema = Type.Object({
  quality_profile_id: Type.String({ minLength: 1 }),
  derivative_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()]))
});
export type RunQualityAssessmentRequest = Static<typeof RunQualityAssessmentRequestSchema>;

export const QualityAssessmentListResponseSchema = Type.Object({
  assessments: Type.Array(QualityAssessmentSchema)
});
export type QualityAssessmentListResponse = Static<typeof QualityAssessmentListResponseSchema>;

export const RestorationRunSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  source_asset_id: Type.String(),
  output_derivative_id: Type.Union([Type.String(), Type.Null()]),
  restoration_profile_id: Type.String(),
  restoration_profile_version: Type.Integer({ minimum: 1 }),
  restoration_profile_sha256: Type.String(),
  allowed_for_quantitative_measurement: Type.Boolean(),
  parameters: Type.Record(Type.String(), Type.Unknown()),
  algorithm_version: Type.String(),
  caution_flags: Type.Array(Type.String()),
  status: RestorationRunStatusSchema,
  requested_by_user_id: Type.Union([Type.String(), Type.Null()]),
  error_code: Type.Union([Type.String(), Type.Null()]),
  error_message: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String(),
  finished_at: Type.Union([Type.String(), Type.Null()])
});
export type RestorationRun = Static<typeof RestorationRunSchema>;

export const RunRestorationRequestSchema = Type.Object({
  restoration_profile_id: Type.String({ minLength: 1 }),
  parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});
export type RunRestorationRequest = Static<typeof RunRestorationRequestSchema>;

export const RestorationRunListResponseSchema = Type.Object({
  runs: Type.Array(RestorationRunSchema)
});
export type RestorationRunListResponse = Static<typeof RestorationRunListResponseSchema>;
