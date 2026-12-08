-- P15 / M15: Media Asset Manager — Quarantine Probing, Legacy Verification Gate,
-- Expanded Derivatives, Retention Policy & Holds, Safe Deletion & Tombstones,
-- and PostgreSQL Runtime Resource Slot Coordinator.

ALTER TABLE media_assets
  DROP CONSTRAINT IF EXISTS media_assets_state_check;

ALTER TABLE media_assets
  DROP CONSTRAINT IF EXISTS chk_media_assets_state;

ALTER TABLE media_assets
  ADD CONSTRAINT chk_media_assets_state
  CHECK (
    state IN (
      'pending',
      'quarantined',
      'verifying',
      'ready',
      'verification_failed',
      'soft_deleted',
      'purged',
      'deleted'
    )
  );

ALTER TABLE media_assets
  ADD COLUMN IF NOT EXISTS quarantine_storage_key TEXT,
  ADD COLUMN IF NOT EXISTS retention_mode TEXT NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS retention_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_probed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS probed_metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS client_declared_metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_error_code TEXT,
  ADD COLUMN IF NOT EXISTS verification_error_message TEXT,
  ADD COLUMN IF NOT EXISTS soft_deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS soft_deleted_by_user_id TEXT REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS soft_delete_reason TEXT,
  ADD COLUMN IF NOT EXISTS purge_eligible_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS purged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS purged_by_user_id TEXT REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS purge_exception_reason TEXT,
  ADD COLUMN IF NOT EXISTS integrity_anomaly_code TEXT;

ALTER TABLE media_assets
  DROP CONSTRAINT IF EXISTS chk_media_assets_retention_mode;

ALTER TABLE media_assets
  ADD CONSTRAINT chk_media_assets_retention_mode
  CHECK (retention_mode IN ('standard', 'training_enabled', 'ephemeral'));

CREATE INDEX IF NOT EXISTS idx_media_assets_project_state
  ON media_assets (project_id, state, ingested_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_assets_purge_eligible
  ON media_assets (purge_eligible_at)
  WHERE state = 'soft_deleted';

-- Expand media_derivatives for queued/processing/ready/failed/cancelled lifecycle
ALTER TABLE media_derivatives
  DROP CONSTRAINT IF EXISTS media_derivatives_derivative_kind_check;

ALTER TABLE media_derivatives
  DROP CONSTRAINT IF EXISTS chk_media_derivatives_kind;

ALTER TABLE media_derivatives
  ADD CONSTRAINT chk_media_derivatives_kind
  CHECK (
    derivative_kind IN (
      'thumbnail',
      'preview',
      'overlay',
      'normalized',
      'enhanced',
      'mask',
      'crop'
    )
  );

ALTER TABLE media_derivatives
  ALTER COLUMN storage_key DROP NOT NULL,
  ALTER COLUMN byte_size DROP NOT NULL,
  ALTER COLUMN sha256 DROP NOT NULL;

ALTER TABLE media_derivatives
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ready',
  ADD COLUMN IF NOT EXISTS parameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS worker_id TEXT,
  ADD COLUMN IF NOT EXISTS lease_token TEXT,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS error_code TEXT,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE media_derivatives
  DROP CONSTRAINT IF EXISTS chk_media_derivatives_status;

ALTER TABLE media_derivatives
  ADD CONSTRAINT chk_media_derivatives_status
  CHECK (status IN ('queued', 'processing', 'ready', 'failed', 'cancelled'));

ALTER TABLE media_derivatives
  DROP CONSTRAINT IF EXISTS chk_media_derivatives_ready_fields;

ALTER TABLE media_derivatives
  ADD CONSTRAINT chk_media_derivatives_ready_fields
  CHECK (
    status != 'ready'
    OR (
      storage_key IS NOT NULL
      AND sha256 IS NOT NULL
      AND byte_size IS NOT NULL
      AND byte_size > 0
    )
  );

CREATE INDEX IF NOT EXISTS idx_media_derivatives_queued
  ON media_derivatives (status, created_at ASC)
  WHERE status IN ('queued', 'processing');

-- Bounded recoverable verification jobs (quarantine_promote and legacy_in_place)
CREATE TABLE IF NOT EXISTS media_verification_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  verification_mode TEXT NOT NULL CHECK (verification_mode IN ('quarantine_promote', 'legacy_in_place')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'verifying', 'succeeded', 'failed')),
  worker_id TEXT,
  lease_token TEXT,
  lease_expires_at TIMESTAMPTZ,
  attempt INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  probed_metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_code TEXT,
  error_message TEXT,
  requested_by_user_id TEXT REFERENCES users(id),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_media_verification_active_asset
  ON media_verification_jobs (asset_id)
  WHERE state IN ('queued', 'verifying');

CREATE INDEX IF NOT EXISTS idx_media_verification_jobs_queued
  ON media_verification_jobs (state, created_at ASC)
  WHERE state IN ('queued', 'verifying');

-- Explicit retention holds (asset row preserved via ON DELETE RESTRICT)
CREATE TABLE IF NOT EXISTS media_retention_holds (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  hold_kind TEXT NOT NULL CHECK (hold_kind IN ('legal', 'review', 'compliance', 'manual')),
  reason TEXT NOT NULL,
  placed_by_user_id TEXT NOT NULL REFERENCES users(id),
  released_at TIMESTAMPTZ,
  released_by_user_id TEXT REFERENCES users(id),
  release_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_retention_holds_asset_active
  ON media_retention_holds (asset_id, created_at DESC)
  WHERE released_at IS NULL;

-- Append-only retention & lifecycle audit ledger (protected by trigger + ON DELETE RESTRICT)
CREATE TABLE IF NOT EXISTS media_retention_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  previous_state TEXT,
  new_state TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_retention_events_asset_created
  ON media_retention_events (asset_id, created_at ASC);

CREATE OR REPLACE FUNCTION prevent_media_retention_events_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'media_retention_events is append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_media_retention_events_append_only ON media_retention_events;

CREATE TRIGGER trg_media_retention_events_append_only
  BEFORE UPDATE OR DELETE ON media_retention_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_media_retention_events_mutation();

-- Runtime-wide PostgreSQL Resource Slot Coordinator (canonical lease safety)
CREATE TABLE IF NOT EXISTS runtime_resource_slots (
  slot_key TEXT PRIMARY KEY,
  slot_class TEXT NOT NULL CHECK (slot_class IN ('heavy_compute', 'lightweight_media')),
  owner_job_id TEXT,
  owner_job_kind TEXT,
  worker_id TEXT,
  lease_token TEXT,
  acquired_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ
);

INSERT INTO runtime_resource_slots (slot_key, slot_class)
VALUES
  ('heavy_compute_slot_0', 'heavy_compute'),
  ('lightweight_media_slot_0', 'lightweight_media'),
  ('lightweight_media_slot_1', 'lightweight_media')
ON CONFLICT (slot_key) DO NOTHING;
