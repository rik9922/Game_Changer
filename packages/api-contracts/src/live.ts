import { type Static, Type } from '@sinclair/typebox';
import { MediaAssetSchema } from './media.js';

export const LiveSessionStateSchema = Type.Union([
  Type.Literal('created'),
  Type.Literal('camera_permission_required'),
  Type.Literal('camera_initialising'),
  Type.Literal('ready'),
  Type.Literal('starting'),
  Type.Literal('running'),
  Type.Literal('paused'),
  Type.Literal('reconnecting'),
  Type.Literal('degraded'),
  Type.Literal('stopping'),
  Type.Literal('completed'),
  Type.Literal('failed'),
  Type.Literal('cancelled'),
  Type.Literal('expired')
]);
export type LiveSessionStateContract = Static<typeof LiveSessionStateSchema>;

export const LiveFrameHeaderV1Schema = Type.Object(
  {
    schema_version: Type.Literal('live.frame.v1'),
    session_id: Type.String({ minLength: 1 }),
    stream_id: Type.String({ minLength: 1 }),
    seq: Type.Integer({ minimum: 0 }),
    capture_ts_ms: Type.Number(),
    monotonic_ms: Type.Number(),
    device_id: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    camera_label: Type.String({ minLength: 1 }),
    width: Type.Integer({ minimum: 1 }),
    height: Type.Integer({ minimum: 1 }),
    rotation_deg: Type.Union([
      Type.Literal(0),
      Type.Literal(90),
      Type.Literal(180),
      Type.Literal(270)
    ]),
    mime_type: Type.Union([
      Type.Literal('image/jpeg'),
      Type.Literal('image/webp'),
      Type.Literal('image/png')
    ]),
    task_pack_id: Type.String({ minLength: 1 }),
    task_pack_version: Type.String({ minLength: 1 }),
    calibration_profile_id: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    client_quality_hint: Type.Optional(
      Type.Object(
        {
          mean_luminance: Type.Number(),
          sharpness_var: Type.Number()
        },
        { additionalProperties: false }
      )
    )
  },
  { additionalProperties: false }
);
export type LiveFrameHeaderV1Contract = Static<typeof LiveFrameHeaderV1Schema>;

export const LiveDetectionItemV1Schema = Type.Object(
  {
    track_id: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    track_state: Type.Union([
      Type.Literal('untracked'),
      Type.Literal('tentative'),
      Type.Literal('active'),
      Type.Literal('lost')
    ]),
    class_label: Type.String({ minLength: 1 }),
    confidence: Type.Number({ minimum: 0, maximum: 1 }),
    confidence_basis: Type.Union([
      Type.Literal('heuristic_score'),
      Type.Literal('calibrated_score')
    ]),
    bbox_norm: Type.Tuple([Type.Number(), Type.Number(), Type.Number(), Type.Number()]),
    measurements: Type.Object(
      {
        area_px: Type.Number({ minimum: 0 }),
        area_mm2: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
        diameter_mm: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
        area_um2: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
        diameter_um: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
        unit: Type.Union([Type.Literal('px2'), Type.Literal('mm2'), Type.Literal('um2')]),
        uncertainty: Type.Union([Type.Number(), Type.Null()])
      },
      { additionalProperties: true }
    )
  },
  { additionalProperties: true }
);
export type LiveDetectionItemV1Contract = Static<typeof LiveDetectionItemV1Schema>;

export const LiveResultEnvelopeV1Schema = Type.Object(
  {
    schema_version: Type.Literal('live.result.v1'),
    session_id: Type.String({ minLength: 1 }),
    event_seq: Type.Integer({ minimum: 1 }),
    frame_seq: Type.Integer({ minimum: 0 }),
    capture_ts_ms: Type.Number(),
    completed_ts_ms: Type.Number(),
    task_pack_id: Type.String({ minLength: 1 }),
    task_pack_version: Type.String({ minLength: 1 }),
    model_version: Type.String({ minLength: 1 }),
    coordinate_space: Type.Union([
      Type.Literal('pixel'),
      Type.Literal('planar_mm'),
      Type.Literal('calibrated_um')
    ]),
    calibration_profile_id: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    evidence_taxonomy: Type.Union([
      Type.Literal('observed'),
      Type.Literal('model_derived'),
      Type.Literal('calibrated_physical')
    ]),
    quality_flags: Type.Array(Type.String()),
    abstained: Type.Boolean(),
    abstention_reasons: Type.Array(Type.String()),
    current_frame: Type.Object(
      {
        detection_count: Type.Integer({ minimum: 0 }),
        detections: Type.Array(LiveDetectionItemV1Schema)
      },
      { additionalProperties: true }
    ),
    session_aggregate: Type.Object(
      {
        active_tracks: Type.Integer({ minimum: 0 }),
        tentative_tracks: Type.Optional(Type.Integer({ minimum: 0 })),
        lost_tracks: Type.Optional(Type.Integer({ minimum: 0 })),
        expired_tracks: Type.Optional(Type.Integer({ minimum: 0 })),
        unique_session_count: Type.Integer({ minimum: 0 }),
        total_confirmed_tracks: Type.Optional(Type.Integer({ minimum: 0 })),
        counting_semantics: Type.Union([
          Type.Literal('stationary_bench'),
          Type.Literal('continuous_stream'),
          Type.Literal('flow_counting')
        ]),
        repeated_observations: Type.Integer({ minimum: 0 }),
        tracking_degraded: Type.Optional(Type.Boolean()),
        degradation_reasons: Type.Optional(Type.Array(Type.String())),
        rolling_inference_fps: Type.Optional(Type.Number({ minimum: 0 })),
        frames_processed: Type.Optional(Type.Integer({ minimum: 0 })),
        frames_abstained: Type.Optional(Type.Integer({ minimum: 0 })),
        frames_dropped_superseded: Type.Optional(Type.Integer({ minimum: 0 })),
        latency_p50_ms: Type.Optional(Type.Number({ minimum: 0 })),
        latency_p95_ms: Type.Optional(Type.Number({ minimum: 0 })),
        drop_ratio: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
        class_counts: Type.Optional(Type.Record(Type.String(), Type.Integer({ minimum: 0 })))
      },
      { additionalProperties: true }
    ),
    timings_ms: Type.Object(
      {
        decode: Type.Number({ minimum: 0 }),
        preprocess: Type.Number({ minimum: 0 }),
        inference: Type.Number({ minimum: 0 }),
        postprocess: Type.Number({ minimum: 0 }),
        worker_total: Type.Number({ minimum: 0 })
      },
      { additionalProperties: false }
    )
  },
  { additionalProperties: true }
);
export type LiveResultEnvelopeV1Contract = Static<typeof LiveResultEnvelopeV1Schema>;

export const LiveFrameAckSchema = Type.Object(
  {
    type: Type.Literal('frame_ack'),
    seq: Type.Integer({ minimum: 0 }),
    accepted: Type.Boolean(),
    dropped_superseded: Type.Integer({ minimum: 0 }),
    worker_queue_depth: Type.Integer({ minimum: 0 }),
    server_rx_ms: Type.Number()
  },
  { additionalProperties: false }
);
export type LiveFrameAckContract = Static<typeof LiveFrameAckSchema>;

export const LiveSessionSummaryV1Schema = Type.Object(
  {
    schema_version: Type.Literal('live.session_summary.v1'),
    session_id: Type.String({ minLength: 1 }),
    task_pack_id: Type.String({ minLength: 1 }),
    task_pack_version: Type.String({ minLength: 1 }),
    model_version: Type.String({ minLength: 1 }),
    counting_semantics: Type.Union([
      Type.Literal('stationary_bench'),
      Type.Literal('continuous_stream'),
      Type.Literal('flow_counting')
    ]),
    coordinate_space: Type.Union([
      Type.Literal('pixel'),
      Type.Literal('planar_mm'),
      Type.Literal('calibrated_um')
    ]),
    frames_processed: Type.Integer({ minimum: 0 }),
    frames_abstained: Type.Integer({ minimum: 0 }),
    frames_dropped_superseded: Type.Integer({ minimum: 0 }),
    drop_ratio: Type.Number({ minimum: 0, maximum: 1 }),
    unique_session_count: Type.Integer({ minimum: 0 }),
    total_confirmed_tracks: Type.Integer({ minimum: 0 }),
    active_tracks: Type.Integer({ minimum: 0 }),
    expired_tracks: Type.Integer({ minimum: 0 }),
    repeated_observations: Type.Integer({ minimum: 0 }),
    latency_p50_ms: Type.Number({ minimum: 0 }),
    latency_p95_ms: Type.Number({ minimum: 0 }),
    postprocess_p95_ms: Type.Number({ minimum: 0 }),
    rolling_inference_fps: Type.Number({ minimum: 0 }),
    tracking_degraded_frames: Type.Integer({ minimum: 0 }),
    milestone_events_count: Type.Integer({ minimum: 0 })
  },
  { additionalProperties: true }
);
export type LiveSessionSummaryV1Contract = Static<typeof LiveSessionSummaryV1Schema>;

export const LiveProcessingLocationSchema = Type.Union([
  Type.Literal('local_worker_python'),
  Type.Literal('browser_wasm'),
  Type.Literal('remote_disclosed')
]);
export type LiveProcessingLocation = Static<typeof LiveProcessingLocationSchema>;

export const LiveCountingSemanticsSchema = Type.Union([
  Type.Literal('stationary_bench'),
  Type.Literal('continuous_stream'),
  Type.Literal('flow_counting')
]);

export const LiveSessionConfigSchema = Type.Object(
  {
    target_fps: Type.Optional(Type.Number({ minimum: 0.5, maximum: 30 })),
    counting_semantics: Type.Optional(LiveCountingSemanticsSchema),
    parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
  },
  { additionalProperties: false }
);
export type LiveSessionConfig = Static<typeof LiveSessionConfigSchema>;

export const CreateLiveSessionRequestSchema = Type.Object(
  {
    task_pack_id: Type.String({ minLength: 1 }),
    task_pack_version: Type.Optional(Type.String({ minLength: 1 })),
    calibration_profile_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
    source_label: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    device_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
    processing_location: Type.Optional(LiveProcessingLocationSchema),
    config: Type.Optional(LiveSessionConfigSchema)
  },
  { additionalProperties: false }
);
export type CreateLiveSessionRequest = Static<typeof CreateLiveSessionRequestSchema>;

export const UpdateLiveSessionConfigRequestSchema = Type.Object(
  {
    target_fps: Type.Optional(Type.Number({ minimum: 0.5, maximum: 30 })),
    counting_semantics: Type.Optional(LiveCountingSemanticsSchema),
    parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
  },
  { additionalProperties: false }
);
export type UpdateLiveSessionConfigRequest = Static<typeof UpdateLiveSessionConfigRequestSchema>;

export const LiveSessionSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.String(),
  project_id: Type.String(),
  device_id: Type.Union([Type.String(), Type.Null()]),
  created_by_user_id: Type.String(),
  task_pack_id: Type.String(),
  task_pack_version: Type.String(),
  task_pack_manifest_hash: Type.String(),
  model_deployment_id: Type.Union([Type.String(), Type.Null()]),
  calibration_profile_id: Type.Union([Type.String(), Type.Null()]),
  processing_location: LiveProcessingLocationSchema,
  status: LiveSessionStateSchema,
  source_label: Type.String(),
  config: Type.Record(Type.String(), Type.Unknown()),
  summary: Type.Record(Type.String(), Type.Unknown()),
  last_event_seq: Type.Integer({ minimum: 0 }),
  started_at: Type.Union([Type.String(), Type.Null()]),
  ended_at: Type.Union([Type.String(), Type.Null()]),
  last_heartbeat_at: Type.Union([Type.String(), Type.Null()]),
  created_at: Type.String(),
  updated_at: Type.String()
});
export type LiveSession = Static<typeof LiveSessionSchema>;

export const LiveSessionListResponseSchema = Type.Object({
  sessions: Type.Array(LiveSessionSchema)
});
export type LiveSessionListResponse = Static<typeof LiveSessionListResponseSchema>;

export const LiveSessionEventTypeSchema = Type.Union([
  Type.Literal('session.state'),
  Type.Literal('live.frame_result'),
  Type.Literal('live.metrics_window'),
  Type.Literal('live.alert'),
  Type.Literal('live.quality_warning'),
  Type.Literal('live.error'),
  Type.Literal('live.snapshot')
]);
export type LiveSessionEventType = Static<typeof LiveSessionEventTypeSchema>;

export const LiveSessionEventSchema = Type.Object({
  id: Type.String(),
  session_id: Type.String(),
  event_seq: Type.Integer({ minimum: 1 }),
  event_type: LiveSessionEventTypeSchema,
  severity: Type.Union([
    Type.Literal('info'),
    Type.Literal('success'),
    Type.Literal('warning'),
    Type.Literal('danger')
  ]),
  payload: Type.Record(Type.String(), Type.Unknown()),
  occurred_at: Type.String()
});
export type LiveSessionEventRecord = Static<typeof LiveSessionEventSchema>;

export const LiveSessionEventListResponseSchema = Type.Object({
  events: Type.Array(LiveSessionEventSchema),
  next_after_seq: Type.Integer({ minimum: 0 })
});
export type LiveSessionEventListResponse = Static<typeof LiveSessionEventListResponseSchema>;

export const CreateLiveSnapshotRequestSchema = Type.Object(
  {
    mime_type: Type.Union([
      Type.Literal('image/png'),
      Type.Literal('image/jpeg'),
      Type.Literal('image/webp')
    ]),
    image_base64: Type.String({ minLength: 8 }),
    frame_seq: Type.Integer({ minimum: 0 }),
    capture_ts_ms: Type.Number(),
    result_snapshot: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
  },
  { additionalProperties: false }
);
export type CreateLiveSnapshotRequest = Static<typeof CreateLiveSnapshotRequestSchema>;

export const LiveSessionSnapshotSchema = Type.Object({
  id: Type.String(),
  session_id: Type.String(),
  media_asset_id: Type.String(),
  frame_seq: Type.Integer({ minimum: 0 }),
  capture_ts_ms: Type.Number(),
  result_snapshot: Type.Record(Type.String(), Type.Unknown()),
  created_by_user_id: Type.String(),
  created_at: Type.String()
});
export type LiveSessionSnapshotRecord = Static<typeof LiveSessionSnapshotSchema>;

export const LiveSessionSnapshotResponseSchema = Type.Object({
  snapshot: LiveSessionSnapshotSchema,
  asset: MediaAssetSchema,
  duplicate: Type.Boolean()
});
export type LiveSessionSnapshotResponse = Static<typeof LiveSessionSnapshotResponseSchema>;

export const LiveStreamTicketResponseSchema = Type.Object({
  session_id: Type.String(),
  stream_token: Type.String(),
  expires_at: Type.String(),
  expires_in_seconds: Type.Integer({ minimum: 1 })
});
export type LiveStreamTicketResponse = Static<typeof LiveStreamTicketResponseSchema>;

export const LiveHeartbeatResponseSchema = Type.Object({
  session_id: Type.String(),
  status: LiveSessionStateSchema,
  last_heartbeat_at: Type.String(),
  lease_expires_at: Type.String()
});
export type LiveHeartbeatResponse = Static<typeof LiveHeartbeatResponseSchema>;
