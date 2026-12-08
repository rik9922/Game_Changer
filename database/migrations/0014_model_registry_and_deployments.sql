-- P19 / M19: Model Registry Governance, Exact Deployment Binding & End-to-End Provenance

CREATE TABLE IF NOT EXISTS model_deployments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE RESTRICT,
  task_pack_id TEXT NOT NULL REFERENCES task_packs(id) ON DELETE RESTRICT,
  task_pack_version_id TEXT NOT NULL REFERENCES task_pack_versions(id) ON DELETE RESTRICT,
  task_pack_manifest_sha256 TEXT NOT NULL,
  model_artifact_id TEXT NOT NULL REFERENCES model_artifacts(id) ON DELETE RESTRICT,
  model_version TEXT NOT NULL,
  model_sha256 TEXT NOT NULL,
  validated_input_spec_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  validated_output_spec_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  compatibility_check_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'superseded', 'rolled_back', 'retired')
  ),
  previous_deployment_id TEXT REFERENCES model_deployments(id) ON DELETE RESTRICT,
  deployed_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  deployed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retired_at TIMESTAMPTZ,
  rationale TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_model_deployments_active_scope
  ON model_deployments (COALESCE(workspace_id, '__global__'), task_pack_version_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_model_deployments_history
  ON model_deployments (task_pack_version_id, deployed_at DESC);

CREATE TABLE IF NOT EXISTS model_deployment_events (
  id TEXT PRIMARY KEY,
  deployment_id TEXT REFERENCES model_deployments(id) ON DELETE RESTRICT,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('deployed', 'superseded', 'rolled_back', 'retired', 'compatibility_rejected')
  ),
  actor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  from_model_artifact_id TEXT REFERENCES model_artifacts(id) ON DELETE RESTRICT,
  to_model_artifact_id TEXT REFERENCES model_artifacts(id) ON DELETE RESTRICT,
  rationale TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_deployment_events_deployment
  ON model_deployment_events (deployment_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_model_deployment_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'model_deployments records are immutable; DELETE is forbidden';
  END IF;

  IF (
    NEW.id IS DISTINCT FROM OLD.id OR
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR
    NEW.task_pack_id IS DISTINCT FROM OLD.task_pack_id OR
    NEW.task_pack_version_id IS DISTINCT FROM OLD.task_pack_version_id OR
    NEW.task_pack_manifest_sha256 IS DISTINCT FROM OLD.task_pack_manifest_sha256 OR
    NEW.model_artifact_id IS DISTINCT FROM OLD.model_artifact_id OR
    NEW.model_version IS DISTINCT FROM OLD.model_version OR
    NEW.model_sha256 IS DISTINCT FROM OLD.model_sha256 OR
    NEW.validated_input_spec_json IS DISTINCT FROM OLD.validated_input_spec_json OR
    NEW.validated_output_spec_json IS DISTINCT FROM OLD.validated_output_spec_json OR
    NEW.compatibility_check_json IS DISTINCT FROM OLD.compatibility_check_json OR
    NEW.previous_deployment_id IS DISTINCT FROM OLD.previous_deployment_id OR
    NEW.deployed_by_user_id IS DISTINCT FROM OLD.deployed_by_user_id OR
    NEW.deployed_at IS DISTINCT FROM OLD.deployed_at OR
    NEW.rationale IS DISTINCT FROM OLD.rationale
  ) THEN
    RAISE EXCEPTION 'model_deployments binding fields are immutable; only active -> superseded|rolled_back|retired is permitted';
  END IF;

  IF NOT (OLD.status = 'active' AND NEW.status IN ('superseded', 'rolled_back', 'retired')) THEN
    RAISE EXCEPTION 'Invalid status transition on model_deployments (% -> %)', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_model_deployments_immutable ON model_deployments;
CREATE TRIGGER trg_model_deployments_immutable
  BEFORE UPDATE OR DELETE ON model_deployments
  FOR EACH ROW
  EXECUTE FUNCTION prevent_model_deployment_mutation();

DROP TRIGGER IF EXISTS trg_model_deployment_events_append_only ON model_deployment_events;
CREATE TRIGGER trg_model_deployment_events_append_only
  BEFORE UPDATE OR DELETE ON model_deployment_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

-- Historical model provenance on analysis_results (ON DELETE RESTRICT, never SET NULL per TC-10)
ALTER TABLE analysis_results
  ADD COLUMN IF NOT EXISTS task_pack_version_id TEXT REFERENCES task_pack_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS task_pack_manifest_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS model_deployment_id TEXT REFERENCES model_deployments(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS model_artifact_id TEXT REFERENCES model_artifacts(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS model_artifact_kind TEXT,
  ADD COLUMN IF NOT EXISTS model_name TEXT,
  ADD COLUMN IF NOT EXISTS model_version TEXT,
  ADD COLUMN IF NOT EXISTS model_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS model_signature_status TEXT;
