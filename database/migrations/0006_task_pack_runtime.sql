-- Phase 10: Task Pack Runtime (Additive)

CREATE TABLE IF NOT EXISTS task_packs (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  domain TEXT NOT NULL,
  publisher TEXT NOT NULL DEFAULT 'local-platform',
  current_status TEXT NOT NULL DEFAULT 'enabled' CHECK (current_status IN ('enabled', 'disabled', 'retired')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS task_pack_versions (
  id TEXT PRIMARY KEY,
  task_pack_id TEXT NOT NULL REFERENCES task_packs(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  manifest_version TEXT NOT NULL DEFAULT '1',
  manifest_json JSONB NOT NULL,
  manifest_sha256 TEXT NOT NULL,
  parameters_schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  compatibility_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  licence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'enabled' CHECK (status IN ('enabled', 'disabled', 'retired')),
  published_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_pack_id, version)
);

CREATE TABLE IF NOT EXISTS model_artifacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  framework TEXT NOT NULL,
  storage_key TEXT,
  sha256 TEXT NOT NULL,
  licence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  provenance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  runtime_requirements_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, version)
);

ALTER TABLE analysis_jobs
  ADD COLUMN IF NOT EXISTS task_pack_version_id TEXT REFERENCES task_pack_versions(id) ON DELETE RESTRICT;

ALTER TABLE analysis_jobs
  ADD COLUMN IF NOT EXISTS manifest_sha256 TEXT;

CREATE INDEX IF NOT EXISTS idx_task_pack_versions_pack_status
  ON task_pack_versions(task_pack_id, status, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_model_artifacts_status
  ON model_artifacts(status, name);
