import { type Static, Type } from '@sinclair/typebox';

export const AssetKindSchema = Type.Union([Type.Literal('image'), Type.Literal('video')]);

export const DerivativeKindSchema = Type.Union([
  Type.Literal('thumbnail'),
  Type.Literal('preview'),
  Type.Literal('overlay'),
  Type.Literal('normalized'),
  Type.Literal('enhanced'),
  Type.Literal('mask'),
  Type.Literal('crop')
]);

export const DerivativeStatusSchema = Type.Union([
  Type.Literal('queued'),
  Type.Literal('processing'),
  Type.Literal('ready'),
  Type.Literal('failed'),
  Type.Literal('cancelled')
]);

export const RetentionModeSchema = Type.Union([
  Type.Literal('standard'),
  Type.Literal('training_enabled'),
  Type.Literal('ephemeral')
]);

export const MediaAssetStateSchema = Type.Union([
  Type.Literal('pending'),
  Type.Literal('quarantined'),
  Type.Literal('verifying'),
  Type.Literal('ready'),
  Type.Literal('verification_failed'),
  Type.Literal('soft_deleted'),
  Type.Literal('purged'),
  Type.Literal('deleted')
]);

export const VerificationStatusSchema = Type.Union([
  Type.Literal('verified'),
  Type.Literal('legacy_unverified'),
  Type.Literal('pending_verification'),
  Type.Literal('verification_failed'),
  Type.Literal('purged')
]);

export const CreateUploadRequestSchema = Type.Object({
  original_filename: Type.String({ minLength: 1, maxLength: 255 }),
  mime_type: Type.String({ minLength: 3, maxLength: 100 }),
  expected_size: Type.Integer({ minimum: 1 }),
  chunk_size: Type.Integer({ minimum: 1 }),
  expected_sha256: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
  width: Type.Optional(Type.Integer({ minimum: 1 })),
  height: Type.Optional(Type.Integer({ minimum: 1 })),
  duration_ms: Type.Optional(Type.Integer({ minimum: 0 })),
  captured_at: Type.Optional(Type.String()),
  retention_mode: Type.Optional(RetentionModeSchema),
  retention_expires_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const UploadSessionResponseSchema = Type.Object({
  id: Type.String(),
  project_id: Type.String(),
  workspace_id: Type.String(),
  asset_id: Type.Union([Type.String(), Type.Null()]),
  original_filename: Type.String(),
  mime_type: Type.String(),
  expected_size: Type.Number(),
  chunk_size: Type.Number(),
  total_chunks: Type.Number(),
  received_bytes: Type.Number(),
  received_chunks: Type.Array(Type.Integer()),
  state: Type.String(),
  expires_at: Type.String(),
  created_at: Type.String()
});

export const UploadChunkResponseSchema = Type.Object({
  upload_id: Type.String(),
  chunk_index: Type.Integer(),
  byte_size: Type.Number(),
  sha256: Type.String(),
  received_bytes: Type.Number(),
  received_chunks: Type.Array(Type.Integer())
});

export const MediaDerivativeSchema = Type.Object({
  id: Type.String(),
  source_asset_id: Type.String(),
  derivative_kind: DerivativeKindSchema,
  status: Type.Optional(DerivativeStatusSchema),
  mime_type: Type.String(),
  byte_size: Type.Union([Type.Number(), Type.Null()]),
  sha256: Type.Union([Type.String(), Type.Null()]),
  transform_version: Type.String(),
  parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  attempt: Type.Optional(Type.Integer()),
  error_code: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  error_message: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  created_at: Type.String(),
  updated_at: Type.Optional(Type.String())
});

export const MediaAssetSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  capture_session_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  asset_kind: AssetKindSchema,
  original_filename: Type.String(),
  mime_type: Type.String(),
  byte_size: Type.Number(),
  sha256: Type.String(),
  width: Type.Union([Type.Number(), Type.Null()]),
  height: Type.Union([Type.Number(), Type.Null()]),
  duration_ms: Type.Union([Type.Number(), Type.Null()]),
  captured_at: Type.Union([Type.String(), Type.Null()]),
  ingested_at: Type.String(),
  state: Type.String(),
  retention_mode: Type.Optional(RetentionModeSchema),
  retention_expires_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  verification_status: Type.Optional(VerificationStatusSchema),
  verified_probed_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  probed_metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  client_declared_metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  verification_error_code: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  verification_error_message: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  soft_deleted_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  purge_eligible_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  purged_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  purge_exception_reason: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  integrity_anomaly_code: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  active_hold_count: Type.Optional(Type.Integer()),
  metadata: Type.Record(Type.String(), Type.Unknown()),
  derivatives: Type.Optional(Type.Array(MediaDerivativeSchema))
});

export const FinalizeUploadRequestSchema = Type.Object({
  capture_session_id: Type.Optional(Type.String({ minLength: 1 })),
  expected_sha256: Type.Optional(Type.String({ minLength: 64, maxLength: 64 })),
  width: Type.Optional(Type.Integer({ minimum: 1 })),
  height: Type.Optional(Type.Integer({ minimum: 1 })),
  duration_ms: Type.Optional(Type.Integer({ minimum: 0 })),
  captured_at: Type.Optional(Type.String()),
  retention_mode: Type.Optional(RetentionModeSchema),
  retention_expires_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const CreateCaptureSessionRequestSchema = Type.Object({
  device_id: Type.Optional(
    Type.Union([Type.String({ minLength: 1, maxLength: 200 }), Type.Null()])
  ),
  capture_context: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const EndCaptureSessionRequestSchema = Type.Object({
  capture_context: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const CaptureSessionSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  device_id: Type.Union([Type.String(), Type.Null()]),
  operator_user_id: Type.String(),
  started_at: Type.String(),
  ended_at: Type.Union([Type.String(), Type.Null()]),
  capture_context: Type.Record(Type.String(), Type.Unknown())
});

export const CaptureSessionListResponseSchema = Type.Object({
  sessions: Type.Array(CaptureSessionSchema)
});

export const FinalizeUploadResponseSchema = Type.Object({
  asset: MediaAssetSchema,
  duplicate: Type.Boolean()
});

export const MediaAssetListResponseSchema = Type.Object({
  assets: Type.Array(MediaAssetSchema),
  total_count: Type.Optional(Type.Integer({ minimum: 0 })),
  limit: Type.Optional(Type.Integer({ minimum: 1 })),
  offset: Type.Optional(Type.Integer({ minimum: 0 }))
});

export const MediaVerifyResponseSchema = Type.Object({
  asset_id: Type.String(),
  stored_sha256: Type.String(),
  computed_sha256: Type.String(),
  valid: Type.Boolean(),
  byte_size: Type.Number(),
  verification_status: Type.Optional(VerificationStatusSchema)
});

export const MediaVerificationJobSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  asset_id: Type.String(),
  verification_mode: Type.Union([
    Type.Literal('quarantine_promote'),
    Type.Literal('legacy_in_place')
  ]),
  state: Type.Union([
    Type.Literal('queued'),
    Type.Literal('verifying'),
    Type.Literal('succeeded'),
    Type.Literal('failed')
  ]),
  worker_id: Type.Union([Type.String(), Type.Null()]),
  attempt: Type.Integer(),
  max_attempts: Type.Integer(),
  probed_metadata: Type.Record(Type.String(), Type.Unknown()),
  error_code: Type.Union([Type.String(), Type.Null()]),
  error_message: Type.Union([Type.String(), Type.Null()]),
  requested_by_user_id: Type.Union([Type.String(), Type.Null()]),
  started_at: Type.Union([Type.String(), Type.Null()]),
  finished_at: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String(),
  updated_at: Type.String()
});

export const MediaVerificationJobListResponseSchema = Type.Object({
  jobs: Type.Array(MediaVerificationJobSchema)
});

export const RequestDerivativeRequestSchema = Type.Object({
  derivative_kind: DerivativeKindSchema,
  parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const MediaDerivativeListResponseSchema = Type.Object({
  derivatives: Type.Array(MediaDerivativeSchema)
});

export const UpdateRetentionRequestSchema = Type.Object({
  retention_mode: RetentionModeSchema,
  retention_expires_at: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  reason: Type.Optional(Type.String({ minLength: 1, maxLength: 1000 }))
});

export const HoldKindSchema = Type.Union([
  Type.Literal('legal'),
  Type.Literal('review'),
  Type.Literal('compliance'),
  Type.Literal('manual')
]);

export const RetentionHoldSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  asset_id: Type.String(),
  hold_kind: HoldKindSchema,
  reason: Type.String(),
  placed_by_user_id: Type.String(),
  released_at: Type.Union([Type.String(), Type.Null()]),
  released_by_user_id: Type.Union([Type.String(), Type.Null()]),
  release_reason: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String()
});

export const RetentionHoldListResponseSchema = Type.Object({
  holds: Type.Array(RetentionHoldSchema)
});

export const CreateRetentionHoldRequestSchema = Type.Object({
  hold_kind: HoldKindSchema,
  reason: Type.String({ minLength: 3, maxLength: 1000 })
});

export const ReleaseRetentionHoldRequestSchema = Type.Object({
  release_reason: Type.String({ minLength: 3, maxLength: 1000 })
});

export const RetentionEventSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  asset_id: Type.String(),
  event_type: Type.String(),
  actor_user_id: Type.Union([Type.String(), Type.Null()]),
  previous_state: Type.Union([Type.String(), Type.Null()]),
  new_state: Type.Union([Type.String(), Type.Null()]),
  details: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String()
});

export const RetentionEventListResponseSchema = Type.Object({
  events: Type.Array(RetentionEventSchema)
});

export const DeletionBlockerClassSchema = Type.Union([
  Type.Literal('active_job'),
  Type.Literal('historical_analysis'),
  Type.Literal('published_dataset'),
  Type.Literal('annotation'),
  Type.Literal('export_artifact'),
  Type.Literal('retention_hold')
]);

export const DeletionBlockerSchema = Type.Object({
  blocker_class: DeletionBlockerClassSchema,
  resource_id: Type.String(),
  summary: Type.String()
});

export const DeletionCheckResponseSchema = Type.Object({
  asset_id: Type.String(),
  state: Type.String(),
  can_soft_delete: Type.Boolean(),
  can_owner_force_purge: Type.Boolean(),
  blockers: Type.Array(DeletionBlockerSchema)
});

export const SafeDeleteRequestSchema = Type.Object({
  reason: Type.Optional(Type.String({ minLength: 3, maxLength: 1000 })),
  force_exception: Type.Optional(Type.Boolean()),
  force_reason: Type.Optional(Type.String({ minLength: 10, maxLength: 1000 })),
  acknowledge_provenance_impact: Type.Optional(Type.Boolean())
});

export const SafeDeleteResponseSchema = Type.Object({
  asset: MediaAssetSchema,
  outcome: Type.Union([
    Type.Literal('soft_deleted'),
    Type.Literal('purged_by_owner_exception'),
    Type.Literal('already_soft_deleted'),
    Type.Literal('already_purged')
  ])
});

export const RestoreAssetRequestSchema = Type.Object({
  reason: Type.Optional(Type.String({ minLength: 3, maxLength: 1000 }))
});

export const RuntimeResourceSlotSchema = Type.Object({
  slot_key: Type.String(),
  slot_class: Type.Union([Type.Literal('heavy_compute'), Type.Literal('lightweight_media')]),
  owner_job_id: Type.Union([Type.String(), Type.Null()]),
  owner_job_kind: Type.Union([Type.String(), Type.Null()]),
  worker_id: Type.Union([Type.String(), Type.Null()]),
  acquired_at: Type.Union([Type.String(), Type.Null()]),
  heartbeat_at: Type.Union([Type.String(), Type.Null()]),
  lease_expires_at: Type.Union([Type.String(), Type.Null()])
});

export const RuntimeResourceSlotListResponseSchema = Type.Object({
  slots: Type.Array(RuntimeResourceSlotSchema)
});

export type AssetKind = Static<typeof AssetKindSchema>;
export type DerivativeKind = Static<typeof DerivativeKindSchema>;
export type DerivativeStatus = Static<typeof DerivativeStatusSchema>;
export type RetentionMode = Static<typeof RetentionModeSchema>;
export type MediaAssetState = Static<typeof MediaAssetStateSchema>;
export type VerificationStatus = Static<typeof VerificationStatusSchema>;
export type CreateUploadRequest = Static<typeof CreateUploadRequestSchema>;
export type UploadSessionResponse = Static<typeof UploadSessionResponseSchema>;
export type UploadChunkResponse = Static<typeof UploadChunkResponseSchema>;
export type MediaDerivative = Static<typeof MediaDerivativeSchema>;
export type MediaAsset = Static<typeof MediaAssetSchema>;
export type FinalizeUploadRequest = Static<typeof FinalizeUploadRequestSchema>;
export type CreateCaptureSessionRequest = Static<typeof CreateCaptureSessionRequestSchema>;
export type EndCaptureSessionRequest = Static<typeof EndCaptureSessionRequestSchema>;
export type CaptureSession = Static<typeof CaptureSessionSchema>;
export type CaptureSessionListResponse = Static<typeof CaptureSessionListResponseSchema>;
export type FinalizeUploadResponse = Static<typeof FinalizeUploadResponseSchema>;
export type MediaAssetListResponse = Static<typeof MediaAssetListResponseSchema>;
export type MediaVerifyResponse = Static<typeof MediaVerifyResponseSchema>;
export type MediaVerificationJob = Static<typeof MediaVerificationJobSchema>;
export type MediaVerificationJobListResponse = Static<
  typeof MediaVerificationJobListResponseSchema
>;
export type RequestDerivativeRequest = Static<typeof RequestDerivativeRequestSchema>;
export type MediaDerivativeListResponse = Static<typeof MediaDerivativeListResponseSchema>;
export type UpdateRetentionRequest = Static<typeof UpdateRetentionRequestSchema>;
export type HoldKind = Static<typeof HoldKindSchema>;
export type RetentionHold = Static<typeof RetentionHoldSchema>;
export type RetentionHoldListResponse = Static<typeof RetentionHoldListResponseSchema>;
export type CreateRetentionHoldRequest = Static<typeof CreateRetentionHoldRequestSchema>;
export type ReleaseRetentionHoldRequest = Static<typeof ReleaseRetentionHoldRequestSchema>;
export type RetentionEvent = Static<typeof RetentionEventSchema>;
export type RetentionEventListResponse = Static<typeof RetentionEventListResponseSchema>;
export type DeletionBlockerClass = Static<typeof DeletionBlockerClassSchema>;
export type DeletionBlocker = Static<typeof DeletionBlockerSchema>;
export type DeletionCheckResponse = Static<typeof DeletionCheckResponseSchema>;
export type SafeDeleteRequest = Static<typeof SafeDeleteRequestSchema>;
export type SafeDeleteResponse = Static<typeof SafeDeleteResponseSchema>;
export type RestoreAssetRequest = Static<typeof RestoreAssetRequestSchema>;
export type RuntimeResourceSlot = Static<typeof RuntimeResourceSlotSchema>;
export type RuntimeResourceSlotListResponse = Static<typeof RuntimeResourceSlotListResponseSchema>;
