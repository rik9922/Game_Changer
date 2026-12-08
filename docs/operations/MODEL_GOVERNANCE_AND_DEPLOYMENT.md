# Model Governance, Exact Task Pack Deployment & End-to-End Lineage (`P19`)

## 1. Governance Lifecycle & Artifact Separation

- **Built-in OpenCV Adapters (`artifact_kind = 'builtin_adapter'`):** Deterministic Task Pack algorithms (`baseline-inspection`, `particle-inspection`, etc.). Lifecycle governance endpoints reject them with `422 INVALID_MODEL_KIND` so classical Task Pack algorithms and trainable weights remain strictly separated.
- **Trainable Weight Models (`classical_trained_model` / `ml_weight_model`):**
  - Transitions (`approve`, `reject`, `deprecate`) via `POST /api/v1/trained-models/:modelId/lifecycle` require `owner` or `admin` workspace membership (`403 FORBIDDEN` otherwise).
  - Approval requires intact disk SHA-256 verification (`409 ARTIFACT_CHECKSUM_MISMATCH` on tamper), valid or unsigned non-revoked signature status (`422 INVALID_MODEL_SIGNATURE` for `invalid_signature` or `revoked_key`), and at least one recorded split evaluation (`422 MISSING_MODEL_EVALUATIONS`).
  - Deprecating an actively deployed model retires its active `model_deployments` rows atomically and appends `retired` events to `model_deployment_events`.

## 2. Exact Task Pack Version Binding & Policy Enforcement

- **Database Guarantees (`database/migrations/0014_model_registry_and_deployments.sql`):**
  - `model_deployments` binds exact `(workspace_id, task_pack_id, task_pack_version_id, task_pack_manifest_sha256, model_artifact_id, model_version, model_sha256)`.
  - Partial unique index `uq_model_deployments_active_scope` guarantees at most one `active` deployment per `(COALESCE(workspace_id, '__global__'), task_pack_version_id)`.
  - `trg_model_deployments_immutable` blocks `DELETE` and blocks mutating historical binding columns (`workspace_id`, `task_pack_id`, `task_pack_version_id`, `task_pack_manifest_sha256`, `model_artifact_id`, `model_version`, `model_sha256`, `validated_input_spec_json`, `validated_output_spec_json`, `deployed_by_user_id`, `deployed_at`, `previous_deployment_id`), allowing only `status` and `retired_at` supersession/rollback transitions.
  - `model_deployment_events` is protected by `trg_model_deployment_events_append_only` blocking `UPDATE` and `DELETE`.
- **Compatibility & Signing Policy Gates:**
  - `POST /api/v1/model-deployments` validates `input_spec_json.media_kind` against Task Pack `manifest.inputs.media` prefixes (e.g., `image` matches `image/png`) and requires non-empty `output_spec_json.classes`. Failures return `422 INCOMPATIBLE_MODEL_SPEC` and insert a `compatibility_rejected` audit event.
  - Setting `REQUIRE_SIGNED_MODEL_DEPLOYMENTS=true` enforces verified Ed25519 signatures on every deployment and rollback (`422 UNSIGNED_MODEL_BLOCKED` for `unsigned_checksum_only` weights).

## 3. Atomic Rollback Procedure

1. Identify the active `model_deployments` row ID and target previously approved/deployed `model_artifact_id`.
2. Call `POST /api/v1/model-deployments/:deploymentId/rollback` with `{ target_model_artifact_id, rationale }`.
3. Inside one PostgreSQL transaction, the API re-validates checksum/signature/policy/compatibility for the target weights, marks the current deployment `rolled_back` (`retired_at = NOW()`), inserts a new `active` `model_deployments` row referencing `previous_deployment_id`, and appends a `rolled_back` event.

## 4. Live Deployed Inference & `TC-10` Historical Provenance

- `POST /api/v1/analysis-jobs/:jobId/run-deployed` claims the queued job under PostgreSQL `heavy_compute_slot_0`, resolves the workspace-scoped (or global fallback) active `model_deployments` binding, re-verifies the disk SHA-256 and Ed25519 signature immediately prior to inference, executes `services/vision_worker/training_engine.py predict`, and records `model_deployment_id`, `model_artifact_id`, `model_artifact_kind`, `model_name`, `model_version`, `model_sha256`, `model_signature_status`, `task_pack_version_id`, and `task_pack_manifest_sha256` directly onto `analysis_results` with `ON DELETE RESTRICT` foreign keys.
- `GET /api/v1/analysis-results/:resultId/provenance` (`p12.provenance.v1`) and `GET /api/v1/results/:resultId/lineage` reconstruct the full chain from original `media_assets` -> `quality_assessments` / `restoration_runs` -> `training_dataset_versions` (`snapshot_sha256`) -> `training_runs` -> `model_evaluations` -> `model_deployments` -> `analysis_results`, preserving historical hashes even after newer versions deploy or roll back.
