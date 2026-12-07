import { type Static, Type } from '@sinclair/typebox';

export const CheckResultSchema = Type.Object({
  status: Type.Union([Type.Literal('ok'), Type.Literal('fail')]),
  message: Type.Optional(Type.String())
});

export const HealthLiveResponseSchema = Type.Object({
  status: Type.Literal('ok'),
  timestamp: Type.String({ format: 'date-time' })
});

export const HealthReadyResponseSchema = Type.Object({
  status: Type.Union([Type.Literal('ready'), Type.Literal('degraded')]),
  checks: Type.Object({
    database: CheckResultSchema,
    migrations: CheckResultSchema,
    media_storage: CheckResultSchema,
    disk_space: CheckResultSchema
  }),
  timestamp: Type.String({ format: 'date-time' })
});

export const NodeSummaryResponseSchema = Type.Object({
  node_name: Type.String(),
  version: Type.String(),
  environment: Type.String(),
  storage: Type.Object({
    writable: Type.Boolean(),
    free_bytes: Type.Number(),
    threshold_bytes: Type.Number()
  }),
  capabilities: Type.Object({
    media_ingest: Type.Boolean(),
    local_auth: Type.Boolean(),
    vision_worker_connected: Type.Boolean()
  }),
  timestamp: Type.String({ format: 'date-time' })
});

export type CheckResult = Static<typeof CheckResultSchema>;
export type HealthLiveResponse = Static<typeof HealthLiveResponseSchema>;
export type HealthReadyResponse = Static<typeof HealthReadyResponseSchema>;
export type NodeSummaryResponse = Static<typeof NodeSummaryResponseSchema>;
