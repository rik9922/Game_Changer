# Target-Machine Performance, Memory & Thermal Benchmark (`M5 / 16 GB`)

**Target Hardware:** Apple Silicon MacBook Air (`arm64`, `16 GB` unified memory budget)  
**Runtime:** macOS `27.2.1-arm64`, Python `3.12.14`, OpenCV `5.1.0`, NumPy `2.5.5`, ONNX Runtime `1.32.0` (`CoreMLExecutionProvider`, `CPUExecutionProvider`)

---

## 1. Baseline & ONNX Parity Benchmark (`pnpm worker:benchmark`)

| Workload / Resolution | Cold Start (ms) | Warm Mean (ms) | Throughput (FPS) | Notes |
| :--- | ---: | ---: | ---: | :--- |
| OpenCV Baseline (`640×480`) | `11.78` | `1.54` | `649.89` | Detected `4` regions |
| OpenCV Baseline (`1280×720`) | `5.78` | `4.29` | `232.86` | Detected `4` regions |
| OpenCV Baseline (`1920×1080`) | `16.54` | `8.59` | `116.42` | Detected `4` regions |
| ONNX Runtime (`CPUExecutionProvider`) | `26.26` | `0.01` | — | Synthetic `1×3×224×224` ReLU graph |
| ONNX Runtime (`CoreMLExecutionProvider`) | `73.61` | `0.22` | — | `max_abs_diff_vs_cpu = 0.000244140625` (`<= 1e-3`) |

- **Benchmark Peak RSS:** `164.12 MB` (CPU + CoreML providers loaded in process).

---

## 2. 30-Second Sustained CV & Thermal Soak

Executed `1,542` back-to-back combined iterations of `run_baseline_inspection` + `run_particle_inspection` on a `640×480` 9-grain synthetic image over `30.01 s`:

| Sample Interval | Iteration Latency (ms) | Process RSS (MB) |
| :--- | ---: | ---: |
| `t = 5.0 s` | `19.23` | `122.6` |
| `t = 10.0 s` | `18.99` | `137.2` |
| `t = 15.0 s` | `19.92` | `137.9` |
| `t = 20.0 s` | `22.97` | `138.1` |
| `t = 25.0 s` | `18.72` | `138.2` |

- **First 10 s mean latency:** `19.40 ms`
- **Last 10 s mean latency:** `19.17 ms`
- **Thermal drift ratio (`last_10s / first_10s`):** `0.988` (no sustained thermal slowdown across 30 s)
- **Memory footprint (`min` → `peak`):** `115.1 MB` → `138.3 MB` (`< 1%` of the 16 GB unified memory budget; steady plateau with no unbounded leak).

## 3. Resource Guardrails & Known Unmeasured Workloads

- Heavy worker execution remains bounded (`WORKER_MAX_ACTIVE_JOBS = 1` default, image pixel cap, frame sampling bounds) to keep headroom available for PostgreSQL, Fastify API, and browser UI.
- Multi-hour continuous heavy neural-network thermal soak remains `NOT TESTED` on this classical baseline milestone.

---

## 4. Phase 16 (`P57 / POC-08`) 5-Minute Live Inference Soak (`M5 / 16 GB`)

Executed `.venv/bin/python scripts/poc/live-analysis/poc08_soak_benchmark.py --duration-minutes 5 --fps 10 --bucket-seconds 60 --output implementation/evidence/phase-57/poc08-soak-results.json` against a live `LiveInferenceSocketServer` subprocess streaming `640×480` JPEG frames over loopback TCP through `baseline-inspection@0.1.0` and `particle-inspection@0.1.0` with `LiveObjectTracker` + `LiveMetricsEngine` + `maxQueue=1` backpressure:

| Bucket | Elapsed (s) | Task Pack | Processed / Submitted | Dropped / Errors | `e2e` p50 / p95 (ms) | `worker` p50 / p95 (ms) | Server RSS (MiB) | CPU (%) |
| ---: | ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `0` | `60.0` | `baseline-inspection` | `600 / 600` | `0 / 0` | `6.960 / 8.386` | `5.799 / 7.223` | `152.12` | `4.8` |
| `1` | `120.0` | `baseline-inspection` | `600 / 600` | `0 / 0` | `6.160 / 8.426` | `4.964 / 7.190` | `152.12` | `5.7` |
| `2` | `180.0` | `baseline-inspection` → `particle-inspection` | `600 / 600` | `0 / 0` | `15.370 / 26.630` | `14.932 / 26.016` | `152.12` | `26.1` |
| `3` | `240.0` | `particle-inspection` | `600 / 600` | `0 / 0` | `25.355 / 27.053` | `24.744 / 26.445` | `152.12` | `25.9` |
| `4` | `300.0` | `particle-inspection` | `600 / 600` | `0 / 0` | `25.285 / 27.153` | `24.708 / 26.524` | `152.12` | `25.8` |

- **Total Duration:** `300.0 s` (`3000` submitted, `3000` processed, `0` dropped, `0` errors, `100%` frame accounting)
- **Peak & Steady-State Worker RSS:** `152.12 MiB` constant (`post_warmup_rss_slope_mb_per_min = 0.0`)
- **Thermal Latency Drift (`particle-inspection` bucket 4 vs bucket 3 `p95`):** `1.004` (`27.153 ms / 27.053 ms`)
- **Clean Server Teardown:** `clean_shutdown = true` (`SIGTERM` exit code `0`)
- **Extended Duration Disclosure (`NOT TESTED`):** `15-minute` and `30-minute` continuous live thermal soaks were not executed (`NOT TESTED`); run `--duration-minutes 15` or `--duration-minutes 30` with `poc08_soak_benchmark.py` when extended soak sign-off is needed.
