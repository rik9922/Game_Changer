import { type Static, Type } from '@sinclair/typebox';

export const Point2DSchema = Type.Object({
  x: Type.Number(),
  y: Type.Number()
});
export type Point2D = Static<typeof Point2DSchema>;

export const CalibrationMethodSchema = Type.Union([
  Type.Literal('checkerboard'),
  Type.Literal('charuco'),
  Type.Literal('reference_scale'),
  Type.Literal('planar_homography')
]);
export type CalibrationMethod = Static<typeof CalibrationMethodSchema>;

export const CalibrationStatusSchema = Type.Union([
  Type.Literal('active'),
  Type.Literal('superseded'),
  Type.Literal('invalid'),
  Type.Literal('revoked')
]);
export type CalibrationStatus = Static<typeof CalibrationStatusSchema>;

export const MeasurementKindSchema = Type.Union([
  Type.Literal('distance'),
  Type.Literal('angle'),
  Type.Literal('area')
]);
export type MeasurementKind = Static<typeof MeasurementKindSchema>;

export const CoordinateSpaceSchema = Type.Union([Type.Literal('pixel'), Type.Literal('planar_mm')]);
export type CoordinateSpace = Static<typeof CoordinateSpaceSchema>;

export const MeasurementCoordinateSystemSchema = Type.Union([
  Type.Literal('pixel_space'),
  Type.Literal('planar_2d'),
  Type.Literal('calibrated_planar'),
  Type.Literal('reconstructed_3d')
]);
export type MeasurementCoordinateSystem = Static<typeof MeasurementCoordinateSystemSchema>;

export const MeasurementValiditySchema = Type.Union([
  Type.Literal('valid'),
  Type.Literal('uncalibrated_pixel_only'),
  Type.Literal('invalid_calibration'),
  Type.Literal('out_of_plane_unsupported'),
  Type.Literal('warning_high_tilt_or_edge'),
  Type.Literal('invalid_unvalidated_restoration')
]);
export type MeasurementValidity = Static<typeof MeasurementValiditySchema>;

export const CreateCalibrationProfileRequestSchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 120 }),
  device_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  method: CalibrationMethodSchema,
  camera_model: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  camera_mode: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  parameters: Type.Record(Type.String(), Type.Unknown()),
  reference_target: Type.Record(Type.String(), Type.Unknown()),
  uncertainty: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  valid_until: Type.Optional(Type.Union([Type.String({ format: 'date-time' }), Type.Null()])),
  supersedes_profile_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()]))
});
export type CreateCalibrationProfileRequest = Static<typeof CreateCalibrationProfileRequestSchema>;

export const CalibrationDriftStatusSchema = Type.Union([
  Type.Literal('healthy'),
  Type.Literal('recalibration_due'),
  Type.Literal('drift_warning'),
  Type.Literal('expired')
]);
export type CalibrationDriftStatus = Static<typeof CalibrationDriftStatusSchema>;

export const CalibrationDriftAssessmentSchema = Type.Object({
  drift_status: CalibrationDriftStatusSchema,
  recalibration_recommended: Type.Boolean(),
  age_days: Type.Number(),
  alerts: Type.Array(Type.String())
});
export type CalibrationDriftAssessment = Static<typeof CalibrationDriftAssessmentSchema>;

export const CalibrationProfileSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  device_id: Type.Union([Type.String(), Type.Null()]),
  name: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  supersedes_profile_id: Type.Union([Type.String(), Type.Null()]),
  method: CalibrationMethodSchema,
  camera_model: Type.String(),
  camera_mode: Type.String(),
  parameters: Type.Record(Type.String(), Type.Unknown()),
  reference_target: Type.Record(Type.String(), Type.Unknown()),
  uncertainty: Type.Record(Type.String(), Type.Unknown()),
  valid_from: Type.String(),
  valid_until: Type.Union([Type.String(), Type.Null()]),
  status: CalibrationStatusSchema,
  drift_assessment: Type.Optional(CalibrationDriftAssessmentSchema),
  created_by: Type.String(),
  created_at: Type.String(),
  revoked_at: Type.Union([Type.String(), Type.Null()])
});
export type CalibrationProfile = Static<typeof CalibrationProfileSchema>;

export const CalibrationProfileListResponseSchema = Type.Object({
  profiles: Type.Array(CalibrationProfileSchema)
});
export type CalibrationProfileListResponse = Static<typeof CalibrationProfileListResponseSchema>;

export const CreateMeasurementRequestSchema = Type.Object({
  measurement_kind: MeasurementKindSchema,
  points_px: Type.Array(Point2DSchema, { minItems: 2, maxItems: 64 }),
  media_asset_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  derivative_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  restoration_run_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  result_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  calibration_profile_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  label: Type.Optional(Type.Union([Type.String({ maxLength: 120 }), Type.Null()])),
  out_of_plane: Type.Optional(Type.Boolean()),
  coplanar_verified: Type.Optional(Type.Boolean()),
  pixel_localization_sigma_px: Type.Optional(Type.Number({ minimum: 0.05, maximum: 50 })),
  working_distance_mm: Type.Optional(
    Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()])
  ),
  viewing_angle_deg: Type.Optional(
    Type.Union([Type.Number({ minimum: 0, maximum: 90 }), Type.Null()])
  )
});
export type CreateMeasurementRequest = Static<typeof CreateMeasurementRequestSchema>;

export const MeasurementSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  media_asset_id: Type.Union([Type.String(), Type.Null()]),
  result_id: Type.Union([Type.String(), Type.Null()]),
  calibration_profile_id: Type.Union([Type.String(), Type.Null()]),
  measurement_kind: MeasurementKindSchema,
  label: Type.Union([Type.String(), Type.Null()]),
  value: Type.Number(),
  unit: Type.String(),
  coordinate_space: CoordinateSpaceSchema,
  geometry: Type.Record(Type.String(), Type.Unknown()),
  uncertainty: Type.Record(Type.String(), Type.Unknown()),
  provenance: Type.Record(Type.String(), Type.Unknown()),
  method: Type.String(),
  validity_status: MeasurementValiditySchema,
  warnings: Type.Array(Type.String()),
  created_by: Type.String(),
  created_at: Type.String()
});
export type Measurement = Static<typeof MeasurementSchema>;

export const MeasurementListResponseSchema = Type.Object({
  measurements: Type.Array(MeasurementSchema)
});
export type MeasurementListResponse = Static<typeof MeasurementListResponseSchema>;

export const PhysicalBenchmarkConditionSchema = Type.Union([
  Type.Literal('center'),
  Type.Literal('edge'),
  Type.Literal('perspective_tilt'),
  Type.Literal('multiple_devices'),
  Type.Literal('multiple_distances'),
  Type.Literal('out_of_plane'),
  Type.Literal('degraded_quality'),
  Type.Literal('other')
]);
export type PhysicalBenchmarkCondition = Static<typeof PhysicalBenchmarkConditionSchema>;

export const PhysicalBenchmarkSampleInputSchema = Type.Object({
  sample_id: Type.String({ minLength: 1, maxLength: 120 }),
  condition: PhysicalBenchmarkConditionSchema,
  repeat_group: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  measured_mm: Type.Optional(Type.Union([Type.Number({ minimum: 0 }), Type.Null()])),
  ground_truth_caliper_mm: Type.Optional(
    Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()])
  ),
  uncertainty_mm: Type.Optional(Type.Union([Type.Number({ minimum: 0 }), Type.Null()])),
  invalid_calibration_expected: Type.Optional(Type.Boolean()),
  invalid_calibration_rejected: Type.Optional(Type.Boolean()),
  device_id: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  working_distance_mm: Type.Optional(Type.Number({ exclusiveMinimum: 0 }))
});
export type PhysicalBenchmarkSampleInput = Static<typeof PhysicalBenchmarkSampleInputSchema>;

export const PhysicalCalibrationBenchmarkRequestSchema = Type.Object({
  calibration_profile_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  synthetic_only: Type.Boolean(),
  tolerance_abs_mm: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
  tolerance_rel_pct: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
  samples: Type.Array(PhysicalBenchmarkSampleInputSchema, { minItems: 1, maxItems: 500 })
});
export type PhysicalCalibrationBenchmarkRequest = Static<
  typeof PhysicalCalibrationBenchmarkRequestSchema
>;

export const PhysicalCalibrationConditionMetricsSchema = Type.Object({
  sample_count: Type.Integer({ minimum: 0 }),
  valid_measurement_count: Type.Integer({ minimum: 0 }),
  mae_mm: Type.Union([Type.Number(), Type.Null()]),
  rmse_mm: Type.Union([Type.Number(), Type.Null()]),
  relative_error_pct: Type.Union([Type.Number(), Type.Null()]),
  max_abs_error_mm: Type.Union([Type.Number(), Type.Null()]),
  within_2sigma_rate: Type.Union([Type.Number(), Type.Null()])
});
export type PhysicalCalibrationConditionMetrics = Static<
  typeof PhysicalCalibrationConditionMetricsSchema
>;

export const PhysicalCalibrationBenchmarkReportSchema = Type.Object({
  benchmark_version: Type.Literal('p34.calibration_benchmark.v1'),
  project_id: Type.String(),
  calibration_profile_id: Type.Union([Type.String(), Type.Null()]),
  sample_count: Type.Integer({ minimum: 0 }),
  valid_measurement_count: Type.Integer({ minimum: 0 }),
  invalid_calibration_cases: Type.Integer({ minimum: 0 }),
  invalid_calibration_rejected_count: Type.Integer({ minimum: 0 }),
  invalid_calibration_rejection_rate: Type.Union([Type.Number(), Type.Null()]),
  mae_mm: Type.Union([Type.Number(), Type.Null()]),
  rmse_mm: Type.Union([Type.Number(), Type.Null()]),
  relative_error_pct: Type.Union([Type.Number(), Type.Null()]),
  max_abs_error_mm: Type.Union([Type.Number(), Type.Null()]),
  repeatability_sd_mm: Type.Union([Type.Number(), Type.Null()]),
  within_2sigma_rate: Type.Union([Type.Number(), Type.Null()]),
  tolerance_abs_mm: Type.Number(),
  tolerance_rel_pct: Type.Number(),
  within_tolerance: Type.Boolean(),
  synthetic_only: Type.Boolean(),
  qualifies_p34_physical_gate: Type.Boolean(),
  classification: Type.Union([
    Type.Literal('PASS_PHYSICAL_VALIDATION'),
    Type.Literal('FAIL_TOLERANCE_OR_REJECTION'),
    Type.Literal('SYNTHETIC_DEBUG_ONLY'),
    Type.Literal('BLOCKED_BY_EXTERNAL_INPUT')
  ]),
  by_condition: Type.Record(Type.String(), PhysicalCalibrationConditionMetricsSchema),
  notes: Type.Array(Type.String())
});
export type PhysicalCalibrationBenchmarkReport = Static<
  typeof PhysicalCalibrationBenchmarkReportSchema
>;
