import type {
  ModelCard,
  ModelEvaluation,
  ModelQualificationReport
} from '@camera-intel/api-contracts';
import type { modelArtifacts, trainingRuns } from '../../db/schema.js';

export function buildStructuredModelCard(input: {
  model: typeof modelArtifacts.$inferSelect;
  checksumIntact: boolean;
  signatureStatus: string;
  run: typeof trainingRuns.$inferSelect | null;
  evaluations: ModelEvaluation[];
  qualificationReports: ModelQualificationReport[];
  datasetInfo?: {
    dataset_id: string;
    dataset_name: string;
    dataset_version: number;
    problem_type: string;
    sample_counts_by_split: Record<string, number>;
    contains_only_synthetic_data: boolean;
  } | null;
}): ModelCard {
  const { model, run, evaluations, qualificationReports } = input;
  const prov = (model.provenanceJson ?? {}) as Record<string, unknown>;
  const outSpec = (model.outputSpecJson ?? {}) as Record<string, unknown>;
  const inSpec = (model.inputSpecJson ?? {}) as Record<string, unknown>;
  const reqs = (model.runtimeRequirementsJson ?? {}) as Record<string, unknown>;
  const taskType = String(outSpec.task_type ?? input.datasetInfo?.problem_type ?? 'classification');
  const modelSpec =
    outSpec.model_specification && typeof outSpec.model_specification === 'object'
      ? (outSpec.model_specification as Record<string, unknown>)
      : null;

  const latestQual = qualificationReports[0] ?? null;

  const intendedUse =
    modelSpec && typeof modelSpec.target_variable === 'string'
      ? `Local visual ${taskType} targeting '${modelSpec.target_variable}' under verified calibration & quality gates (architecture: ${model.architecture ?? 'unknown'}).`
      : `Local visual ${taskType} model (${model.architecture ?? 'unknown'}) requiring human review prior to operational acceptance.`;

  const nonGoals = [
    'Does not establish hidden/occluded objects, chemical composition, mass, or medical diagnoses from single RGB images.',
    'Not qualified for generalized cross-domain or out-of-envelope operation without independent real external evaluation.',
    'Model confidence scores are not calibrated physical probabilities unless independently validated on domain holdout captures.',
    'Synthetic-only validation demonstrates software execution only and must not substitute for real physical qualification.'
  ];

  const knownLimitations: string[] = [];
  if (modelSpec && typeof modelSpec.failure_modes === 'string') {
    knownLimitations.push(modelSpec.failure_modes);
  }
  if (modelSpec && typeof modelSpec.abstention_rules === 'string') {
    knownLimitations.push(`Abstention policy: ${modelSpec.abstention_rules}`);
  }
  if (input.datasetInfo?.contains_only_synthetic_data) {
    knownLimitations.push(
      'Trained on synthetic/debug imagery only; real physical accuracy is unproven until external real capture qualification passes.'
    );
  }
  if (latestQual) {
    if (latestQual.is_synthetic_only) {
      knownLimitations.push(
        'Latest qualification ran on synthetic-only assets and is blocked from claiming real-world production qualification.'
      );
    }
    for (const reason of latestQual.blocking_reasons) {
      knownLimitations.push(`Qualification gate blocker: ${reason}`);
    }
  }
  if (knownLimitations.length === 0) {
    knownLimitations.push(
      'Bound to captured resolution, illumination, focus, and camera calibration envelope of its training dataset; human review required.'
    );
  }

  const annPayloadShas = (prov.annotation_payload_sha256s ?? {}) as Record<string, unknown>;
  const assetShas = (prov.asset_sha256s ?? {}) as Record<string, unknown>;

  return {
    schema_version: 'p38.model_card.v1',
    model_id: model.id,
    name: model.name,
    version: model.version,
    architecture: model.architecture,
    intended_use: intendedUse,
    non_goals: nonGoals,
    dataset_source: input.datasetInfo ?? {
      dataset_version_id: model.datasetVersionId,
      note: 'Dataset version metadata linked by dataset_version_id'
    },
    dataset_hashes: {
      dataset_snapshot_sha256: prov.dataset_snapshot_sha256 ?? run?.datasetSnapshotSha256 ?? null,
      annotation_version_count: Array.isArray(prov.annotation_version_ids)
        ? prov.annotation_version_ids.length
        : Object.keys(annPayloadShas).length,
      annotation_payload_sha256_count: Object.keys(annPayloadShas).length,
      asset_sha256_count: Object.keys(assetShas).length
    },
    training_configuration: {
      architecture: model.architecture,
      preprocessing_version: prov.preprocessing_version ?? inSpec.preprocessing_version ?? null,
      seed: prov.seed ?? run?.seed ?? null,
      hyperparameters: prov.hyperparameters ?? {},
      backend_used: run?.backendUsed ?? model.framework
    },
    weight_provenance: {
      model_artifact_id: model.id,
      version: model.version,
      artifact_sha256: model.sha256,
      checksum_intact: input.checksumIntact,
      signature_status: input.signatureStatus,
      signing_key_id: model.signingKeyId,
      training_job_id: prov.training_job_id ?? run?.trainingJobId ?? null,
      training_run_id: model.trainingRunId
    },
    evaluation_results: evaluations.map((ev) => ({
      evaluation_id: ev.id,
      evaluated_split: ev.evaluated_split,
      qualification_verdict: ev.qualification_verdict ?? 'not_run',
      is_synthetic_only: ev.is_synthetic_only ?? false,
      metrics: ev.metrics,
      latency_benchmark: ev.latency_benchmark,
      ...(ev.statistical_report && Object.keys(ev.statistical_report).length > 0
        ? { statistical_report: ev.statistical_report }
        : {})
    })),
    known_limitations: knownLimitations,
    hardware_requirements: {
      cpu_fallback: reqs.cpu_fallback ?? true,
      max_memory_mb: reqs.max_memory_mb ?? 2048,
      measured_peak_rss_mb: run?.peakRssMb ?? null,
      target_runtime: 'Apple Silicon MacBook Air M5 (16 GB unified memory) or CPU fallback'
    },
    licence: model.licenceJson ?? { model_licence: 'workspace-trained', proprietary_api: false },
    approval_status: {
      lifecycle_status: model.lifecycleStatus,
      qualification_status: model.qualificationStatus,
      qualification_protocol_id: model.qualificationProtocolId,
      approved_by_user_id: model.approvedByUserId,
      approved_at: model.approvedAt ? model.approvedAt.toISOString() : null,
      approval_rationale: model.approvalRationale
    }
  };
}
