# Vision Worker Runtime (`P08` / `M08` · `CIA-POC-05`)

## 1. Architecture & Isolation

- **Process boundary:** `services/vision_worker` runs as an isolated Python 3.12 process (`.venv`), communicating with the Fastify API strictly over authenticated HTTP (`x-worker-token` + active `x-worker-id` / `x-lease-token`).
- **Authorized media retrieval:** The worker never receives or trusts arbitrary filesystem paths from job payloads. It downloads only inputs linked via `job_inputs` from `GET /api/v1/worker/jobs/:jobId/assets/:assetId/content` and verifies SHA-256 bytes against `input_manifest` before decoding (`INPUT_HASH_MISMATCH`).
- **Heartbeat & diagnostics:** The worker atomically updates `<varRoot>/run/worker.heartbeat.json` (`os.replace`) with `timestamp`, `worker_id`, `pid`, `rss_mb`, `active_job_id`, `providers`, and `model_cache_count`. `GET /api/v1/node` and `/api/v1/node/diagnostics` surface live `vision_worker_connected` / `worker.status` without coupling API availability to worker restarts.
- **No arbitrary pack execution:** `dispatch_task_pack()` only executes registered internal workflows (`baseline-inspection`); unknown Task Pack IDs fail non-retryably with `UNSUPPORTED_TASK_PACK`.

---

## 2. 16 GB Unified-Memory Resource Profile & Execution Policy

- **Default concurrency:** `1` job at a time (`VisionWorker.run_once` -> `run_forever`).
- **Default resource bounds (`WorkerConfig`):**
  - `max_image_pixels = 25,000,000` (deterministic `cv2.INTER_AREA` downscale flag without modifying original stored asset bytes).
  - `max_memory_mb = 2048` (clears `ModelCache` if exceeded; fails retryably with `WORKER_MEMORY_EXCEEDED` before decoding if pressure remains above threshold).
  - `max_job_timeout_seconds = 120` (enforced via worker heartbeat progress checks in addition to API lease/timeout reclaim).
  - `model_idle_unload_seconds = 300`, `ModelCache(max_models=2)` (LRU eviction + idle unload).
- **Accelerator & CPU fallback policy:**
  - `create_onnx_session(prefer_coreml=True)` attempts `['CoreMLExecutionProvider', 'CPUExecutionProvider']` on Apple Silicon and automatically falls back to `['CPUExecutionProvider']` (`fallback_used=True`) if provider initialization fails.
  - Note: PyTorch MPS is probed dynamically via `detect_runtime_capabilities()`, and is not installed (`torch_mps_available: false`) in this baseline `.venv` in favor of OpenCV CPU + ONNX Runtime CoreML/CPU.

---

## 3. Target-Machine Benchmarks (`CIA-POC-05`)

Measured on `MacBook Air` (`macOS-27.2.1-arm64`, Python `3.12.14`, OpenCV `5.1.0`, NumPy `2.5.5`, ONNX Runtime `1.32.0`) via `pnpm worker:benchmark`:

| Workload | Resolution / Shape | Provider | Cold / Load (ms) | Warm Avg (ms) | Throughput | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| OpenCV `baseline-inspection` | `640x480` | `CPUExecutionProvider` | `2.77` | `1.64` | `609.57 FPS` | Detected 4/4 synthetic disks |
| OpenCV `baseline-inspection` | `1280x720` | `CPUExecutionProvider` | `6.10` | `4.44` | `225.35 FPS` | Detected 4/4 synthetic disks |
| OpenCV `baseline-inspection` | `1920x1080` | `CPUExecutionProvider` | `15.81` | `8.81` | `113.47 FPS` | Detected 4/4 synthetic disks |
| ONNX Runtime `Relu` | `[1, 3, 224, 224]` | `CPUExecutionProvider` | `1.55` | `0.01` | — | Reference FP32 output |
| ONNX Runtime `Relu` | `[1, 3, 224, 224]` | `CoreMLExecutionProvider` | `49.90` | `0.21` | — | FP16 execution; `max_abs_diff_vs_cpu = 0.000244140625` (within `1e-3`) |

- **Peak Measured Worker RSS:** `166.25 MiB` (vs `2048 MiB` configured ceiling).

---

## 4. Lifecycle Commands

```bash
pnpm worker:start      # Launch isolated Python worker daemon + verify heartbeat file
pnpm worker:stop       # Send SIGTERM and cleanly stop Python worker daemon
pnpm worker:benchmark  # Run OpenCV + ONNX Runtime CoreML/CPU parity benchmark
```
