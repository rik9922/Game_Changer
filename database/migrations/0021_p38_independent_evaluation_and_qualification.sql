-- P38: Independent Evaluation, Robustness and Model Qualification (§6.8)
-- Additive expand-only migration preserving P00-P37 API and DB compatibility.

ALTER TABLE model_artifacts
  ADD COLUMN IF NOT EXISTS qualification_status TEXT NOT NULL DEFAULT 'unqualified'
    CHECK (
      qualification_status IN (
        'unqualified',
        'evaluating',
        'failed_qualification',
        'qualified'
      )
    ),
  ADD COLUMN IF NOT EXISTS qualification_protocol_id TEXT,
  ADD COLUMN IF NOT EXISTS qualification_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS model_card_json JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'model_evaluations_evaluated_split_check'
  ) THEN
    ALTER TABLE model_evaluations DROP CONSTRAINT model_evaluations_evaluated_split_check;
  END IF;
END $$;

ALTER TABLE model_evaluations
  ALTER COLUMN training_run_id DROP NOT NULL,
  ALTER COLUMN dataset_version_id DROP NOT NULL;

ALTER TABLE model_evaluations
  ADD CONSTRAINT model_evaluations_evaluated_split_check
  CHECK (
    evaluated_split IN (
      'val',
      'test',
      'external',
      'cross_device',
      'negative_oos',
      'robustness'
    )
  );

ALTER TABLE model_evaluations
  ADD COLUMN IF NOT EXISTS evaluation_protocol_id TEXT,
  ADD COLUMN IF NOT EXISTS robustness_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS statistical_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS failure_cases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS qualification_verdict TEXT NOT NULL DEFAULT 'not_run'
    CHECK (
      qualification_verdict IN (
        'not_run',
        'pass',
        'fail',
        'blocked_synthetic_only'
      )
    ),
  ADD COLUMN IF NOT EXISTS is_synthetic_only BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS model_evaluation_protocols (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  task_type TEXT NOT NULL,
  operating_envelope_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  thresholds_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  require_real_non_synthetic BOOLEAN NOT NULL DEFAULT TRUE,
  require_cross_device_or_external BOOLEAN NOT NULL DEFAULT FALSE,
  require_negative_oos BOOLEAN NOT NULL DEFAULT FALSE,
  protocol_sha256 TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_evaluation_protocols_ws
  ON model_evaluation_protocols (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS model_qualification_reports (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  model_artifact_id TEXT NOT NULL REFERENCES model_artifacts(id) ON DELETE RESTRICT,
  model_sha256 TEXT NOT NULL,
  protocol_id TEXT REFERENCES model_evaluation_protocols(id) ON DELETE RESTRICT,
  protocol_sha256 TEXT NOT NULL,
  dataset_version_id TEXT REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  evaluation_id TEXT REFERENCES model_evaluations(id) ON DELETE RESTRICT,
  evaluated_split TEXT NOT NULL,
  is_synthetic_only BOOLEAN NOT NULL DEFAULT FALSE,
  acceptance_gate_passed BOOLEAN NOT NULL,
  qualification_verdict TEXT NOT NULL CHECK (
    qualification_verdict IN ('pass', 'fail', 'blocked_synthetic_only')
  ),
  blocking_reasons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  statistical_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  robustness_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  failure_cases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  model_card_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_qualification_reports_model
  ON model_qualification_reports (model_artifact_id, created_at DESC);
