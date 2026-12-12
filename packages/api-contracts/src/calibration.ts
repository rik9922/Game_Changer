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
  pixel_localization_sigma_px: Type.Optional(Type.Number({ minimum: 0.05, maximum: 50 }))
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
