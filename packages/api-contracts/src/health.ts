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

export const WorkerHeartbeatStatusSchema = Type.Union([
  Type.Literal('not_configured'),
  Type.Literal('healthy'),
  Type.Literal('stale'),
  Type.Literal('invalid')
]);

export const NodeDiagnosticsResponseSchema = Type.Object({
  node_name: Type.String(),
  version: Type.String(),
  environment: Type.String(),
  uptime_seconds: Type.Number(),
  node_version: Type.String(),
  memory: Type.Object({
    rss_bytes: Type.Number(),
    heap_used_bytes: Type.Number()
  }),
  database: Type.Object({
    status: Type.Union([Type.Literal('ok'), Type.Literal('fail')]),
    latency_ms: Type.Number()
  }),
  migrations: Type.Object({
    applied_count: Type.Number(),
    pending_count: Type.Number()
  }),
  storage: Type.Object({
    writable: Type.Boolean(),
    free_bytes: Type.Number(),
    threshold_bytes: Type.Number()
  }),
  worker: Type.Object({
    status: WorkerHeartbeatStatusSchema,
    age_ms: Type.Optional(Type.Number())
  }),
  security_policy: Type.Optional(
    Type.Object({
      require_signed_model_deployments: Type.Boolean()
    })
  ),
  timestamp: Type.String({ format: 'date-time' })
});

export type CheckResult = Static<typeof CheckResultSchema>;
export type HealthLiveResponse = Static<typeof HealthLiveResponseSchema>;
export type HealthReadyResponse = Static<typeof HealthReadyResponseSchema>;
export type NodeSummaryResponse = Static<typeof NodeSummaryResponseSchema>;
export type WorkerHeartbeatStatus = Static<typeof WorkerHeartbeatStatusSchema>;
export type NodeDiagnosticsResponse = Static<typeof NodeDiagnosticsResponseSchema>;
