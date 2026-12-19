import { type Static, Type } from '@sinclair/typebox';

export const TaskPackStatusSchema = Type.Union([
  Type.Literal('enabled'),
  Type.Literal('disabled'),
  Type.Literal('retired')
]);
export type TaskPackStatus = Static<typeof TaskPackStatusSchema>;

export const TrustedExecutionAdapterSchema = Type.Union([
  Type.Literal('opencv_baseline'),
  Type.Literal('opencv_calibration'),
  Type.Literal('sample_color_histogram'),
  Type.Literal('opencv_particle_watershed'),
  Type.Literal('declarative_pipeline')
]);
export type TrustedExecutionAdapter = Static<typeof TrustedExecutionAdapterSchema>;

export const TaskPackPipelineStageKindSchema = Type.Union([
  Type.Literal('preprocess'),
  Type.Literal('quality_gate'),
  Type.Literal('classical_cv'),
  Type.Literal('onnx_classifier'),
  Type.Literal('onnx_detector'),
  Type.Literal('onnx_segmenter'),
  Type.Literal('onnx_anomaly'),
  Type.Literal('onnx_regressor'),
  Type.Literal('postprocess_metrology')
]);
export type TaskPackPipelineStageKind = Static<typeof TaskPackPipelineStageKindSchema>;

export const TaskPackModelReferenceSchema = Type.Object({
  name: Type.String({ minLength: 1 }),
  version: Type.String({ minLength: 1 })
});

export const TaskPackPipelineStageSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 64 }),
    kind: TaskPackPipelineStageKindSchema,
    params: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    model_ref: Type.Optional(TaskPackModelReferenceSchema)
  },
  { additionalProperties: false }
);
export type TaskPackPipelineStage = Static<typeof TaskPackPipelineStageSchema>;

export const ModelArtifactStatusSchema = Type.Union([
  Type.Literal('active'),
  Type.Literal('deprecated'),
  Type.Literal('revoked')
]);
export type ModelArtifactStatus = Static<typeof ModelArtifactStatusSchema>;

export const TaskPackLiveCapabilitySchema = Type.Object(
  {
    supports_live_input: Type.Boolean(),
    live_mode: Type.Optional(
      Type.Union([
        Type.Literal('stationary_bench'),
        Type.Literal('continuous_stream'),
        Type.Literal('pass_counting')
      ])
    ),
    supported_frame_formats: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    preferred_input_dimensions: Type.Optional(
      Type.Object(
        {
          width: Type.Integer({ minimum: 64, maximum: 1920 }),
          height: Type.Integer({ minimum: 64, maximum: 1080 })
        },
        { additionalProperties: false }
      )
    ),
    max_input_dimensions: Type.Optional(
      Type.Object(
        {
          width: Type.Integer({ minimum: 64, maximum: 1920 }),
          height: Type.Integer({ minimum: 64, maximum: 1080 })
        },
        { additionalProperties: false }
      )
    ),
    cadence: Type.Optional(
      Type.Object(
        {
          min_fps: Type.Integer({ minimum: 1, maximum: 30 }),
          preferred_fps: Type.Integer({ minimum: 1, maximum: 30 }),
          max_fps: Type.Integer({ minimum: 1, maximum: 30 }),
          backpressure_policy: Type.Literal('latest_frame_wins')
        },
        { additionalProperties: false }
      )
    ),
    runtime: Type.Optional(
      Type.Object(
        {
          allowed_placements: Type.Array(
            Type.Union([
              Type.Literal('local_worker_python'),
              Type.Literal('browser_wasm'),
              Type.Literal('browser_webgpu')
            ]),
            { minItems: 1 }
          ),
          max_inference_budget_ms: Type.Integer({ minimum: 10, maximum: 5000 }),
          stale_result_after_ms: Type.Integer({ minimum: 200, maximum: 30000 }),
          max_memory_mb: Type.Integer({ minimum: 64, maximum: 2048 })
        },
        { additionalProperties: false }
      )
    ),
    tracking: Type.Optional(
      Type.Object(
        {
          enabled: Type.Boolean(),
          algorithm: Type.Union([Type.Literal('none'), Type.Literal('bytetrack_iou_kalman')]),
          max_lost_ms: Type.Integer({ minimum: 100, maximum: 10000 }),
          confirm_hits: Type.Integer({ minimum: 1, maximum: 10 })
        },
        { additionalProperties: false }
      )
    ),
    quality_gates: Type.Optional(
      Type.Object(
        {
          abstain_on_blur: Type.Boolean(),
          abstain_on_exposure_fail: Type.Boolean(),
          min_sharpness_variance: Type.Number({ minimum: 1, maximum: 500 })
        },
        { additionalProperties: false }
      )
    ),
    calibration: Type.Optional(
      Type.Object(
        {
          require_for_physical_units: Type.Boolean(),
          fallback_coordinate_space: Type.Literal('pixel')
        },
        { additionalProperties: false }
      )
    ),
    unsupported_scenarios: Type.Optional(Type.Array(Type.String({ minLength: 1 })))
  },
  { additionalProperties: false }
);
export type TaskPackLiveCapability = Static<typeof TaskPackLiveCapabilitySchema>;

export const TaskPackManifestSchema = Type.Object(
  {
    manifest_version: Type.Literal('1'),
    id: Type.String({ minLength: 2, maxLength: 80 }),
    version: Type.String({ minLength: 5, maxLength: 40 }),
    display_name: Type.String({ minLength: 2, maxLength: 120 }),
    description: Type.Optional(Type.String({ maxLength: 1000 })),
    domain: Type.String({ minLength: 2, maxLength: 80 }),
    publisher: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    intended_use: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
    non_goals: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
    inputs: Type.Object({
      media: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
      min_images: Type.Integer({ minimum: 1, maximum: 50 }),
      max_images: Type.Integer({ minimum: 1, maximum: 50 })
    }),
    parameters_schema: Type.Record(Type.String(), Type.Unknown()),
    result_schema: Type.Record(Type.String(), Type.Unknown()),
    execution: Type.Object({
      adapter: Type.String({ minLength: 1 }),
      max_runtime_seconds: Type.Integer({ minimum: 5, maximum: 3600 }),
      max_memory_mb: Type.Integer({ minimum: 64, maximum: 4096 }),
      cancellation_supported: Type.Boolean()
    }),
    execution_pipeline: Type.Optional(
      Type.Array(TaskPackPipelineStageSchema, { minItems: 1, maxItems: 16 })
    ),
    requirements: Type.Object({
      calibration: Type.String({ minLength: 1 }),
      network: Type.Boolean(),
      min_platform_version: Type.String({ minLength: 5, maxLength: 40 })
    }),
    model_references: Type.Optional(Type.Array(TaskPackModelReferenceSchema)),
    licence: Type.Object({
      pack: Type.String({ minLength: 1 }),
      third_party_notices: Type.Optional(Type.Array(Type.String()))
    }),
    limitations: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
    live: Type.Optional(TaskPackLiveCapabilitySchema)
  },
  { additionalProperties: false }
);
export type TaskPackManifest = Static<typeof TaskPackManifestSchema>;

export const RegisterTaskPackRequestSchema = Type.Object({
  manifest: Type.Record(Type.String(), Type.Unknown())
});
export type RegisterTaskPackRequest = Static<typeof RegisterTaskPackRequestSchema>;

export const UpdateTaskPackStatusRequestSchema = Type.Object({
  status: TaskPackStatusSchema
});
export type UpdateTaskPackStatusRequest = Static<typeof UpdateTaskPackStatusRequestSchema>;

export const TaskPackVersionSchema = Type.Object({
  id: Type.String(),
  task_pack_id: Type.String(),
  version: Type.String(),
  manifest_version: Type.String(),
  manifest_sha256: Type.String(),
  manifest: Type.Record(Type.String(), Type.Unknown()),
  parameters_schema: Type.Record(Type.String(), Type.Unknown()),
  result_schema: Type.Record(Type.String(), Type.Unknown()),
  compatibility: Type.Record(Type.String(), Type.Unknown()),
  licence: Type.Record(Type.String(), Type.Unknown()),
  status: TaskPackStatusSchema,
  published_by: Type.Union([Type.String(), Type.Null()]),
  published_at: Type.String()
});
export type TaskPackVersion = Static<typeof TaskPackVersionSchema>;

export const TaskPackSummarySchema = Type.Object({
  id: Type.String(),
  display_name: Type.String(),
  description: Type.String(),
  domain: Type.String(),
  publisher: Type.String(),
  current_status: TaskPackStatusSchema,
  latest_version: Type.Union([TaskPackVersionSchema, Type.Null()]),
  created_at: Type.String(),
  updated_at: Type.String()
});
export type TaskPackSummary = Static<typeof TaskPackSummarySchema>;

export const TaskPackListResponseSchema = Type.Object({
  task_packs: Type.Array(TaskPackSummarySchema)
});
export type TaskPackListResponse = Static<typeof TaskPackListResponseSchema>;

export const TaskPackVersionListResponseSchema = Type.Object({
  versions: Type.Array(TaskPackVersionSchema)
});
export type TaskPackVersionListResponse = Static<typeof TaskPackVersionListResponseSchema>;

export const RegisterModelArtifactRequestSchema = Type.Object({
  name: Type.String({ minLength: 2, maxLength: 120 }),
  version: Type.String({ minLength: 1, maxLength: 40 }),
  framework: Type.String({ minLength: 1, maxLength: 60 }),
  storage_key: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  onnx_base64: Type.Optional(Type.String({ minLength: 4, maxLength: 20_000_000 })),
  sha256: Type.String({ minLength: 64, maxLength: 64 }),
  licence: Type.Record(Type.String(), Type.Unknown()),
  provenance: Type.Record(Type.String(), Type.Unknown()),
  runtime_requirements: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});
export type RegisterModelArtifactRequest = Static<typeof RegisterModelArtifactRequestSchema>;

export const ModelArtifactSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  version: Type.String(),
  framework: Type.String(),
  storage_key: Type.Union([Type.String(), Type.Null()]),
  sha256: Type.String(),
  licence: Type.Record(Type.String(), Type.Unknown()),
  provenance: Type.Record(Type.String(), Type.Unknown()),
  runtime_requirements: Type.Record(Type.String(), Type.Unknown()),
  status: ModelArtifactStatusSchema,
  created_at: Type.String()
});
export type ModelArtifact = Static<typeof ModelArtifactSchema>;

export const ModelArtifactListResponseSchema = Type.Object({
  models: Type.Array(ModelArtifactSchema)
});
export type ModelArtifactListResponse = Static<typeof ModelArtifactListResponseSchema>;

export const FrameSuitabilityMetricsSchema = Type.Object({
  width: Type.Integer(),
  height: Type.Integer(),
  mean_luminance: Type.Number(),
  sharpness_laplacian_var: Type.Number(),
  dynamic_range_p95_p5: Type.Number(),
  radial_vignette_delta: Type.Number(),
  specular_glare_fraction: Type.Number(),
  estimated_foreground_fraction: Type.Number(),
  dark_border_fraction: Type.Number(),
  inferred_polarity: Type.Union([Type.Literal('bright_on_dark'), Type.Literal('dark_on_bright')]),
  colorfulness_index: Type.Number()
});
export type FrameSuitabilityMetrics = Static<typeof FrameSuitabilityMetricsSchema>;

export const FrameVersionRecommendationSchema = Type.Object({
  task_pack_id: Type.String(),
  recommended_version: Type.String(),
  advisory_confidence: Type.Union([
    Type.Literal('low'),
    Type.Literal('medium'),
    Type.Literal('high')
  ]),
  rationale: Type.String(),
  rollback_version: Type.Union([Type.String(), Type.Null()])
});
export type FrameVersionRecommendation = Static<typeof FrameVersionRecommendationSchema>;

export const FrameSuitabilityAdviseRequestSchema = Type.Object({
  asset_id: Type.String({ minLength: 1 }),
  task_pack_id: Type.Optional(Type.String({ minLength: 1 }))
});
export type FrameSuitabilityAdviseRequest = Static<typeof FrameSuitabilityAdviseRequestSchema>;

export const LiveFrameSuitabilityAdviseRequestSchema = Type.Object({
  image_base64: Type.String({ minLength: 16, maxLength: 7_000_000 }),
  task_pack_id: Type.Optional(Type.String({ minLength: 1 }))
});
export type LiveFrameSuitabilityAdviseRequest = Static<
  typeof LiveFrameSuitabilityAdviseRequestSchema
>;

export const FrameSuitabilityAdvisoryResponseSchema = Type.Object({
  schema_version: Type.Literal('p69.frame_suitability_advisory.v1'),
  advisor_version: Type.String(),
  evidence_type: Type.Literal('heuristic_capture_advisory'),
  sha256: Type.String(),
  capture_quality_verdict: Type.Union([
    Type.Literal('pass'),
    Type.Literal('warning'),
    Type.Literal('fail')
  ]),
  quality_flags: Type.Array(Type.String()),
  metrics: FrameSuitabilityMetricsSchema,
  recommendations: Type.Array(FrameVersionRecommendationSchema),
  limitations: Type.Array(Type.String())
});
export type FrameSuitabilityAdvisoryResponse = Static<
  typeof FrameSuitabilityAdvisoryResponseSchema
>;

export const TaskPackVersionCompareSummarySchema = Type.Object({
  task_pack_version: Type.String(),
  elapsed_ms: Type.Number(),
  abstained: Type.Boolean(),
  abstention_reasons: Type.Array(Type.String()),
  coordinate_space: Type.String(),
  capture_quality_verdict: Type.Union([Type.String(), Type.Null()]),
  primary_metric_label: Type.String(),
  primary_count: Type.Integer(),
  anomaly_score: Type.Union([Type.Number(), Type.Null()]),
  glare_suppressed_fraction: Type.Union([Type.Number(), Type.Null()]),
  scoring_mode: Type.Union([Type.String(), Type.Null()]),
  segmentation_mode: Type.Union([Type.String(), Type.Null()]),
  d50_px: Type.Union([Type.Number(), Type.Null()]),
  d50_um: Type.Union([Type.Number(), Type.Null()]),
  mean_circularity: Type.Union([Type.Number(), Type.Null()]),
  quality_flags: Type.Array(Type.String())
});
export type TaskPackVersionCompareSummary = Static<typeof TaskPackVersionCompareSummarySchema>;

export const TaskPackVersionCompareRequestSchema = Type.Object({
  asset_id: Type.String({ minLength: 1 }),
  task_pack_id: Type.String({ minLength: 1 }),
  version_a: Type.String({ minLength: 1 }),
  version_b: Type.String({ minLength: 1 }),
  parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown()))
});
export type TaskPackVersionCompareRequest = Static<typeof TaskPackVersionCompareRequestSchema>;

export const TaskPackVersionCompareResponseSchema = Type.Object({
  schema_version: Type.Literal('p69.task_pack_version_comparison.v1'),
  evidence_type: Type.Literal('read_only_side_by_side_comparison'),
  asset_id: Type.String(),
  sha256: Type.String(),
  task_pack_id: Type.String(),
  version_a: TaskPackVersionCompareSummarySchema,
  version_b: TaskPackVersionCompareSummarySchema,
  delta: Type.Object({
    elapsed_ms_b_minus_a: Type.Number(),
    primary_count_b_minus_a: Type.Integer(),
    abstention_changed: Type.Boolean(),
    coordinate_space_changed: Type.Boolean()
  }),
  limitations: Type.Array(Type.String())
});
export type TaskPackVersionCompareResponse = Static<typeof TaskPackVersionCompareResponseSchema>;
