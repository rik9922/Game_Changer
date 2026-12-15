-- P51: Expand-only live analysis sessions, milestone events, and P15 snapshot provenance.

CREATE TABLE IF NOT EXISTS live_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  device_id TEXT REFERENCES devices(id) ON DELETE RESTRICT,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  task_pack_id TEXT NOT NULL REFERENCES task_packs(id) ON DELETE RESTRICT,
  task_pack_version TEXT NOT NULL,
  task_pack_manifest_hash TEXT NOT NULL,
  model_deployment_id TEXT REFERENCES model_deployments(id) ON DELETE RESTRICT,
  calibration_profile_id TEXT REFERENCES calibration_profiles(id) ON DELETE RESTRICT,
  processing_location TEXT NOT NULL DEFAULT 'local_worker_python'
    CHECK (processing_location IN ('local_worker_python', 'browser_wasm', 'remote_disclosed')),
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (
      status IN (
        'created',
        'camera_permission_required',
        'camera_initialising',
        'ready',
        'starting',
        'running',
        'paused',
        'reconnecting',
        'degraded',
        'stopping',
        'completed',
        'failed',
        'cancelled',
        'expired'
      )
    ),
  idempotency_key TEXT,
  source_label TEXT NOT NULL DEFAULT 'Workstation Camera',
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_event_seq INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_live_sessions_project_created
  ON live_sessions (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_live_sessions_workspace_status
  ON live_sessions (workspace_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS uq_live_sessions_project_idempotency
  ON live_sessions (project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS live_session_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  event_seq INTEGER NOT NULL,
  event_type TEXT NOT NULL
    CHECK (
      event_type IN (
        'session.state',
        'live.frame_result',
        'live.metrics_window',
        'live.alert',
        'live.quality_warning',
        'live.error',
        'live.snapshot'
      )
    ),
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'success', 'warning', 'danger')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, event_seq)
);

CREATE INDEX IF NOT EXISTS idx_live_session_events_session_seq
  ON live_session_events (session_id, event_seq ASC);

CREATE TABLE IF NOT EXISTS live_session_snapshots (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES live_sessions(id) ON DELETE RESTRICT,
  media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  frame_seq INTEGER NOT NULL DEFAULT 0,
  capture_ts_ms DOUBLE PRECISION NOT NULL,
  result_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_live_session_snapshots_session_created
  ON live_session_snapshots (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_live_session_snapshots_media_asset
  ON live_session_snapshots (media_asset_id);
