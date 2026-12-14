import { type Static, Type } from '@sinclair/typebox';
import { TrainingDatasetVersionSchema } from './datasets.js';
import {
  ArtifactKindSchema,
  ModelEvaluationSchema,
  SignatureVerificationStatusSchema,
  TrainedModelSummarySchema,
  TrainingRunSchema
} from './training.js';

export const DeploymentStatusSchema = Type.Union([
  Type.Literal('active'),
  Type.Literal('superseded'),
  Type.Literal('rolled_back'),
  Type.Literal('retired')
]);
export type DeploymentStatus = Static<typeof DeploymentStatusSchema>;

export const ModelLifecycleDecisionRequestSchema = Type.Object({
  decision: Type.Union([
    Type.Literal('start_evaluation'),
    Type.Literal('mark_awaiting_approval'),
    Type.Literal('approve'),
    Type.Literal('reject'),
    Type.Literal('deprecate')
  ]),
  rationale: Type.String({ minLength: 3, maxLength: 1000 }),
  strict_qualification: Type.Optional(Type.Boolean()),
  protocol_id: Type.Optional(Type.String({ minLength: 1 }))
});
export type ModelLifecycleDecisionRequest = Static<typeof ModelLifecycleDecisionRequestSchema>;

export const CreateModelDeploymentRequestSchema = Type.Object({
  workspace_id: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
  task_pack_id: Type.String({ minLength: 1 }),
  task_pack_version_id: Type.String({ minLength: 1 }),
  model_artifact_id: Type.String({ minLength: 1 }),
  abstention_threshold: Type.Optional(
    Type.Union([Type.Number({ minimum: 0, maximum: 1 }), Type.Null()])
  ),
  rationale: Type.String({ minLength: 3, maxLength: 1000 })
});
export type CreateModelDeploymentRequest = Static<typeof CreateModelDeploymentRequestSchema>;

export const RollbackDeploymentRequestSchema = Type.Object({
  target_model_artifact_id: Type.String({ minLength: 1 }),
  rationale: Type.String({ minLength: 3, maxLength: 1000 })
});
export type RollbackDeploymentRequest = Static<typeof RollbackDeploymentRequestSchema>;

export const ModelDeploymentSchema = Type.Object({
  id: Type.String(),
  workspace_id: Type.Union([Type.String(), Type.Null()]),
  task_pack_id: Type.String(),
  task_pack_version_id: Type.String(),
  task_pack_manifest_sha256: Type.String(),
  model_artifact_id: Type.String(),
  model_version: Type.String(),
  model_sha256: Type.String(),
  validated_input_spec: Type.Record(Type.String(), Type.Unknown()),
  validated_output_spec: Type.Record(Type.String(), Type.Unknown()),
  compatibility_check: Type.Record(Type.String(), Type.Unknown()),
  abstention_threshold: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  status: DeploymentStatusSchema,
  previous_deployment_id: Type.Union([Type.String(), Type.Null()]),
  deployed_by_user_id: Type.String(),
  deployed_at: Type.String({ format: 'date-time' }),
  retired_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  rationale: Type.String()
});
export type ModelDeployment = Static<typeof ModelDeploymentSchema>;

export const ModelDeploymentEventSchema = Type.Object({
  id: Type.String(),
  deployment_id: Type.Union([Type.String(), Type.Null()]),
  workspace_id: Type.Union([Type.String(), Type.Null()]),
  event_type: Type.Union([
    Type.Literal('deployed'),
    Type.Literal('superseded'),
    Type.Literal('rolled_back'),
    Type.Literal('retired'),
    Type.Literal('compatibility_rejected')
  ]),
  actor_user_id: Type.String(),
  from_model_artifact_id: Type.Union([Type.String(), Type.Null()]),
  to_model_artifact_id: Type.Union([Type.String(), Type.Null()]),
  rationale: Type.String(),
  details: Type.Record(Type.String(), Type.Unknown()),
  created_at: Type.String({ format: 'date-time' })
});
export type ModelDeploymentEvent = Static<typeof ModelDeploymentEventSchema>;

export const EndToEndLineageResponseSchema = Type.Object({
  result: Type.Object({
    id: Type.String(),
    job_id: Type.String(),
    status: Type.String(),
    payload: Type.Record(Type.String(), Type.Unknown()),
    created_at: Type.String({ format: 'date-time' })
  }),
  task_pack: Type.Object({
    task_pack_id: Type.String(),
    task_pack_version: Type.String(),
    task_pack_version_id: Type.Union([Type.String(), Type.Null()]),
    task_pack_manifest_sha256: Type.Union([Type.String(), Type.Null()])
  }),
  deployment: Type.Union([ModelDeploymentSchema, Type.Null()]),
  model: Type.Union([TrainedModelSummarySchema, Type.Null()]),
  historical_model_snapshot: Type.Union([
    Type.Object({
      model_deployment_id: Type.Union([Type.String(), Type.Null()]),
      model_artifact_id: Type.String(),
      model_artifact_kind: Type.Union([ArtifactKindSchema, Type.Null()]),
      model_name: Type.Union([Type.String(), Type.Null()]),
      model_version: Type.Union([Type.String(), Type.Null()]),
      model_sha256: Type.Union([Type.String(), Type.Null()]),
      model_signature_status: Type.Union([SignatureVerificationStatusSchema, Type.Null()])
    }),
    Type.Null()
  ]),
  training_run: Type.Union([TrainingRunSchema, Type.Null()]),
  dataset_version: Type.Union([TrainingDatasetVersionSchema, Type.Null()]),
  evaluations: Type.Array(ModelEvaluationSchema),
  source_media: Type.Array(
    Type.Object({
      asset_id: Type.String(),
      original_filename: Type.String(),
      sha256: Type.String(),
      integrity_status: Type.String(),
      quality_assessment_id: Type.Union([Type.String(), Type.Null()]),
      restoration_run_id: Type.Union([Type.String(), Type.Null()])
    })
  ),
  provenance_sha256: Type.String()
});
export type EndToEndLineageResponse = Static<typeof EndToEndLineageResponseSchema>;
