-- P17 / M17: Dataset Curation, Split Management, Training Authorizations & Leakage Prevention

CREATE TABLE IF NOT EXISTS training_authorizations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('asset', 'project', 'capture_session')),
  target_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  target_project_id TEXT REFERENCES projects(id) ON DELETE RESTRICT,
  target_capture_session_id TEXT REFERENCES capture_sessions(id) ON DELETE RESTRICT,
  authorized_basis TEXT NOT NULL,
  source_reference TEXT NOT NULL,
  allowed_purposes_json JSONB NOT NULL DEFAULT '["model_training"]'::jsonb,
  supersedes_authorization_id TEXT REFERENCES training_authorizations(id) ON DELETE RESTRICT,
  granted_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn', 'expired')),
  withdrawn_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  withdrawn_at TIMESTAMPTZ,
  withdrawal_reason TEXT,
  CONSTRAINT chk_training_authorizations_scope_target CHECK (
    (scope_type = 'asset' AND target_asset_id IS NOT NULL AND target_project_id IS NULL AND target_capture_session_id IS NULL) OR
    (scope_type = 'project' AND target_asset_id IS NULL AND target_project_id IS NOT NULL AND target_capture_session_id IS NULL) OR
    (scope_type = 'capture_session' AND target_asset_id IS NULL AND target_project_id IS NULL AND target_capture_session_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_training_authorizations_project_scope
  ON training_authorizations (workspace_id, project_id, scope_type, status, granted_at DESC);

CREATE INDEX IF NOT EXISTS idx_training_authorizations_asset
  ON training_authorizations (target_asset_id) WHERE target_asset_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_training_authorizations_session
  ON training_authorizations (target_capture_session_id) WHERE target_capture_session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS training_eligibility_records (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL UNIQUE REFERENCES media_assets(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  authorization_id TEXT REFERENCES training_authorizations(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (
    status IN (
      'not_evaluated',
      'not_eligible',
      'candidate',
      'awaiting_annotation',
      'awaiting_verification',
      'approved',
      'excluded',
      'withdrawn'
    )
  ),
  reason TEXT NOT NULL,
  changed_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS training_eligibility_events (
  id TEXT PRIMARY KEY,
  eligibility_record_id TEXT REFERENCES training_eligibility_records(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  authorization_id TEXT REFERENCES training_authorizations(id) ON DELETE RESTRICT,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  reason TEXT NOT NULL,
  changed_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_training_eligibility_events_asset
  ON training_eligibility_events (asset_id, created_at DESC);

CREATE TABLE IF NOT EXISTS asset_annotations (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  annotation_type TEXT NOT NULL CHECK (
    annotation_type IN (
      'classification',
      'bbox',
      'polygon',
      'instance_mask',
      'semantic_mask',
      'landmark',
      'quality_label'
    )
  ),
  source_origin TEXT NOT NULL CHECK (source_origin IN ('human', 'human_corrected', 'model_prediction')),
  verification_status TEXT NOT NULL DEFAULT 'draft' CHECK (
    verification_status IN ('draft', 'verified', 'approved', 'rejected')
  ),
  current_version INTEGER NOT NULL DEFAULT 1 CHECK (current_version >= 1),
  payload_json JSONB NOT NULL,
  payload_sha256 TEXT NOT NULL,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  verified_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_asset_annotations_asset_status
  ON asset_annotations (asset_id, verification_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS asset_annotation_versions (
  id TEXT PRIMARY KEY,
  annotation_id TEXT NOT NULL REFERENCES asset_annotations(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version >= 1),
  annotation_type TEXT NOT NULL,
  source_origin TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  payload_sha256 TEXT NOT NULL,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (annotation_id, version)
);

CREATE TABLE IF NOT EXISTS media_acquisition_groups (
  asset_id TEXT PRIMARY KEY REFERENCES media_assets(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  specimen_id TEXT,
  scene_id TEXT,
  site_id TEXT,
  acquisition_group_key TEXT NOT NULL,
  grouping_source TEXT NOT NULL CHECK (
    grouping_source IN ('specimen', 'scene', 'session_device_window', 'curator_override')
  ),
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_acquisition_groups_key
  ON media_acquisition_groups (workspace_id, acquisition_group_key);

CREATE TABLE IF NOT EXISTS media_perceptual_hashes (
  asset_id TEXT PRIMARY KEY REFERENCES media_assets(id) ON DELETE RESTRICT,
  dhash_hex TEXT NOT NULL,
  phash_hex TEXT NOT NULL,
  hsv_hist_json JSONB NOT NULL,
  algorithm_version TEXT NOT NULL DEFAULT 'p17.perceptual.v1',
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS training_datasets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  problem_type TEXT NOT NULL CHECK (
    problem_type IN ('classification', 'detection', 'segmentation', 'quality', 'regression')
  ),
  description TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS training_dataset_versions (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES training_datasets(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  split_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  class_distribution_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  quality_distribution_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  leakage_audit_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  snapshot_manifest_json JSONB,
  snapshot_sha256 TEXT,
  published_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dataset_id, version)
);

CREATE TABLE IF NOT EXISTS training_dataset_samples (
  dataset_version_id TEXT NOT NULL REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  input_source_type TEXT NOT NULL DEFAULT 'original' CHECK (input_source_type IN ('original')),
  asset_sha256 TEXT NOT NULL,
  annotation_version_id TEXT REFERENCES asset_annotation_versions(id) ON DELETE RESTRICT,
  annotation_payload_sha256 TEXT,
  authorization_id TEXT REFERENCES training_authorizations(id) ON DELETE RESTRICT,
  acquisition_group_key TEXT NOT NULL,
  split TEXT CHECK (split IN ('train', 'val', 'test')),
  excluded_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (dataset_version_id, asset_id),
  CONSTRAINT chk_training_dataset_samples_split_or_excluded CHECK (
    (split IS NOT NULL AND excluded_reason IS NULL) OR
    (split IS NULL AND excluded_reason IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_training_dataset_samples_asset
  ON training_dataset_samples (asset_id);

CREATE TABLE IF NOT EXISTS dataset_near_duplicate_reviews (
  id TEXT PRIMARY KEY,
  dataset_version_id TEXT NOT NULL REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  left_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  right_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  metric_name TEXT NOT NULL,
  distance_score DOUBLE PRECISION NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolution_status TEXT NOT NULL DEFAULT 'unresolved' CHECK (
    resolution_status IN ('unresolved', 'confirmed_same_group', 'confirmed_distinct')
  ),
  reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  rationale TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (left_asset_id < right_asset_id),
  UNIQUE (dataset_version_id, left_asset_id, right_asset_id)
);

CREATE TABLE IF NOT EXISTS dataset_compliance_events (
  id TEXT PRIMARY KEY,
  dataset_version_id TEXT NOT NULL REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'authorization_withdrawn',
      'asset_purged_by_exception',
      'compliance_reviewed',
      'superseded_by_clean_version'
    )
  ),
  affected_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  authorization_id TEXT REFERENCES training_authorizations(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dataset_compliance_events_version
  ON dataset_compliance_events (dataset_version_id, created_at DESC);

CREATE TABLE IF NOT EXISTS dataset_compliance_status (
  dataset_version_id TEXT PRIMARY KEY REFERENCES training_dataset_versions(id) ON DELETE RESTRICT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  compliance_state TEXT NOT NULL DEFAULT 'clean' CHECK (
    compliance_state IN ('clean', 'withdrawal_affected', 'retraining_recommended', 'superseded')
  ),
  withdrawn_asset_count INTEGER NOT NULL DEFAULT 0,
  last_event_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Immutability & Append-Only Triggers (TC-08)

CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only/immutable; % is forbidden', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_training_eligibility_events_append_only ON training_eligibility_events;
CREATE TRIGGER trg_training_eligibility_events_append_only
  BEFORE UPDATE OR DELETE ON training_eligibility_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_asset_annotation_versions_immutable ON asset_annotation_versions;
CREATE TRIGGER trg_asset_annotation_versions_immutable
  BEFORE UPDATE OR DELETE ON asset_annotation_versions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_dataset_compliance_events_append_only ON dataset_compliance_events;
CREATE TRIGGER trg_dataset_compliance_events_append_only
  BEFORE UPDATE OR DELETE ON dataset_compliance_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

CREATE OR REPLACE FUNCTION prevent_published_dataset_version_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('published', 'archived') THEN
      RAISE EXCEPTION 'Published or archived training_dataset_versions cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'draft' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'published' THEN
    IF (
      NEW.id IS DISTINCT FROM OLD.id OR
      NEW.dataset_id IS DISTINCT FROM OLD.dataset_id OR
      NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR
      NEW.version IS DISTINCT FROM OLD.version OR
      NEW.split_config_json IS DISTINCT FROM OLD.split_config_json OR
      NEW.class_distribution_json IS DISTINCT FROM OLD.class_distribution_json OR
      NEW.quality_distribution_json IS DISTINCT FROM OLD.quality_distribution_json OR
      NEW.leakage_audit_json IS DISTINCT FROM OLD.leakage_audit_json OR
      NEW.snapshot_manifest_json IS DISTINCT FROM OLD.snapshot_manifest_json OR
      NEW.snapshot_sha256 IS DISTINCT FROM OLD.snapshot_sha256 OR
      NEW.published_by_user_id IS DISTINCT FROM OLD.published_by_user_id OR
      NEW.published_at IS DISTINCT FROM OLD.published_at OR
      NEW.created_at IS DISTINCT FROM OLD.created_at OR
      NEW.status NOT IN ('published', 'archived')
    ) THEN
      RAISE EXCEPTION 'Published training_dataset_versions are immutable; only archiving or tracking separate compliance events is permitted';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Archived training_dataset_versions are permanently immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_training_dataset_versions_immutable ON training_dataset_versions;
CREATE TRIGGER trg_training_dataset_versions_immutable
  BEFORE UPDATE OR DELETE ON training_dataset_versions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_published_dataset_version_mutation();

CREATE OR REPLACE FUNCTION prevent_published_dataset_sample_mutation()
RETURNS TRIGGER AS $$
DECLARE
  old_status TEXT;
  new_status TEXT;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT status INTO old_status
    FROM training_dataset_versions
    WHERE id = OLD.dataset_version_id;
    IF old_status IN ('published', 'archived') THEN
      RAISE EXCEPTION 'training_dataset_samples for published/archived versions cannot be modified or deleted';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT status INTO new_status
    FROM training_dataset_versions
    WHERE id = NEW.dataset_version_id;
    IF new_status IN ('published', 'archived') THEN
      RAISE EXCEPTION 'training_dataset_samples cannot be inserted or moved into published/archived versions';
    END IF;
    RETURN NEW;
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_training_dataset_samples_immutable ON training_dataset_samples;
CREATE TRIGGER trg_training_dataset_samples_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON training_dataset_samples
  FOR EACH ROW
  EXECUTE FUNCTION prevent_published_dataset_sample_mutation();
