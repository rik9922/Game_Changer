CREATE TABLE IF NOT EXISTS media_derivatives (
  id TEXT PRIMARY KEY,
  source_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  derivative_kind TEXT NOT NULL CHECK (derivative_kind IN ('thumbnail', 'preview', 'overlay')),
  storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size >= 0),
  sha256 TEXT NOT NULL,
  transform_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_derivatives_source_asset
  ON media_derivatives(source_asset_id, derivative_kind);
