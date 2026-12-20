# P74 Remediation Finding Register (`Repo Phase P74` ← Master Prompt Proposed `P71`)

**Repository:** `rik9922/Game_Changer`  
**Branch:** `main`  
**Audited Baseline HEAD:** `2e356ed16e8ab0bd489b0390c9298a36fb557dc5` (`origin/main` matched, clean working tree)  
**Date:** `2026-12-19`  
**Previous Audit SHA Referenced by Prompt:** `6a686b39641de434e2e37e0f305856bbbbd53dc4` (2 commits behind current `main`: `9a0eaca`? No — `2e356ed` is directly ahead of `6a686b3`, adding `P71`–`P73`)  
**Phase Status:** `READY_FOR_REVIEW` *(zero production code modified in `P74`; no fixes implemented here)*

---

## 1. Phase-ID Collision & Adapted Roadmap Mapping

Per Master Prompt Part 1 §3 (*"If `P71–P80` have already been reserved, adapt the proposed work to the actual tracker without renumbering or overwriting previous phase history"*):

- `implementation/status/PHASE_STATUS.md` already contained **`P00`–`P73`** (`74` rows: `P00`–`P28` `ACCEPTED`, `P29`–`P73` `READY_FOR_REVIEW`) at baseline `2e356ed`.
- All `P00`–`P73` history is preserved untouched. The 10-phase Engineering Remediation Programme is mapped sequentially to **`P74`–`P83`**:

| Master Prompt Proposed ID | Repository Phase ID | Responsibility | Priority |
| :--- | :--- | :--- | :--- |
| `P71` | **`P74`** *(this phase)* | Re-baseline, reproduce findings and protect development workflow | Critical |
| `P72` | `P75` | Atomic media upload and finalisation integrity | Critical |
| `P73` | `P76` | Bounded worker downloads and file-based media transfer | Critical |
| `P74` | `P77` | Memory-bounded dataset and training pipeline | Critical |
| `P75` | `P78` | Model export and runtime parity enforcement | Critical |
| `P76` | `P79` | Correct detection, segmentation and regression evaluation | Critical |
| `P77` | `P80` | Confidence calibration, uncertainty and abstention qualification | High |
| `P78` | `P81` | Live runtime protocol and recording reliability | High |
| `P79` | `P82` | Task Pack, dataset and model licence/provenance governance | High |
| `P80` | `P83` | Full regression, recovery and release qualification | Critical |

---

## 2. Development Governance & CI Baseline Status (`2026-12-19`)

- **Branch Protection (`main`):** `gh api repos/rik9922/Game_Changer/branches/main/protection` → **`HTTP 404: Branch not protected`**.
- **Repository Rulesets:** `gh api repos/rik9922/Game_Changer/rulesets` → **`[]`** (no rulesets configured).
- **Owner Action Required** (no repository-admin settings were altered automatically):
  - Enable a GitHub branch protection rule or ruleset on `main`: require PR before merge, require status checks **`node-and-postgres`** and **`python-and-security`**, require up-to-date branches, block force-pushes, and block branch deletion (consistent with [BRANCH_PROTECTION_AND_CI.md](../../operations/BRANCH_PROTECTION_AND_CI.md)).
- **Latest GitHub Actions Run (`50463030784` on `2e356ed16e8ab0bd489b0390c9298a36fb557dc5`):**
  - `node-and-postgres`: **`success`**
  - `python-and-security`: **`failure`** (`Run Python test suite`) — `test_p70_full_repo_conformance_gate` failed because `verify_repo_conformance.py` checks `git check-ignore -q data/external` and `data/synthetic` without trailing slashes while `.gitignore` defines `/data/external/` and `/data/synthetic/`, failing on fresh checkouts where those directories do not exist (`REM-CI-01` below).
- **Recent CI History Snapshot:**
  - `2e356ed` (`50463030784`): `failure` (`REM-CI-01`)
  - `6a686b3` (`50461731578`): `success`
  - `9a0eaca` (`50460627019`): `failure`
  - `787b9f1` (`50451549307`): `failure`
  - `0779d84` (`49841121498`): `success`

---

## 3. Finding Summary Table

| ID | Target Phase | Finding | Severity | Classification | Repro Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `REM-01` | `P75` | Concurrent upload finalisation lacks atomic state transition | Critical | `CONFIRMED` | Line-numbered audit (DB concurrency test deferred to `P75`) |
| `REM-02` | `P75` | Chunk upload vs finalisation race & post-write SHA-256 overwrite | Critical | `CONFIRMED` | Line-numbered audit (DB concurrency test deferred to `P75`) |
| `REM-03` | `P75` | Duplicate asset registration under concurrency (no unique constraint) | High | `CONFIRMED` | Line-numbered audit (DB concurrency test deferred to `P75`) |
| `REM-04` | `P76` | Full response-body buffering in Python worker (`resp.content`) | Critical | `CONFIRMED` | `reproduce_p74_findings.py` (`4 MiB` → `8.5 MiB` peak traced, `2.03×`) |
| `REM-05` | `P77` | Dataset/training memory growth (3× eager aug, float64 full-batch, `readFile`/`read_bytes`) | Critical | `CONFIRMED` | `reproduce_p74_findings.py` (`3` eager copies, `451,584 B`/sample) |
| `REM-06` | `P78` | Spatial/P37 non-blocking ONNX parity & hard-coded MobileNetV3 `ref_probs=None` | Critical | `CONFIRMED` | `reproduce_p74_findings.py` (static AST/source checks) |
| `REM-07` | `P79` | P38 equal-count wrong-box pass & class-agnostic vs class-specific det/seg mismatch | Critical | `CONFIRMED` | `reproduce_p74_findings.py` (`accuracy=1.0`, `0` failures; `macro_f1=0.0` vs `ap_50=1.0`) |
| `REM-08` | `P80` | Fabricated anomaly pseudo-probs, hard-coded `0.95` reg confidence & aliased UI metrics | High | `CONFIRMED` | `reproduce_p74_findings.py` (`acc=1.0` w/ wide std, flat `[1,1,1,1]` curve, `conf=0.5`) |
| `REM-09` | `P81` | Live worker TCP response lacks size cap/timeout/O(n) buffer; WS omits `maxPayload` | High | `CONFIRMED` | `reproduce_p74_node_findings.mjs` (static + live loopback zero-len crash) |
| `REM-10` | `P81` | Browser `MediaRecorder` clip recording lacks byte/bitrate cap & throttled timer | High | `CONFIRMED` | Line-numbered audit (requires headless browser E2E in `P81`) |
| `REM-11` | `P82` | Task Pack licence denylist bypass & missing software vs dataset/model split | High | `CONFIRMED` | `reproduce_p74_node_findings.mjs` (`8/8` restricted/unknown bypassed) |
| `REM-12` | `P75` | Dead/unused `upload_token_hash` column (inert, not an auth bypass) | Medium | `CONFIRMED` | Line-numbered audit (`rawToken` generated, never returned or checked) |
| `REM-13` | `P75` | Job idempotency `DrizzleQueryError.cause.code` bug (`500` on race) & queue-limit TOCTOU | High | `CONFIRMED` | `reproduce_p74_node_findings.mjs` (`err.code=null`, `err.cause.code="23505"`) |
| `REM-CI-01` | `P75` *(or pre-P75 CI fix)* | `verify_repo_conformance.py` fails `git check-ignore` on fresh CI checkouts | High | `CONFIRMED` | GitHub Actions `50463030784` + `reproduce_p74_findings.py` (`rc=1` vs `0`) |

---

## 4. Detailed Finding Records

### `REM-01` — Concurrent Upload Finalisation
- **Severity:** Critical
- **Affected Paths & Lines:**
  - `apps/api/src/modules/media/media.routes.ts:189-248, 624-637, 643-658, 694-716, 742-763, 825-828, 870`
  - `apps/api/src/storage/media-storage.ts:378-381, 477-481`
  - `apps/api/src/modules/media/reconcile.ts:41-54`
- **Existing Behaviour:** `requireUploadAccessForActor` and `finalize` read `upload_sessions` and `upload_chunks` outside a transaction/lock, check `upload.state !== 'open'` in JS memory only, and execute an unconditional `UPDATE upload_sessions SET state = 'finalizing' WHERE id = upload.id` with no `AND state = 'open'` predicate or `RETURNING` check. `abortUpload` unconditionally sets `state = 'aborted'` (can overwrite `'completed'`). `reconcile.ts` only expires `state = 'open'` sessions; stuck `'finalizing'` sessions are never recovered.
- **Reproduction Steps:** Issue two concurrent `POST /api/v1/uploads/:uploadId/finalize` calls on the same open, fully-chunked session (deterministic DB barrier test scheduled for `P75`; intentionally not forced in `P74` to avoid editing production routes or introducing flaky tests before the fix).
- **Root Cause:** Non-atomic read-then-write state transition with no row-level lock (`FOR UPDATE`) or conditional `WHERE state = 'open'` guard.
- **User Impact:** Duplicate assets, HTTP 500 `ENOENT` on racing staging cleanup, or permanently stuck `'finalizing'` upload sessions.
- **Data-Integrity / Security / Scientific Impact:** Orphaned original files, inconsistent `upload_sessions.asset_id`, and ability for late `abort` to mark a `completed` asset session as `aborted`.
- **Existing Test Coverage:** `apps/api/test/media-ingestion.integration.test.ts:218-252, 358-412` (sequential only; zero concurrent finalize tests).
- **Proposed Correction (`P75`):** Atomic conditional transition `UPDATE upload_sessions SET state = 'finalizing' WHERE id = $1 AND state = 'open' AND expires_at > NOW() RETURNING *`, guarded `abort`/`complete` predicates, deterministic idempotent response for `completed` sessions, error-path rollback/recovery, and stuck-`finalizing` reconciliation.
- **Dependencies & Rollback:** Additive/transactional; keep API response schema backward compatible.
- **Verification Criteria:** Two concurrent finalizes produce exactly one `media_assets` row, deterministic `200`/`201` + `409` or idempotent replay, zero stuck `'finalizing'` sessions, and `abort` after `completed` returns `409`.
- **Classification:** `CONFIRMED`

---

### `REM-02` — Chunk Upload vs Finalisation Race & Post-Write Validation
- **Severity:** Critical
- **Affected Paths & Lines:**
  - `apps/api/src/modules/media/media.routes.ts:468-599`
  - `apps/api/src/modules/media/upload-concurrency.ts:9-46`
  - `apps/api/src/storage/media-storage.ts:246-298, 356-369, 371-428, 477-481`
  - `apps/api/src/modules/media/media-validation.ts:44-84`
- **Existing Behaviour:** `PUT .../chunks/:chunkIndex` checks `state !== 'open'` in JS without a lock, writes/renames onto `chunk-<idx>.part` **before** checking `byteSize <= 0` (`:531`) and `x-chunk-sha256` (`:536-542`), then upserts `upload_chunks` and recomputes `received_bytes` without `FOR UPDATE` on `upload_sessions`. `UploadConcurrencyLimiter` is process-local and not held by `finalize`. `assembleChunksAtomic` does not re-verify per-chunk SHA-256 or `byteSize` against `upload_chunks`.
- **Reproduction Steps:** Race `PUT .../chunks/:idx` against `POST .../finalize`, send a retry with invalid `x-chunk-sha256` over a valid chunk, or send concurrent chunk PUTs on distinct indices (deterministic barrier tests scheduled for `P75`).
- **Root Cause:** Missing isolated temp-staging prior to validation, missing `FOR UPDATE` serialization on `upload_sessions`, and unverified assembly reads.
- **User Impact:** Corrupt/mixed assembled uploads, lost `received_bytes` progress, or previously valid chunk overwritten on rejected retry.
- **Data-Integrity / Security / Scientific Impact:** Compromises evidence immutability and provenance before SHA-256 verification.
- **Existing Test Coverage:** `apps/api/test/device-pairing.integration.test.ts:488-595` (429 limiter between different upload IDs), `upload-concurrency.test.ts` (unit limiter only), `p30-chaos-recovery.integration.test.ts:225-245` (sequential resume). Zero chunk-vs-finalize race tests.
- **Proposed Correction (`P75`):** Stream incoming chunk to isolated temp file, verify byte count and SHA-256 first, acquire `upload_sessions FOR UPDATE`, re-check `state = 'open'` and `expires_at > NOW()`, atomically rename to deterministic chunk path, persist chunk metadata + `received_bytes` inside the lock, and verify per-chunk SHA-256/length during assembly.
- **Dependencies & Rollback:** Keep chunk endpoint contract intact; design orphan-staging reconciliation for rename/commit crash windows.
- **Verification Criteria:** Invalid retry never alters valid on-disk chunk; overlapping chunk/finalize never produces hybrid/truncated file; concurrent chunk PUTs yield exact `received_bytes`.
- **Classification:** `CONFIRMED`

---

### `REM-03` — Duplicate Asset Registration Under Concurrency
- **Severity:** High
- **Affected Paths & Lines:**
  - `apps/api/src/db/schema.ts:99-142`
  - `database/migrations/0001_initial_core.sql:61-80, 122`
  - `database/migrations/0010_media_asset_manager.sql:51-55`
  - `database/migrations/0016_media_search_filters.sql:1-6`
  - `apps/api/src/modules/media/media.routes.ts:699-701, 729-740, 797-868`
- **Existing Behaviour:** `idx_media_assets_project_sha256` is non-unique. Duplicate check (`media.routes.ts:729-740`) is an unlocked plain `SELECT` outside the insert transaction. Two concurrent uploads of identical bytes to the same project both observe zero rows and insert distinct `media_assets` rows (`201 Created`, `duplicate: false`).
- **Reproduction Steps:** Upload identical file bytes concurrently via two separate `uploadId`s to the same `projectId` (DB concurrency test scheduled for `P75`).
- **Root Cause:** No DB unique partial index or advisory lock enforcing canonical asset deduplication per `(project_id, sha256)` for active states.
- **User Impact:** Duplicate media entries, wasted storage, and split annotations/reviews across duplicate rows.
- **Data-Integrity / Security / Scientific Impact:** Breaks canonical asset deduplication and dataset leakage grouping assumptions.
- **Existing Test Coverage:** `apps/api/test/media-ingestion.integration.test.ts:370-412` (sequential duplicate upload only).
- **Proposed Correction (`P75`):** First audit/reconcile any existing duplicate `(project_id, sha256)` rows, then add an additive partial unique index (e.g. `WHERE state IN ('ready','quarantined','verifying') AND deleted_at IS NULL` after confirming exact soft-delete/retention columns) plus `ON CONFLICT` / retry-to-canonical handling (and workspace/project advisory lock where needed).
- **Dependencies & Rollback:** Additive migration; must pre-check existing rows before creating unique index.
- **Verification Criteria:** Two concurrent identical uploads yield exactly one canonical asset (`201` + `200 duplicate: true`) and clean cleanup of the losing quarantine file.
- **Classification:** `CONFIRMED`

---

### `REM-04` — Full Response-Body Buffering in Python Worker
- **Severity:** Critical
- **Affected Paths & Lines:**
  - `services/vision_worker/client.py:26, 91-142`
  - `services/vision_worker/worker.py:101-140, 179-182, 248-270`
  - `services/vision_worker/config.py:56`
  - `services/vision_worker/pipeline.py:234-265`
  - `apps/api/src/modules/jobs/jobs.routes.ts:528-706`
- **Existing Behaviour:** `WorkerApiClient.download_asset`, `download_model_weights`, and `download_task_pack_model_weights` use `requests.Session.get(...)` without `stream=True`, returning full `resp.content` (`bytes`). `worker.py` checks RSS only *before* downloads, buffers all inputs in `downloaded_inputs: list`, and `_run_deployed_model` keeps `weights_bytes` in RAM while writing a second copy to `TemporaryDirectory`. API model-weight endpoints omit `Content-Length` and byte-size headers (`jobs.routes.ts:653` also sets `Content-Type: application/json; charset=utf-8` on ONNX binaries).
- **Reproduction Steps:** Run `.venv/bin/python scripts/qa/reproduce_p74_findings.py` (`REM-04`). Result: `4,194,304` B loopback payload returns `bytes` with **`8,505,948` B** peak traced Python memory (**`2.03×`** payload size).
- **Root Cause:** Eager `resp.content` materialisation and `bytes`-typed worker/pipeline contracts.
- **User Impact:** 50 × 25 MiB images buffer ≥ 1.25 GiB in RAM before decode/inference on a 16 GB unified-memory MacBook Air M5.
- **Data-Integrity / Security / Scientific Impact:** Unbounded download stream can trigger OOM before SHA-256 or size verification completes.
- **Existing Test Coverage:** `tests/python/test_vision_worker_runtime.py:228-235` fakes `download_*`; zero streaming/byte-cap/header tests.
- **Proposed Correction (`P76`):** Implement chunked `stream=True` downloads into per-job isolated temp directories with running SHA-256, strict byte caps, `Content-Length` validation (not sole guard), atomic promotion, cleanup on error/lease loss, and path-based processor/ONNX interfaces. Fix API `Content-Length`/`Content-Type` headers.
- **Dependencies & Rollback:** Keep backward-compatible bounded in-memory fixture option for unit tests.
- **Verification Criteria:** Peak Python memory during large download stays bounded by chunk size (not payload size); truncation, wrong SHA-256, excess bytes, and interrupted stream fail cleanly with staging deleted.
- **Classification:** `CONFIRMED`

---

### `REM-05` — Dataset / Training Memory Growth & Whole-File Hashing
- **Severity:** Critical
- **Affected Paths & Lines:**
  - `services/vision_worker/preprocessing.py:64-78, 182-191`
  - `services/vision_worker/training_engine.py:194-224, 1286, 1399-1435, 1656-1671, 1732-1755, 2106-2146, 2427, 2643, 2683`
  - `services/vision_worker/training_cnn.py:130-131, 245-256, 397, 422-454`
  - `services/vision_worker/training_det_seg.py:124-169, 553-569, 678, 685, 1235-1260, 1326, 1333`
  - `services/vision_worker/training_p37.py:303, 596-606, 640-646, 686`
  - `apps/api/src/modules/training/snapshot-loader.ts:670-671`
  - `apps/api/src/storage/media-storage.ts:561-564`
  - `apps/api/src/modules/training/training.service.ts:242-243, 348, 1273, 1390-1410, 1845`
- **Existing Behaviour:** `decode_bounded_bgr_file` decodes full-res `cv2.imread` before resizing; training retains full decoded train/val lists plus 3× eager augmentations, stacks into `float64` full-dataset arrays, runs unbatched full-split forward/backward (`im2col` buffers on segmentation), hashes files via `read_bytes()`/`fs.readFile` (`mediaStorage.read()`), and serializes checkpoints as uncompressed JSON float lists. Minor dead condition at `training_engine.py:2427`.
- **Reproduction Steps:** Run `.venv/bin/python scripts/qa/reproduce_p74_findings.py` (`REM-05`). Result: single `224×224×3` sample (`150,528` B) eagerly materializes `3` variants (`451,584` B) in both `augment_bgr_sample_train_only` and `augment_spatial_sample_train_only`.
- **Root Cause:** Eager list accumulation and full-dataset batching without streaming loaders, Welford incremental statistics, or chunked hashing.
- **User Impact:** Modest MobileNetV3 (500 imgs → 2.7–3.6 GB) or segmentation (200 imgs → > 2.1 GB single `im2col` tensor) jobs breach `max_memory_mb=2048` on 16 GB M5.
- **Data-Integrity / Security / Scientific Impact:** OOM kills interrupt reproducible runs; whole-file hashing spikes API heap during snapshot/model integrity checks.
- **Existing Test Coverage:** Only tiny synthetic sets (`≤ 16` images) asserting `peak_rss_mb <= 8192.0` (`tests/python/test_training_engine.py:79, 148`).
- **Proposed Correction (`P77`):** Lazy batch decoding, on-the-fly train-only augmentation, Welford train-only normalisation stats, minibatch forward/backward/eval, streaming SHA-256 hashing in Python & Node, disk-space preflight, and compact checkpoint serialization — preserving exact immutable snapshot hashes and seeds.
- **Dependencies & Rollback:** Keep `p35.training_checkpoint.v1` resume compatibility or version cleanly.
- **Verification Criteria:** Measured peak RSS scales with batch size, not dataset size; snapshot integrity, deterministic order, and fixed-fixture parity preserved.
- **Classification:** `CONFIRMED`

---

### `REM-06` — Spatial / P37 ONNX Export Parity & MobileNetV3 Hard-Coded `0.0`
- **Severity:** Critical
- **Affected Paths & Lines:**
  - `services/vision_worker/training_engine.py:1491-1560, 1853-1877, 2330-2386`
  - `services/vision_worker/runtime_providers.py:173-260`
  - `apps/api/src/modules/training/training.service.ts:785-1020`
- **Existing Behaviour:**
  - Spatial (`det`/`seg`, `:1491-1515`) and P37 (`anomaly`/`regression`, `:1853-1877`) write `"parity_verified": parity_diff <= 1e-3` on a single training sample but **never raise** on failure — unconditionally writing `onnx_bytes`, checkpoint, and returning `ok: True`.
  - MobileNetV3 (`:2343, 2369-2386`) sets `ref_probs = None`, forcing `parity_diff = 0.0` and `parity_verified: True` without comparing PyTorch vs ONNX outputs.
  - `runtime_providers.py:226` reports `0.0` if `diffs` is empty.
  - `completeTrainingJob` (`training.service.ts:785-1020`) does not gate registration on `onnx_export_parity.parity_verified`.
  - No postprocessing parity checks exist (`decode_grid_detector_outputs`, `decode_instance_seg_outputs`, `decode_anomaly_outputs`).
- **Reproduction Steps:** Run `.venv/bin/python scripts/qa/reproduce_p74_findings.py` (`REM-06`). Confirmed all 4 flags (`mobilenet_v3_sets_ref_probs_none: true`, `spatial_det_seg_publishes_without_raising: true`, `p37_anomaly_reg_publishes_without_raising: true`, `classification_raises_on_mismatch: true`).
- **Root Cause:** Asymmetric parity enforcement added per phase; missing golden-vector requirement on MobileNetV3 and missing API gate.
- **User Impact:** Divergent or broken `.onnx` artifacts can silently register, pass approval, and deploy.
- **Data-Integrity / Security / Scientific Impact:** Violates model trustworthiness — missing reference is misrepresented as `0.0` exact parity.
- **Existing Test Coverage:** Happy-path assertions only (`test_p35_training_foundation.py:128`, `test_p36_detection_segmentation.py:155, 353`, `test_p37_anomaly_quality_regression.py:166, 402`). Zero negative parity-mismatch tests for spatial/P37/MobileNetV3.
- **Proposed Correction (`P78`):** Explicit parity enum (`PASS`/`FAIL`/`NOT_AVAILABLE`/`NOT_TESTED`); mandatory golden-vector parity + postprocessing parity blocking artifact promotion in both worker and API; candidate-first atomic promotion preserving rollback versions.
- **Dependencies & Rollback:** Expand `validation_metrics` compatibly so historical models stay readable.
- **Verification Criteria:** Deliberate mismatch or missing reference rejects promotion; NaN/Inf/wrong shape rejected; existing qualified artifacts remain loadable.
- **Classification:** `CONFIRMED`

---

### `REM-07` — Detection & Segmentation Correctness Metrics
- **Severity:** Critical
- **Affected Paths & Lines:**
  - `services/vision_worker/evaluation_p38.py:134-149, 183, 194-295, 370-400`
  - `services/vision_worker/training_det_seg.py:1442-1443, 1480-1589, 1614-1627`
  - `services/vision_worker/particle_eval.py:201-251, 275`
  - `services/vision_worker/tracking_eval.py:24-59, 209-214, 302`
- **Existing Behaviour:**
  - `evaluation_p38.py:146` evaluates det/seg correctness as `(not abstained) and (pred_label == gt_label or pred_cnt == gt_cnt)` — ignoring boxes, masks, IoU, matching, and per-instance classes. Also `failure_cases` omits abstained errors (`:183`), and regression robustness reads missing `regression_mae` (`:381-389`).
  - `training_det_seg.py` uses class-agnostic matching for overall P/R/F1 (`:1480-1528`) but class-specific matching for AP (`:1545-1589`), lacks Average Recall (AR), aliases micro P/R/F1 as `macro_*` and `accuracy` (`:1614-1618`), reports total FP rate as `foreign_object_fp_rate` (`:1624-1626`), and counts empty predictions as abstentions (`:1442-1443`).
  - `particle_eval.py:201-251` uses greedy `< 20 px` centroid matching and bbox-approx mask IoU (explicitly labelled).
  - `tracking_eval.py` is sound (Hungarian + IoU) with minor class-agnostic/untracked-ID caveats.
- **Reproduction Steps:** Run `.venv/bin/python scripts/qa/reproduce_p74_findings.py` (`REM-07`). Result: 2 completely disjoint wrong-class boxes (`IoU=0.0`, `"foreign"` vs `"particle"`) score **`accuracy = 1.0`, `failure_cases = 0`** in `evaluation_p38`; pred `A` overlapping GT `B` (`IoU=1.0`) and GT `A` (`IoU=0.667`) yields **`macro_f1 = 0.0` vs `per_class['A']['ap_50'] = 1.0`** in `evaluate_spatial_samples`.
- **Root Cause:** Count/label shortcut in P38 and unaligned matching modes in `evaluate_spatial_samples`.
- **User Impact:** Poorly localising detectors/segmenters can pass P38 qualification gates and suppress localization failures from review galleries.
- **Data-Integrity / Security / Scientific Impact:** Direct scientific validity defect — invalidates P38 det/seg accuracy, selective accuracy, Wilson CI, and robustness retention.
- **Existing Test Coverage:** `test_p38_evaluation_and_qualification.py:175-189` calls segmentation eval with `segmentation=None` on images lacking `spatial_targets` (vacuous `0 == 0` pass).
- **Proposed Correction (`P79`):** Task-native one-to-one class-aware IoU/mask-IoU matching in P38 and `evaluate_spatial_samples`; COCO-style `AP@[0.50:0.95]`, `AP50`, `AP75`, `AR`, separate counting MAE/RMSE/bias, explicit macro vs micro naming, versioned evaluator schema without rewriting historical outputs.
- **Dependencies & Rollback:** Keep historical metric artifacts versioned and immutable.
- **Verification Criteria:** Equal-count wrong-location/wrong-class fixture scores `0.0`; hand-calculable synthetic fixtures verify TP/FP/FN/duplicates/AP/AR/mask IoU/over- and under-segmentation.
- **Classification:** `CONFIRMED`

---

### `REM-08` — Regression Uncertainty & Anomaly Probability Semantics
- **Severity:** High
- **Affected Paths & Lines:**
  - `services/vision_worker/training_p37.py:216-220, 267-268, 310-361, 424, 706-789`
  - `services/vision_worker/training_engine.py:300-341, 2555-2630`
  - `services/vision_worker/pipeline.py:620-711`
  - `services/vision_worker/evaluation_p38.py:124-133, 254-280, 310-316`
  - `packages/api-contracts/src/training.ts:242-243, 353-380, 444-445` & `task-packs.ts:346`
  - `apps/web/src/training/ModelStudioCharts.tsx:99-103, 470-495` & `ModelStudioPanel.tsx:625-856`
- **Existing Behaviour:**
  - Anomaly score (unbounded mean top-4 patch L2 distance) is mapped to sigmoid confidence `[0.5, 1.0]` (`training_p37.py:267-268`) and linearly clamped pseudo-probability `min(1, score/(2*threshold))` (`training_engine.py:2555-2560`), then scored by Brier (`evaluation_p38.py:254-261`). `train_accuracy` hard-coded to `1.0` (`:361`).
  - Regression uses population `np.std` (`ddof=0`), silently falls back to training residuals when `val` is empty (`:712-716`), hard-codes `confidence = 0.95` (`training_engine.py:2607-2608`), produces a completely flat risk-coverage curve across `(0.5, 0.7, 0.85, 0.9)`, and marks `abs(pred - gt) <= 2*res_std` as `is_correct` (`evaluation_p38.py:124-133`).
  - `ModelStudioCharts.tsx` displays aliased regression `R²` as `"Test Accuracy"` and `within_2sigma_rate` as `"Test Macro-F1"`. `ModelStudioPanel.tsx:649-856` duplicates Qualification/Model Card JSX blocks.
  - `pipeline.py:706-707` sets `predicted_value: None` when abstained whereas `training_engine.py:2618` keeps `pred_val`.
- **Reproduction Steps:** Run `.venv/bin/python scripts/qa/reproduce_p74_findings.py` (`REM-08`). Result: error `95`/`85` with `residual_std=50.0` scores **`accuracy = 1.0`**; risk-coverage coverages are flat **`[1.0, 1.0, 1.0, 1.0]`**; anomaly `decode_anomaly_outputs` at exact `score == threshold` gives **`confidence = 0.5`**.
- **Root Cause:** Shared classification-shaped contract fields reused for anomaly/regression without explicit score-type semantics or conformal calibration.
- **User Impact:** Misleading probability/accuracy labels and uninformative selective-prediction curves in Model Studio.
- **Data-Integrity / Security / Scientific Impact:** Violates `SCIENTIFIC_INTEGRITY.md` §1–§3 (uncalibrated scores presented as probabilities or `95% confidence`).
- **Existing Test Coverage:** `test_p37_anomaly_quality_regression.py` checks interval containment and AUROC only; `test_p38_evaluation_and_qualification.py` checks ECE caveat on classification only.
- **Proposed Correction (`P80`):** Explicit score-type taxonomy, isolated val-only calibration (temperature/Platt/isotonic + split conformal where data volume supports, else `NOT_QUALIFIED`), group-aware resampling, separate continuous regression & anomaly metrics in API/UI, and deduplicated `ModelStudioPanel` cards.
- **Dependencies & Rollback:** Expand API contracts additively; preserve old metrics fields as deprecated/explicitly labelled where needed.
- **Verification Criteria:** Anomaly score never enters Brier/probability fields uncalibrated; regression uncertainty reports coverage, interval width, `n`, and qualification state; UI never labels `R²` as `"Test Accuracy"`.
- **Classification:** `CONFIRMED`

---

### `REM-09` — Live Worker TCP Response-Size Handling & WS `maxPayload`
- **Severity:** High
- **Affected Paths & Lines:**
  - `apps/api/src/modules/live/live-frame-bridge.ts:16, 47, 109-129, 192-259, 264-319`
  - `apps/api/src/app.ts:179`
  - `apps/api/src/modules/live/live.routes.ts:490-492, 689-698, 752-755`
  - `apps/api/src/modules/live/live-event-hub.ts:26-58`
  - `services/vision_worker/live_inference.py:1073-1180`
- **Existing Behaviour:** `PythonLoopbackLiveProcessor.sendAndReceive` uses O(n²) `Buffer.concat([rxBuf, chunk])` with **no `msgLen` upper/zero bound**, **no timeout** (deadlocking `this.callChain` indefinitely on worker stall), silently drops trailing bytes on the same chunk, leaves sockets open on parse/error, and `spawnAndConnect` doesn't kill `this.proc` on TCP connect failure. `app.ts:179` omits `options.maxPayload` on `@fastify/websocket` (leaving 100 MiB default). `live_inference.py:1174-1175` imposes no response-size cap and uses per-`recv` timeout without total-packet deadline. `live-event-hub.ts` has no byte bound or closed-session eviction.
- **Reproduction Steps:** Run `node scripts/qa/reproduce_p74_node_findings.mjs` (`REM-09`, `REM-09-zero-len`). Confirmed all 5 static invariants plus live loopback zero-length frame triggering `Unexpected end of JSON input`.
- **Root Cause:** Asymmetric framing validation (bounded inbound client WS/Python request checks, missing bounds on outbound worker TCP response and Fastify WS `maxPayload`).
- **User Impact:** Malformed or hung worker permanently stalls live inference until API restart; oversized WS packet buffers up to 100 MiB before `1009`.
- **Data-Integrity / Security / Scientific Impact:** DoS / OOM vector on loopback IPC and WS endpoint.
- **Existing Test Coverage:** `p51-live-control-plane.integration.test.ts:421, 635` (happy path + oversize client WS packet); zero tests for bad/oversize/timeout worker TCP responses or `maxPayload`.
- **Proposed Correction (`P81`):** Hard header/body/buffer caps + O(n) framing cursor, per-frame deadline & recovery destroying socket/restarting worker cleanly, trailing-byte preservation, `maxPayload` matching packet cap in `app.ts`, Python `raw_resp` cap + packet deadline, and `live-event-hub` byte cap/eviction.
- **Dependencies & Rollback:** Keep `live.frame.v1`/`live.result.v1` wire format unchanged.
- **Verification Criteria:** Oversized/zero/truncated/malformed TCP response and hung worker recover deterministically without stalling `callChain`; WS rejects > limit before buffering.
- **Classification:** `CONFIRMED`

---

### `REM-10` — Browser Clip-Recording Memory Bounds
- **Severity:** High
- **Affected Paths & Lines:**
  - `apps/web/src/live/LiveAnalysisStudioPage.tsx:51, 1076-1079, 1141-1180, 1214-1223, 1786-1929`
  - `apps/web/src/camera/CameraCapturePanel.tsx:498-500` *(cross-ref)*
- **Existing Behaviour:** `MediaRecorder` is initialized with no `videoBitsPerSecond` cap; `ondataavailable` pushes every `Blob` into `clipChunksRef.current` with zero per-chunk or cumulative byte limit; duration cap uses throttled `setInterval(1000)` tick counting rather than wall-clock `Date.now()` and has no `visibilitychange` stop; `onstop` duplicates memory (`chunks` copy → `Blob` → `File`) with no `VIDEO_MAX_BYTES` (`200 MiB`) check; throwing `recorder.stop()` with `uploadClip=true` leaves `clipChunksRef` uncleared until unmount.
- **Reproduction Steps:** Open live studio, start recording, background tab or feed high-bitrate camera (deterministic browser harness scheduled for `P81`; `apps/web` tests currently run in jsdom without real `MediaRecorder`).
- **Root Cause:** Time-only cap (`LIVE_CLIP_MAX_SECONDS = 30`) without byte-budget accounting, bitrate cap, wall-clock deadline, or incremental chunk upload.
- **User Impact:** Tab OOM crash on mobile Safari/Chrome or failed upload after 30 s recording.
- **Data-Integrity / Security / Scientific Impact:** Unreliable capture persistence and incomplete clip cleanup.
- **Existing Test Coverage:** `apps/web/test/phase6-live-analysis-ux.test.tsx:192-201` (static source-string assertion only; zero behavioral `MediaRecorder` tests).
- **Proposed Correction (`P81`):** Add explicit bitrate + cumulative byte cap, wall-clock deadline + `visibilitychange` guard, guaranteed chunk cleanup in `finally`, server-limit pre-check, and bounded resumable chunk-upload path (with documented fallback where browser `timeslice` varies).
- **Dependencies & Rollback:** Reuse existing resumable upload endpoints after `P75` hardens them.
- **Verification Criteria:** Synthetic `MediaRecorder` + headless Chrome tests prove byte cap, background-tab stop, error cleanup, and `15`-minute soak stability.
- **Classification:** `CONFIRMED`

---

### `REM-11` — Task Pack Licence Validation Completeness
- **Severity:** High
- **Affected Paths & Lines:**
  - `apps/api/src/modules/task-packs/task-packs.validator.ts:6-28, 37-91, 124-142, 316-326`
  - `apps/api/src/modules/task-packs/task-packs.service.ts:58-124, 154-224, 352-360, 466-496`
  - `packages/api-contracts/src/task-packs.ts:182-195`
  - `scripts/release/generate-sbom-and-licences.mjs:135-160, 205-207, 277, 316-321`
- **Existing Behaviour:** `assertPermissiveLicence` relies on a 6-pattern denylist; `LGPL-3.0`, `AGPLv3`, `GPLv3`, `CC BY NC 4.0`, `CC-BY-SA-4.0`, `SSPL-1.0`, `All Rights Reserved`, and `UNKNOWN` all pass. Software vs dataset/model licences are mixed in free-text `third_party_notices`. `syncBuiltInPacks` doesn't validate `manifest.id`/`version` against directory names or run licence checks on `BUILTIN_MODEL_SPECS`. `validateTaskPackManifest` omits `model_references` shape validation and `additionalProperties: false`. `generate-sbom-and-licences.mjs` defaults missing `licence.pack` to `'MIT'`, skips `restrictedRe` on Task Packs, and only `console.warn`s on violations without exiting non-zero.
- **Reproduction Steps:** Run `node scripts/qa/reproduce_p74_node_findings.mjs` (`REM-11`). Result: **`8/8`** restricted/unknown licences bypassed `assertPermissiveLicence`.
- **Root Cause:** Denylist approach instead of structured SPDX allowlist parser, plus lack of separate software/dataset/weight licence fields.
- **User Impact:** Risk of unknowingly bundling incompatible or non-commercial dependencies, datasets, or model weights.
- **Data-Integrity / Security / Scientific Impact:** Licence compliance and commercial-use governance defect.
- **Existing Test Coverage:** `task-packs-validator.test.ts:158-203` (`AGPL-3.0`, `ultralytics`, `Apache-2.0` only); `task-packs.integration.test.ts:521-527`. Zero tests for denylist bypasses or SBOM failure exit.
- **Proposed Correction (`P82`):** Structured SPDX expression parser + explicit allowlist policy separating code, library, dataset, and model-weight rights; strict `model_references` and folder/version parity checks; non-zero exit on restricted/unknown licences in `generate-sbom-and-licences.mjs`; complete model/dataset provenance linking.
- **Dependencies & Rollback:** Keep all 8 existing MIT Task Pack manifests compliant via additive metadata fields.
- **Verification Criteria:** Every unknown/restricted SPDX expression rejected; dataset & software licences tracked independently; SBOM reproducible and exits non-zero on violation.
- **Classification:** `CONFIRMED`

---

### `REM-12` — Upload-Token Design & Actual Security Semantics
- **Severity:** Medium
- **Affected Paths & Lines:**
  - `apps/api/src/db/schema.ts:156`
  - `database/migrations/0001_initial_core.sql:88`
  - `apps/api/src/modules/media/media.routes.ts:189-248, 281, 311, 342-399, 412, 469, 482, 605, 631`
  - `packages/api-contracts/src/media.ts:63-77`
- **Existing Behaviour:** `media.routes.ts:342-355` generates a 192-bit `rawToken`, stores SHA-256 in `upload_sessions.upload_token_hash` (`NOT NULL`, no unique index), and immediately discards `rawToken` without returning it in `UploadSessionResponseSchema` or logging it. No endpoint reads or validates `upload_token_hash`. Auth is instead enforced via `requireUserOrDeviceAuth` + workspace RBAC (`canCreateProject(role)`). Thus there is **no unauthenticated bypass**, but any non-viewer member or active paired device in the workspace can upload chunks to or finalize another member/device's session given `uploadId`.
- **Reproduction Steps:** Inspect repo-wide references to `uploadTokenHash`/`upload_token_hash` (written once at `media.routes.ts:355`, read `0` times) and confirm `UploadSessionResponseSchema` omits any token field.
- **Root Cause:** Half-implemented design leaving an inert `NOT NULL` column with unused entropy generation.
- **User Impact:** Confusing security model for maintainers and missing actor-ownership binding across concurrent devices/members in the same workspace.
- **Data-Integrity / Security / Scientific Impact:** Dead security primitive creates false sense of per-upload capability isolation.
- **Existing Test Coverage:** Zero tests reference `upload_token` or `upload_token_hash`.
- **Proposed Correction (`P75`):** Make one explicit architectural choice (per Prompt `P72.E`): either remove reliance on the dead column (actor-authenticated upload binding session to creator user/device ID + deprecating column compatibly) or return/validate a scoped short-lived upload capability token securely. Record decision in an ADR.
- **Dependencies & Rollback:** Expand → Migrate → Contract (never drop `upload_token_hash` destructively before owner approval).
- **Verification Criteria:** Explicit documented security model enforced server-side with tests verifying cross-actor/cross-device session isolation.
- **Classification:** `CONFIRMED`

---

### `REM-13` — Job Creation Idempotency (`DrizzleQueryError`) & Queue-Limit TOCTOU Race
- **Severity:** High
- **Affected Paths & Lines:**
  - `apps/api/src/modules/jobs/jobs.service.ts:227-272, 491-586, 1379-1452`
  - `database/migrations/0004_durable_jobs.sql:68-70`
  - `apps/api/src/db/schema.ts:431-467`
  - `apps/api/src/app.ts:185-210`
- **Existing Behaviour:**
  - **`REM-13a` (Idempotency):** Partial unique index `idx_analysis_jobs_project_idempotency` exists in SQL (`0004_durable_jobs.sql:68-70`) but is omitted from Drizzle `schema.ts`. On concurrent insert collision, `drizzle-orm@0.45.4` wraps the `pg` error in `DrizzleQueryError` with code on **`err.cause.code`**, leaving `err.code === undefined`. `jobs.service.ts:569` checks `err.code === '23505'` and therefore rethrows HTTP **500** instead of returning `200` with the deduplicated job.
  - **`REM-13b` (Queue Limits):** `createJob` (`:246-272`) runs `COUNT(*)` outside the insert transaction; `retryJob` (`:1393-1404`) runs `COUNT(*)` inside `READ COMMITTED` without an advisory/counter lock or `FOR UPDATE`. Concurrent requests can exceed `maxActivePerWorkspace` and `maxActiveTotal`.
- **Reproduction Steps:** Run `node scripts/qa/reproduce_p74_node_findings.mjs` (`REM-13a`). Result: `DrizzleQueryError.code === null`, `DrizzleQueryError.cause.code === "23505"`.
- **Root Cause:** Unaware of `drizzle-orm` `0.45.x` `DrizzleQueryError` wrapping + missing transaction-scoped advisory/row lock for queue depth check.
- **User Impact:** Retried/double-clicked job submissions return `500` errors; burst submissions bypass bounded queue limits on 16 GB M5.
- **Data-Integrity / Security / Scientific Impact:** Weakens durable queue admission control and client retry reliability.
- **Existing Test Coverage:** `apps/api/test/jobs-orchestration.integration.test.ts:259-290, 614-663` (sequential only).
- **Proposed Correction (`P75`):** Add shared PG error-code unwrapper checking `err.code ?? err.cause?.code`, sync `schema.ts` unique partial index definition (or document SQL-only), and serialize queue-limit checks + inserts inside a transaction-scoped `pg_advisory_xact_lock` (or workspace row lock).
- **Dependencies & Rollback:** Zero schema migration required (`0004` index already exists).
- **Verification Criteria:** Concurrent identical `client_request_id` returns `201` + `200` (never `500`); concurrent burst at `maxActivePerWorkspace - 1` admits at most `1` job and returns `429` for the rest; same for `retryJob`.
- **Classification:** `CONFIRMED`

---

### `REM-CI-01` — Fresh-Checkout Failure in `verify_repo_conformance.py` (`git check-ignore`)
- **Severity:** High *(blocks green GitHub Actions `python-and-security` on `main`)*
- **Affected Paths & Lines:**
  - `scripts/qa/verify_repo_conformance.py:130-137`
  - `.gitignore:31, 33`
  - `tests/python/test_p70_conformance_and_sbom.py:25`
- **Existing Behaviour:** `.gitignore` defines directory-only rules `/data/external/` and `/data/synthetic/`. `verify_repo_conformance.py` passes `"data/external"` and `"data/synthetic"` **without trailing slashes** to `git check-ignore -q`. When those directories exist locally, `git check-ignore` returns `0`; on a fresh CI checkout where neither directory exists, it returns `1`, failing `test_p70_full_repo_conformance_gate` (GitHub Actions run `50463030784` on `2e356ed`).
- **Reproduction Steps:** Run `.venv/bin/python scripts/qa/reproduce_p74_findings.py` (`REM-CI-01`). Result: `missing_dir_no_slash_rc: 1`, `missing_dir_with_slash_rc: 0`, `existing_dir_no_slash_rc: 0`.
- **Root Cause:** Directory-only `.gitignore` trailing-slash semantics mismatch with pathless `git check-ignore` probe.
- **User Impact:** Red CI status on `main`, blocking future branch-protection enforcement.
- **Data-Integrity / Security / Scientific Impact:** None on runtime; breaks CI verification gate trustworthiness.
- **Existing Test Coverage:** `test_p70_conformance_and_sbom.py` catches it in CI but passes falsely on populated local dev trees.
- **Proposed Correction:** Pass trailing slashes (`"data/external/"`, `"data/synthetic/"`) to `git check-ignore -q` (small targeted CI fix — awaiting owner authorization alongside `P75` start, since `P74` makes zero production/script-gate edits).
- **Dependencies & Rollback:** 1-line edit; zero risk.
- **Verification Criteria:** `verify_repo_conformance.py` and `python-and-security` pass green on fresh CI checkout without creating `data/external/` or `data/synthetic/`.
- **Classification:** `CONFIRMED`
