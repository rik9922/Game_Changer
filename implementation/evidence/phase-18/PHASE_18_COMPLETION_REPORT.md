# Phase 18 Completion Report — Model Training, Evaluation & Cross-Process Resource Gate (`M18`)

**Phase:** `P18` (`M18`) — Model Registry, Training Orchestration & Evaluation  
**Baseline Starting Commit:** `be210101cb3491d016670a6bc97db5f58a51f23c1` (`main`)  
**Status Requested:** `READY_FOR_REVIEW` (awaiting human owner `ACCEPTED` sign-off; `P19` remains `NOT_STARTED (LOCKED)`)

---

## 1. Scope Delivered

Implemented the `P18` (`M18`) Model Training, Evaluation & Cross-Process Resource Gate strictly within authorized `P18` scope (no `P19` `model_deployments` / `model_deployment_events` tables or deployment endpoints, zero paid dependencies, CPU-native NumPy/OpenCV):

1. **Database Migration (`0013_training_and_evaluation.sql`), Schema (`apps/api/src/db/schema.ts`) & Storage (`media-storage.ts`):**
   - Added 4 tables (`55` total public base tables): `training_jobs` (PostgreSQL `NOW()` lease timestamps, `idempotency_key`, progress & cancel tracking), `training_runs`, `trusted_signing_keys` (`ed25519`), and `model_evaluations` (`val` / `test` splits, `ON DELETE RESTRICT`).
   - Added additive columns onto `model_artifacts` preserving all 4 `0006` `builtin_adapter` rows (`artifact_kind`, `lifecycle_status`, `architecture`, `training_run_id`, `dataset_version_id`, `input_spec_json`, `output_spec_json`, `signature_algorithm`, `signature_b64`, `signing_key_id`, `signed_at`, `approved_by_user_id`, `approved_at`, `approval_rationale`, and `chk_model_artifacts_trained_weights`).
   - Extended `LocalFilesystemMediaStorage` with `models/weights/`, `models/checkpoints/`, `buildModelWeightKey()`, `buildModelCheckpointKey()`, and `promoteTempFileAtomic()`.

2. **Contracts (`packages/api-contracts/src/training.ts`) & Reproducible Python Engine (`services/vision_worker/training_engine.py`):**
   - Added training job, run, evaluation, signing key, signature verification status, and worker claim/heartbeat/complete/fail TypeBox schemas (validated in `contracts.test.ts`).
   - Implemented deterministic 51-feature classical training (`classical_logreg_features`, `classical_mlp_features`) with strictly `train`-only augmentation/scaling, canonical JSON weights (bit-for-bit deterministic per seed), `peak_rss_mb` tracking & memory budget guard, and independent `val`/`test` split evaluation + latency benchmarking (`tests/python/test_training_engine.py`).

3. **Backend Training Service, Cross-Process `heavy_compute_slot_0` Gate & Signing (`apps/api/src/modules/training/`):**
   - Added `signing.ts` (Node `node:crypto` Ed25519 key validation and verification distinguishing `verified_signature`, `unsigned_checksum_only`, `invalid_signature`, `revoked_key`) and offline CLI `scripts/models/sign-model.mjs` (`keygen | sign | verify`).
   - Added `training.runner.ts`, `training.service.ts`, and `training.routes.ts` sharing PostgreSQL `runtime_resource_slots` (`heavy_compute_slot_0`) with `JobOrchestrationService`, enforcing `409 DATASET_WITHDRAWAL_AFFECTED`, `409 LEASE_LOST` stale worker fencing, cancellation temp cleanup, atomic weight promotion, and live disk checksum/signature verification.

4. **Model Studio UI & Documentation (`apps/web`, `docs/operations`):**
   - Built light-mode `apps/web/src/training/ModelStudioPanel.tsx`, added API helpers in `apps/web/src/lib/api.ts`, unit tests in `apps/web/test/training-api.test.ts`, mounted in `apps/web/src/App.tsx` (footer `M00`–`M18`), and documented operations in `docs/operations/TRAINING_AND_EVALUATION.md`.

---

## 2. Verification Summary (All Run After Final Code Edits)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format & Lint (`Biome` 155 files) | `pnpm lint` (`just check`) | **PASS** (0 errors) |
| TypeScript Build & Typecheck (`api-contracts`, `web`, `api`) | `pnpm build && pnpm typecheck` (`just check`) | **PASS** (0 errors) |
| Shared Contracts Tests | `packages/api-contracts/test/contracts.test.ts` | **PASS** (18/18 tests) |
| Web Unit Tests (incl. `training-api.test.ts`) | `apps/web` `vitest run` (9 files) | **PASS** (14/14 tests) |
| Python Lint, Format, Typecheck & `training_engine` Unit Tests | `just test-py` (`ruff`, `pyright`, `pytest`) | **PASS** (22/22 tests, 0 pyright errors) |
| P00–P17 API Regression Suite | `apps/api` `vitest run` (25 pre-existing test files) | **PASS** (63/63 tests) |
| P18 Cross-Process `heavy_compute_slot_0` Exclusion, `409 LEASE_LOST` & Cancellation | `training-evaluation.integration.test.ts` #1 | **PASS** |
| P18 Deterministic Reproducibility, Withdrawal Gate, `val`/`test` Evals & Ed25519 Signing/Tamper/Revocation | `training-evaluation.integration.test.ts` #2 | **PASS** (2/2 comprehensive suites) |
| Security & Vulnerability Audit | `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs/findings) |
| Migration Status (`0001`–`0013`) | `pnpm db:status` | **PASS** (13 applied, 0 pending) |
| Full 55-Table Backup & Restore Drill | `bash scripts/release/upgrade.sh --cleanup-backup` | **PASS** (55 tables restored & SHA-256 verified) |
| Live Full-Stack Playwright E2E (Upload -> P17 Publish -> Model Studio Queue & Run -> Verified `awaiting_approval` Card) | Headless Chromium against local API (`:4000`) + Vite (`:5173`) | **PASS** (`PLAYWRIGHT_P18_E2E_OK`, 0 post-login console/page errors, clean teardown) |

---

## 3. Known Limitations & Notes for Future Phases

- **Classical Feature Models in Initial P18 Engine:** `services/vision_worker/training_engine.py` ships deterministic pure-NumPy linear/MLP models operating on extracted image features (`numpy_opencv_cpu`) without requiring PyTorch/CUDA/cloud dependencies, staying well within the M5 16 GB RAM budget (~`peak_rss_mb` < 100 MB). ONNX export or PyTorch/MPS extensions can be added behind `TrainingEngineRunner` when explicitly required.
- **`P19` Scope Deferred:** Approval transitions (`awaiting_approval` -> `approved`), active Task Pack deployment bindings (`model_deployments`), append-only deployment rollback history (`model_deployment_events`), and end-to-end lineage inference provenance belong to `P19` (`NOT_STARTED (LOCKED)`).

---

## 4. Readiness Determination

All `P18` acceptance criteria, cross-process `heavy_compute_slot_0` exclusion/stale-lease checks, deterministic reproducibility, independent split evaluations, SHA-256 vs. Ed25519 signing/tampering/revocation checks, security scans, 55-table restore verification, and live Playwright UI checks passed with zero regressions across `P00`–`P17`.

**Recommendation:** Ready for human owner review and `ACCEPTED` sign-off before authorizing `P19`.
