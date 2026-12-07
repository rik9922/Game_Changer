import { type Static, Type } from '@sinclair/typebox';

export const DeviceStatusSchema = Type.Union([Type.Literal('active'), Type.Literal('revoked')]);

export const PairingSessionStateSchema = Type.Union([
  Type.Literal('pending'),
  Type.Literal('consumed'),
  Type.Literal('expired'),
  Type.Literal('revoked')
]);

export const CreatePairingSessionRequestSchema = Type.Object({
  project_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  ttl_seconds: Type.Optional(Type.Integer({ minimum: 60, maximum: 600 }))
});

export const PairingSessionResponseSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.Union([Type.String(), Type.Null()]),
  pairing_token: Type.String(),
  pairing_url: Type.String(),
  state: PairingSessionStateSchema,
  expires_at: Type.String(),
  created_at: Type.String()
});

export const ExchangePairingTokenRequestSchema = Type.Object({
  pairing_token: Type.String({ minLength: 16, maxLength: 256 }),
  device_label: Type.String({ minLength: 1, maxLength: 120 }),
  platform: Type.Optional(Type.String({ maxLength: 80 })),
  browser: Type.Optional(Type.String({ maxLength: 80 })),
  capabilities: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});

export const DeviceSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  label: Type.String(),
  platform: Type.String(),
  browser: Type.String(),
  capabilities: Type.Record(Type.String(), Type.Unknown()),
  status: DeviceStatusSchema,
  created_at: Type.String(),
  last_seen_at: Type.String(),
  revoked_at: Type.Union([Type.String(), Type.Null()])
});

export const ExchangePairingTokenResponseSchema = Type.Object({
  device: DeviceSchema,
  device_token: Type.String(),
  expires_at: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.Union([Type.String(), Type.Null()])
});

export const DeviceListResponseSchema = Type.Object({
  devices: Type.Array(DeviceSchema)
});

export const DeviceProjectSummarySchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  description: Type.Union([Type.String(), Type.Null()]),
  status: Type.String()
});

export const DeviceMeResponseSchema = Type.Object({
  device: DeviceSchema,
  workspace_id: Type.String(),
  projects: Type.Array(DeviceProjectSummarySchema)
});

export const TransferProgressEventTypeSchema = Type.Union([
  Type.Literal('device.paired'),
  Type.Literal('device.revoked'),
  Type.Literal('upload.initiated'),
  Type.Literal('upload.chunk_received'),
  Type.Literal('upload.completed'),
  Type.Literal('job.queued'),
  Type.Literal('job.progress'),
  Type.Literal('job.completed'),
  Type.Literal('job.failed'),
  Type.Literal('job.cancelled')
]);

export const TransferProgressEventSchema = Type.Object({
  event_id: Type.String(),
  sequence: Type.Integer({ minimum: 1 }),
  type: TransferProgressEventTypeSchema,
  occurred_at: Type.String(),
  workspace_id: Type.String(),
  resource_id: Type.String(),
  payload: Type.Record(Type.String(), Type.Unknown())
});

export type DeviceStatus = Static<typeof DeviceStatusSchema>;
export type PairingSessionState = Static<typeof PairingSessionStateSchema>;
export type CreatePairingSessionRequest = Static<typeof CreatePairingSessionRequestSchema>;
export type PairingSessionResponse = Static<typeof PairingSessionResponseSchema>;
export type ExchangePairingTokenRequest = Static<typeof ExchangePairingTokenRequestSchema>;
export type Device = Static<typeof DeviceSchema>;
export type ExchangePairingTokenResponse = Static<typeof ExchangePairingTokenResponseSchema>;
export type DeviceListResponse = Static<typeof DeviceListResponseSchema>;
export type DeviceProjectSummary = Static<typeof DeviceProjectSummarySchema>;
export type DeviceMeResponse = Static<typeof DeviceMeResponseSchema>;
export type TransferProgressEventType = Static<typeof TransferProgressEventTypeSchema>;
export type TransferProgressEvent = Static<typeof TransferProgressEventSchema>;
