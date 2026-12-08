-- Phase 9: Calibration & Measurement (Additive)

CREATE TABLE IF NOT EXISTS calibration_profiles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  supersedes_profile_id TEXT REFERENCES calibration_profiles(id) ON DELETE SET NULL,
  method TEXT NOT NULL CHECK (method IN ('checkerboard', 'charuco', 'reference_scale', 'planar_homography')),
  camera_model TEXT NOT NULL DEFAULT 'pinhole_brown_conrady',
  camera_mode TEXT NOT NULL DEFAULT 'unspecified',
  parameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  reference_target_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  uncertainty_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded', 'invalid', 'revoked')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS measurements (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  media_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
  result_id TEXT REFERENCES analysis_results(id) ON DELETE SET NULL,
  calibration_profile_id TEXT REFERENCES calibration_profiles(id) ON DELETE SET NULL,
  measurement_kind TEXT NOT NULL CHECK (measurement_kind IN ('distance', 'angle', 'area')),
  label TEXT,
  value DOUBLE PRECISION NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('px', 'mm', 'deg', 'px2', 'mm2')),
  coordinate_space TEXT NOT NULL CHECK (coordinate_space IN ('pixel', 'planar_mm')),
  geometry_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  uncertainty_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  provenance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  method TEXT NOT NULL,
  validity_status TEXT NOT NULL CHECK (
    validity_status IN (
      'valid',
      'uncalibrated_pixel_only',
      'invalid_calibration',
      'out_of_plane_unsupported',
      'warning_high_tilt_or_edge'
    )
  ),
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_calibration_profiles_workspace_status
  ON calibration_profiles(workspace_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_calibration_profiles_supersedes
  ON calibration_profiles(supersedes_profile_id);

CREATE INDEX IF NOT EXISTS idx_measurements_project_created
  ON measurements(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_measurements_result
  ON measurements(result_id);

CREATE INDEX IF NOT EXISTS idx_measurements_calibration
  ON measurements(calibration_profile_id);
