# Dataset Curation, Split Management & Leakage Prevention (`M17` / `P17`)

## 1. Training Authorization & Precedence Rules

`P17` separates authoritative training permission (`training_authorizations`) and asset eligibility (`training_eligibility_records` + append-only `training_eligibility_events`) from P15 retention intent (`media_assets.retention_mode`):

- **No Implicit Grant from Retention:** `retention_mode = 'training_enabled'` expresses retention intent only and confers zero permission to use an asset in training datasets. Assets with `retention_mode = 'ephemeral'` or `classifyAssetVerification(asset) !== 'verified'` fail training preconditions.
- **Typed Scoped Grants (`TC-09`):** Authorizations target strictly one resource via typed foreign keys (`target_asset_id`, `target_project_id`, `target_capture_session_id`, `ON DELETE RESTRICT`) within matching `(workspace_id, project_id)`. Only `owner` or `admin` may grant, supersede, or withdraw authorizations.
- **Deterministic Conflict-Resolution (`resolveAssetTrainingAuthorization`):**
  1. Evaluated strictly against PostgreSQL `NOW()` across scopes `asset` (L3) → `capture_session` (L2) → `project` (L1).
  2. Any grant with `expires_at <= NOW()` is ignored immediately.
  3. At each level L, any `status = 'withdrawn'` row that has not been superseded by a strictly newer (`granted_at > withdrawn_at`) non-expired active grant at level `>= L` citing `supersedes_authorization_id` terminates resolution immediately as **`DENIED (withdrawn)`** (fail-closed against equal-scope conflicts and broader active grants).
  4. Otherwise, if a valid active grant at level L covers the requested purpose (default `'model_training'`), the newest row is selected (`AUTHORIZED`).

- `GET /api/v1/projects/:projectId/training-authorizations`
- `POST /api/v1/projects/:projectId/training-authorizations`
- `POST /api/v1/training-authorizations/:authorizationId/withdraw`
- `GET /api/v1/assets/:assetId/training-status`

## 2. Versioned Annotations & Verified Originals Only (`TC-09`)

- `P17` dataset curation accepts verified ready **originals only** (`input_source_type = 'original'`). Legacy unverified assets are gated with `409 ASSET_REQUIRES_VERIFICATION`.
- Annotations are persisted in `asset_annotations` with canonical `payload_sha256` digests and immutable history rows in `asset_annotation_versions` (`BEFORE UPDATE OR DELETE` trigger `trg_asset_annotation_versions_immutable`).
- Dataset builds with `require_verified_annotation = true` require `verification_status IN ('verified', 'approved')`.

- `POST /api/v1/assets/:assetId/annotations`
- `POST /api/v1/asset-annotations/:annotationId/verify`
- `PUT /api/v1/assets/:assetId/acquisition-group`

## 3. Multi-Factor Grouping, Duplicate Prevention & Perceptual Heuristics

- **Acquisition Group Assignment (`media_acquisition_groups`):** Resolves `acquisition_group_key` across `curator_override` → `specimen` → `scene`/`site` → `capture_session` → project ingest day window. Deterministic seeded splits (`assignGroupSplits`) assign whole groups cleanly so zero `acquisition_group_key` can span `train`, `val`, or `test`.
- **Exact Duplicate Hard-Block:** Duplicate `asset_sha256` candidates in a draft version are excluded (`excluded_reason = 'exact_duplicate_sha256'`) and cannot cross splits.
- **Reviewable Perceptual Near-Duplicate Heuristic (`services/vision_worker/dataset_hashing.py`):** Computes 64-bit `dHash`, 64-bit DCT `pHash`, and 32-bin HSV histogram (`media_perceptual_hashes`). Pairs across distinct acquisition groups within `near_duplicate_hamming_threshold` create `'unresolved'` rows in `dataset_near_duplicate_reviews` and block publishing (`409 UNRESOLVED_NEAR_DUPLICATES`) until resolved (`confirmed_same_group` merges groups into the same split; `confirmed_distinct` records rationale). Perceptual hashing is documented as a reviewable heuristic and never claims 100% recall.

## 4. Immutable Dataset Snapshots vs. Separate Compliance Events (`TC-08`)

- **Immutable Snapshot Tables:** Once `training_dataset_versions` transitions to `'published'`, PostgreSQL triggers (`trg_training_dataset_versions_immutable`, `trg_training_dataset_samples_immutable`) block deleting rows, inserting/modifying/deleting `training_dataset_samples`, or mutating any column on `training_dataset_versions` (except archiving `status: 'published' -> 'archived'`).
- **Deterministic `snapshot_sha256` (`p17.dataset_snapshot.v1`):** `apps/api/src/modules/datasets/snapshot-hash.ts` serializes `{ snapshot_schema_version, dataset_id, dataset_version, problem_type, split_config, samples (sorted by split ASC, asset_id ASC), excluded_samples (sorted by asset_id ASC) }` using sorted ASCII/code-point compact canonical JSON and excludes timestamps, actor names, and compliance state.
- **Separate Mutable Compliance Layer:** Withdrawing an authorization or executing a P15 owner forced-exception purge leaves published `training_dataset_versions` and `snapshot_sha256` bit-for-bit untouched while inserting an append-only row into `dataset_compliance_events` and updating `dataset_compliance_status` (`withdrawal_affected`).
- **P15 Safe Deletion Hooks:** `DatasetsService` registers `published_dataset` and `annotation` `DeletionBlockerProvider` implementations plus a `PurgeExceptionHook` on `MediaLifecycleService`, blocking naive deletion with `409 DELETION_BLOCKED_BY_REFERENCES` and logging `asset_purged_by_exception` on owner overrides.

- `GET /api/v1/projects/:projectId/datasets` & `POST /api/v1/projects/:projectId/datasets`
- `GET /api/v1/datasets/:datasetId/versions` & `POST /api/v1/datasets/:datasetId/versions`
- `GET /api/v1/dataset-versions/:versionId`
- `POST /api/v1/near-duplicate-reviews/:reviewId/resolve`
- `POST /api/v1/dataset-versions/:versionId/publish`
- `GET /api/v1/dataset-versions/:versionId/verify-snapshot`
