import { type Static, Type } from '@sinclair/typebox';

export const CorrectionTypeSchema = Type.Union([
  Type.Literal('add_particle'),
  Type.Literal('remove_particle'),
  Type.Literal('reclassify_foreign_object'),
  Type.Literal('adjust_count_note')
]);
export type CorrectionType = Static<typeof CorrectionTypeSchema>;

export const CreateResultCorrectionRequestSchema = Type.Object({
  correction_type: CorrectionTypeSchema,
  target_instance_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  original_label: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
  corrected_label: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
  count_delta: Type.Optional(Type.Integer({ minimum: -5000, maximum: 5000 })),
  foreign_count_delta: Type.Optional(Type.Integer({ minimum: -500, maximum: 500 })),
  geometry: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  rationale: Type.String({ minLength: 3, maxLength: 500 })
});
export type CreateResultCorrectionRequest = Static<typeof CreateResultCorrectionRequestSchema>;

export const ResultCorrectionSchema = Type.Object({
  id: Type.String(),
  result_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  author_user_id: Type.String(),
  correction_type: CorrectionTypeSchema,
  target_instance_id: Type.Union([Type.String(), Type.Null()]),
  original_label: Type.Union([Type.String(), Type.Null()]),
  corrected_label: Type.Union([Type.String(), Type.Null()]),
  count_delta: Type.Integer(),
  foreign_count_delta: Type.Integer(),
  geometry: Type.Record(Type.String(), Type.Unknown()),
  rationale: Type.String(),
  created_at: Type.String()
});
export type ResultCorrection = Static<typeof ResultCorrectionSchema>;

export const ResultCorrectionListResponseSchema = Type.Object({
  corrections: Type.Array(ResultCorrectionSchema),
  net_count_delta: Type.Integer(),
  net_foreign_count_delta: Type.Integer(),
  original_result_immutable: Type.Literal(true)
});
export type ResultCorrectionListResponse = Static<typeof ResultCorrectionListResponseSchema>;
