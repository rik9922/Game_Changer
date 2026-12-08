import { type Static, Type } from '@sinclair/typebox';
import { AnnotationKindSchema, AnnotationStatusSchema } from './reviews-exports.js';
import { WorkspaceRoleSchema } from './workspaces.js';

export const PresenceStatusSchema = Type.Union([Type.Literal('online'), Type.Literal('idle')]);
export type PresenceStatus = Static<typeof PresenceStatusSchema>;

export const PresenceParticipantSchema = Type.Object({
  user_id: Type.String(),
  display_name: Type.String(),
  role: WorkspaceRoleSchema,
  active_result_id: Type.Union([Type.String(), Type.Null()]),
  status: PresenceStatusSchema,
  last_seen_at: Type.String()
});
export type PresenceParticipant = Static<typeof PresenceParticipantSchema>;

export const WorkspacePresenceResponseSchema = Type.Object({
  workspace_id: Type.String(),
  participants: Type.Array(PresenceParticipantSchema)
});
export type WorkspacePresenceResponse = Static<typeof WorkspacePresenceResponseSchema>;

export const CollabEventTypeSchema = Type.Union([
  Type.Literal('presence.snapshot'),
  Type.Literal('presence.joined'),
  Type.Literal('presence.left'),
  Type.Literal('presence.updated'),
  Type.Literal('annotation.created'),
  Type.Literal('annotation.updated'),
  Type.Literal('draft.updated'),
  Type.Literal('review.recorded')
]);
export type CollabEventType = Static<typeof CollabEventTypeSchema>;

export const CollabEventSchema = Type.Object({
  event_id: Type.String(),
  sequence: Type.Integer({ minimum: 0 }),
  type: CollabEventTypeSchema,
  occurred_at: Type.String(),
  workspace_id: Type.String(),
  resource_id: Type.String(),
  actor_user_id: Type.Union([Type.String(), Type.Null()]),
  payload: Type.Record(Type.String(), Type.Unknown())
});
export type CollabEvent = Static<typeof CollabEventSchema>;

export const AnnotationDraftSchema = Type.Object({
  id: Type.Union([Type.String(), Type.Null()]),
  result_id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  content: Type.String(),
  revision: Type.Integer({ minimum: 0 }),
  updated_by_user_id: Type.Union([Type.String(), Type.Null()]),
  updated_at: Type.Union([Type.String(), Type.Null()]),
  authoritative: Type.Literal(false)
});
export type AnnotationDraft = Static<typeof AnnotationDraftSchema>;

export const UpsertAnnotationDraftRequestSchema = Type.Object({
  content: Type.String({ maxLength: 8000 }),
  expected_revision: Type.Integer({ minimum: 0 })
});
export type UpsertAnnotationDraftRequest = Static<typeof UpsertAnnotationDraftRequestSchema>;

const ClientOpIdField = Type.String({ minLength: 4, maxLength: 120 });

export const OfflineSyncAnnotationCreateOpSchema = Type.Object({
  client_op_id: ClientOpIdField,
  op_type: Type.Literal('annotation.create'),
  result_id: Type.String({ minLength: 1 }),
  kind: AnnotationKindSchema,
  body: Type.String({ minLength: 1, maxLength: 2000 }),
  media_asset_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  geometry: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const OfflineSyncAnnotationUpdateOpSchema = Type.Object({
  client_op_id: ClientOpIdField,
  op_type: Type.Literal('annotation.update'),
  annotation_id: Type.String({ minLength: 1 }),
  expected_revision: Type.Integer({ minimum: 1 }),
  body: Type.Optional(Type.String({ minLength: 1, maxLength: 2000 })),
  status: Type.Optional(AnnotationStatusSchema),
  geometry: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const OfflineSyncDraftUpdateOpSchema = Type.Object({
  client_op_id: ClientOpIdField,
  op_type: Type.Literal('draft.update'),
  result_id: Type.String({ minLength: 1 }),
  expected_revision: Type.Integer({ minimum: 0 }),
  content: Type.String({ maxLength: 8000 })
});

export const OfflineSyncRejectedOfficialReviewOpSchema = Type.Object({
  client_op_id: ClientOpIdField,
  op_type: Type.Literal('review.create'),
  result_id: Type.String({ minLength: 1 }),
  payload: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const OfflineSyncRejectedOfficialMeasurementOpSchema = Type.Object({
  client_op_id: ClientOpIdField,
  op_type: Type.Literal('measurement.create'),
  result_id: Type.String({ minLength: 1 }),
  payload: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const OfflineSyncOperationSchema = Type.Union([
  OfflineSyncAnnotationCreateOpSchema,
  OfflineSyncAnnotationUpdateOpSchema,
  OfflineSyncDraftUpdateOpSchema,
  OfflineSyncRejectedOfficialReviewOpSchema,
  OfflineSyncRejectedOfficialMeasurementOpSchema
]);
export type OfflineSyncOperation = Static<typeof OfflineSyncOperationSchema>;

export const OfflineSyncBatchRequestSchema = Type.Object({
  operations: Type.Array(OfflineSyncOperationSchema, { minItems: 1, maxItems: 50 })
});
export type OfflineSyncBatchRequest = Static<typeof OfflineSyncBatchRequestSchema>;

export const OfflineSyncOutcomeSchema = Type.Union([
  Type.Literal('applied'),
  Type.Literal('conflict'),
  Type.Literal('rejected'),
  Type.Literal('duplicate')
]);
export type OfflineSyncOutcome = Static<typeof OfflineSyncOutcomeSchema>;

export const OfflineSyncItemResultSchema = Type.Object({
  client_op_id: Type.String(),
  outcome: OfflineSyncOutcomeSchema,
  resource_id: Type.Union([Type.String(), Type.Null()]),
  error_code: Type.Union([Type.String(), Type.Null()]),
  message: Type.Union([Type.String(), Type.Null()]),
  server_record: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()])
});
export type OfflineSyncItemResult = Static<typeof OfflineSyncItemResultSchema>;

export const OfflineSyncBatchResponseSchema = Type.Object({
  workspace_id: Type.String(),
  processed_at: Type.String(),
  results: Type.Array(OfflineSyncItemResultSchema)
});
export type OfflineSyncBatchResponse = Static<typeof OfflineSyncBatchResponseSchema>;
