# Phase Completion Report — `P08` Vision Worker Runtime

- **Phase ID:** `P08`
- **Phase Name:** Vision Worker Runtime
- **Status:** `READY_FOR_REVIEW`
- **Pre-change Baseline Commit:** `6517005c08203362a839f1e428d64cc868b3c925` (`main`)

---

## 1. Implementation Summary

Implemented `P08 — Vision Worker Runtime` (`M08`) connecting the durable PostgreSQL job queue (`P07`) to an isolated Python 3.12 vision worker process (`services/vision_worker`), bounded for Apple-silicon 16 GB unified memory:

- Added authorized worker input download endpoint `GET /api/v1/worker/jobs/:jobId/assets/:assetId/content` in `apps/api/src/modules/jobs/jobs.routes.ts` (enforcing `x-worker-token`, `x-worker-id`, active `x-lease-token`, non-cancelled lease state, and `job_inputs` linkage), updated `apps/api/src/app.ts` to redact `x-lease-token` and accept optional `WORKER_AUTH_TOKEN`, and extended `apps/api/test/jobs-orchestration.integration.test.ts`.
- Built `services/vision_worker` (`__init__.py`, `config.py`, `contracts.py`, `runtime_providers.py`, `processors.py`, `client.py`, `worker.py`, `__main__.py`, `benchmark.py`) with:
  - Single-job concurrency, HMAC-derived `x-worker-token` matching Node API, atomic `var/run/worker.heartbeat.json` updates (`os.replace`), RSS memory ceiling enforcement (`max_memory_mb=2048`), input dimension cap (`max_image_pixels=25_000_000`), timeout enforcement, and clean `SIGTERM`/`SIGINT` shutdown.
  - Bounded `ModelCache(max_models=2, idle_ttl_seconds=300)` with LRU eviction and idle unloading.
  - Dynamic runtime probing (`detect_runtime_capabilities`), ONNX Runtime session creation (`CoreMLExecutionProvider` -> automatic safe `CPUExecutionProvider` fallback), and classical OpenCV CPU baseline (`baseline-inspection` / `opencv-baseline-0.1`) with SHA-256 verification, pixel-space region counting, quality flags, and explicit 2D limitations.
- Added `scripts/dev/{start-worker.sh,stop-worker.sh}` plus root `worker:start`, `worker:stop`, and `worker:benchmark` scripts; updated `pyproject.toml`, `pyrightconfig.json`, and `justfile` so `just test-py` covers `services/vision_worker` and `tests/python`; added **"View Result"** provenance display in `apps/web/src/jobs/JobsQueuePanel.tsx` and updated `App.tsx`; and documented benchmarks & resource profile in `docs/operations/VISION_WORKER_RUNTIME.md`.

## 2. Files Changed

| File | Action | Purpose |
| :--- | :--- | :--- |
| `apps/api/src/modules/jobs/jobs.routes.ts` | Modified | Added lease-fenced `GET /api/v1/worker/jobs/:jobId/assets/:assetId/content` streaming endpoint |
| `apps/api/src/app.ts` | Modified | Passed `mediaStorage` to `jobsRoutes`, added `x-lease-token` log redaction, honored `WORKER_AUTH_TOKEN` |
| `apps/api/test/jobs-orchestration.integration.test.ts` | Modified | Verified authorized asset download + `401`/`409`/`404` rejection rules |
| `pyproject.toml`, `pyrightconfig.json`, `justfile` | Modified | Included `services/vision_worker` in `ruff`, `pyright`, and `pytest` targets + `worker-*` recipes |
| `package.json` | Modified | Added `worker:start`, `worker:stop`, and `worker:benchmark` scripts |
| `services/vision_worker/*.py` (9 modules) | Created | Isolated Python worker config, contracts, CoreML/CPU provider manager & `ModelCache`, OpenCV baseline, HTTP client, CLI, and benchmark harness |
| `scripts/dev/{start-worker.sh,stop-worker.sh}` | Created | Clean worker process lifecycle management with PID/heartbeat verification |
| `apps/web/src/{App.tsx,jobs/JobsQueuePanel.tsx,styles.css}` | Modified | Updated worker readiness copy and added Result Viewer box (`status`, regions, quality flags, limitations, execution provenance) |
| `tests/python/test_vision_worker_runtime.py` | Created | Unit tests for `ModelCache`, ONNX CoreML/CPU parity & fallback, OpenCV baseline & errors, and `VisionWorker.run_once` |
| `docs/operations/VISION_WORKER_RUNTIME.md` | Created | Architecture, 16 GB profile, fallback policy, and M5 benchmarks (`CIA-POC-05`) |
| `implementation/status/PHASE_STATUS.md` | Modified | Set `P07` to `ACCEPTED` and `P08` to `READY_FOR_REVIEW` |
| `implementation/evidence/phase-08/PHASE_08_COMPLETION_REPORT.md` | Created | Section 10 completion report |

## 3. Acceptance Criteria

| Criterion | Status | Evidence |
| :--- | :--- | :--- |
| Worker consumes valid jobs and returns schema-valid results | `PASS` | Full-stack live E2E + `test_vision_worker_runtime.py` verified claim -> asset download -> SHA-256 verify -> OpenCV baseline -> `complete()` -> Result Viewer UI |
| Execution failures do not corrupt job state | `PASS` | Corrupt PNG / hash mismatch / unknown Task Pack raise non-retryable `ProcessingError` (`INVALID_IMAGE_DECODE`, `INPUT_HASH_MISMATCH`, `UNSUPPORTED_TASK_PACK`) and call `fail()` without crashing worker |
| CPU fallback works when accelerator fails/unavailable | `PASS` | `create_onnx_session` tested with simulated `CoreMLExecutionProvider` exception -> automatically falls back to `CPUExecutionProvider` (`fallback_used=True`) matching FP32 output |
| Memory limits enforced | `PASS` | `ModelCache` LRU eviction & idle TTL unload unit-tested; worker RSS check (`max_memory_mb=2048`) and pixel cap (`max_image_pixels=25M`) enforced; measured RSS `166.25 MiB` |
| Target-machine benchmarks recorded | `PASS` | Recorded in `docs/operations/VISION_WORKER_RUNTIME.md` via `pnpm worker:benchmark` (`640x480` 1.64ms, `720p` 4.44ms, `1080p` 8.81ms / 113.47 FPS; ONNX CoreML FP16 diff `2.44e-4`) |
| Model and algorithm versions traceable | `PASS` | Every result stores `algorithm_version: "opencv-baseline-0.1"`, Python/OpenCV/ONNX Runtime versions, `active_provider`, `worker_id`, `elapsed_ms`, and `peak_rss_mb` |
| PyTorch MPS & sustained thermal burn-in | `NOT TESTED` | PyTorch is not installed in `.venv` (`torch_mps_available: false`); OpenCV CPU + ONNX Runtime CoreML/CPU were benchmarked; multi-hour thermal burn-in deferred to `P14` |

## 4. Testing Results

| Test Category | Result | Evidence |
| :--- | :--- | :--- |
| Unit testing | `PASS` | Python `pytest`: 6/6 (`test_environment_foundation.py` 2 + `test_vision_worker_runtime.py` 4); JS/TS: `api-contracts` 9/9, `apps/web` 9/9 |
| Integration testing | `PASS` | `apps/api`: 39/39 across 13 files (including worker asset download auth/lease/isolation assertions) |
| End-to-end (Full Stack) | `PASS` | `start.sh` API + `start-worker.sh` Python worker + Vite + Chrome: `vision_worker_connected: true` -> capture PNG -> queue job -> worker execution (`40.39 ms`) -> WS `succeeded` -> **View Result** (`complete`, `pixel`, `opencv-baseline-0.1`, `CPUExecutionProvider`) -> clean SIGTERM stop |
| Static & Security checks | `PASS` | `just check`: Biome (86 files), TS builds/typechecks, `ruff check` + `ruff format --check` + `pyright` (0 errors across 11 Python files), `gitleaks` (`0` leaks) |
| Performance benchmarks | `PASS` | Target MacBook Air M5 benchmark recorded (`609.57 FPS` @ 480p, `225.35 FPS` @ 720p, `113.47 FPS` @ 1080p, `166.25 MiB` peak RSS) |

## 5. Previously Accepted Functionality

- `P00`–`P07` — all unit, integration, contract, security, and runtime lifecycle checks passed cleanly (`just check` exit `0`, `pnpm db:status`: 4 applied, 0 pending).

## 6. Data and Security

- Worker downloads authorized inputs only (`job_inputs` join + active `lease_token`), verifies SHA-256 before OpenCV decode, rejects unknown Task Packs (`UNSUPPORTED_TASK_PACK`), and keeps tokens redacted from API logs.

## 7. Performance

- Target machine (`MacBook Air M5`, `macOS 27.2.1`, 16 GB unified memory): single-worker OpenCV baseline runs at `113.47 FPS` on `1920x1080` at `166.25 MiB` peak RSS; ONNX Runtime CoreML provider executes with `0.21 ms` warm latency vs `0.01 ms` CPU (`2.44e-4` FP16 parity diff).

## 8. Known Limitations

- `torch` (`MPS`) is omitted from the baseline `.venv` (`torch_mps_available: false`); learned PyTorch/ONNX segmentation weights are not yet loaded until `P10`/`P11`.
- Long-duration multi-hour thermal throttling endurance tests were not executed here (`NOT TESTED`, planned in `P14`).

## 9. Risks and Blockers

- Active risk register in `implementation/risks/RISK_REGISTER.md`.

## 10. Recovery Procedure

- Code rollback: `git revert` back to `6517005c08203362a839f1e428d64cc868b3c925`.
- Database state: no DB migrations were added in `P08` (`0001`–`0004` untouched).

## 11. Final Recommendation

- **Recommendation:** `READY_FOR_REVIEW`
- **Human approval requested:** `YES`
- **Next phase:** `P09 — Calibration & Measurement` is **LOCKED** until explicit owner approval of `P08`.
