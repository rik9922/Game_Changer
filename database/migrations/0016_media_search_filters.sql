-- Phase 25: Add composite retention & case-insensitive filename indexes for paginated server-side media filtering
CREATE INDEX IF NOT EXISTS idx_media_assets_project_retention
  ON media_assets (project_id, retention_mode, ingested_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_assets_project_filename_lower
  ON media_assets (project_id, LOWER(original_filename));
