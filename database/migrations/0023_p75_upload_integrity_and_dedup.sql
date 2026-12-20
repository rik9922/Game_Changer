-- P75 (adapted from Master Prompt proposed P72):
-- Atomic media upload integrity, creator-device binding, and concurrency-safe asset dedup.
-- Strictly additive migration; preserves upload_token_hash for Expand -> Migrate -> Contract.

DO $$
DECLARE
  dup_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO dup_count
  FROM (
    SELECT project_id, sha256
    FROM media_assets
    WHERE state IN ('ready', 'quarantined', 'verifying')
    GROUP BY project_id, sha256
    HAVING COUNT(*) > 1
  ) d;

  IF dup_count > 0 THEN
    RAISE EXCEPTION 'Cannot create idx_media_assets_project_sha256_active: found % duplicate active (project_id, sha256) group(s)', dup_count;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_media_assets_project_sha256_active
  ON media_assets(project_id, sha256)
  WHERE state IN ('ready', 'quarantined', 'verifying');

ALTER TABLE upload_sessions
  ADD COLUMN IF NOT EXISTS created_by_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS finalizing_started_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_upload_sessions_finalizing_started
  ON upload_sessions(state, finalizing_started_at)
  WHERE state = 'finalizing';
