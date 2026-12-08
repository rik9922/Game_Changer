# Image Quality Assessment & Controlled Restoration Operations (`M16` / `P16`)

## 1. Immutable Versioned Profiles (`quality_profiles` & `restoration_profiles`)

All quality assessment rules and controlled restoration pipelines are governed by versioned, immutable database profiles (`database/migrations/0011_quality_and_restoration.sql`):

- **Deterministic Fingerprints:** Every profile computes a canonical `profile_sha256` from its normalized name, version, task pack / operations, thresholds/parameters, and validation fields.
- **Database Trigger Enforcement (`TC-07`):** PostgreSQL `BEFORE UPDATE OR DELETE` triggers (`trg_quality_profiles_immutable`, `trg_restoration_profiles_immutable`) reject all `DELETE` statements and all `UPDATE` mutations except changing `status` from `'active'` to `'deprecated'`.
- **Versioning Workflow:** Changing any threshold, operation list, default parameter, or validation claim requires publishing a new monotonically incremented `version` (`POST /api/v1/quality-profiles` or `POST /api/v1/restoration-profiles`). Previously published versions remain unchanged on disk and in PostgreSQL for scientific auditability.
- **Deprecation Gate:** Assessments or restorations referencing a `'deprecated'` profile are rejected with `409 PROFILE_DEPRECATED` while preserving full historical read access.

## 2. Deterministic Classical CV Quality Assessment

`services/vision_worker/quality_restoration.py` (`assess`) computes deterministic pixel-space metrics on verified images (`media_assets.state = 'ready' AND verified_probed_at IS NOT NULL`) or existing ready derivatives:

- **Sharpness & Detail:** `laplacian_var`, `tenengrad_energy`
- **Exposure & Illumination:** `mean_luminance`, `underexposed_ratio`, `overexposed_ratio`, `glare_ratio`, `illumination_nonuniformity` (4×4 regional grid CV)
- **Contrast & Noise:** `rms_contrast`, `p95_p05_contrast`, `noise_sigma` (Immerkaer 2D noise estimator)

Results are persisted in `quality_assessments` (`verdict`: `pass | warn | fail`, `warnings[]`, `recommendations[]`) pinned to exact `quality_profile_id`, `quality_profile_version`, and `quality_profile_sha256`. Legacy-unverified assets (`state = 'ready' AND verified_probed_at IS NULL`) are gated with `409 ASSET_REQUIRES_VERIFICATION`.

- `GET /api/v1/quality-profiles`
- `POST /api/v1/quality-profiles`
- `POST /api/v1/quality-profiles/:profileId/deprecate`
- `POST /api/v1/assets/:assetId/quality-assessments`
- `GET /api/v1/assets/:assetId/quality-assessments`

## 3. Controlled Restoration Derivatives & Original Immutability

`services/vision_worker/quality_restoration.py` (`restore`) applies explicit classical OpenCV transformations (`denoise_bilateral`, `denoise_nlm`, `clahe_contrast`, `unsharp_mask`, `illumination_normalize`, `white_balance_grayworld`) under a bounded runtime resource slot (`lightweight_media_slot_*` or `heavy_compute_slot_0`):

- Original files under `var/data/media/originals/` and original `media_assets` hashes are never overwritten or mutated.
- Output PNGs are staged through temporary storage, committed atomically into `var/data/media/derivatives/enhanced/<derivativeId>.png`, and recorded in `media_derivatives` (`derivative_kind = 'enhanced'`, `state = 'ready'`).
- `restoration_runs` records before/after quality metrics, `psnr_vs_original_db`, `caution_flags` (e.g. `synthetic_enhanced_derivative_do_not_treat_as_original`, `not_validated_for_quantitative_planar_mm_measurement`), and the exact immutable profile version and SHA-256.

- `GET /api/v1/restoration-profiles`
- `POST /api/v1/restoration-profiles`
- `POST /api/v1/restoration-profiles/:profileId/deprecate`
- `POST /api/v1/assets/:assetId/restorations`
- `GET /api/v1/assets/:assetId/restorations`

## 4. Quantitative Metrology Safety Gate (`422 INVALID_UNVALIDATED_RESTORATION`)

By default, `restoration_profiles.allowed_for_quantitative_measurement` is `false`. Setting `allowed_for_quantitative_measurement = true` requires non-empty `validation_evidence` at profile publish time.

Server-side metrology guards enforce this boundary across both manual measurements and analysis jobs:

- **`POST /api/v1/projects/:projectId/measurements` (`calibration.routes.ts`):** When `calibration_profile_id` is supplied (physical `planar_mm` measurement) alongside `derivative_id` or `restoration_run_id`, an unvalidated restoration derivative/run is rejected with **`422 INVALID_UNVALIDATED_RESTORATION`**. Pixel-only measurements without a calibration profile are permitted.
- **`POST /api/v1/projects/:projectId/analysis-jobs` (`jobs.service.ts`):** Calibrated jobs (`calibration_profile_id` set) referencing an unvalidated restored derivative/run (`input_derivative_id` or `restoration_run_id`) are rejected with **`422 INVALID_UNVALIDATED_RESTORATION`**.

## 5. Provenance Surface (`p12.provenance.v1`)

`job_inputs` carries additive `ON DELETE RESTRICT` links (`input_derivative_id`, `restoration_run_id`, `quality_assessment_id`). `GET /api/v1/results/:resultId/provenance` includes full `quality_assessment` and `restoration_run` metadata (profile IDs, versions, `profile_sha256`, `caution_flags`, and `allowed_for_quantitative_measurement`) on affected source media items.
