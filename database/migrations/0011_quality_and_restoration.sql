-- P16 / M16: Image Quality Assessment & Controlled Restoration Engine
-- Immutable versioned quality_profiles & restoration_profiles protected by PG BEFORE UPDATE/DELETE triggers,
-- persisted quality_assessments & restoration_runs, and additive provenance links on job_inputs.

CREATE TABLE IF NOT EXISTS quality_profiles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE RESTRICT,
  task_pack_id TEXT NOT NULL REFERENCES task_packs(id) ON DELETE RESTRICT,
  task_pack_version_id TEXT REFERENCES task_pack_versions(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  thresholds_json JSONB NOT NULL,
  profile_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated')),
  created_by_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_pack_id, name, version)
);

CREATE TABLE IF NOT EXISTS restoration_profiles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  operations_schema_json JSONB NOT NULL,
  allowed_for_quantitative_measurement BOOLEAN NOT NULL DEFAULT FALSE,
  validation_evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  profile_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated')),
  created_by_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, version)
);

CREATE OR REPLACE FUNCTION prevent_quality_profile_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quality_profiles are immutable; DELETE is forbidden';
  END IF;
  IF (
    NEW.id IS DISTINCT FROM OLD.id OR
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR
    NEW.task_pack_id IS DISTINCT FROM OLD.task_pack_id OR
    NEW.task_pack_version_id IS DISTINCT FROM OLD.task_pack_version_id OR
    NEW.name IS DISTINCT FROM OLD.name OR
    NEW.version IS DISTINCT FROM OLD.version OR
    NEW.thresholds_json IS DISTINCT FROM OLD.thresholds_json OR
    NEW.profile_sha256 IS DISTINCT FROM OLD.profile_sha256 OR
    NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR
    NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'quality_profiles parameters and hashes are immutable; publish a new version instead';
  END IF;
  IF NOT (OLD.status = 'active' AND NEW.status IN ('active', 'deprecated')) THEN
    RAISE EXCEPTION 'Invalid status transition on quality_profiles';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_quality_profiles_immutable ON quality_profiles;

CREATE TRIGGER trg_quality_profiles_immutable
  BEFORE UPDATE OR DELETE ON quality_profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_quality_profile_mutation();

CREATE OR REPLACE FUNCTION prevent_restoration_profile_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'restoration_profiles are immutable; DELETE is forbidden';
  END IF;
  IF (
    NEW.id IS DISTINCT FROM OLD.id OR
    NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR
    NEW.name IS DISTINCT FROM OLD.name OR
    NEW.version IS DISTINCT FROM OLD.version OR
    NEW.operations_schema_json IS DISTINCT FROM OLD.operations_schema_json OR
    NEW.allowed_for_quantitative_measurement IS DISTINCT FROM OLD.allowed_for_quantitative_measurement OR
    NEW.validation_evidence_json IS DISTINCT FROM OLD.validation_evidence_json OR
    NEW.profile_sha256 IS DISTINCT FROM OLD.profile_sha256 OR
    NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR
    NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'restoration_profiles operations, hashes, and metrology flags are immutable; publish a new version instead';
  END IF;
  IF NOT (OLD.status = 'active' AND NEW.status IN ('active', 'deprecated')) THEN
    RAISE EXCEPTION 'Invalid status transition on restoration_profiles';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_restoration_profiles_immutable ON restoration_profiles;

CREATE TRIGGER trg_restoration_profiles_immutable
  BEFORE UPDATE OR DELETE ON restoration_profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_restoration_profile_mutation();

CREATE TABLE IF NOT EXISTS quality_assessments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  derivative_id TEXT REFERENCES media_derivatives(id) ON DELETE RESTRICT,
  quality_profile_id TEXT NOT NULL REFERENCES quality_profiles(id) ON DELETE RESTRICT,
  quality_profile_version INTEGER NOT NULL,
  quality_profile_sha256 TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('pass', 'warn', 'fail')),
  metrics_json JSONB NOT NULL,
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommendations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  assessment_version TEXT NOT NULL,
  requested_by_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quality_assessments_asset_created
  ON quality_assessments (asset_id, created_at DESC);

CREATE TABLE IF NOT EXISTS restoration_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  source_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  output_derivative_id TEXT REFERENCES media_derivatives(id) ON DELETE RESTRICT,
  restoration_profile_id TEXT NOT NULL REFERENCES restoration_profiles(id) ON DELETE RESTRICT,
  restoration_profile_version INTEGER NOT NULL,
  restoration_profile_sha256 TEXT NOT NULL,
  allowed_for_quantitative_measurement BOOLEAN NOT NULL DEFAULT FALSE,
  parameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  algorithm_version TEXT NOT NULL,
  caution_flags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'succeeded', 'failed', 'cancelled')),
  requested_by_user_id TEXT REFERENCES users(id),
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_restoration_runs_asset_created
  ON restoration_runs (source_asset_id, created_at DESC);

ALTER TABLE job_inputs
  ADD COLUMN IF NOT EXISTS input_derivative_id TEXT REFERENCES media_derivatives(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS restoration_run_id TEXT REFERENCES restoration_runs(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS quality_assessment_id TEXT REFERENCES quality_assessments(id) ON DELETE RESTRICT;
