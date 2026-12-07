import { type Static, Type } from '@sinclair/typebox';

export const AssetKindSchema = Type.Union([Type.Literal('image'), Type.Literal('video')]);

export const DerivativeKindSchema = Type.Union([
  Type.Literal('thumbnail'),
  Type.Literal('preview'),
  Type.Literal('overlay')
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
  mime_type: Type.String(),
  byte_size: Type.Number(),
  sha256: Type.String(),
  transform_version: Type.String(),
  created_at: Type.String()
});

export const MediaAssetSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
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
  metadata: Type.Record(Type.String(), Type.Unknown()),
  derivatives: Type.Optional(Type.Array(MediaDerivativeSchema))
});

export const FinalizeUploadResponseSchema = Type.Object({
  asset: MediaAssetSchema,
  duplicate: Type.Boolean()
});

export const MediaAssetListResponseSchema = Type.Object({
  assets: Type.Array(MediaAssetSchema)
});

export const MediaVerifyResponseSchema = Type.Object({
  asset_id: Type.String(),
  stored_sha256: Type.String(),
  computed_sha256: Type.String(),
  valid: Type.Boolean(),
  byte_size: Type.Number()
});

export type AssetKind = Static<typeof AssetKindSchema>;
export type DerivativeKind = Static<typeof DerivativeKindSchema>;
export type CreateUploadRequest = Static<typeof CreateUploadRequestSchema>;
export type UploadSessionResponse = Static<typeof UploadSessionResponseSchema>;
export type UploadChunkResponse = Static<typeof UploadChunkResponseSchema>;
export type MediaDerivative = Static<typeof MediaDerivativeSchema>;
export type MediaAsset = Static<typeof MediaAssetSchema>;
export type FinalizeUploadResponse = Static<typeof FinalizeUploadResponseSchema>;
export type MediaAssetListResponse = Static<typeof MediaAssetListResponseSchema>;
export type MediaVerifyResponse = Static<typeof MediaVerifyResponseSchema>;
