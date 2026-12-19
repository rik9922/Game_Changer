# Section 10 Completion Report — Phase `P59` (`Existing AI/ML Baseline Benchmark and Failure Analysis`)

- **Phase ID:** `P59` (Program `P58`–`P64`: Public-Data AI/ML Accuracy Program)
- **Status Classification:** **`READY_FOR_REVIEW`** *(only human project owner can mark `ACCEPTED`)*
- **Date:** `2026-12-17`
- **Baseline Verified Commit:** `0779d842bbf5f7497419f081e8492042a42ec2e1` (`main`, tag `v0.2.0`)
- **Zero-Regression Protection:** Zero existing model weights modified, zero `services/vision_worker/` inference/quality thresholds tuned or rewritten (`P60` scope deferred cleanly), and zero regressions across `P00`–`P58`.

---

## 1. Summary of P59 Deliverables

1. **Reproducible Multi-Track Benchmark Harness & Unit Tests:**
   - Created [`run_p59_baseline_benchmarks.py`](../../../scripts/benchmarks/run_p59_baseline_benchmarks.py) and offline regression tests [`test_p59_baseline_benchmarks.py`](../../../tests/python/test_p59_baseline_benchmarks.py) (`3/3` passed, `0` ruff/pyright errors).
   - Generated machine-readable benchmark artifacts in [`implementation/evidence/phase-59/`](./):
     - [`p59_baseline_metrics.json`](./p59_baseline_metrics.json) (`2,930` lines; exact observed counts, CIs, confusion/error structures, latencies, RSS `1495.53 MiB`, parity checks)
     - [`p59_baseline_summary.csv`](./p59_baseline_summary.csv) (`19` summary rows across Tracks A1, A2, C, D)
     - `6` visually inspected pixel overlays under [`overlays/`](./overlays/) (`track_a1_sem_best.png`, `track_a1_sem_failure.png`, `track_a2_mahli_sample_1.png`, `track_a2_mahli_sample_3.png`, `track_c_tier0_anomaly_seg.png`, `track_d_tracking_overlay.png`).
2. **All 5 Mandatory Benchmark & Failure Analysis Reports ([`docs/research/benchmarks/p59/`](../../../docs/research/benchmarks/p59/)):**
   - [`EXISTING_MODEL_AND_ALGORITHM_INVENTORY.md`](../../../docs/research/benchmarks/p59/EXISTING_MODEL_AND_ALGORITHM_INVENTORY.md) — Complete §8.2 algorithm, model, and Task Pack readiness matrix.
   - [`P59_BENCHMARK_PROTOCOLS.md`](../../../docs/research/benchmarks/p59/P59_BENCHMARK_PROTOCOLS.md) — Separated track definitions, exact mathematical formulas, pixel unit rules, ImageJ outer-ROI filtering, and leakage grouping rules.
   - [`P59_BASELINE_BENCHMARK_REPORT.md`](../../../docs/research/benchmarks/p59/P59_BASELINE_BENCHMARK_REPORT.md) — Empirical Tier 1 & Tier 0 results tables with 95% CIs and a prioritized `P0`–`P2` remediation backlog for `P60`.
   - [`P59_FAILURE_CASE_CATALOGUE.md`](../../../docs/research/benchmarks/p59/P59_FAILURE_CASE_CATALOGUE.md) — `FAIL-01`..`FAIL-09` root-cause taxonomy linked directly to pixel overlays.
   - [`P59_TRAINING_SERVING_PARITY_REPORT.md`](../../../docs/research/benchmarks/p59/P59_TRAINING_SERVING_PARITY_REPORT.md) — NumPy vs ONNXRuntime `CPUExecutionProvider`, `CoreMLExecutionProvider` fallback diagnostics, and live-vs-batch count parity (`diff_max = 0`).

---

## 2. Headline Baseline Findings (Tiers Strictly Separated)

- **Tier 1 (`Track A1` — Zenodo SEM Micrographs, `N=14`, `2` stub groups):**
  - `particle-inspection@0.1.0`: `Det F1@0.5 = 0.0331` (`95% CI [0.0166, 0.0564]`), `Union Mask IoU = 0.0892`, `Count MAE = 600.214` (`+485.643` over-count bias, `-95.3%` median area shrinkage), `14.29%` (`2/14`) abstained (`dense_occluded_pile`), warm p95 **`11,856.51 ms`**.
  - `baseline-inspection@0.1.0`: `Det F1@0.5 = 0.4279` (`95% CI [0.3194, 0.5182]`), `Union Mask IoU = 0.4770`, `Count MAE = 193.786`, `0%` abstained, warm p95 **`12.383 ms`** (~12.9× higher F1 and ~957× faster than `particle-inspection@0.1.0`).
- **Tier 1 (`Track A2` — Zenodo MAHLI Optical Rock Outcrops, `N=8`, `8` independent groups):**
  - `particle-inspection@0.1.0`: `Det F1@0.5 = 0.0019`, `Count MAE = 1,849.625`, `25.0%` (`2/8`) abstained, warm p95 **`30,227.86 ms`**.
  - `baseline-inspection@0.1.0`: `Det F1@0.5 = 0.0018`, `Count MAE = 538.375`, warm p95 **`38.91 ms`**.
- **Tier 1 (`Track B` — Quality Separation Gate on `40` real public images × 8 conditions):**
  - `clean`: `38 pass / 2 warn / 0 fail` (`0.0%` abstention, median `laplacian_var = 952.60`); `defocus_blur`: `21 pass / 17 warn / 2 fail` (`5.0%` abstention, median `laplacian_var = 42.88` above `fail=8.0`); `camera_noise`: `laplacian_var` inflates `2.3×` to `2,180.21`.
- **Tier 0 (`Track C` — Synthetic ML Engineering Verification across `9` trainable architectures):**
  - Classification (`5` baselines): `F1 = 1.0`, `ECE = 0.0038–0.0244`, CPU ONNX parity `<= 5e-8`, warm p95 `0.224–0.580 ms`.
  - Segmentation (`compact_unet_instance_seg_onnx`): `F1 = 1.0`, `mean_mask_iou = 0.9342`, `AP50 = 1.0`, warm p95 `2.180 ms`.
  - **Detection (`compact_grid_detector_onnx`):** **Baseline Gap Confirmed** — `F1 = 0.0645`, `AP50 = 0.0179`, `56 FPs / 2 FNs`, `MAE = 27.0`.
  - Anomaly (`normal_patch_memory_anomaly_onnx`): `AUROC = 1.0`, `F1 = 1.0`, `FPR = 0.0`, warm p95 `1.625 ms`.
  - Regression (`compact_visual_regressor_onnx`): `R² = 0.9885`, `MAE = 1.432%`, `within_2σ = 1.0`, warm p95 `1.104 ms`.
  - `CoreMLExecutionProvider` properly falls back to CPU on `compact_grid_detector_onnx` (`0.002388`), `compact_unet_instance_seg_onnx` (`0.043999`), and `normal_patch_memory_anomaly_onnx` (`0.067397`) due to `parity_failed`, and on small scalar/conv models due to `cpu_faster_or_equal`.
- **Tier 0 (`Track D` — Live Video Tracking & Live–Batch Parity, `640×480` × `30` frames):**
  - `particle-inspection`: `nominal_flow` `IDF1 = 1.0`, `MOTA = 1.0`, `IDSW = 0`, `95.93 FPS`; `crossing_occlusion` `IDF1 = 0.9486`, `IDSW = 2`; `fast_pan_and_blur_burst` `IDF1 = 0.8500`, `abstained = 5/30`, `IDSW = 2`.
  - `baseline-inspection`: `nominal_flow` `IDF1 = 0.9492`, `MOTA = 0.9556`, `IDSW = 1`, `592.9 FPS`; `crossing_occlusion` `IDF1 = 0.9655`, `IDSW = 0`; `fast_pan_and_blur_burst` `IDF1 = 0.9655`, `IDSW = 0`.
  - Live-vs-batch count parity `live_batch_count_diff_max = 0` across **all 6** Track D runs.

---

## 3. Section 10 Gate Classification

| Category / Requirement | Status | Observed Evidence |
|---|---|---|
| **Reproducible Multi-Track Benchmark Harness & Unit Tests** | `PASS` | [`run_p59_baseline_benchmarks.py`](../../../scripts/benchmarks/run_p59_baseline_benchmarks.py) exits `0` in `3m36s`; [`test_p59_baseline_benchmarks.py`](../../../tests/python/test_p59_baseline_benchmarks.py) `3/3` passed |
| **Track A1 (`zenodo_sem_particles_23498332`, Tier 1)** | `PASS` *(Baseline Measured)* | `14/14` paired SEM micrographs benchmarked (`particle-inspection` F1=`0.0331`, `baseline-inspection` F1=`0.4279`); overlays & CIs generated |
| **Track A2 (`zenodo_optical_grains_12572878`, Tier 1)** | `PASS` *(Baseline Measured)* | `8/8` MAHLI outcrops benchmarked (`7` outer ROI rows filtered); root causes documented |
| **Track B (`Quality Gate Robustness`, Tier 1)** | `PASS` *(Baseline Measured)* | `40` real public images × `8` conditions (`320` evaluations) measured with `laplacian_var` & Wilson 95% CIs |
| **Track C (`Tier 0 ML Baselines & Parity`)** | `PASS` *(Engineering Verified)* | `9/9` locally trainable architectures benchmarked end-to-end with ONNX CPU & CoreML parity telemetry |
| **Track D (`Tier 0 Live Tracking & Live–Batch Parity`)** | `PASS` *(Engineering Verified)* | `6/6` sequences measured; `IDF1`/`MOTA`/`IDSW` & `live_batch_count_diff_max = 0` verified |
| **5 Mandatory P59 Benchmark & Failure Docs + Overlays** | `PASS` | All 5 markdown reports under [`docs/research/benchmarks/p59/`](../../../docs/research/benchmarks/p59/) + `6` PNG overlays + `0` broken links |
| **`pretrained_mobilenet_v3_small_onnx` Benchmark** | `NOT_TESTED` | `NOT_TESTED_NO_LOCAL_IMAGENET_WEIGHTS` — zero network auto-download per `§3.2` zero-budget policy |
| **Tracks `A-GRAIN`, `B-PVM`, `D-Barchan` (Tier 1 Public)** | `BLOCKED_BY_EXTERNAL_INPUT` | Mendeley & Strathclyde enforce Cloudflare `HTTP 403 cf-mitigated: challenge`; never bypassed |
| **Track `C-VisA` (Tier 1 Anomaly Public)** | `BLOCKED_BY_EXTERNAL_INPUT` | [`VisA_20220922.tar.part`](../../../docs/research/datasets/DATASET_INVENTORY.md) remains `PARTIAL_RESUMABLE_CACHED` (`24.8%`) |
| **Physical Domain Specimens (`Tier 2` Product Validation)** | `BLOCKED_BY_EXTERNAL_INPUT` | Physical benchtop specimens & calibrated physical target cameras unavailable |
| **Repository Regression & Security Gate (`just check` / `just security-full`)** | `PASS` | Re-verified post-final-edit (exact counts below & in `PHASE_STATUS.md`) |

---

## 4. Acceptance Gate

`P59` stops cleanly at **`READY_FOR_REVIEW`**. No existing model weights or classical CV thresholds were altered in `P59`. **Phase `P60` (`Iterative Accuracy, Calibration & Runtime Remediation`) must NOT begin until the human project owner reviews `P59` and approves moving forward.**
