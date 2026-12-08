# Phase 15 Completion Report — Media Asset Manager (`M15`)

**Phase:** `P15` (`M15`) — Media Asset Manager  
**Baseline Starting Commit:** `75c513c38113a80d8b06a8fe27bd79b69e559cfb` (`main`)  
**Status Requested:** `READY_FOR_REVIEW` (awaiting human owner `ACCEPTED` sign-off; `P16`–`P19` remain `LOCKED`)

---

## 1. Scope Delivered

Implemented the `P15` (`M15`) Media Asset Manager strictly within authorized `P15` scope (zero `P16`–`P19` changes, no `training_eligibility` column):

1. **Database Migration (`0010_media_asset_manager.sql`) & Schema (`apps/api/src/db/schema.ts`):**
   - Expanded `media_assets.state` check (`pending | quarantined | verifying | ready | verification_failed | soft_deleted | purged | deleted`), leaving pre-P15 `ready` rows with `verified_probed_at IS NULL` untouched for legacy gating.
   - Added retention (`retention_mode`, `retention_expires_at`), verification (`verified_probed_at`, `probed_metadata_json`, `client_declared_metadata_json`, `verification_error_code`, `verification_error_message`), soft-delete/tombstone (`soft_deleted_at`, `soft_deleted_by_user_id`, `soft_delete_reason`, `purge_eligible_at`, `purged_at`, `purged_by_user_id`, `purge_exception_reason`, `integrity_anomaly_code`), and `quarantine_storage_key` columns.
   - Expanded `media_derivatives` (`queued | processing | ready | failed | cancelled`; `thumbnail | preview | overlay | normalized | enhanced | mask | crop`; nullable storage/hash fields for non-ready rows + `chk_media_derivatives_ready_fields`).
   - Added `media_verification_jobs` (with `idx_media_verification_active_asset`), `media_retention_holds`, trigger-enforced append-only `media_retention_events`, all referencing `media_assets(id)` with `ON DELETE RESTRICT`.
   - Added and seeded `runtime_resource_slots` (`heavy_compute_slot_0`, `lightweight_media_slot_0`, `lightweight_media_slot_1`).

2. **Storage Adapter, Python Structural Prober & Contracts:**
   - Updated `apps/api/src/storage/media-storage.ts` (`quarantine/` layout, atomic promotion, temp derivative staging promotion, safe unlink).
   - Updated `@camera-intel/api-contracts` (`packages/api-contracts/src/media.ts`, `reviews-exports.ts`, `test/contracts.test.ts`).
   - Added `services/vision_worker/media_probe.py` (Pillow `<= 25 MP` cap + OpenCV raster verify + `ffprobe`/`ffmpeg` video codec/dimension/duration/frame-decode verification + `320px`/`1280px` derivative generation) and `tests/python/test_media_probe.py`.

3. **Services, Runtime Fencing, Routes, Provenance & Reconciler:**
   - Added `apps/api/src/modules/runtime/resource-slots.service.ts` (PG `NOW()` lease clock, canonical ascending `slot_key` locking before job rows, wait-age anti-starvation, `409 LEASE_LOST` fencing) and wired into `JobOrchestrationService`.
   - Added `apps/api/src/modules/media/media-lifecycle.service.ts` and `media-probe.runner.ts` (quarantine promotion, legacy `409 ASSET_REQUIRES_VERIFICATION` gate, 4-point crash recovery, derivative lifecycle, 6-class deletion blockers with pluggable `DeletionBlockerProvider`, soft-delete/restore, owner-only forced exception tombstones).
   - Updated `apps/api/src/modules/media/media.routes.ts`, `reconcile.ts`, `apps/api/src/modules/reviews/provenance.service.ts`, `apps/api/src/app.ts`, and added `pnpm media:backfill-probe` & `pnpm media:purge`.

4. **Web UI & Operations Docs:**
   - Built light-mode `apps/web/src/media/MediaLibraryPanel.tsx`, wired retention selection into upload flow (`App.tsx`, `resumable-upload.ts`, `lib/api.ts`), and added `docs/operations/MEDIA_ASSET_MANAGER.md`.

---

## 2. Verification Summary (All Run After Final Edit)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format & Lint (`Biome` 131 files) | `pnpm lint` (`just check`) | **PASS** (0 errors) |
| TypeScript Build & Typecheck (`api-contracts`, `web`, `api`) | `pnpm build && pnpm typecheck` (`just check`) | **PASS** (0 errors) |
| Shared Contracts Tests | `packages/api-contracts/test/contracts.test.ts` | **PASS** (15/15 tests) |
| Web Unit Tests (incl. `media-library-api.test.ts`) | `apps/web` `vitest run` (6 files) | **PASS** (11/11 tests) |
| Python Lint, Format, Typecheck & `media_probe` Unit Tests | `just test-py` (`ruff`, `pyright`, `pytest`) | **PASS** (18/18 tests, 0 pyright errors) |
| P00–P14 API Regression Suite (Real Valid Media Fixtures) | `apps/api` `vitest run` (22 pre-existing test files) | **PASS** (54/54 tests) |
| P15 Quarantine Probing (Image/Video, Forged Dims, Corrupt/Bomb PNG, Truncated MP4) | `media-asset-manager.integration.test.ts` #1 | **PASS** |
| P15 Legacy Gate (`409 ASSET_REQUIRES_VERIFICATION`), Concurrent Coalescing & In-Place Backfill | `media-asset-manager.integration.test.ts` #2 | **PASS** |
| P15 Crash Recovery (Post-Move/Pre-Commit + Missing Original Anomaly) | `media-asset-manager.integration.test.ts` #3 | **PASS** |
| P15 Derivatives Lifecycle (`queued`/`processing`/`failed`/`cancelled`/`ready` + Lost-Lease Cleanup) | `media-asset-manager.integration.test.ts` #4 | **PASS** |
| P15 Retention, All 6 Deletion Blocker Classes, Append-Only Trigger, `ON DELETE RESTRICT`, Owner Exception & P12 Provenance | `media-asset-manager.integration.test.ts` #5 | **PASS** |
| P15 `runtime_resource_slots` Two-Worker Mutual Exclusion & Stale-Worker `409 LEASE_LOST` | `media-asset-manager.integration.test.ts` #6 | **PASS** |
| Dev CLI Tools (`media:reconcile`, `media:backfill-probe`, `media:purge`) | `pnpm media:reconcile && pnpm media:backfill-probe && pnpm media:purge` | **PASS** (`3/3` legacy dev assets verified) |
| Security & Vulnerability Audit | `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs/findings) |
| Migration Status (`0001`–`0010`) | `pnpm db:status` | **PASS** (10 applied, 0 pending) |
| Full 34-Table Backup & Restore Drill | `bash scripts/release/upgrade.sh --cleanup-backup` | **PASS** (34 tables restored & verified) |
| Live Full-Stack Playwright E2E (Upload `training_enabled`, Thumbnail, Hold/Release, Soft Delete, Restore) | Headless Chromium against local API (`:4000`) + Vite (`:5173`) | **PASS** (`PLAYWRIGHT_P15_E2E_OK`) |

---

## 3. Known Limitations & Notes for Future Phases

- **`P16` Scope:** Advanced image/video quality scoring, blur/exposure heuristics, and restoration profiles are intentionally deferred to `P16`.
- **`P17` Training Eligibility:** `media_assets.retention_mode = 'training_enabled'` records retention intent only and confers no training permission. `P17` will register a `published_dataset` `DeletionBlockerProvider` backed by `training_dataset_samples` alongside explicit consent/authorization provenance.
- **Standalone Python Worker Polling:** `PythonMediaProbeRunner` runs bounded Python structural probing directly from the API inline or via reconciler/backfill CLIs; `WorkerApiClient` also includes worker HTTP claim/complete/fail methods for dedicated asynchronous worker polling expansion if needed.

---

## 4. Readiness Determination

All `P15` acceptance criteria, crash-recovery checks, 6-class deletion tests, legacy verification gate enforcement, security scans, 34-table backup/restore verification, and live Playwright UI checks passed without regressions across `P00`–`P14`.

**Recommendation:** Ready for human owner review and `ACCEPTED` sign-off before authorizing `P16`.
