-- P18 / M18: Model Training, Evaluation, Weight Integrity & Signing Infrastructure

CREATE TABLE IF NOT EXISTS training_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  dataset_version_id TEXT NOT NULL REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  architecture TEXT NOT NULL CHECK (
    architecture IN ('classical_logreg_features', 'classical_mlp_features')
  ),
  hyperparameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  resource_budget_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (
    state IN ('queued', 'leased', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  progress_stage TEXT NOT NULL DEFAULT 'queued',
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  worker_id TEXT,
  lease_token TEXT,
  lease_expires_at TIMESTAMPTZ,
  checkpoint_storage_key TEXT,
  cancel_requested_at TIMESTAMPTZ,
  error_code TEXT,
  error_message TEXT,
  requested_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_training_jobs_workspace_idempotency
  ON training_jobs (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_training_jobs_workspace_state
  ON training_jobs (workspace_id, state, created_at DESC);

CREATE TABLE IF NOT EXISTS training_runs (
  id TEXT PRIMARY KEY,
  training_job_id TEXT NOT NULL UNIQUE REFERENCES training_jobs(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  dataset_version_id TEXT NOT NULL REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  dataset_snapshot_sha256 TEXT NOT NULL,
  seed INTEGER NOT NULL,
  backend_used TEXT NOT NULL,
  dependency_versions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  epoch_metrics_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  validation_metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  peak_rss_mb DOUBLE PRECISION,
  artifact_storage_key TEXT,
  artifact_sha256 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trusted_signing_keys (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL UNIQUE,
  algorithm TEXT NOT NULL CHECK (algorithm = 'ed25519'),
  public_key_pem TEXT NOT NULL,
  fingerprint_sha256 TEXT NOT NULL,
  owner_label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  registered_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

ALTER TABLE model_artifacts
  ADD COLUMN IF NOT EXISTS artifact_kind TEXT NOT NULL DEFAULT 'builtin_adapter'
    CHECK (artifact_kind IN ('builtin_adapter', 'classical_trained_model', 'ml_weight_model')),
  ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'approved'
    CHECK (
      lifecycle_status IN (
        'experimental',
        'training',
        'evaluating',
        'awaiting_approval',
        'approved',
        'deployed',
        'deprecated',
        'rejected'
      )
    ),
  ADD COLUMN IF NOT EXISTS architecture TEXT,
  ADD COLUMN IF NOT EXISTS training_run_id TEXT REFERENCES training_runs(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS dataset_version_id TEXT REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS input_spec_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS output_spec_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS signature_algorithm TEXT CHECK (signature_algorithm IN ('ed25519')),
  ADD COLUMN IF NOT EXISTS signature_b64 TEXT,
  ADD COLUMN IF NOT EXISTS signing_key_id TEXT REFERENCES trusted_signing_keys(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_rationale TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_model_artifacts_trained_weights'
  ) THEN
    ALTER TABLE model_artifacts
      ADD CONSTRAINT chk_model_artifacts_trained_weights
      CHECK (
        artifact_kind = 'builtin_adapter'
        OR (storage_key IS NOT NULL AND length(sha256) = 64)
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS model_evaluations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  model_artifact_id TEXT NOT NULL REFERENCES model_artifacts(id) ON DELETE RESTRICT,
  training_run_id TEXT NOT NULL REFERENCES training_runs(id) ON DELETE RESTRICT,
  dataset_version_id TEXT NOT NULL REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  evaluated_split TEXT NOT NULL CHECK (evaluated_split IN ('val', 'test')),
  metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  confusion_or_error_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  latency_benchmark_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  evaluated_by_worker_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_evaluations_artifact_split
  ON model_evaluations (model_artifact_id, evaluated_split, created_at DESC);
