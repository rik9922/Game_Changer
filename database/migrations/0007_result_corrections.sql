-- Phase 11: Particle & Material Inspection — Append-Only Human Corrections (Additive)

CREATE TABLE IF NOT EXISTS result_corrections (
  id TEXT PRIMARY KEY,
  result_id TEXT NOT NULL REFERENCES analysis_results(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  correction_type TEXT NOT NULL CHECK (
    correction_type IN (
      'add_particle',
      'remove_particle',
      'reclassify_foreign_object',
      'adjust_count_note'
    )
  ),
  target_instance_id TEXT,
  original_label TEXT,
  corrected_label TEXT,
  count_delta INTEGER NOT NULL DEFAULT 0,
  foreign_count_delta INTEGER NOT NULL DEFAULT 0,
  geometry_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  rationale TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_result_corrections_result_created
  ON result_corrections(result_id, created_at ASC);
