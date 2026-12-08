# Media Asset Manager Operations (`M15` / `P15`)

## 1. Quarantine-First Ingestion & Structural Probing

All uploaded or camera-captured assets follow a bounded quarantine workflow:

1. Finalizing a chunked upload (`POST /api/v1/uploads/:uploadId/finalize`) writes assembled bytes to `var/data/media/quarantine/YYYY/MM/<assetId>.<ext>` (`media_assets.state = 'quarantined'`), never directly into `originals/`.
2. Client-supplied dimensions (`width`, `height`, `duration_ms`) are persisted strictly inside `client_declared_metadata_json` and never populate authoritative `width`, `height`, or `duration_ms` columns.
3. A `media_verification_jobs` row (`verification_mode = 'quarantine_promote'`) runs bounded structural probing via `services/vision_worker/media_probe.py`:
   - **Images:** Pillow (`verify()` + full `load()`, `MAX_IMAGE_PIXELS = 25_000_000`) and OpenCV `cv2.imread` raster validation, plus MIME-to-decoded-format consistency.
   - **Videos:** `ffprobe` (`shell=False`) codec allowlist (`h264`, `hevc`, `vp8`, `vp9`, `av1`, `mpeg4`, `mjpeg`), bounded dimensions/duration (`<= 4096px`, `<= 600s`), and a 1-frame `ffmpeg` decode check.
4. On success, the file is atomically promoted from `quarantine/` to `originals/`, verified via post-move SHA-256, and committed with `state = 'ready'`, `verified_probed_at = NOW()`, and authoritative `probed_metadata_json`. Bounded `thumbnail` (`<= 320px`) and `preview` (`<= 1280px`) derivatives are generated automatically.
5. Corrupt, truncated, MIME-mismatched, or decompression-bomb inputs transition to `state = 'verification_failed'` (preserving quarantine bytes for forensic inspection while blocking content delivery and job execution).

## 2. Legacy Media Verification Gate

Pre-P15 `media_assets` rows with `state = 'ready' AND verified_probed_at IS NULL` retain `state = 'ready'` in PostgreSQL for backward compatibility, while `classifyAssetVerification()` classifies them as **`legacy_unverified`**:

- `GET /api/v1/assets/:assetId/content`, new `POST /api/v1/projects/:projectId/analysis-jobs`, and derivative creation reject `legacy_unverified` assets with **`409 ASSET_REQUIRES_VERIFICATION`**.
- Historical metadata (`GET /api/v1/assets/:assetId`), SHA-256 integrity checks (`GET /api/v1/assets/:assetId/verify`), P12 provenance inspection, and existing export downloads remain backward compatible.
- Trigger per-asset in-place verification via `POST /api/v1/assets/:assetId/verify-structure` (concurrent requests coalesce onto one active verification job) or batch backfill locally with:

```bash
pnpm media:backfill-probe
```

Failed legacy verification transitions the asset to `verification_failed` (preserving the file on disk without moving it) and allows `owner` or `admin` retry via `POST /api/v1/assets/:assetId/verify-structure`.

## 3. Derivative Lifecycle

`media_derivatives` tracks `queued | processing | ready | failed | cancelled` across `thumbnail | preview | overlay | normalized | enhanced | mask | crop`. Workers generate into `temporary/processing/` and commit atomically into `derivatives/`. Lost leases or mid-flight cancellations unlink orphan temporary/target files and return `409 LEASE_LOST` or `409 DERIVATIVE_CANCELLED`. Derivative failures never mutate or invalidate parent `media_assets` rows.

## 4. Retention Policy, Holds & Safe Deletion Lifecycle

- **`retention_mode`:** `standard` (default), `training_enabled`, or `ephemeral`. Note: `training_enabled` is strictly a retention preference and grants zero dataset/training authorization (`P17` owns training eligibility).
- **Append-only audit ledger:** `media_retention_events`, `media_retention_holds`, and `media_verification_jobs` reference `media_assets(id)` with `ON DELETE RESTRICT`, and a PostgreSQL `BEFORE UPDATE OR DELETE` trigger prevents mutations on `media_retention_events`.
- **Six Independent Blocker Classes (`GET /api/v1/assets/:assetId/deletion-check`):**
  1. `active_job`
  2. `historical_analysis`
  3. `published_dataset` (via pluggable `DeletionBlockerProvider`, ready for `P17` wiring)
  4. `annotation`
  5. `export_artifact`
  6. `retention_hold` (active holds or unexpired `retention_expires_at`)
- Clean unreferenced assets transition via `DELETE /api/v1/assets/:assetId` to `soft_deleted` (7-day default recovery window, restorable via `POST /api/v1/assets/:assetId/restore` by `owner`/`admin`).
- Run governed physical purge of expired `soft_deleted` assets with:

```bash
pnpm media:purge
```

- Only a workspace **`owner`** may invoke forced exception purge (`force_exception: true`, `force_reason`, `acknowledge_provenance_impact: true`). Physical purge unlinks media bytes and sets `state = 'purged'` while preserving `media_assets` tombstones and `media_retention_events`; P12 provenance reports `integrity_status = 'purged_by_owner_exception'`.

## 5. Runtime Resource Slots & Crash Reconciliation

`runtime_resource_slots` seeds `heavy_compute_slot_0`, `lightweight_media_slot_0`, and `lightweight_media_slot_1` in PostgreSQL. Slot acquisition, heartbeat renewal, and expiration checks use PostgreSQL `NOW()` exclusively and acquire slots in ascending `slot_key` order before locking job rows. Run storage reconciliation with:

```bash
pnpm media:reconcile          # dry-run
pnpm media:reconcile -- --apply
```
