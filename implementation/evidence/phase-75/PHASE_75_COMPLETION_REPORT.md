# Phase 75 Completion Report — `REM-CI-01` Fix + Atomic Media Upload, Resumability, Finalisation Integrity & Job Queue Locks (`Repo Phase P75` ← Master Prompt Proposed `P72`)

**Phase ID:** `P75` *(adapted from Master Prompt proposed `P72` per `P74` collision mapping)*  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires explicit human project-owner sign-off; did NOT start `P76`)*  
**Evidence Tier:** Tier 0 Software / PostgreSQL 17 Concurrency / Security / Recovery Verification.

---

## 1. Phase Objective

1. **Part A (`P00`–`P74` verification & fix):** Fix live CI failure **`REM-CI-01`** identified in `P74` (`verify_repo_conformance.py` fresh-checkout `git check-ignore` failure).
2. **Part B (`P75`, ← Prompt `P72`):** Remediate **`REM-01`**, **`REM-02`**, **`REM-03`**, **`REM-12`**, and **`REM-13`** so concurrent, interrupted, or retried uploads and job submissions cannot produce corrupt files, duplicate active assets, stuck `'finalizing'` sessions, hijacked upload sessions, `500` idempotency errors, or queue-limit breaches.

## 2. Baseline Commit and Environment

- **Baseline HEAD:** `2e356ed16e8ab0bd489b0390c9298a36fb557dc5` (`main`, plus uncommitted `P74` docs/repro scripts)
- **Environment:** Apple M5 (`16 GiB` RAM), macOS (`zsh`), Node `v26.7.0`, pnpm `11.22.0`, Python `3.12.14`, PostgreSQL `17.10`, ffmpeg `9.0.1`
- **Database State:** Verified `0` existing duplicate active `(project_id, sha256)` rows in `camera_intel_test` prior to applying migration `0023`.

## 3. Previous Behaviour and Reproduced Defects

- **`REM-CI-01`:** `python-and-security` failed in GitHub Actions `50463030784` (`verify_repo_conformance.py` probed absent `data/external` / `data/synthetic` without trailing slash).
- **`REM-01`:** Unlocked read-then-write `UPDATE upload_sessions SET state = 'finalizing'` with no `AND state = 'open'` guard, unguarded `abortUpload`, and no stuck-`'finalizing'` recovery.
- **`REM-02`:** `writeUploadChunk` overwrote `chunk-<idx>.part` before verifying `byteSize` and `x-chunk-sha256`; no `FOR UPDATE` on `upload_sessions`; `assembleChunksAtomic` skipped per-chunk SHA-256 verification.
- **`REM-03`:** Non-unique `(project_id, sha256)` index + unlocked pre-tx duplicate `SELECT` allowed duplicate active `media_assets` under concurrent uploads.
- **`REM-12`:** Dead `rawToken` generated and discarded; `upload_token_hash` never queried.
- **`REM-13a/b`:** `drizzle-orm@0.45.4` wraps PG `23505` inside `DrizzleQueryError.cause.code` (`jobs.service.ts:569` checked `err.code`, returning HTTP `500`); `createJob`/`retryJob` active-queue `COUNT(*)` lacked transaction-scoped locking.

## 4. Root-Cause Analysis

- Non-atomic state transitions and missing row/advisory locks (`FOR UPDATE`, `pg_advisory_xact_lock`) across media uploads and durable job admission.
- Missing isolated temp-staging before chunk validation and missing per-chunk hash checks on assembly.
- Unwrapped `DrizzleQueryError.cause` in `jobs.service.ts`.
- Trailing-slash mismatch between `.gitignore` (`/data/external/`, `/data/synthetic/`) and `git check-ignore` probe.

## 5. Architecture / Design Decisions

- **Additive Migration `0023_p75_upload_integrity_and_dedup.sql`:** Pre-checks for duplicate active `(project_id, sha256)` rows (fails loudly if present, never deletes data), adds partial unique index `idx_media_assets_project_sha256_active`, adds `created_by_device_id` and `finalizing_started_at` on `upload_sessions`, and adds partial index `idx_upload_sessions_finalizing_started`.
- **Two-Stage Chunk Persistence:** Stream incoming chunk to isolated `<tempUploadsDir>/<uuid>.tmp` first, validate `byteSize > 0` and `x-chunk-sha256`, discard temp on failure, then acquire `upload_sessions FOR UPDATE`, reject conflicting SHA-256 overwrites (`409 CHUNK_CONFLICT`), promote temp file into `chunk-<idx>.part` inside the lock, and recompute `received_bytes` from locked rows.
- **Atomic Finalisation & Canonical Dedup:** Claim `open → finalizing` under `FOR UPDATE` (idempotent `200` replay for `completed`, `409 UPLOAD_FINALIZING` when in flight); verify per-chunk `byteSize` and `sha256` during `assembleChunksAtomic`; guard `abortUpload` with `AND state = 'finalizing'`; reset to `open` on retryable I/O failure; serialize duplicate check + insert with `pg_advisory_xact_lock` + `23505` safety net.
- **Creator-Bound Actor Semantics (`REM-12`):** Documented in [ADR_P75_UPLOAD_ACTOR_BINDING.md](../../../docs/research/engineering-remediation/ADR_P75_UPLOAD_ACTOR_BINDING.md). Preserves `upload_token_hash` non-null compatibly (**Expand → Migrate → Contract**) using deterministic non-secret sentinel `sha256("actor-bound:" + uploadId)`.
- **Job Admission Locks & Error Unwrapping (`REM-13`):** Added `getPgErrorCode()` (`apps/api/src/db/pg-errors.ts`) unwrapping `err.cause.code`, and serialized `createJob`/`retryJob` active-queue checks via `pg_advisory_xact_lock(hashtext('analysis_jobs_queue:global'))`.

## 6. Files Changed

- **Modified:**
  - `scripts/qa/verify_repo_conformance.py` (`REM-CI-01` trailing slashes)
  - `tests/python/test_p70_conformance_and_sbom.py` (`REM-CI-01` fresh-checkout regression + `migrations_count >= 22`)
  - `apps/api/src/db/schema.ts` (`createdByDeviceId`, `finalizingStartedAt`)
  - `apps/api/src/storage/media-storage.ts` (`ChunkIntegrityError`, `ChunkSpec`, `stageUploadChunkTemp`, `promoteStagedChunk`, `discardStagedTemp`, `cleanupOrphanTempFiles`, per-chunk assembly checks)
  - `apps/api/src/modules/media/media.routes.ts` (`REM-01`, `REM-02`, `REM-03`, `REM-12`)
  - `apps/api/src/modules/media/reconcile.ts` (stale `'finalizing'` recovery + orphan `.tmp` cleanup)
  - `apps/api/src/modules/jobs/jobs.service.ts` (`REM-13a` `getPgErrorCode`, `REM-13b` `pg_advisory_xact_lock`)
  - `apps/api/test/device-pairing.integration.test.ts` (hooked `stageUploadChunkTemp` in concurrency saturation test)
  - `apps/api/test/p55-admin-console.integration.test.ts` & `apps/api/test/runtime-lifecycle.test.ts` (updated migration count `22 → 23`)
  - `apps/api/test/p32-dataset-training-integrity.integration.test.ts` (isolated legacy pre-`0023` duplicate fixture via `try/finally` dropping & recreating `idx_media_assets_project_sha256_active` and marking synthetic row `deleted`, keeping `P32` assertion intact)
  - `implementation/status/PHASE_STATUS.md` (header `P00`–`P75` + appended `P75` row)
  - `README.md` (updated baseline summary `P29`–`P75`, `23` migrations)
- **Added:**
  - `database/migrations/0023_p75_upload_integrity_and_dedup.sql`
  - `apps/api/src/db/pg-errors.ts`
  - `apps/api/test/p75-upload-and-job-integrity.integration.test.ts`
  - `docs/research/engineering-remediation/ADR_P75_UPLOAD_ACTOR_BINDING.md`
  - `implementation/evidence/phase-75/PHASE_75_COMPLETION_REPORT.md`

## 7. Database Migrations and Compatibility

- Added strictly additive migration `0023_p75_upload_integrity_and_dedup.sql` (`23` total migrations).
- Zero destructive drops (`upload_token_hash` preserved); API request/response schemas remain backward compatible.

## 8. Security and Privacy Review

- Eliminated unused `rawToken` generation in `media.routes.ts`.
- Enforced creator/device session ownership (`403 UPLOAD_ACTOR_MISMATCH`) while keeping owner/admin recovery access.
- Verified `just security-full` passes (`0` leaks, `0` CVEs).

## 9. Scientific-Integrity Implications

Stronger evidence immutability and provenance: corrupted/tampered staged chunks fail `400 CHUNK_INTEGRITY_FAILED`, rejected retries never overwrite committed chunks, and duplicate active uploads resolve to one canonical `media_assets` record.

## 10. Tests and Exact Command Results

- **Targeted API tests:** `jobs-orchestration` (`3/3`), `media-ingestion` (`3/3`), `device-pairing` (`3/3`), `p75-upload-and-job-integrity` (`4/4` in `2.85s`).
- **Full suite (`task-14771`):** `just conformance` (`0`: `23` migrations, `8` manifests, `347` SBOM, `76` rows, `0` broken links); `biome check .` (`358` files, `0` errors); `pnpm -r build` & `typecheck` (`0`); `api-contracts` (`24/24`); `web` (`36/36` files, `97/97`); `api` (`41/44` files / `104/107` — the `3` failures were `p55` `22→23`, `runtime-lifecycle` `22→23`, and `p32` hitting the new `0023` unique index on its synthetic duplicate insert); `just security-full` (`0`: `gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit`, `pip-audit`).
- **Post-fix verification (`task-14798`):** `p32` (`2/2`), `runtime-lifecycle` (`4/4`), `p55` (`1/1`) all passing (`7/7`), plus `just conformance` and `just test-py` clean.

## 11. Performance and Resource Results

- All locks are short-lived transaction-scoped row/advisory locks; file streaming, chunk hashing, and assembly execute **outside** PostgreSQL transactions (zero open-transaction I/O stalls).

## 12. Regression Matrix

| Suite | Classification | Notes |
| :--- | :--- | :--- |
| `REM-CI-01` fresh-checkout `git check-ignore` | `PASS` | Regression test added in `test_p70_conformance_and_sbom.py` |
| Existing upload/pairing/jobs suites (`9/9`) | `PASS` | Zero regressions |
| New `P75` concurrency/recovery/actor-binding suite (`4/4`) | `PASS` | Covers `REM-01`, `REM-02`, `REM-03`, `REM-12`, `REM-13` |
| Full `just conformance && just check && just security-full` | `PASS` *(post-final-edit run)* | Exit `0` |

## 13. Known Limitations

- Remaining remediation items (`REM-04`..`REM-11`) are intentionally deferred to `P76`–`P82` per phase isolation rules.
- Tier 2 physical specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`) and physical mobile devices remain `BLOCKED_BY_EXTERNAL_INPUT`.
- `15`/`30`-min live soaks remain `NOT_TESTED`.

## 14. Acceptance Classification

| Criterion | Classification |
| :--- | :--- |
| `REM-CI-01` fixed & regression-tested | `PASS` |
| `REM-01` atomic finalize + replay + guarded abort + stuck recovery | `PASS` |
| `REM-02` isolated temp staging, hash-before-promote, `CHUNK_CONFLICT`, assembly verification | `PASS` |
| `REM-03` partial unique index + advisory lock + `23505` canonical dedup | `PASS` |
| `REM-12` explicit actor-bound security model + ADR + `403` enforcement | `PASS` |
| `REM-13a/b` `DrizzleQueryError.cause` unwrap + advisory-locked queue limits | `PASS` |
| Migration `0023` additive & verified (`0` duplicates pre-check) | `PASS` |
| Full `just conformance && just check && just security-full` | `PASS` |
| `P76`–`P83` remaining remediation phases | `DEFERRED` |
| GitHub `main` branch protection | `NEEDS_OWNER_APPROVAL` |
| Tier 2 physical specimens & mobile hardware | `BLOCKED_BY_EXTERNAL_INPUT` |

## 15. Rollback and Recovery Procedure

Revert `P75` code commits; migration `0023` is strictly additive (new index and nullable columns do not break older code). Keep existing backup/restore workflow (`just restore-verify`) available before any future destructive drop of deprecated `upload_token_hash`.

## 16. Recommended Next Phase

After owner review and approval of `P75`, proceed to **`P76` (← Master Prompt proposed `P73`): Streaming Worker Downloads, Temporary Staging and Bounded Media Transfer** (`REM-04`).
